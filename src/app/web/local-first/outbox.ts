import type { DomainDiff, OutboxOperation, SyncMeta } from "./types";
import { classifySyncFailure, computeBackoffMs } from "./error-classifier";

export type OutboxSendOutcome =
  | { kind: "confirmed"; newRevision: number }
  | { kind: "ambiguous" }
  | {
      kind: "failed";
      status?: number;
      offline?: boolean;
      timeout?: boolean;
      message: string;
    };

/** A result lookup that gave no formal answer. `halt`: retrying cannot help. */
export class OperationCheckError extends Error {
  readonly halt: boolean;
  constructor(message: string, halt: boolean) {
    super(message);
    this.halt = halt;
  }
}

export interface OutboxTransport {
  send(op: OutboxOperation): Promise<OutboxSendOutcome>;
  checkOperation(
    operationId: string,
  ): Promise<{ found: true; newRevision: number } | { found: false }>;
}

/**
 * Single-Flight Outbox queue:
 * - At most 1 in-flight operation at a time.
 * - Additional edits arriving while in flight coalesce into `queuedDiffs`
 *   without mutating the in-flight payload.
 * - Ambiguous (lost response) operations keep their exact `operationId` and
 *   payload until confirmed via GET check or idempotent resend.
 * - Zero-diff queues never send.
 */
export class SingleFlightOutbox {
  #meta: SyncMeta;
  readonly #transport: OutboxTransport;
  readonly #now: () => string;
  readonly #createId: () => string;
  #sending = false;

  constructor(options: {
    initialMeta: SyncMeta;
    transport: OutboxTransport;
    now?: () => string;
    createId?: () => string;
  }) {
    this.#meta = structuredClone(options.initialMeta);
    this.#transport = options.transport;
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#createId = options.createId ?? (() => crypto.randomUUID());
  }

  meta(): SyncMeta {
    return structuredClone(this.#meta);
  }

  isSending(): boolean {
    return this.#sending;
  }

  /**
   * Coalesces new diffs into the queue by path (latest value wins within the
   * unsent queue). Does NOT touch an already in-flight or ambiguous operation.
   */
  enqueue(diffs: readonly DomainDiff[]): void {
    if (diffs.length === 0) return;
    const byPath = new Map<string, DomainDiff>(
      this.#meta.queuedDiffs.map((d) => [d.path, d]),
    );
    for (const diff of diffs) {
      byPath.set(diff.path, diff);
    }
    this.#meta.queuedDiffs = Array.from(byPath.values());
    if (this.#meta.unsyncedSince === null) {
      this.#meta.unsyncedSince = this.#now();
    }
  }

  /**
   * Fixes the queued diffs as the next operation without sending it, so that its
   * id can be stored first. Returns whether there is an operation to send.
   */
  prepare(): boolean {
    if (this.#sending || this.#meta.lastErrorKind === "permanent") return false;
    if (this.#meta.inFlight?.checkHalted) return false;
    if (this.#meta.inFlight) return true;
    if (this.#meta.queuedDiffs.length === 0) return false;
    this.#meta.inFlight = {
      operationId: this.#createId(),
      baseRevision: this.#meta.serverRevision,
      diffs: [...this.#meta.queuedDiffs],
      createdAt: this.#now(),
      status: "in-flight",
    };
    this.#meta.queuedDiffs = [];
    return true;
  }

  /** Stops automatic lookups and sends of the open operation. */
  haltOperationCheck(reason: string): void {
    if (!this.#meta.inFlight) return;
    this.#meta.inFlight = {
      ...this.#meta.inFlight,
      status: "ambiguous",
      checkHalted: true,
    };
    // A failed lookup is not a rejected POST: never turn it into "permanent".
    if (this.#meta.lastErrorKind !== "permanent") {
      this.#meta.lastErrorKind = null;
    }
    this.#meta.lastErrorMessage = reason;
  }

  /** The next step looks the same operation up again before any send. */
  resumeOperationCheck(): void {
    if (!this.#meta.inFlight?.checkHalted) return;
    const inFlight = { ...this.#meta.inFlight, resendExact: true };
    delete inFlight.checkHalted;
    this.#meta.inFlight = inFlight;
    this.#meta.consecutiveFailures = 0;
  }

  /**
   * Executes at most one Single-Flight send step.
   * Returns next recommended retry delay in ms (null when idle or permanent stop).
   */
  async step(): Promise<{
    state: "idle" | "confirmed" | "retry" | "stopped" | "busy";
    retryAfterMs: number | null;
  }> {
    if (this.#sending) return { state: "busy", retryAfterMs: null };
    if (
      this.#meta.lastErrorKind === "permanent" ||
      this.#meta.inFlight?.checkHalted
    ) {
      return { state: "stopped", retryAfterMs: null };
    }

    // First, reconcile any ambiguous (lost-response) operation before sending new diffs.
    if (this.#meta.inFlight && this.#meta.inFlight.status === "ambiguous") {
      this.#sending = true;
      try {
        const check = await this.#transport.checkOperation(
          this.#meta.inFlight.operationId,
        );
        if (check.found) {
          this.#markConfirmed(check.newRevision);
          return {
            state: "confirmed",
            retryAfterMs: this.#meta.queuedDiffs.length > 0 ? 0 : null,
          };
        }
        // Not found on server: keep the EXACT same operationId & payload for resend.
      } catch (error) {
        if (error instanceof OperationCheckError && error.halt) {
          this.haltOperationCheck(error.message);
          return { state: "stopped", retryAfterMs: null };
        }
        this.#meta.consecutiveFailures += 1;
        this.#meta.lastErrorKind = "transient";
        return {
          state: "retry",
          retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
        };
      } finally {
        this.#sending = false;
      }
    }

    // Promote queued diffs to a new immutable in-flight operation if none exists.
    this.prepare();
    if (!this.#meta.inFlight) return { state: "idle", retryAfterMs: null };
    // Another lookup may have halted it while this one was waiting.
    if (this.#meta.inFlight.checkHalted) {
      return { state: "stopped", retryAfterMs: null };
    }
    this.#meta.inFlight = { ...this.#meta.inFlight, status: "in-flight" };

    const activeOp = this.#meta.inFlight;
    this.#sending = true;
    try {
      const outcome = await this.#transport.send(structuredClone(activeOp));
      if (outcome.kind === "confirmed") {
        this.#markConfirmed(outcome.newRevision);
        return {
          state: "confirmed",
          retryAfterMs: this.#meta.queuedDiffs.length > 0 ? 0 : null,
        };
      }
      if (outcome.kind === "ambiguous") {
        this.#markAmbiguous(activeOp);
        this.#meta.consecutiveFailures += 1;
        this.#meta.lastErrorKind = "transient";
        this.#meta.lastErrorMessage = "response-ambiguous";
        return {
          state: "retry",
          retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
        };
      }
      const classification = classifySyncFailure({
        ...(outcome.status !== undefined ? { status: outcome.status } : {}),
        ...(outcome.offline !== undefined ? { offline: outcome.offline } : {}),
        ...(outcome.timeout !== undefined ? { timeout: outcome.timeout } : {}),
      });
      this.#meta.consecutiveFailures += 1;
      this.#meta.lastErrorKind = classification.kind;
      this.#meta.lastErrorMessage = outcome.message;
      if (!classification.retryable) {
        return { state: "stopped", retryAfterMs: null };
      }
      return {
        state: "retry",
        retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
      };
    } catch (error) {
      // The transport found a halt recorded elsewhere and sent nothing.
      if (error instanceof OperationCheckError && error.halt) {
        this.haltOperationCheck(error.message);
        return { state: "stopped", retryAfterMs: null };
      }
      this.#markAmbiguous(activeOp);
      this.#meta.consecutiveFailures += 1;
      this.#meta.lastErrorKind = "transient";
      this.#meta.lastErrorMessage =
        error instanceof Error ? error.message : "transport-error";
      return {
        state: "retry",
        retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
      };
    } finally {
      this.#sending = false;
    }
  }

  /** A direct lookup may have halted the operation while it was being sent. */
  #markAmbiguous(sent: OutboxOperation): void {
    this.#meta.inFlight = {
      ...(this.#meta.inFlight ?? sent),
      status: "ambiguous",
    };
  }

  #markConfirmed(newRevision: number): void {
    this.#meta.inFlight = null;
    this.#meta.serverRevision = newRevision;
    this.#meta.consecutiveFailures = 0;
    this.#meta.lastErrorKind = null;
    this.#meta.lastErrorMessage = null;
    this.#meta.lastSyncedAt = this.#now();
    if (this.#meta.queuedDiffs.length === 0) {
      this.#meta.unsyncedSince = null;
    }
  }
}

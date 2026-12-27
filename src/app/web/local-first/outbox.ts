import type { DomainDiff, OutboxOperation, SyncMeta } from "./types";
import { classifySyncFailure, computeBackoffMs } from "./error-classifier";

export type OutboxSendOutcome =
  | { kind: "confirmed"; newRevision: number }
  /** `unresolved`: refused, but not by anything known to be the server. */
  | { kind: "ambiguous"; unresolved?: true; exhausted?: true }
  /** Refused at the dispatch gate: nothing was sent. */
  | { kind: "superseded" }
  | {
      kind: "failed";
      status?: number;
      offline?: boolean;
      timeout?: boolean;
      message: string;
      /** The one automatic resend is used up: only the user goes on. */
      exhausted?: true;
    };

/** A result lookup that gave no formal answer. `halt`: retrying cannot help. */
export class OperationCheckError extends Error {
  readonly halt: boolean;
  constructor(message: string, halt: boolean) {
    super(message);
    this.halt = halt;
  }
}

export interface OutboxStepResult {
  state:
    | "idle"
    | "confirmed"
    | "retry"
    | "stopped"
    | "busy"
    | "halted"
    | "superseded";
  retryAfterMs: number | null;
  /** The POST met 409 and the same id is still not on the server. */
  rejected?: boolean;
  /** Automatic sending has ended. Only an explicit resume may repeat it. */
  exhausted?: true;
  /** Why the lookup cannot go on. */
  reason?: string;
}

export type OperationCheckResult =
  { found: true; newRevision: number } | { found: false };

export interface OutboxTransport {
  send(op: OutboxOperation): Promise<OutboxSendOutcome>;
  /** null means dispatch was refused, never evidence of non-delivery. */
  checkOperation(
    operationId: string,
    operation?: OutboxOperation,
  ): Promise<OperationCheckResult | null>;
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
  readonly #now: () => string;
  readonly #createId: () => string;
  #sending = false;

  constructor(options: {
    initialMeta: SyncMeta;
    now?: () => string;
    createId?: () => string;
  }) {
    this.#meta = structuredClone(options.initialMeta);
    this.checkFirst();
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

  /** Reserve a full write only when no other write or queued edit can be lost.
   * The caller must persist the resulting meta before dispatching it.
   */
  prepareFull(
    payload: string,
    baseRevision = this.#meta.serverRevision,
    operationId = this.#createId(),
    burdenRatioIntent: "confirm" | "unchanged" = "unchanged",
  ): boolean {
    if (
      this.#sending ||
      this.#meta.lastErrorKind === "permanent" ||
      this.#meta.inFlight ||
      baseRevision !== this.#meta.serverRevision ||
      this.#meta.queuedDiffs.length > 0
    )
      return false;
    this.#meta.lastErrorMessage = null;
    this.#meta.inFlight = {
      kind: "full",
      payload,
      burdenRatioIntent,
      operationId,
      baseRevision,
      createdAt: this.#now(),
      status: "in-flight",
    };
    return true;
  }

  discardRejectedFull(operationId: string): void {
    const op = this.#meta.inFlight;
    if (
      this.#meta.lastErrorKind !== "permanent" ||
      op?.kind !== "full" ||
      op.operationId !== operationId ||
      this.#sending
    )
      return;
    this.#meta.inFlight = null;
    this.#meta.consecutiveFailures = 0;
    this.#meta.lastErrorKind = null;
  }

  /** The latest server copy has superseded a full CAS base. Its fate was
   * checked independently; only the stored copy may authorize this clearing. */
  settleSupersededFull(operationId: string, revision: number): boolean {
    const op = this.#meta.inFlight;
    if (
      this.#sending ||
      op?.kind !== "full" ||
      op.operationId !== operationId ||
      revision <= op.baseRevision
    )
      return false;
    this.#meta.inFlight = null;
    this.#meta.serverRevision = revision;
    this.#meta.consecutiveFailures = 0;
    this.#meta.lastErrorKind = null;
    this.#meta.lastErrorMessage = null;
    this.#meta.lastSyncedAt = this.#now();
    if (this.#meta.queuedDiffs.length === 0) this.#meta.unsyncedSince = null;
    return true;
  }

  /** The next step looks the open operation up before any send. */
  checkFirst(): void {
    if (this.#meta.inFlight)
      this.#meta.inFlight = { ...this.#meta.inFlight, status: "ambiguous" };
  }

  /** An explicit resume starts its backoff afresh. */
  resume(): void {
    this.checkFirst();
    this.#meta.consecutiveFailures = 0;
  }

  /**
   * Executes at most one Single-Flight send step.
   * Returns next recommended retry delay in ms (null when idle or permanent stop).
   */
  async step(transport: OutboxTransport): Promise<OutboxStepResult> {
    if (this.#sending) return { state: "busy", retryAfterMs: null };
    if (this.#meta.lastErrorKind === "permanent") {
      return { state: "stopped", retryAfterMs: null };
    }

    // First, reconcile any ambiguous (lost-response) operation before sending new diffs.
    if (this.#meta.inFlight && this.#meta.inFlight.status === "ambiguous") {
      this.#sending = true;
      try {
        const check = await transport.checkOperation(
          this.#meta.inFlight.operationId,
          this.#meta.inFlight,
        );
        if (check === null) return { state: "superseded", retryAfterMs: null };
        if (check.found) {
          this.#markConfirmed(check.newRevision);
          return {
            state: "confirmed",
            retryAfterMs: this.#meta.queuedDiffs.length > 0 ? 0 : null,
          };
        }
        // Not found on server: keep the EXACT same operationId & payload for resend.
      } catch (error) {
        return this.#lookupFailed(error);
      } finally {
        this.#sending = false;
      }
    }

    // Promote queued diffs to a new immutable in-flight operation if none exists.
    this.prepare();
    if (!this.#meta.inFlight) return { state: "idle", retryAfterMs: null };
    this.#meta.inFlight = { ...this.#meta.inFlight, status: "in-flight" };

    const activeOp = this.#meta.inFlight;
    this.#sending = true;
    try {
      const outcome = await transport.send(structuredClone(activeOp));
      if (outcome.kind === "confirmed") {
        this.#markConfirmed(outcome.newRevision);
        return {
          state: "confirmed",
          retryAfterMs: this.#meta.queuedDiffs.length > 0 ? 0 : null,
        };
      }
      if (outcome.kind === "superseded") {
        this.checkFirst();
        return { state: "superseded", retryAfterMs: null };
      }
      // 409 does not say that this operation was not applied: a concurrent
      // request with the same id may have been. Ask about the same id again.
      if (outcome.kind === "failed" && outcome.status === 409) {
        this.checkFirst();
        let check: OperationCheckResult | null;
        try {
          check = await transport.checkOperation(
            activeOp.operationId,
            activeOp,
          );
        } catch (error) {
          return this.#lookupFailed(error);
        }
        if (check === null) {
          return { state: "superseded", retryAfterMs: null };
        }
        if (check.found) {
          this.#markConfirmed(check.newRevision);
          return {
            state: "confirmed",
            retryAfterMs: this.#meta.queuedDiffs.length > 0 ? 0 : null,
          };
        }
        this.#meta.consecutiveFailures += 1;
        this.#meta.lastErrorKind = "transient";
        this.#meta.lastErrorMessage = outcome.message;
        // A full CAS conflict must wait for explicit resume, with the same ID,
        // payload and precondition even if the document has advanced.
        if (activeOp.kind === "full")
          return {
            state: "retry",
            retryAfterMs: null,
            rejected: true,
            exhausted: true,
          };
        return {
          state: "retry",
          retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
          rejected: true,
          ...(outcome.exhausted ? { exhausted: true } : {}),
        };
      }
      if (outcome.kind === "ambiguous" || outcome.timeout) {
        this.#meta.inFlight = { ...activeOp, status: "ambiguous" };
        this.#meta.consecutiveFailures += 1;
        this.#meta.lastErrorKind = "transient";
        this.#meta.lastErrorMessage = "response-ambiguous";
        return {
          state: "retry",
          retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
          ...(outcome.exhausted ? { exhausted: true } : {}),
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
        ...(outcome.exhausted ? { exhausted: true } : {}),
      };
    } catch (error) {
      this.#meta.inFlight = { ...activeOp, status: "ambiguous" };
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

  #lookupFailed(error: unknown): OutboxStepResult {
    if (error instanceof OperationCheckError && error.halt) {
      return { state: "halted", retryAfterMs: null, reason: error.message };
    }
    this.#meta.consecutiveFailures += 1;
    this.#meta.lastErrorKind = "transient";
    return {
      state: "retry",
      retryAfterMs: computeBackoffMs(this.#meta.consecutiveFailures),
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

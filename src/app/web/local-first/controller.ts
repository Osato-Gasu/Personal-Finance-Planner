import type { PayrollPlan } from "../../../domain/payroll";
import type { AppState } from "../../../domain/state";
import {
  AtomicLocalStore,
  createIndexedDbBackend,
  MemoryLocalFirstBackend,
  type LocalFirstIdbBackend,
  type WriteFailureEvent,
} from "./idb-store";
import {
  computeDomainDiffs,
  mergeDocuments3Way,
  resolveConflictChoice,
} from "./merge-3way";
import {
  SingleFlightOutbox,
  type OutboxSendOutcome,
  type OutboxTransport,
} from "./outbox";
import {
  createBrowserChannelAdapter,
  createBrowserLockAdapter,
  TabCoordinator,
  type ChannelAdapter,
  type LockAdapter,
} from "./tab-coordinator";
import {
  createEmptyDocument,
  createEmptySyncMeta,
  SYNC_DEBOUNCE_MS,
  type ConflictChoice,
  type ConflictItem,
  type EditKind,
  type LocalFirstDocument,
  type LocalFirstSnapshot,
  type OutboxOperation,
  type SyncMeta,
} from "./types";

/**
 * Pure projection from AppState -> LocalFirstDocument respecting the
 * Actuals / Assumptions / UI boundary:
 * - Actuals: payroll plans, budget items, confirmed month-ends
 * - Assumptions: take-home params, NISA/repayment/savings simulation settings
 * - UI: non-financial display preferences (LWW allowed)
 */
export function appStateToLocalFirstDocument(
  state: AppState,
): LocalFirstDocument {
  const payroll: Record<string, unknown> = {};
  for (const plan of state.payrollPlans) {
    payroll[plan.id] = structuredClone(plan);
  }
  const takeHomeParams: Record<string, unknown> = {};
  for (const plan of state.takeHomePlans) {
    takeHomeParams[plan.id] = structuredClone(plan);
  }
  const budgetItems = state.budget.items.map((item) => ({
    ...structuredClone(item),
    id: item.id,
  }));
  const monthEnds = (state.monthEnds ?? []).map((entry) => ({
    ...structuredClone(entry),
    id: `${entry.memberId}:${entry.month}`,
  }));
  const nisaSim: Record<string, unknown> = {
    nisaPlans: structuredClone(state.cashflow?.nisaPlans ?? []),
    ...(state.cashflow?.nisaLink
      ? { nisaLink: structuredClone(state.cashflow.nisaLink) }
      : {}),
  };
  const repaymentSim: Record<string, unknown> = {
    repaymentPlans: structuredClone(state.cashflow?.repaymentPlans ?? []),
    ...(state.cashflow?.link
      ? { link: structuredClone(state.cashflow.link) }
      : {}),
  };
  const savingsSim: Record<string, unknown> = {
    scenarios: structuredClone(state.savingsScenarios ?? []),
  };
  return {
    actuals: {
      payroll,
      budgetItems,
      accounts: [],
      monthEnds,
    },
    assumptions: {
      takeHomeParams,
      nisaSim,
      repaymentSim,
      savingsSim,
    },
    ui: {},
  };
}

/**
 * Applies a payroll plan update onto an AppState without mutating the input.
 * Downstream views (take-home, budget, summaries, simulators) always derive
 * fresh results from this current state.
 */
export function applyPayrollPlanToState(
  state: AppState,
  plan: PayrollPlan,
): AppState {
  const exists = state.payrollPlans.some((p) => p.id === plan.id);
  const payrollPlans = exists
    ? state.payrollPlans.map((p) => (p.id === plan.id ? plan : p))
    : [...state.payrollPlans, plan];
  return { ...state, payrollPlans };
}

export interface ConflictReport {
  conflicts: ConflictItem[];
  serverRevision: number;
  remoteDocument: LocalFirstDocument;
}

export interface LocalFirstEscalation {
  reason: "idb-write-failure" | "permanent-error" | "stalled-unsynced";
  detail: string;
  at: string;
}

export interface LocalFirstControllerOptions {
  backend?: LocalFirstIdbBackend;
  transport?: OutboxTransport;
  channel?: ChannelAdapter;
  locks?: LockAdapter;
  now?: () => string;
  createId?: () => string;
  onEscalation?: (event: LocalFirstEscalation) => void;
  onConflicts?: (report: ConflictReport) => void;
}

/**
 * Default HTTP transport targeting Phase 2 Worker endpoints:
 * - POST /api/diff
 * - GET /api/ops/<operationId>
 */
export function createHttpDiffTransport(
  fetchImpl: typeof fetch = fetch,
): OutboxTransport {
  return {
    async send(op: OutboxOperation): Promise<OutboxSendOutcome> {
      try {
        const res = await fetchImpl("/api/diff", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "If-Match": `"${String(op.baseRevision)}"`,
          },
          body: JSON.stringify({
            operationId: op.operationId,
            baseRevision: op.baseRevision,
            diffs: op.diffs,
          }),
          credentials: "same-origin",
        });
        if (res.ok) {
          const data = (await res.json()) as { newRevision?: number };
          if (typeof data.newRevision === "number") {
            return { kind: "confirmed", newRevision: data.newRevision };
          }
          return { kind: "ambiguous" };
        }
        return {
          kind: "failed",
          status: res.status,
          message: `HTTP ${String(res.status)}`,
        };
      } catch (error) {
        if (error instanceof TypeError) {
          return { kind: "ambiguous" };
        }
        return {
          kind: "failed",
          offline: true,
          message: error instanceof Error ? error.message : "network-error",
        };
      }
    },

    async checkOperation(operationId: string) {
      const res = await fetchImpl(`/api/ops/${operationId}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
      const data = (await res.json()) as
        { found: true; newRevision: number } | { found: false };
      return data;
    },
  };
}

function createNoopChannel(): ChannelAdapter {
  return {
    postMessage() {
      // No-op when BroadcastChannel is unavailable.
    },
    subscribe() {
      return () => {};
    },
    close() {
      // No-op.
    },
  };
}

function createPassthroughLocks(): LockAdapter {
  return {
    async tryExclusive<T>(_name: string, task: () => Promise<T>) {
      return { acquired: true as const, value: await task() };
    },
  };
}

const STALLED_UNSYNCED_MS = 3 * 60 * 1000;

/**
 * Phase 3 Local-First controller:
 * - Synchronous in-memory current AppState backed by atomic IndexedDB snapshot
 *   (`localState`, `committedBase`, `syncMeta` in 1 transaction).
 * - Immediate cross-screen propagation with zero save buttons or unsaved badges.
 * - Background Single-Flight Outbox sync via Phase 2 `/api/diff` & `/api/ops/<id>`.
 * - 3-way merge on server revision drift (auto-merge non-overlapping, escalate true conflicts).
 * - Multi-tab sync via BroadcastChannel + Web Locks API.
 */
export class LocalFirstController {
  readonly #store: AtomicLocalStore;
  readonly #transport: OutboxTransport;
  readonly #tabs: TabCoordinator;
  readonly #now: () => string;
  readonly #createId: () => string;
  readonly #onEscalation: ((event: LocalFirstEscalation) => void) | undefined;
  readonly #onConflicts: ((report: ConflictReport) => void) | undefined;
  readonly #listeners = new Set<() => void>();

  #currentState: AppState | null = null;
  #localDoc: LocalFirstDocument = createEmptyDocument();
  #committedBase: LocalFirstDocument = createEmptyDocument();
  #outbox: SingleFlightOutbox;
  #localTimer: number | undefined;
  #serverTimer: number | undefined;
  #retryTimer: number | undefined;
  #pendingConflicts: ConflictReport | null = null;

  constructor(options: LocalFirstControllerOptions = {}) {
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#createId = options.createId ?? (() => crypto.randomUUID());
    this.#onEscalation = options.onEscalation;
    this.#onConflicts = options.onConflicts;

    const backend =
      options.backend ??
      (typeof indexedDB !== "undefined"
        ? createIndexedDbBackend(indexedDB)
        : new MemoryLocalFirstBackend());

    this.#store = new AtomicLocalStore({
      backend,
      now: this.#now,
      onWriteFailure: (event: WriteFailureEvent) => {
        this.#onEscalation?.({
          reason: "idb-write-failure",
          detail:
            event.error instanceof Error
              ? event.error.message
              : "IndexedDB write failed",
          at: event.at,
        });
      },
    });

    this.#transport = options.transport ?? createHttpDiffTransport();

    const channel =
      options.channel ??
      (typeof BroadcastChannel !== "undefined"
        ? createBrowserChannelAdapter()
        : createNoopChannel());
    const locks =
      options.locks ??
      (typeof navigator !== "undefined" && "locks" in navigator
        ? createBrowserLockAdapter(navigator.locks)
        : createPassthroughLocks());

    this.#tabs = new TabCoordinator({
      tabId: this.#createId(),
      channel,
      locks,
      now: this.#now,
    });

    this.#outbox = new SingleFlightOutbox({
      initialMeta: createEmptySyncMeta(0),
      transport: this.#transport,
      now: this.#now,
      createId: this.#createId,
    });

    this.#tabs.onRemoteTabUpdate(() => {
      void this.reloadFromLocalStore();
    });
  }

  currentState(): AppState | null {
    return this.#currentState;
  }

  snapshot(): LocalFirstSnapshot {
    return {
      localState: structuredClone(this.#localDoc),
      committedBase: structuredClone(this.#committedBase),
      syncMeta: this.#outbox.meta(),
    };
  }

  pendingConflicts(): ConflictReport | null {
    return this.#pendingConflicts;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Loads the last persisted local snapshot from IndexedDB immediately on startup.
   */
  async hydrateFromLocal(): Promise<LocalFirstSnapshot | null> {
    const saved = await this.#store.load();
    if (!saved) return null;
    this.#localDoc = saved.localState;
    this.#committedBase = saved.committedBase;
    this.#outbox = new SingleFlightOutbox({
      initialMeta: saved.syncMeta,
      transport: this.#transport,
      now: this.#now,
      createId: this.#createId,
    });
    return saved;
  }

  async reloadFromLocalStore(): Promise<void> {
    await this.hydrateFromLocal();
    this.#emit();
  }

  /**
   * Seeds the controller from a server-fetched AppState when no newer local
   * unsynced edits exist, or runs a 3-way merge when local diffs are pending.
   */
  async reconcileServerState(
    serverRevision: number,
    serverState: AppState,
  ): Promise<ConflictReport | null> {
    const remoteDoc = appStateToLocalFirstDocument(serverState);
    const meta = this.#outbox.meta();
    const hasLocalPending =
      meta.inFlight !== null || meta.queuedDiffs.length > 0;

    if (!this.#currentState && !hasLocalPending) {
      this.#currentState = serverState;
      this.#localDoc = remoteDoc;
      this.#committedBase = remoteDoc;
      this.#outbox = new SingleFlightOutbox({
        initialMeta: { ...meta, serverRevision },
        transport: this.#transport,
        now: this.#now,
        createId: this.#createId,
      });
      await this.#persistAtomic();
      this.#emit();
      return null;
    }

    if (!hasLocalPending) {
      this.#currentState = serverState;
      this.#localDoc = remoteDoc;
      this.#committedBase = remoteDoc;
      this.#outbox = new SingleFlightOutbox({
        initialMeta: { ...meta, serverRevision },
        transport: this.#transport,
        now: this.#now,
        createId: this.#createId,
      });
      await this.#persistAtomic();
      this.#emit();
      return null;
    }

    // Local edits exist: perform 3-way merge against committedBase.
    const merge = mergeDocuments3Way(
      this.#committedBase,
      this.#localDoc,
      remoteDoc,
    );
    this.#committedBase = remoteDoc;
    this.#localDoc = merge.merged;
    const updatedDiffs = computeDomainDiffs(
      this.#committedBase,
      this.#localDoc,
    );
    const nextMeta: SyncMeta = {
      ...meta,
      serverRevision,
      queuedDiffs: updatedDiffs,
    };
    this.#outbox = new SingleFlightOutbox({
      initialMeta: nextMeta,
      transport: this.#transport,
      now: this.#now,
      createId: this.#createId,
    });
    await this.#persistAtomic();

    if (merge.conflicts.length > 0) {
      const report: ConflictReport = {
        conflicts: merge.conflicts,
        serverRevision,
        remoteDocument: remoteDoc,
      };
      this.#pendingConflicts = report;
      this.#onConflicts?.(report);
      this.#emit();
      return report;
    }

    this.#pendingConflicts = null;
    this.#emit();
    return null;
  }

  /**
   * Resolves an explicit 2-choice conflict ("local" | "remote") and queues
   * the resulting diff for sync.
   */
  async resolveConflict(
    conflict: ConflictItem,
    choice: ConflictChoice,
  ): Promise<void> {
    this.#localDoc = resolveConflictChoice(this.#localDoc, conflict, choice);
    if (this.#pendingConflicts) {
      const remaining = this.#pendingConflicts.conflicts.filter(
        (c) => c.path !== conflict.path,
      );
      this.#pendingConflicts =
        remaining.length > 0
          ? { ...this.#pendingConflicts, conflicts: remaining }
          : null;
    }
    const diffs = computeDomainDiffs(this.#committedBase, this.#localDoc);
    this.#outbox.enqueue(diffs);
    await this.#persistAtomic();
    this.#tabs.broadcastUpdate();
    this.#emit();
    this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
  }

  /**
   * Applies a validated AppState edit immediately to the displayed state,
   * schedules atomic IndexedDB persistence (<=100ms), and enqueues domain
   * diffs for background Single-Flight Outbox sync.
   */
  applyStateEdit(nextState: AppState, kind: EditKind = "text-or-number"): void {
    const nextDoc = appStateToLocalFirstDocument(nextState);
    const diffs = computeDomainDiffs(this.#localDoc, nextDoc);
    this.#currentState = nextState;
    this.#localDoc = nextDoc;
    this.#emit();

    if (diffs.length === 0) return;

    this.#outbox.enqueue(diffs);
    this.#scheduleLocalPersist();

    const delay =
      kind === "blur-or-leave"
        ? SYNC_DEBOUNCE_MS.blurOrLeaveServer
        : kind === "discrete-list"
          ? SYNC_DEBOUNCE_MS.discreteListServer
          : SYNC_DEBOUNCE_MS.textOrNumberServer;
    this.#scheduleServerFlush(delay);
  }

  /**
   * Convenience helper for live payroll edits.
   */
  applyPayrollEdit(plan: PayrollPlan, kind: EditKind = "text-or-number"): void {
    if (!this.#currentState) return;
    const next = applyPayrollPlanToState(this.#currentState, plan);
    this.applyStateEdit(next, kind);
  }

  /**
   * Immediately flushes pending local persistence and triggers a Single-Flight
   * Outbox send (called on blur, route change, tab hidden, or online recovery).
   */
  async flushNow(): Promise<void> {
    this.#clearTimers();
    await this.#persistAtomic();
    this.#tabs.broadcastUpdate();
    await this.#runOutboxStep();
  }

  dispose(): void {
    this.#clearTimers();
    this.#tabs.close();
    this.#listeners.clear();
  }

  async #persistAtomic(): Promise<void> {
    const ok = await this.#store.commitAtomic(this.snapshot());
    if (ok) this.#tabs.broadcastUpdate();
  }

  #scheduleLocalPersist(): void {
    if (this.#localTimer !== undefined) {
      globalThis.clearTimeout(this.#localTimer);
    }
    this.#localTimer = globalThis.setTimeout(() => {
      this.#localTimer = undefined;
      void this.#persistAtomic();
    }, SYNC_DEBOUNCE_MS.localPersist) as unknown as number;
  }

  #scheduleServerFlush(delayMs: number): void {
    if (this.#serverTimer !== undefined) {
      globalThis.clearTimeout(this.#serverTimer);
    }
    this.#serverTimer = globalThis.setTimeout(() => {
      this.#serverTimer = undefined;
      void this.#runOutboxStep();
    }, delayMs) as unknown as number;
  }

  async #runOutboxStep(): Promise<void> {
    const lockResult = await this.#tabs.runAsSender(async () => {
      const result = await this.#outbox.step();
      if (result.state === "confirmed") {
        // Advance committedBase to match the confirmed server revision
        // only when no newer local diffs remain queued.
        const meta = this.#outbox.meta();
        if (meta.queuedDiffs.length === 0 && !meta.inFlight) {
          this.#committedBase = structuredClone(this.#localDoc);
        }
      }
      await this.#persistAtomic();
      return result;
    });

    if (!lockResult.acquired) return;

    const { state, retryAfterMs } = lockResult.value;
    const meta = this.#outbox.meta();

    if (state === "stopped") {
      this.#onEscalation?.({
        reason: "permanent-error",
        detail: meta.lastErrorMessage ?? "Permanent sync failure",
        at: this.#now(),
      });
      return;
    }

    if (state === "retry") {
      const isOnline =
        typeof navigator === "undefined" ? true : navigator.onLine;
      if (isOnline && meta.unsyncedSince && meta.consecutiveFailures >= 3) {
        const elapsed =
          Date.parse(this.#now()) - Date.parse(meta.unsyncedSince);
        if (elapsed >= STALLED_UNSYNCED_MS) {
          this.#onEscalation?.({
            reason: "stalled-unsynced",
            detail: `Unsynced for ${String(Math.round(elapsed / 1000))}s (${String(meta.consecutiveFailures)} failures)`,
            at: this.#now(),
          });
        }
      }
      if (retryAfterMs !== null) {
        if (this.#retryTimer !== undefined) {
          globalThis.clearTimeout(this.#retryTimer);
        }
        this.#retryTimer = globalThis.setTimeout(() => {
          this.#retryTimer = undefined;
          void this.#runOutboxStep();
        }, retryAfterMs) as unknown as number;
      }
      return;
    }

    if (state === "confirmed" && retryAfterMs === 0) {
      this.#scheduleServerFlush(0);
    }
  }

  #clearTimers(): void {
    if (this.#localTimer !== undefined) {
      globalThis.clearTimeout(this.#localTimer);
      this.#localTimer = undefined;
    }
    if (this.#serverTimer !== undefined) {
      globalThis.clearTimeout(this.#serverTimer);
      this.#serverTimer = undefined;
    }
    if (this.#retryTimer !== undefined) {
      globalThis.clearTimeout(this.#retryTimer);
      this.#retryTimer = undefined;
    }
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}

import type { PayrollPlan } from "../../../domain/payroll";
import type { SyncOperation } from "../../../sync/state";
import type { AppState } from "../../../domain/state";
import { appStateToLocalFirstDocument } from "../../../sync/local-first-projection";
import {
  applyDomainDiffs,
  applyDomainDiffsToAppState,
} from "../../../sync/diff-api";
export { appStateToLocalFirstDocument };
import {
  AtomicLocalStore,
  createIndexedDbBackend,
  MemoryLocalFirstBackend,
  type ClearMode,
  type LocalFirstIdbBackend,
  type WriteFailureEvent,
  type WriteGuard,
} from "./idb-store";
import { classifySyncFailure } from "./error-classifier";
import {
  changedPendingPaths,
  groupPendingEdits,
  pendingMainKey,
  sameMain,
  type FrozenSeries,
  type PendingEdit,
  type PendingAppend,
  type PendingSeries,
  type RejectedOperation,
} from "./pending-edits";
import {
  computeDomainDiffs,
  mergeDocuments3Way,
  resolveConflictChoice,
} from "./merge-3way";
import {
  OperationCheckError,
  SingleFlightOutbox,
  type OperationCheckResult,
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
  createEmptyGate,
  createEmptySyncMeta,
  SYNC_DEBOUNCE_MS,
  type ConflictChoice,
  type ConflictItem,
  type EditKind,
  type LocalFirstDocument,
  type LocalFirstSnapshot,
  type DomainDiff,
  type MergeResult,
  type OperationGate,
  type SendRight,
  type OutboxOperation,
  type SyncMeta,
} from "./types";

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

export const LOCAL_FIRST_PURGE_PENDING_KEY = "pfp:local-first:purge-pending:v1";
export const LOCAL_FIRST_SESSION_TOKEN_KEY = "pfp:local-first:session-token:v1";

export interface LocalFirstControllerOptions {
  backend?: LocalFirstIdbBackend;
  transport?: OutboxTransport;
  fetchImpl?: typeof fetch;
  channel?: ChannelAdapter;
  locks?: LockAdapter;
  now?: () => string;
  createId?: () => string;
  purgeStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  onEscalation?: (event: LocalFirstEscalation) => void;
  onConflicts?: (report: ConflictReport) => void;
  onAuthRevoked?: () => void;
}

function isAuthRevokedResponse(res: Response): boolean {
  if (res.status === 401 || res.status === 403 || res.type === "opaqueredirect")
    return true;
  // An error page of an overloaded or failing origin, or of something that
  // refuses the content on the way, says nothing about auth.
  if (
    res.status === 422 ||
    res.status === 429 ||
    (res.status >= 500 && res.status <= 599)
  )
    return false;
  return Boolean(res.headers.get("Content-Type")?.includes("text/html"));
}

/** Only a response about this very operation tells what became of it. */
function parseOperationCheck(
  data: unknown,
  operationId: string,
): { found: true; newRevision: number } | { found: false } {
  if (data && typeof data === "object") {
    const body = data as Record<string, unknown>;
    if (body.operationId === operationId) {
      if (body.found === false) return { found: false };
      const { newRevision } = body;
      if (
        body.found === true &&
        typeof newRevision === "number" &&
        Number.isSafeInteger(newRevision) &&
        newRevision >= 1
      )
        return { found: true, newRevision };
    }
  }
  throw new OperationCheckError("invalid-operation-check-response", false);
}

/** What a resume was pressed on, or what is stored now. */
interface OperationKey {
  sessionToken: string | null;
  saveGeneration: number;
  operationId: string | null;
  ticket: number;
}

/** A resume is accepted only when all four still are the latest. */
function isSameKey(pressed: OperationKey, latest: OperationKey): boolean {
  return (
    pressed.sessionToken === latest.sessionToken &&
    pressed.saveGeneration === latest.saveGeneration &&
    pressed.operationId === latest.operationId &&
    pressed.ticket === latest.ticket
  );
}

/** What an answer or a send candidate belongs to. */
interface AnswerKey {
  /** Versions of others that this tab had come across. */
  foreign: number;
  /** Stop/resume ticket of the operation. */
  ticket: number;
  /** Only for a held copy, which this tab has not adopted. */
  saveGeneration?: number;
}

/** One POST attempt: its right is reserved first, and used when it leaves. */
interface SendAttempt {
  id: string;
  stage: "reserve" | "use";
  /** The server did not know the operation when this attempt began. */
  missed: boolean;
  /** Set when another attempt holds the only right; a lookup may free it. */
  spent?: "for-good" | "until-lookup";
  /** The right to restore when nothing is sent after all. */
  previous?: SendRight | undefined;
}

/**
 * A closing page sees its open request fail like a lost connection. Such an end
 * is stored only once the tab has outlived it by this much.
 */
const SETTLE_LOST_MS = 1000;

/**
 * The Worker names the operation it refuses. Any other 422, such as one of a
 * proxy in between, does not tell what became of the operation.
 */
async function isFormalRefusal(
  res: Response,
  operationId: string,
): Promise<boolean> {
  try {
    const body = (await res.json()) as {
      error?: unknown;
      operationId?: unknown;
    } | null;
    return typeof body?.error === "string" && body.operationId === operationId;
  } catch {
    return false;
  }
}

/**
 * Default HTTP transport targeting Phase 2 Worker endpoints:
 * - POST /api/diff
 * - GET /api/ops/<operationId>
 */
export function createHttpDiffTransport(
  fetchImpl: typeof fetch = fetch,
  onAuthRevoked?: () => void,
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
          redirect: "manual",
        });
        if (isAuthRevokedResponse(res)) {
          onAuthRevoked?.();
          return {
            kind: "failed",
            status: res.status || 403,
            message: "認証を確認できないため副本を消去しました。",
          };
        }
        if (res.ok) {
          const data = (await res.json()) as { newRevision?: number };
          if (typeof data.newRevision === "number") {
            return { kind: "confirmed", newRevision: data.newRevision };
          }
          return { kind: "ambiguous" };
        }
        if (res.status === 422 && !(await isFormalRefusal(res, op.operationId)))
          return { kind: "ambiguous", unresolved: true };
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
        redirect: "manual",
      });
      if (isAuthRevokedResponse(res)) {
        onAuthRevoked?.();
        throw new Error("HTTP 403");
      }
      if (!res.ok) {
        throw new OperationCheckError(
          `HTTP ${String(res.status)}`,
          !classifySyncFailure({ status: res.status }).retryable,
        );
      }
      return parseOperationCheck(await res.json(), operationId);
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

const UNSTORED_RETRY_MS = 5000;
const STALLED_UNSYNCED_MS = 3 * 60 * 1000;

function readDocValueAtPath(doc: LocalFirstDocument, path: string): unknown {
  const bracketMatch = /^([^.]+)\.([^[]+)\[([^\]]+)\](?:\.(.+))?$/.exec(path);
  if (bracketMatch) {
    const [, layerKey, listKey, rowId, fieldKey] = bracketMatch;
    if (
      (layerKey === "actuals" || layerKey === "assumptions") &&
      listKey &&
      rowId
    ) {
      const container = doc[layerKey] as unknown as Record<
        string,
        Array<{ id: string } & Record<string, unknown>>
      >;
      const row = container[listKey]?.find((item) => item.id === rowId);
      return fieldKey ? row?.[fieldKey] : row;
    }
    return undefined;
  }
  const parts = path.split(".");
  if (parts.length >= 4) {
    const [layerKey, sectionKey, recordKey, ...nestedKeys] = parts;
    if (
      (layerKey === "actuals" || layerKey === "assumptions") &&
      sectionKey &&
      recordKey &&
      nestedKeys.length > 0
    ) {
      const section = (
        doc[layerKey] as unknown as Record<string, Record<string, unknown>>
      )[sectionKey];
      let cur: unknown = section?.[recordKey];
      for (const seg of nestedKeys) {
        if (cur && typeof cur === "object" && !Array.isArray(cur)) {
          cur = (cur as Record<string, unknown>)[seg];
        } else {
          return undefined;
        }
      }
      return cur;
    }
    return undefined;
  }
  if (parts.length === 3) {
    const [layerKey, sectionKey, fieldKey] = parts;
    if (
      (layerKey === "actuals" || layerKey === "assumptions") &&
      sectionKey &&
      fieldKey
    ) {
      const section = (
        doc[layerKey] as unknown as Record<string, Record<string, unknown>>
      )[sectionKey];
      return section?.[fieldKey];
    }
  }
  return undefined;
}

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
  readonly #customTransport: OutboxTransport | undefined;
  readonly #fetchImpl: typeof fetch;
  readonly #tabs: TabCoordinator;
  readonly #now: () => string;
  readonly #createId: () => string;
  readonly #onEscalation: ((event: LocalFirstEscalation) => void) | undefined;
  readonly #onConflicts: ((report: ConflictReport) => void) | undefined;
  readonly #onAuthRevoked: (() => void) | undefined;
  readonly #purgeStorage:
    Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined;
  readonly #listeners = new Set<() => void>();
  #authRevoked = false;
  #revokeEpoch = 0;
  #revokePromise: Promise<boolean> | null = null;
  #idbQueue: Promise<unknown> = Promise.resolve();
  #activeSessionToken: string | null = null;
  #localStoreUnverified = false;
  #observedForeignGeneration = false;

  #currentState: AppState | null = null;
  #committedServerState: AppState | null = null;
  #localDoc: LocalFirstDocument = createEmptyDocument();
  #committedBase: LocalFirstDocument = createEmptyDocument();
  #lastPersistedLocalDoc: LocalFirstDocument | null = null;
  #outbox: SingleFlightOutbox;
  #localTimer: number | undefined;
  #serverTimer: number | undefined;
  #retryTimer: number | undefined;
  #pendingConflicts: ConflictReport | null = null;
  /** The generation each listed conflict was shown in (see resolveConflict). */
  readonly #conflictGenerations = new WeakMap<ConflictItem, string>();
  #hydratePromise: Promise<LocalFirstSnapshot | null> | null = null;
  #localEditGen = 0;
  #persistedEditGen = 0;
  #ownConfirmedRevision = 0;
  #fullStateRevision = 0;
  #sendOutlivedOutbox = false;
  #resendAfterRefresh = false;
  #baseChanges = 0;
  /** Set while a stored operation of an outdated copy waits for its fate. */
  #heldCopy: {
    operationId: string;
    /** Save generation of the held copy, which this tab has not adopted. */
    saveGeneration: number;
    halted: boolean;
  } | null = null;
  /** The gate record as last seen; decisions always read it again. */
  #gate: OperationGate = createEmptyGate();
  /** Save generation that this tab's document reflects. */
  #knownGeneration = 0;
  /** Counts versions stored by others that this tab has come across. */
  #foreignAdvances = 0;
  #heldSnapshot: LocalFirstSnapshot | null = null;
  #lastStoredMain: LocalFirstSnapshot | null = null;
  #pendingSeries: FrozenSeries | null = null;
  #unwritten: PendingAppend["edits"] = [];
  #pendingEdits: Omit<PendingEdit, "seq">[] = [];
  #pendingBlocked = false;
  /** Another tab stored edits behind the open operation: this one waits. */
  #peerPending = false;
  /** The last operation whose POST was refused as already rejected. */
  #refusedRejectedId: string | null = null;
  /** This tab's last attempt that ended without an answer. */
  #lostAttemptId: string | null = null;
  #pendingWriteFailed = false;
  #pendingResendStopped = false;
  #normalSendingId: string | null = null;
  #inheritedPendingSend: FrozenSeries | null = null;
  #pendingBusy = false;
  #abortPendingCommit: (() => void) | undefined;
  #pendingSupported = false;
  #unresolvedOperationId: string | null = null;

  canContinueDuringLookup(): boolean {
    return (
      this.#pendingSupported &&
      this.#heldSnapshot !== null &&
      this.#hasActiveSessionOwnership()
    );
  }

  pendingEditStatus():
    "none" | "writing" | "stored" | "failed" | "review" | "stopped" {
    if (this.#pendingWriteFailed) return "failed";
    if (this.#pendingBlocked || this.#peerPending) return "review";
    if (this.#unwritten.length) return "writing";
    if (this.#pendingResendStopped) return "stopped";
    return this.#pendingEdits.length ? "stored" : "none";
  }

  constructor(options: LocalFirstControllerOptions = {}) {
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#createId = options.createId ?? (() => crypto.randomUUID());
    this.#onEscalation = options.onEscalation;
    this.#onConflicts = options.onConflicts;
    this.#onAuthRevoked = options.onAuthRevoked;
    this.#purgeStorage =
      options.purgeStorage ??
      (typeof localStorage !== "undefined" ? localStorage : undefined);
    const initialToken = this.#readSessionToken();
    if (initialToken.ok && initialToken.token) {
      this.#activeSessionToken = initialToken.token;
    }

    const backend: LocalFirstIdbBackend =
      options.backend ??
      (typeof indexedDB !== "undefined"
        ? createIndexedDbBackend(indexedDB)
        : new MemoryLocalFirstBackend());

    this.#pendingSupported =
      !!backend.readPending &&
      !!backend.appendPending &&
      !!backend.updatePendingResend;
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

    this.#customTransport = options.transport;
    this.#fetchImpl = options.fetchImpl ?? fetch;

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

    this.#outbox = this.#createOutbox(createEmptySyncMeta(0));

    this.#tabs.onRemoteTabUpdate(() => {
      void this.reloadFromLocalStore();
    });
  }

  #createOutbox(meta: SyncMeta): SingleFlightOutbox {
    return new SingleFlightOutbox({
      initialMeta: meta,
      now: this.#now,
      createId: this.#createId,
    });
  }

  /** An operation read from storage has an unknown fate: look it up first. */
  #createStoredOutbox(meta: SyncMeta): SingleFlightOutbox {
    const outbox = this.#createOutbox(meta);
    outbox.checkFirst();
    return outbox;
  }

  /** Takes over the gate of a version that this tab now reflects. */
  #adoptGate(gate: OperationGate | undefined): void {
    this.#gate = gate ?? createEmptyGate();
    if (this.#gate.saveGeneration !== this.#knownGeneration)
      this.#foreignAdvances += 1;
    this.#knownGeneration = this.#gate.saveGeneration;
  }

  #ticketOf(operationId: string): number {
    return this.#gate.operations[operationId]?.ticket ?? 0;
  }

  #isHalted(operationId: string | undefined): boolean {
    return (
      operationId !== undefined &&
      this.#gate.operations[operationId]?.state === "halted"
    );
  }

  /** Halted or resumed: its id, content and base stay until a formal answer. */
  #keepsBase({ inFlight }: SyncMeta): boolean {
    if (!inFlight) return false;
    const state = this.#gate.operations[inFlight.operationId]?.state;
    return state === "halted" || state === "resumed";
  }

  /** The result of an operation cannot be looked up until resumed. */
  isOperationCheckHalted(): boolean {
    return (
      this.#heldCopy?.halted === true ||
      this.#isHalted(this.#outbox.meta().inFlight?.operationId)
    );
  }

  /**
   * While halted or waiting for the resend, the server copy at `serverRevision`
   * and the local document do not belong together: saving from either one
   * could undo the other.
   */
  isHaltedBehind(serverRevision: number): boolean {
    if (this.#heldCopy?.halted) return true;
    const meta = this.#outbox.meta();
    return this.#keepsBase(meta) && meta.serverRevision !== serverRevision;
  }

  /** The session of the stored copy, if it still is the current one. */
  #storedSession(saved: LocalFirstSnapshot): string | null {
    const token = saved.syncMeta.sessionToken ?? null;
    if (!this.#purgeStorage) return token;
    const current = this.#readSessionToken();
    return current.ok && current.token === token ? token : null;
  }

  async #readGate(): Promise<void> {
    let latest: OperationGate | undefined;
    await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((_saved, gate) => {
        latest = gate;
        return false;
      }),
    );
    if (latest) this.#gate = latest;
  }

  /** Whether `key` still describes the stored operation, in that transaction. */
  #isLatest(
    saved: LocalFirstSnapshot | null,
    gate: OperationGate,
    operationId: string,
    key: AnswerKey,
  ): boolean {
    return (
      key.foreign === this.#foreignAdvances &&
      saved?.syncMeta.inFlight?.operationId === operationId &&
      (!this.#purgeStorage ||
        this.#storedSession(saved) === this.#activeSessionToken) &&
      gate.saveGeneration === (key.saveGeneration ?? this.#knownGeneration) &&
      (gate.operations[operationId]?.ticket ?? 0) === key.ticket
    );
  }

  /**
   * Reflection gate: whether the answer about `operationId` still belongs to the
   * latest stored version. `mark` records a stop or a rejection with it, in the
   * same transaction.
   *
   * "replaced": the stored copy moved on and no longer carries the operation.
   * A tab writes only on top of the version it has read, so a copy that dropped
   * the operation after settling it is not behind a confirmation of it.
   */
  async #reflect(
    operationId: string,
    key: AnswerKey,
    mark?: "halted" | "rejected",
  ): Promise<"latest" | "moved" | "replaced"> {
    const epoch = this.#revokeEpoch;
    const seen: { gate?: OperationGate } = {};
    let replaced = false as boolean;
    const current = await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((saved, gate) => {
        replaced = Boolean(
          saved &&
          saved.syncMeta.inFlight?.operationId !== operationId &&
          (!this.#purgeStorage ||
            this.#storedSession(saved) === this.#activeSessionToken),
        );
        if (
          this.#revokeEpoch !== epoch ||
          !this.#isLatest(saved, gate, operationId, key)
        )
          return false;
        seen.gate = gate;
        const state = gate.operations[operationId]?.state;
        // A rejection matters only for an operation that was held back.
        if (!mark || (mark === "rejected" && state !== "resumed")) return true;
        const ticket = gate.ticket + 1;
        seen.gate = {
          ...gate,
          ticket,
          operations: {
            ...gate.operations,
            [operationId]: { ticket, state: mark },
          },
        };
        return seen.gate;
      }),
    );
    if (current && seen.gate) this.#gate = seen.gate;
    return current ? "latest" : replaced ? "replaced" : "moved";
  }

  /**
   * Dispatch gate: starts every lookup and POST inside the transaction
   * that serializes every writer. No newer version or stop can be stored
   * between the check and the start.
   * The answer is awaited outside of it. `null`: refused, nothing was started.
   */
  async #startIfLatest<T>(
    operationId: string,
    key: AnswerKey,
    kind: "post" | "lookup" | "reconcile",
    start: () => Promise<T>,
    resend: FrozenSeries | null = null,
    attempt: SendAttempt | null = null,
  ): Promise<T | null> {
    const epoch = this.#revokeEpoch;
    let started: Promise<T> | undefined;
    let refusal = null as "peer-pending" | "rejected" | null;
    await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((saved, gate, pending, rights) => {
        if (
          this.#revokeEpoch !== epoch ||
          !this.#hasActiveSessionOwnership() ||
          // Read-only reconciliation needs the operation's fate to show
          // the conflict choices. Sending and recovery still wait for them.
          (kind !== "reconcile" && this.#pendingConflicts !== null) ||
          !this.#isLatest(saved, gate, operationId, key) ||
          gate.operations[operationId]?.state === "halted"
        )
          return false;
        if (kind === "post") {
          const isSameSession = (item: { sessionToken: string | null }) =>
            item.sessionToken === (saved?.syncMeta.sessionToken ?? null);
          // Also without an edit series, and whatever this tab remembers.
          if (
            pending.rejected.some(
              (item) => isSameSession(item) && item.operationId === operationId,
            )
          ) {
            refusal = "rejected";
            return false;
          }
          if (
            this.#pendingBlocked ||
            this.#peerPending ||
            this.#pendingSeries !== resend ||
            (resend && this.#unwritten.length > 0)
          )
            return false;
          // Stored by another tab, eligible there or not: only the series
          // itself may send the operation, and only while it is the only one.
          const series = pending.series.filter(isSameSession);
          if (series.some(({ id }) => id !== resend?.id)) {
            refusal = "peer-pending";
            return false;
          }
          if (
            resend &&
            (series[0]?.resendState !== "attempting" ||
              // Another tab may have added to it since the resend was reserved.
              series[0].edits.length !== this.#pendingEdits.length ||
              series[0].edits.some(
                ({ id }, index) => id !== this.#pendingEdits[index]?.id,
              ))
          )
            return false;
          const right = rights[operationId];
          if (attempt?.stage === "reserve") {
            // An unanswered first POST is taken over once, after a lookup.
            if (
              right &&
              right.state !== "answered" &&
              right.attemptId !== this.#lostAttemptId &&
              !(right.state === "sent" && attempt.missed)
            ) {
              attempt.spent =
                right.state === "sent" ? "until-lookup" : "for-good";
              return false;
            }
            attempt.previous = right;
            started = start();
            return {
              rights: {
                ...rights,
                [operationId]: {
                  attemptId: attempt.id,
                  state: right ? ("resent" as const) : ("sent" as const),
                },
              },
            };
          }
          if (right?.attemptId !== attempt?.id) return false;
        }
        started = start();
        // Awaited after the transaction; keep a rejection handled until then.
        started.catch(() => undefined);
        return true;
      }),
    );
    if (this.#revokeEpoch === epoch) {
      if (refusal === "peer-pending") this.#notePeerPending();
      if (refusal === "rejected") this.#refusedRejectedId = operationId;
    }
    return started ?? null;
  }

  /**
   * Gives the right of an attempt back once its end is known. Without this
   * record, because the tab was closed, it stays spent.
   */
  async #settleAttempt(
    operationId: string,
    attempt: SendAttempt,
    state: "answered" | "unresolved" | "unsent",
  ): Promise<void> {
    await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((_saved, _gate, _pending, rights) => {
        const right = rights[operationId];
        if (right?.attemptId !== attempt.id) return false;
        const next = { ...rights };
        if (state !== "unsent") next[operationId] = { ...right, state };
        else if (attempt.previous) next[operationId] = attempt.previous;
        else Reflect.deleteProperty(next, operationId);
        return { rights: next };
      }),
    );
  }

  /**
   * The stored version is frozen by edits of another tab. Nothing is sent or
   * overwritten from here; this tab's own later edits become a series of their
   * own, so that they are stored as well.
   */
  #notePeerPending(): void {
    const main = this.#lastStoredMain;
    const openId = main?.syncMeta.inFlight?.operationId ?? null;
    this.#peerPending = true;
    this.#sendOutlivedOutbox = true;
    if (!this.#pendingSeries && openId) {
      this.#unresolvedOperationId = openId;
      if (
        this.#localEditGen > this.#persistedEditGen &&
        main?.syncMeta.serverRevision === this.#outbox.meta().serverRevision
      ) {
        this.#freezeStoredOperation(openId);
        void this.retryPendingEdits();
      }
    }
    this.#emit();
  }

  /** Whether edits of another tab still freeze the stored version. */
  async #isPeerPending(): Promise<boolean> {
    if (!this.#peerPending) return false;
    const epoch = this.#revokeEpoch;
    try {
      const stored = await this.#enqueueIdbOp(async () =>
        this.#store.readPending(),
      );
      if (this.#revokeEpoch !== epoch) return true;
      this.#peerPending =
        stored?.series.some(
          ({ id, sessionToken }) =>
            sessionToken === this.#activeSessionToken &&
            id !== this.#pendingSeries?.id,
        ) ?? false;
    } catch {
      // Unknown: keep waiting.
    }
    return this.#peerPending;
  }

  /**
   * The one way a lookup that cannot recover stops an operation. False when the
   * answer is no longer about the latest version: then nothing is recorded.
   */
  async #haltLookups(
    operationId: string,
    key: AnswerKey,
    reason: string,
  ): Promise<boolean> {
    if ((await this.#reflect(operationId, key, "halted")) !== "latest")
      return false;
    this.#tabs.broadcastUpdate();
    this.#escalateHalt(reason);
    return true;
  }

  /**
   * The explicit resume of one halted operation: the next read or send looks
   * the same id up before anything else, and sends only that operation again.
   * Release gate: the pressed operation, save generation, session and stop
   * ticket must all still be the latest; otherwise this tab's view is dropped
   * and the shared record stays as it is.
   */
  async resumeOperationCheck(): Promise<void> {
    await this.hydrateFromLocal();
    if (this.#isAuthRevoked()) return;
    const held = this.#heldCopy?.halted ? this.#heldCopy : null;
    const own = this.#outbox.meta().inFlight?.operationId;
    const operationId =
      held?.operationId ?? (this.#isHalted(own) ? own : undefined);
    if (operationId === undefined) return;
    const pressed: OperationKey = {
      sessionToken: this.#activeSessionToken,
      saveGeneration: held?.saveGeneration ?? this.#knownGeneration,
      operationId,
      ticket: this.#ticketOf(operationId),
    };
    const epoch = this.#revokeEpoch;
    let latest: OperationGate | undefined;
    const released = await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((saved, gate) => {
        const entry = gate.operations[operationId];
        if (
          this.#revokeEpoch !== epoch ||
          !saved ||
          entry?.state !== "halted" ||
          !isSameKey(pressed, {
            sessionToken: this.#storedSession(saved),
            saveGeneration: gate.saveGeneration,
            operationId: saved.syncMeta.inFlight?.operationId ?? null,
            ticket: entry.ticket,
          })
        )
          return false;
        const ticket = gate.ticket + 1;
        latest = {
          ...gate,
          ticket,
          operations: {
            ...gate.operations,
            [operationId]: { ticket, state: "resumed" },
          },
        };
        return latest;
      }),
    );
    if (this.#revokeEpoch !== epoch) return;
    if (!released || !latest) {
      if (this.#heldCopy === held) this.#heldCopy = null;
      await this.reloadFromLocalStore();
      this.#emit();
      return;
    }
    this.#gate = latest;
    this.#tabs.broadcastUpdate();
    if (held) {
      // The next read looks the stored operation up and resends it.
      if (this.#heldCopy === held) this.#heldCopy = { ...held, halted: false };
      return;
    }
    this.#outbox.resume();
    if (this.#pendingSeries) {
      // The next read looks it up on behalf of the pending edits.
      this.#sendOutlivedOutbox = true;
      this.#emit();
      return;
    }
    await this.#runOutboxStep();
  }

  /**
   * While an outdated copy stays stored because its operation cannot be looked
   * up, add only this tab's later edits to it. Its base, operation and the other
   * tab's edits stay as they are.
   */
  async #persistHeldCopy(): Promise<boolean> {
    const held = this.#heldCopy;
    if (!held?.halted || this.#pendingSeries || this.#isAuthRevoked())
      return false;
    const revokeEpochAtStart = this.#revokeEpoch;
    const stored = await this.#enqueueIdbOp(async () => {
      const saved = await this.#store.load();
      const inFlight = saved?.syncMeta.inFlight;
      const carrier = this.#committedServerState ?? this.#currentState;
      const isAllowed = () =>
        this.#revokeEpoch === revokeEpochAtStart &&
        this.#heldCopy === held &&
        !this.#pendingSeries;
      // Replaced meanwhile: the next reload judges that copy.
      if (
        !saved ||
        !carrier ||
        !isAllowed() ||
        inFlight?.operationId !== held.operationId ||
        (this.#purgeStorage &&
          this.#storedSession(saved) !== this.#activeSessionToken)
      )
        return false;
      const genAtStart = this.#localEditGen;
      const localDoc = structuredClone(this.#localDoc);
      const persisted = this.#lastPersistedLocalDoc ?? this.#committedBase;
      // Nothing to add: writing would only make other tabs reload.
      if (computeDomainDiffs(persisted, localDoc).length === 0) return false;
      // Item by item, as the diffs replace whole records: this tab's edits go
      // onto the stored document without dropping the other tab's items.
      const { merged, conflicts } = mergeDocuments3Way(
        persisted,
        localDoc,
        saved.localState,
      );
      // Only a value the other tab itself changed is a question for the user;
      // the rest merely comes from its older version.
      const asked = conflicts
        .filter(
          ({ path }) =>
            JSON.stringify(readDocValueAtPath(saved.localState, path)) !==
            JSON.stringify(readDocValueAtPath(saved.committedBase, path)),
        )
        .map((conflict) => ({ ...conflict, source: "peer-tab" as const }));
      const guard: WriteGuard = {
        expected: saved.gate?.saveGeneration ?? 0,
      };
      const next: LocalFirstSnapshot = {
        localState: merged,
        committedBase: saved.committedBase,
        syncMeta: {
          ...saved.syncMeta,
          queuedDiffs: computeDomainDiffs(
            this.#advanceDocument(carrier, saved.committedBase, inFlight.diffs),
            merged,
          ),
          unsyncedSince: saved.syncMeta.unsyncedSince ?? this.#now(),
          pendingConflicts: this.#reevaluateConflicts([], merged, merged, [
            ...(saved.syncMeta.pendingConflicts ?? []),
            ...asked,
          ]),
        },
      };
      const ok = await this.#store.commitAtomic(next, isAllowed, guard);
      if (ok) {
        held.saveGeneration = guard.gate?.saveGeneration ?? 0;
        this.#heldSnapshot = { ...next, gate: guard.gate ?? createEmptyGate() };
        this.#persistedEditGen = Math.max(this.#persistedEditGen, genAtStart);
        this.#lastPersistedLocalDoc = localDoc;
      } else if (guard.pending) this.#notePeerPending();
      return ok;
    });
    if (stored) this.#tabs.broadcastUpdate();
    return stored;
  }

  #escalateHalt(detail: string): void {
    this.#onEscalation?.({
      reason: "permanent-error",
      detail,
      at: this.#now(),
    });
  }

  currentState(): AppState | null {
    return this.#currentState;
  }

  ownConfirmedRevision(): number {
    return this.#ownConfirmedRevision;
  }

  needsFullStateReload(): boolean {
    return this.#outbox.meta().serverRevision > this.#fullStateRevision;
  }

  /** Take before reading the server; pass to reconcileServerState(). */
  readMark(): number {
    return this.#baseChanges;
  }

  /**
   * A send finished after reconcileServerState() had already replaced its
   * outbox (screen change while sending). The rebuilt queue cannot tell whether
   * its edits were committed, so the caller must re-read the canonical state.
   */
  needsCanonicalRefresh(): boolean {
    // Re-reading cannot settle a halted lookup: it must not be repeated.
    return this.#sendOutlivedOutbox && !this.isOperationCheckHalted();
  }

  /** This device has already synced a newer version than `revision`. */
  isAheadOf(revision: number): boolean {
    return this.#outbox.meta().serverRevision > revision;
  }

  /** Payroll plans with an edit that is being sent or still queued. */
  pendingPayrollPlanIds(): Set<string> {
    const meta = this.#outbox.meta();
    const prefix = "actuals.payroll.";
    return new Set(
      [
        ...(meta.inFlight?.diffs ?? []),
        ...meta.queuedDiffs,
        ...this.#pendingEdits.map(({ diff }) => diff),
      ]
        .filter(({ path }) => path.startsWith(prefix))
        .map(({ path }) => path.slice(prefix.length)),
    );
  }

  hasPendingEdits(): boolean {
    const meta = this.#outbox.meta();
    return (
      this.#heldCopy?.halted === true ||
      this.#pendingBlocked ||
      this.#peerPending ||
      this.#pendingEdits.length > 0 ||
      meta.inFlight !== null ||
      meta.queuedDiffs.length > 0 ||
      this.#pendingConflicts !== null ||
      (meta.pendingConflicts?.length ?? 0) > 0
    );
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

  #setPendingConflicts(report: ConflictReport | null): void {
    this.#pendingConflicts = report;
    for (const item of report?.conflicts ?? []) {
      this.#conflictGenerations.set(
        item,
        `${String(this.#revokeEpoch)}:${String(report?.serverRevision)}`,
      );
    }
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Loads the last persisted local snapshot from IndexedDB immediately on startup.
   */
  async hydrateFromLocal(force = false): Promise<LocalFirstSnapshot | null> {
    if (this.#isAuthRevoked()) return null;
    if (!force && this.#hydratePromise) return this.#hydratePromise;
    const revokeEpochAtStart = this.#revokeEpoch;
    let runRef: Promise<LocalFirstSnapshot | null> | null = null;
    const runState = { unverified: false };
    const markUnverified = (): null => {
      runState.unverified = true;
      if (this.#revokeEpoch === revokeEpochAtStart) {
        this.#localStoreUnverified = true;
        if (runRef && this.#hydratePromise === runRef) {
          this.#hydratePromise = null;
        }
      }
      return null;
    };
    const run = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const purgeState = this.#readPurgePending();
        if (!purgeState.ok) {
          return markUnverified();
        }
        if (purgeState.pendingToken !== null) {
          const clearTarget = this.#clearTargetForPendingMarker(
            purgeState.pendingToken,
          );
          const clearResult = await this.#enqueueIdbOp(() =>
            this.#store.clear(clearTarget),
          );
          if (
            this.#isAuthRevoked() ||
            this.#revokeEpoch !== revokeEpochAtStart
          ) {
            return null;
          }
          if (clearResult === "failed") {
            return markUnverified();
          }
          this.#clearPurgePendingIfMatches(purgeState.pendingToken);
          if (clearResult === "cleared") {
            this.#localStoreUnverified = false;
            return null;
          }
          // clearResult === "skipped-mismatch": a newer session snapshot already
          // exists in IndexedDB; remember on the controller that a foreign
          // generation was observed so even across subsequent retries/errors
          // this tab never adopts revocation ownership of the newer generation.
          this.#observedForeignGeneration = true;
        }
        const tokenBeforeLoad = this.#readSessionToken();
        if (!tokenBeforeLoad.ok) {
          return markUnverified();
        }
        if (
          !this.#observedForeignGeneration &&
          attempt === 0 &&
          tokenBeforeLoad.token &&
          !this.#activeSessionToken
        ) {
          this.#activeSessionToken = tokenBeforeLoad.token;
        }
        let saved: LocalFirstSnapshot | null;
        let storedPending: PendingSeries[];
        let storedRejected: RejectedOperation[];
        try {
          const combined = await this.#store.readPending();
          saved = combined ? combined.main : await this.#store.load();
          storedPending = combined?.series ?? [];
          storedRejected = combined?.rejected ?? [];
        } catch {
          return markUnverified();
        }
        if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
          return null;
        }
        if (!saved) {
          this.#localStoreUnverified = false;
          return null;
        }
        if (this.#purgeStorage) {
          const purgeAfterLoad = this.#readPurgePending();
          const tokenAfterLoad = this.#readSessionToken();
          if (!purgeAfterLoad.ok || !tokenAfterLoad.ok) {
            return markUnverified();
          }
          if (purgeAfterLoad.pendingToken !== null) {
            return markUnverified();
          }
          if (
            !saved.syncMeta.sessionToken ||
            tokenAfterLoad.token !== saved.syncMeta.sessionToken
          ) {
            // Only clear when confirmed stale (token-less legacy or matches pre-load revoked token);
            // never clear a newer session snapshot written concurrently by another tab.
            if (
              !saved.syncMeta.sessionToken ||
              tokenAfterLoad.token === null ||
              (tokenBeforeLoad.token !== null &&
                saved.syncMeta.sessionToken === tokenBeforeLoad.token)
            ) {
              const clearTarget: ClearMode = saved.syncMeta.sessionToken
                ? { mode: "token", token: saved.syncMeta.sessionToken }
                : { mode: "legacy-without-token" };
              const clearResult = await this.#enqueueIdbOp(() =>
                this.#store.clear(clearTarget),
              );
              if (
                this.#isAuthRevoked() ||
                this.#revokeEpoch !== revokeEpochAtStart
              ) {
                return null;
              }
              if (clearResult === "failed") {
                return markUnverified();
              }
              if (clearResult === "skipped-mismatch") {
                // Another tab wrote a newer session snapshot before our legacy/stale
                // clear ran; persist foreign-generation detection on the controller
                // so subsequent retries never grant revocation ownership to this tab.
                this.#observedForeignGeneration = true;
                continue;
              }
              this.#localStoreUnverified = false;
              return null;
            }
            // Loaded snapshot belongs to another generation that we must not clear;
            // keep local store unverified so reconcileServerState() does not overwrite it.
            this.#observedForeignGeneration = true;
            return markUnverified();
          }
        }
        this.#localStoreUnverified = false;
        if (
          !this.#observedForeignGeneration &&
          attempt === 0 &&
          saved.syncMeta.sessionToken &&
          !this.#activeSessionToken
        ) {
          this.#activeSessionToken = saved.syncMeta.sessionToken;
        }
        this.#lastStoredMain = saved;
        this.#unresolvedOperationId =
          saved.syncMeta.inFlight?.operationId ?? null;
        const eligible = storedPending.filter(
          ({ sessionToken }) =>
            sessionToken === (saved.syncMeta.sessionToken ?? null),
        );
        const afterOpId = saved.syncMeta.inFlight?.operationId;
        const afterOpBase = saved.syncMeta.inFlight?.baseRevision;
        if (eligible.length > 0 && !this.#pendingSeries) {
          const series = eligible[0];
          const key = await pendingMainKey(saved);
          if (
            this.#isAuthRevoked() ||
            this.#revokeEpoch !== revokeEpochAtStart ||
            !this.#hasActiveSessionOwnership()
          )
            return markUnverified();
          if (
            eligible.length === 1 &&
            series &&
            saved.syncMeta.inFlight &&
            key === series.mainKey &&
            series.edits.every(
              (edit) =>
                edit.afterOpId === afterOpId &&
                edit.baseConfirmedRev === afterOpBase,
            )
          ) {
            this.#pendingSeries = {
              id: series.id,
              sessionToken: series.sessionToken,
              outdated: series.outdated,
              main: saved,
            };
            this.#pendingEdits = series.edits;
            this.#pendingResendStopped =
              series.resendState !== undefined ||
              storedRejected.some(
                ({ sessionToken, operationId }) =>
                  sessionToken === series.sessionToken &&
                  operationId === afterOpId,
              ) ||
              saved.syncMeta.lastErrorKind === "permanent";
            this.#sendOutlivedOutbox = true;
          } else {
            this.#pendingBlocked = true;
          }
        }
        this.#localDoc = saved.localState;
        this.#committedBase = saved.committedBase;
        this.#lastPersistedLocalDoc = structuredClone(saved.localState);
        this.#noteAdoptedRevision(saved.syncMeta.serverRevision);
        this.#adoptGate(saved.gate);
        this.#outbox = this.#createStoredOutbox(saved.syncMeta);
        if (saved.syncMeta.pendingConflicts?.length) {
          this.#setPendingConflicts({
            conflicts: structuredClone(saved.syncMeta.pendingConflicts),
            serverRevision: saved.syncMeta.serverRevision,
            remoteDocument: structuredClone(saved.committedBase),
          });
        }
        return saved;
      }
      return markUnverified();
    })();
    runRef = run;
    if (!force && !runState.unverified) this.#hydratePromise = run;
    return run;
  }

  /** A stored version from another tab also outdates reads already under way. */
  #noteAdoptedRevision(serverRevision: number): void {
    if (serverRevision !== this.#outbox.meta().serverRevision)
      this.#baseChanges += 1;
  }

  #reevaluateConflicts(
    existingLists: readonly (readonly ConflictItem[])[],
    localDoc: LocalFirstDocument,
    remoteDoc: LocalFirstDocument,
    newConflicts: readonly ConflictItem[] = [],
  ): ConflictItem[] {
    const conflictMap = new Map<string, ConflictItem>();
    // Keep a peer-tab unsent conflict in place until it is resolved, so the
    // peer's value is never silently discarded by a newer server update.
    const put = (item: ConflictItem): void => {
      const held = conflictMap.get(item.path);
      if (held?.source === "peer-tab") return;
      // Kept beside the peer-tab candidate, whose own base stays as it is.
      conflictMap.set(
        item.path,
        held !== undefined && item.source === "peer-tab"
          ? { ...item, heldServer: { base: structuredClone(held.base) } }
          : item,
      );
    };
    for (const list of existingLists) {
      for (const prev of list) {
        if (prev.source === "peer-tab") {
          if (JSON.stringify(prev.local) === JSON.stringify(prev.remote)) {
            continue;
          }
          put(structuredClone(prev));
          continue;
        }
        const latestLocal = readDocValueAtPath(localDoc, prev.path);
        const latestRemote = readDocValueAtPath(remoteDoc, prev.path);
        if (JSON.stringify(latestLocal) === JSON.stringify(latestRemote)) {
          continue;
        }
        put({
          ...structuredClone(prev),
          local: structuredClone(latestLocal),
          remote: structuredClone(latestRemote),
        });
      }
    }
    for (const nextConflict of newConflicts) {
      put(structuredClone(nextConflict));
    }
    return Array.from(conflictMap.values());
  }

  async reloadFromLocalStore(): Promise<void> {
    if (this.#isAuthRevoked()) return;
    if (this.#pendingSeries || this.#pendingBlocked) {
      // The document stays; a stop or a resume of another tab still counts.
      await this.#readGate();
      if (this.#isAuthRevoked()) return;
      const held = this.#heldCopy;
      if (held) held.halted = this.#isHalted(held.operationId);
      this.#emit();
      return;
    }
    if (await this.#isPeerPending()) return;
    if (this.#isAuthRevoked()) return;
    const revokeEpochAtStart = this.#revokeEpoch;
    const persistedAtStart = this.#lastPersistedLocalDoc;
    let verified: LocalFirstSnapshot | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const purgeState = this.#readPurgePending();
      if (!purgeState.ok) {
        this.#localStoreUnverified = true;
        return;
      }
      if (purgeState.pendingToken !== null) {
        const clearTarget = this.#clearTargetForPendingMarker(
          purgeState.pendingToken,
        );
        const clearResult = await this.#enqueueIdbOp(() =>
          this.#store.clear(clearTarget),
        );
        if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
          return;
        }
        if (clearResult === "failed") {
          this.#localStoreUnverified = true;
          return;
        }
        this.#clearPurgePendingIfMatches(purgeState.pendingToken);
        if (clearResult === "cleared") {
          this.#localStoreUnverified = false;
          return;
        }
      }
      const tokenBeforeLoad = this.#readSessionToken();
      if (!tokenBeforeLoad.ok) {
        this.#localStoreUnverified = true;
        return;
      }
      // Never adopt a shared session token during a remote-tab reload notification:
      // if this tab never authenticated or belongs to an older generation, adopting
      // another tab's newer token would let a delayed revocation wipe the newer session.
      let saved: LocalFirstSnapshot | null;
      try {
        saved = await this.#store.load();
      } catch {
        this.#localStoreUnverified = true;
        return;
      }
      if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
        return;
      }
      if (!saved) {
        this.#localStoreUnverified = false;
        // A cleared store starts at generation zero. A clean tab can seed it
        // again, but only if the next guarded write still finds that generation.
        // Never rebase a pending operation or unsaved edit across a clear.
        const meta = this.#outbox.meta();
        if (
          this.#heldCopy === null &&
          this.#pendingConflicts === null &&
          !meta.pendingConflicts?.length &&
          !meta.inFlight &&
          meta.queuedDiffs.length === 0 &&
          this.#localEditGen === this.#persistedEditGen &&
          this.#hasActiveSessionOwnership()
        )
          this.#adoptGate(undefined);
        return;
      }
      if (this.#purgeStorage) {
        const purgeAfterLoad = this.#readPurgePending();
        const tokenAfterLoad = this.#readSessionToken();
        if (
          !purgeAfterLoad.ok ||
          !tokenAfterLoad.ok ||
          purgeAfterLoad.pendingToken !== null
        ) {
          this.#localStoreUnverified = true;
          return;
        }
        if (
          !saved.syncMeta.sessionToken ||
          tokenAfterLoad.token !== saved.syncMeta.sessionToken
        ) {
          if (
            !saved.syncMeta.sessionToken ||
            tokenAfterLoad.token === null ||
            (tokenBeforeLoad.token !== null &&
              saved.syncMeta.sessionToken === tokenBeforeLoad.token)
          ) {
            const clearTarget: ClearMode = saved.syncMeta.sessionToken
              ? { mode: "token", token: saved.syncMeta.sessionToken }
              : { mode: "legacy-without-token" };
            const clearResult = await this.#enqueueIdbOp(() =>
              this.#store.clear(clearTarget),
            );
            if (
              this.#isAuthRevoked() ||
              this.#revokeEpoch !== revokeEpochAtStart
            ) {
              return;
            }
            if (clearResult === "failed") {
              this.#localStoreUnverified = true;
              return;
            }
            if (clearResult === "skipped-mismatch") {
              this.#observedForeignGeneration = true;
              continue;
            }
            this.#localStoreUnverified = false;
            return;
          }
          this.#observedForeignGeneration = true;
          this.#localStoreUnverified = true;
          return;
        }
        // Only merge remote-tab updates that belong to this tab's own session generation.
        if (
          this.#activeSessionToken === null ||
          saved.syncMeta.sessionToken !== this.#activeSessionToken
        ) {
          this.#observedForeignGeneration = true;
          return;
        }
      }
      this.#localStoreUnverified = false;
      verified = saved;
      break;
    }
    if (!verified) {
      this.#localStoreUnverified = true;
      return;
    }
    const saved = verified;
    // Written by a tab that has not seen the version this tab already synced:
    // take only that tab's edits and conflicts from it, never its older base.
    const outdated = this.isAheadOf(saved.syncMeta.serverRevision);
    this.#heldCopy = null;
    this.#heldSnapshot = null;
    let openCommitted = false;
    if (outdated && saved.syncMeta.inFlight) {
      const { inFlight } = saved.syncMeta;
      const { operationId } = inFlight;
      // Only its record on the server tells whether that operation still has to
      // be sent. Until then its copy stays stored and nothing replaces it.
      this.#gate = saved.gate ?? createEmptyGate();
      const held = {
        operationId,
        saveGeneration: this.#gate.saveGeneration,
        halted: this.#isHalted(operationId),
      };
      this.#heldCopy = held;
      this.#heldSnapshot = saved;
      const foreign = this.#foreignAdvances;
      const ticket = this.#ticketOf(operationId);
      const key = (): AnswerKey => ({
        foreign,
        ticket,
        saveGeneration: held.saveGeneration,
      });
      const isSuperseded = () =>
        this.#isAuthRevoked() ||
        this.#revokeEpoch !== revokeEpochAtStart ||
        this.#heldCopy !== held;
      let found: boolean | null = null;
      let failure: string | null = null;
      if (!held.halted) {
        try {
          const check = await this.#createGatedTransport(
            key(),
            "reconcile",
          ).checkOperation(operationId);
          found = check?.found ?? null;
        } catch (error) {
          // Unknown: for now, or until resumed.
          if (error instanceof OperationCheckError && error.halt)
            failure = error.message;
        }
        if (isSuperseded()) return;
        // An answer about an older version applies nothing: it is read again.
        if (failure !== null) {
          held.halted = await this.#haltLookups(operationId, key(), failure);
        } else if (found !== null) {
          if ((await this.#reflect(operationId, key())) !== "latest")
            found = null;
        }
        if (isSuperseded()) return;
      }
      if (held.halted) {
        await this.#persistHeldCopy();
        this.#emit();
        return;
      }
      if (
        this.pendingEditStatus() !== "none" ||
        found === null ||
        !this.#hasActiveSessionOwnership()
      ) {
        this.#sendOutlivedOutbox = true;
        this.#emit();
        return;
      }
      openCommitted = found;
      if (!found && this.#gate.operations[operationId]?.state === "resumed") {
        // Conflicts are answered first. The screen has to offer them, so this
        // is not an unknown fate that another read could settle.
        if (this.#pendingConflicts !== null) {
          this.#sendOutlivedOutbox = false;
          this.#emit();
          return;
        }
        const answer = await this.#resendHeld(inFlight, key());
        if (isSuperseded()) return;
        if (this.pendingEditStatus() !== "none") {
          held.halted = answer === "halted";
          await this.#finishInheritedSend(answer === "rejected");
          this.#sendOutlivedOutbox = true;
          this.#emit();
          return;
        }
        if (answer === "halted") {
          held.halted = true;
          await this.#persistHeldCopy();
          this.#emit();
          return;
        }
        if (answer === "unknown") {
          this.#sendOutlivedOutbox = true;
          this.#emit();
          return;
        }
        openCommitted = answer === "committed";
      }
      this.#heldCopy = null;
      this.#heldSnapshot = null;
    }
    this.#adoptGate(saved.gate);
    if (!outdated) {
      this.#lastStoredMain = saved;
      this.#noteAdoptedRevision(saved.syncMeta.serverRevision);
    }
    if (outdated || this.#localEditGen > this.#persistedEditGen) {
      // Protect unsaved local edits in this tab by 3-way merging against
      // this tab's last persisted local document so own prior writes are never
      // misclassified as conflicts with peer edits.
      const meta = outdated ? this.#outbox.meta() : saved.syncMeta;
      const merged = outdated
        ? this.#mergeOutdatedCopy(saved, persistedAtStart, openCommitted)
        : mergeDocuments3Way(
            this.#lastPersistedLocalDoc ?? this.#committedBase,
            this.#localDoc,
            saved.localState,
          );
      if (!outdated) this.#committedBase = saved.committedBase;
      this.#localDoc = merged.merged;
      const diffs = this.#diffsBehind(meta.inFlight);
      const peerConflicts = merged.conflicts.map((conflict) => ({
        ...conflict,
        source: "peer-tab" as const,
      }));
      const allConflicts = this.#reevaluateConflicts(
        [
          outdated ? (meta.pendingConflicts ?? []) : [],
          saved.syncMeta.pendingConflicts ?? [],
        ],
        this.#localDoc,
        this.#committedBase,
        peerConflicts,
      );
      this.#setPendingConflicts(
        allConflicts.length > 0
          ? {
              conflicts: structuredClone(allConflicts),
              serverRevision: meta.serverRevision,
              remoteDocument: structuredClone(this.#committedBase),
            }
          : null,
      );
      this.#outbox = this.#createOutbox({
        ...meta,
        queuedDiffs: diffs,
        unsyncedSince:
          meta.unsyncedSince ?? (diffs.length > 0 ? this.#now() : null),
        pendingConflicts: structuredClone(allConflicts),
      });
      this.#rebuildCurrentStateFromDoc();
      // The tabs disagree about the version: the server settles it.
      if (outdated) this.#sendOutlivedOutbox = true;
      await this.#persistAtomic();
      if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
        return;
      }
      this.#emit();
      if (outdated && diffs.length > 0) this.#scheduleServerFlush(0);
      return;
    }

    this.#localDoc = saved.localState;
    this.#committedBase = saved.committedBase;
    this.#lastPersistedLocalDoc = structuredClone(saved.localState);
    // Preserve persisted peer-tab conflicts verbatim (do not overwrite peer unsent values with committedBase).
    const allConflicts = structuredClone(saved.syncMeta.pendingConflicts ?? []);
    this.#outbox = this.#createStoredOutbox({
      ...saved.syncMeta,
      pendingConflicts: structuredClone(allConflicts),
    });
    this.#setPendingConflicts(
      allConflicts.length > 0
        ? {
            conflicts: structuredClone(allConflicts),
            serverRevision: saved.syncMeta.serverRevision,
            remoteDocument: structuredClone(saved.committedBase),
          }
        : null,
    );
    this.#rebuildCurrentStateFromDoc();
    this.#emit();
  }

  /**
   * Adds what another tab edited in `saved`, a copy based on an older version, to
   * this tab's document. Values that tab merely had not received yet are no edits.
   */
  #mergeOutdatedCopy(
    saved: LocalFirstSnapshot,
    persisted: LocalFirstDocument | null,
    openCommitted: boolean,
  ): Pick<MergeResult, "merged" | "conflicts"> {
    const carrier = this.#committedServerState ?? this.#currentState;
    const { inFlight } = saved.syncMeta;
    const savedBase =
      inFlight && openCommitted && carrier
        ? this.#advanceDocument(carrier, saved.committedBase, inFlight.diffs)
        : saved.committedBase;
    const own = persisted ?? this.#localDoc;
    const peer = mergeDocuments3Way(savedBase, own, saved.localState);
    const { merged, conflicts } = mergeDocuments3Way(
      own,
      this.#localDoc,
      peer.merged,
    );
    const open = peer.conflicts
      .map((conflict) => ({
        ...conflict,
        local: readDocValueAtPath(merged, conflict.path),
      }))
      .filter(
        ({ local, remote }) => JSON.stringify(local) !== JSON.stringify(remote),
      );
    return { merged, conflicts: [...open, ...conflicts] };
  }

  #rebuildCurrentStateFromDoc(): void {
    const baseState = this.#committedServerState ?? this.#currentState;
    if (!baseState) return;
    const diffs = computeDomainDiffs(
      appStateToLocalFirstDocument(baseState),
      this.#localDoc,
    );
    if (diffs.length === 0) {
      this.#currentState = structuredClone(baseState);
      return;
    }
    const applied = applyDomainDiffsToAppState(baseState, diffs, []);
    if (applied.ok) {
      this.#currentState = applied.nextState;
    }
  }

  /**
   * Seeds the controller from a server-fetched AppState when no newer local
   * unsynced edits exist, or runs a 3-way merge when local diffs are pending.
   */
  async reconcileServerState(
    serverRevision: number,
    serverState: AppState,
    readMark?: number,
    offlineCopy = false,
    operation?: SyncOperation,
  ): Promise<ConflictReport | null> {
    this.#authRevoked = false;
    this.#revokePromise = null;
    const revokeEpochAtStart = this.#revokeEpoch;
    const appliedAtStart = this.#fullStateRevision;
    if (
      !this.#pendingSeries &&
      (this.#localStoreUnverified || this.#heldCopy !== null) &&
      this.#currentState
    ) {
      await this.reloadFromLocalStore();
      // Still unknown: needsCanonicalRefresh() stays set, so the caller retries.
      if (this.#heldCopy !== null) return null;
    } else {
      await this.hydrateFromLocal();
    }
    if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
      return null;
    }
    if (this.#peerPending) await this.reloadFromLocalStore();
    if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart)
      return null;
    if (this.#pendingBlocked || this.#peerPending) {
      this.#currentState ??= serverState;
      this.#emit();
      return this.#pendingConflicts;
    }
    const frozen = this.#pendingSeries;
    if (frozen && this.#pendingEdits.length) {
      await this.#reconcilePending(
        frozen,
        serverRevision,
        serverState,
        offlineCopy,
        operation,
      );
      return this.#pendingConflicts;
    }
    // The server moved past an open operation: its record there, not a guess from
    // the values, tells whether that operation was committed.
    const settled = new Map<string, boolean>();
    for (;;) {
      const { inFlight, serverRevision: known } = this.#outbox.meta();
      if (
        !inFlight ||
        serverRevision <= known ||
        settled.has(inFlight.operationId)
      )
        break;
      const { operationId } = inFlight;
      await this.#readGate();
      if (this.#isHalted(operationId)) break;
      this.#unresolvedOperationId = operationId;
      const key: AnswerKey = {
        foreign: this.#foreignAdvances,
        ticket: this.#ticketOf(operationId),
      };
      let found: boolean | null = null;
      let failure: string | null = null;
      try {
        const check = await this.#createGatedTransport(
          key,
          "reconcile",
        ).checkOperation(operationId);
        found = check?.found ?? null;
      } catch (error) {
        if (error instanceof OperationCheckError && error.halt)
          failure = error.message;
      }
      if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart)
        return null;
      const duringCheck = this.#pendingSeries;
      if (duringCheck && this.#pendingEdits.length) {
        // The pending edits keep this operation: they ask for its fate again.
        if (failure !== null)
          await this.#haltLookups(operationId, key, failure);
        await this.#reconcilePending(
          duringCheck,
          serverRevision,
          serverState,
          offlineCopy,
          operation,
        );
        return this.#pendingConflicts;
      }
      const answered = found !== null || failure !== null;
      const current =
        failure !== null
          ? await this.#haltLookups(operationId, key, failure)
          : found !== null &&
            (await this.#reflect(operationId, key)) === "latest";
      if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart)
        return null;
      if (!current) {
        // Unknown for now, or no longer about the latest version: change
        // nothing and let the caller read again.
        this.#currentState ??= serverState;
        this.#sendOutlivedOutbox = true;
        if (answered) await this.reloadFromLocalStore();
        this.#emit();
        return null;
      }
      if (failure !== null) break;
      this.#unresolvedOperationId = null;
      settled.set(operationId, found === true);
    }
    // An own edit was confirmed after this copy was read, or a newer copy was
    // applied (here or by another tab) while this call waited: never step back.
    // isAheadOf() stays true, which tells the caller to read again.
    if (
      !offlineCopy &&
      this.isAheadOf(serverRevision) &&
      ((readMark !== undefined && readMark !== this.#baseChanges) ||
        appliedAtStart !== this.#fullStateRevision)
    )
      return null;
    // A saved offline copy can be older than what this device already synced. It
    // is only something to look at: leave the sync base and the queue alone.
    if (offlineCopy && serverRevision < this.#outbox.meta().serverRevision) {
      if (!this.#currentState) {
        this.#currentState = serverState;
        this.#rebuildCurrentStateFromDoc();
      }
      this.#emit();
      return null;
    }
    // Halted, or resumed and not committed, while the server is elsewhere:
    // neither adopt its version as the base nor step back. Show the local
    // document and keep the operation as it is.
    const open = this.#outbox.meta();
    if (
      open.inFlight &&
      this.#keepsBase(open) &&
      settled.get(open.inFlight.operationId) !== true &&
      serverRevision !== open.serverRevision
    ) {
      if (!this.#currentState) {
        this.#currentState = serverState;
        this.#rebuildCurrentStateFromDoc();
      }
      if (this.#pendingConflicts) this.#onConflicts?.(this.#pendingConflicts);
      else if (
        !this.#isHalted(open.inFlight.operationId) &&
        this.#retryTimer === undefined
      )
        this.#scheduleServerFlush(0);
      this.#emit();
      return this.#pendingConflicts;
    }
    if (serverRevision !== this.#fullStateRevision) this.#baseChanges += 1;
    this.#committedServerState = structuredClone(serverState);
    this.#fullStateRevision = serverRevision;
    const resendAfterRefresh = this.#resendAfterRefresh;
    this.#sendOutlivedOutbox = false;
    this.#resendAfterRefresh = false;
    this.#ownConfirmedRevision = serverRevision;
    const remoteDoc = appStateToLocalFirstDocument(serverState);
    const meta = this.#outbox.meta();
    const hasLocalPending =
      meta.inFlight !== null ||
      meta.queuedDiffs.length > 0 ||
      this.#pendingConflicts !== null ||
      (meta.pendingConflicts?.length ?? 0) > 0;

    if (!this.#currentState && !hasLocalPending) {
      this.#currentState = serverState;
      this.#localDoc = remoteDoc;
      this.#committedBase = remoteDoc;
      this.#outbox = this.#createOutbox({
        ...meta,
        serverRevision,
        inFlight: null,
        lastErrorKind: null,
        lastErrorMessage: null,
        consecutiveFailures: 0,
        unsyncedSince: null,
        pendingConflicts: [],
      });
      await this.#persistAtomic();
      this.#emit();
      return null;
    }

    if (!hasLocalPending) {
      this.#currentState = serverState;
      this.#localDoc = remoteDoc;
      this.#committedBase = remoteDoc;
      this.#outbox = this.#createOutbox({
        ...meta,
        serverRevision,
        inFlight: null,
        lastErrorKind: null,
        lastErrorMessage: null,
        consecutiveFailures: 0,
        unsyncedSince: null,
        pendingConflicts: [],
      });
      await this.#persistAtomic();
      this.#emit();
      return null;
    }

    // The server has not moved, so an open operation is not committed yet. Keep
    // it with the edits queued behind it; both are still needed in this order.
    if (
      meta.inFlight &&
      serverRevision === meta.serverRevision &&
      (meta.lastErrorKind !== "permanent" ||
        this.#isHalted(meta.inFlight.operationId))
    ) {
      this.#currentState ??= serverState;
      this.#rebuildCurrentStateFromDoc();
      const open = this.#pendingConflicts;
      if (open) this.#onConflicts?.(open);
      else if (
        !this.#isHalted(meta.inFlight.operationId) &&
        this.#retryTimer === undefined
      )
        this.#scheduleServerFlush(0);
      this.#emit();
      return open;
    }

    // Local edits exist: perform 3-way merge against committedBase. An open
    // operation the server committed is part of that base; one it did not commit
    // never will be, because the version it was based on is gone.
    const sentCommitted =
      meta.inFlight !== null && settled.get(meta.inFlight.operationId) === true;
    const mergeBase =
      meta.inFlight && sentCommitted
        ? this.#advanceDocument(
            serverState,
            this.#committedBase,
            meta.inFlight.diffs,
          )
        : this.#committedBase;
    const merge = mergeDocuments3Way(mergeBase, this.#localDoc, remoteDoc);
    // The retry belonged to the operation that is left behind here: what was
    // merged goes out as before, with the next edit or screen change.
    if (meta.inFlight && !sentCommitted && this.#retryTimer !== undefined) {
      globalThis.clearTimeout(this.#retryTimer);
      this.#retryTimer = undefined;
    }
    this.#committedBase = remoteDoc;
    this.#localDoc = merge.merged;
    const updatedDiffs = computeDomainDiffs(
      this.#committedBase,
      this.#localDoc,
    );
    const mergedAppState =
      updatedDiffs.length > 0
        ? applyDomainDiffsToAppState(serverState, updatedDiffs, [])
        : null;
    this.#currentState = mergedAppState?.ok
      ? mergedAppState.nextState
      : serverState;
    // Merge existing unresolved conflicts with newly detected conflicts by path,
    // re-evaluating existing conflicts against the latest local & remote documents.
    const persistedConflicts = this.#reevaluateConflicts(
      [meta.pendingConflicts ?? [], this.#pendingConflicts?.conflicts ?? []],
      merge.merged,
      remoteDoc,
      merge.conflicts,
    );
    const hasConflicts = persistedConflicts.length > 0;
    const nextMeta: SyncMeta = {
      ...meta,
      serverRevision,
      inFlight: null,
      queuedDiffs: updatedDiffs,
      lastErrorKind: null,
      lastErrorMessage: null,
      consecutiveFailures: 0,
      unsyncedSince:
        updatedDiffs.length > 0 || hasConflicts
          ? (meta.unsyncedSince ?? this.#now())
          : null,
      pendingConflicts: hasConflicts ? structuredClone(persistedConflicts) : [],
    };
    this.#outbox = this.#createOutbox(nextMeta);
    // Before waiting for storage: a timer may try to send meanwhile.
    const report: ConflictReport | null = hasConflicts
      ? {
          conflicts: structuredClone(persistedConflicts),
          serverRevision,
          remoteDocument: remoteDoc,
        }
      : null;
    this.#setPendingConflicts(report);
    await this.#persistAtomic();
    if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
      return null;
    }

    if (report) {
      this.#onConflicts?.(report);
      this.#emit();
      return report;
    }

    this.#emit();
    // Only edits that waited behind a finished send go out by themselves. After
    // a rejected one, the next edit or screen change sends them as before.
    if (updatedDiffs.length > 0 && (sentCommitted || resendAfterRefresh))
      this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
    return null;
  }

  /** What still has to be sent once `inFlight` is committed. */
  #diffsBehind(inFlight: OutboxOperation | null): DomainDiff[] {
    const carrier = this.#committedServerState ?? this.#currentState;
    return computeDomainDiffs(
      inFlight && carrier
        ? this.#advanceDocument(carrier, this.#committedBase, inFlight.diffs)
        : this.#committedBase,
      this.#localDoc,
    );
  }

  /** `base` after `diffs`; `carrier` only supplies a valid AppState. */
  #advanceDocument(
    carrier: AppState,
    base: LocalFirstDocument,
    diffs: OutboxOperation["diffs"],
  ): LocalFirstDocument {
    const atBase = applyDomainDiffsToAppState(
      carrier,
      computeDomainDiffs(appStateToLocalFirstDocument(carrier), base),
      [],
    );
    if (!atBase.ok) return base;
    const advanced = applyDomainDiffsToAppState(atBase.nextState, diffs, []);
    return advanced.ok ? advanced.nextDocument : base;
  }

  /**
   * Resolves an explicit 2-choice conflict ("local" | "remote") and queues
   * the resulting diff for sync.
   * Returns false, changing nothing, when `conflict` is no longer the listed
   * candidate: the same amounts with another origin, base or generation are a
   * different choice.
   */
  async resolveConflict(
    conflict: ConflictItem,
    choice: ConflictChoice,
  ): Promise<boolean> {
    const seen = this.#conflictGenerations.get(conflict);
    const identity = (c: ConflictItem): string =>
      JSON.stringify([
        c.path,
        c.source ?? "server",
        c.base,
        c.local,
        c.remote,
        c.heldServer ?? null,
      ]);
    const active = this.#pendingConflicts?.conflicts.find(
      (c) =>
        seen !== undefined &&
        this.#conflictGenerations.get(c) === seen &&
        identity(c) === identity(conflict),
    );
    if (
      !active ||
      this.#pendingSeries ||
      this.#pendingBlocked ||
      this.#peerPending
    )
      return false;
    this.#localDoc = resolveConflictChoice(this.#localDoc, active, choice);
    const remaining = this.#pendingConflicts
      ? this.#pendingConflicts.conflicts.filter((c) => c.path !== conflict.path)
      : [];
    // If a peer-tab unsent conflict was resolved while the server had already
    // advanced this same path beyond the conflict's base, surface a follow-up
    // server conflict between the chosen value and the latest server value so
    // all three candidates remain selectable without silent overwrites.
    if (active.source === "peer-tab") {
      const chosenValue = choice === "local" ? active.local : active.remote;
      const latestServerValue = readDocValueAtPath(
        this.#committedBase,
        active.path,
      );
      // A held server conflict is asked even if the server now matches the base.
      if (
        (active.heldServer !== undefined ||
          JSON.stringify(latestServerValue) !== JSON.stringify(active.base)) &&
        JSON.stringify(chosenValue) !== JSON.stringify(latestServerValue)
      ) {
        remaining.push({
          layer: active.layer,
          path: active.path,
          base: structuredClone((active.heldServer ?? active).base),
          local: structuredClone(chosenValue),
          remote: structuredClone(latestServerValue),
          source: "server",
        });
      }
    }
    this.#setPendingConflicts(
      remaining.length > 0 && this.#pendingConflicts
        ? { ...this.#pendingConflicts, conflicts: remaining }
        : null,
    );
    const diffs = computeDomainDiffs(this.#committedBase, this.#localDoc);
    const baseServerState = this.#committedServerState ?? this.#currentState;
    if (baseServerState) {
      if (diffs.length === 0) {
        this.#currentState = structuredClone(baseServerState);
      } else {
        const applied = applyDomainDiffsToAppState(baseServerState, diffs, []);
        this.#currentState = applied.ok
          ? applied.nextState
          : structuredClone(baseServerState);
      }
    }
    const meta = this.#outbox.meta();
    // An operation that may already have been sent goes first, unchanged.
    // A halted lookup proves no rejection: that operation stays.
    const inFlight =
      meta.lastErrorKind === "permanent" &&
      !this.#isHalted(meta.inFlight?.operationId)
        ? null
        : meta.inFlight;
    const queuedDiffs = this.#diffsBehind(inFlight);
    const unsent = inFlight !== null || queuedDiffs.length > 0;
    this.#outbox = this.#createOutbox({
      ...meta,
      inFlight,
      queuedDiffs,
      pendingConflicts: structuredClone(remaining),
      unsyncedSince:
        unsent || remaining.length > 0
          ? (meta.unsyncedSince ?? this.#now())
          : null,
    });
    await this.#persistAtomic();
    this.#tabs.broadcastUpdate();
    this.#emit();
    if (remaining.length === 0 && unsent) {
      this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
    }
    return true;
  }

  /**
   * Applies a validated AppState edit immediately to the displayed state,
   * schedules atomic IndexedDB persistence (<=100ms), and enqueues domain
   * diffs for background Single-Flight Outbox sync.
   */
  applyStateEdit(nextState: AppState, kind: EditKind = "text-or-number"): void {
    const nextDoc = appStateToLocalFirstDocument(nextState);
    const diffs = computeDomainDiffs(this.#localDoc, nextDoc);
    // While halted, the stored version itself takes the later edits.
    const openId = this.isOperationCheckHalted()
      ? null
      : (this.#heldSnapshot?.syncMeta.inFlight?.operationId ??
        this.#unresolvedOperationId);
    if (
      (openId || this.#pendingSeries) &&
      this.#touchesConflict(nextDoc, diffs)
    )
      return;
    if (diffs.length > 0 && openId) this.#freezeStoredOperation(openId);
    if (diffs.length > 0 && this.#pendingSeries) {
      this.#applyPendingEdit(nextDoc, diffs);
      return;
    }
    if (this.#pendingBlocked) return;
    this.#currentState = nextState;
    this.#localDoc = nextDoc;

    if (diffs.length > 0) {
      this.#outbox.enqueue(diffs);
      this.#localEditGen += 1;
      this.#scheduleLocalPersist();

      const delay =
        kind === "blur-or-leave"
          ? SYNC_DEBOUNCE_MS.blurOrLeaveServer
          : kind === "discrete-list"
            ? SYNC_DEBOUNCE_MS.discreteListServer
            : SYNC_DEBOUNCE_MS.textOrNumberServer;
      this.#scheduleServerFlush(delay);
    }
    this.#emit();
  }

  /** An open conflict is answered by its two choices, not by another edit. */
  #touchesConflict(
    nextDoc: LocalFirstDocument,
    diffs: readonly DomainDiff[],
  ): boolean {
    const conflicts = this.#pendingConflicts?.conflicts ?? [];
    if (conflicts.length === 0) return false;
    const overlap = (left: string, right: string) =>
      left === right ||
      left.startsWith(right + ".") ||
      right.startsWith(left + ".");
    return diffs.some((diff) =>
      changedPendingPaths(
        diff.path,
        readDocValueAtPath(this.#localDoc, diff.path),
        readDocValueAtPath(nextDoc, diff.path),
      ).some((changed) => conflicts.some(({ path }) => overlap(changed, path))),
    );
  }

  #freezeStoredOperation(operationId: string): void {
    const main = this.#heldSnapshot ?? this.#lastStoredMain;
    if (
      !this.#pendingSupported ||
      this.#pendingSeries ||
      main?.syncMeta.inFlight?.operationId !== operationId
    )
      return;
    const outdated = this.#heldSnapshot !== null;
    this.#pendingSeries = {
      id: this.#createId(),
      sessionToken: main.syncMeta.sessionToken ?? null,
      outdated,
      main,
    };
    if (this.#normalSendingId === operationId) {
      this.#inheritedPendingSend = this.#pendingSeries;
    }
    this.#pendingResendStopped =
      this.#inheritedPendingSend !== null ||
      main.syncMeta.lastErrorKind === "permanent";
    const observed = outdated
      ? (this.#lastPersistedLocalDoc ?? this.#localDoc)
      : main.localState;
    const beforeFreeze = computeDomainDiffs(observed, this.#localDoc);
    if (beforeFreeze.length) {
      const records = this.#pendingGroup(
        main.syncMeta.inFlight,
        observed,
        beforeFreeze,
      );
      this.#unwritten.push(...records);
      this.#pendingEdits.push(...records);
    }
  }

  #pendingGroup(
    op: OutboxOperation,
    displayed: LocalFirstDocument,
    diffs: DomainDiff[],
  ): Omit<PendingEdit, "seq">[] {
    const group = this.#createId();
    return diffs.map((diff) => ({
      id: this.#createId(),
      group,
      fieldPath: diff.path,
      baseConfirmedRev: op.baseRevision,
      afterOpId: op.operationId,
      baseDisplayValue: structuredClone(
        readDocValueAtPath(displayed, diff.path),
      ),
      newValue: structuredClone(diff.value),
      isDeleted: diff.op !== "set",
      editedAt: this.#now(),
      diff: structuredClone(diff),
    }));
  }

  #applyPendingEdit(nextDoc: LocalFirstDocument, diffs: DomainDiff[]): void {
    const op = this.#pendingSeries?.main.syncMeta.inFlight;
    if (!op || this.#pendingBlocked || !this.#hasActiveSessionOwnership())
      return;
    const previous = this.#currentState;
    const applied = previous
      ? applyDomainDiffsToAppState(previous, diffs, [])
      : null;
    if (!applied?.ok) {
      this.#pendingWriteFailed = true;
      this.#emit();
      return;
    }
    const records = this.#pendingGroup(op, this.#localDoc, diffs);
    this.#unwritten.push(...records);
    this.#pendingEdits.push(...records);
    this.#abortPendingCommit?.();
    this.#currentState = applied.nextState;
    this.#localDoc = nextDoc;
    this.#pendingWriteFailed = false;
    this.#sendOutlivedOutbox = true;
    this.#emit();
    void this.retryPendingEdits();
  }

  async retryPendingEdits(): Promise<void> {
    const series = this.#pendingSeries;
    if (!series || this.#unwritten.length === 0) return;
    await this.#enqueueIdbOp(async () => {
      if (this.#pendingSeries !== series || this.#unwritten.length === 0)
        return;
      const edits = this.#unwritten.slice();
      let written = false;
      try {
        written =
          (await this.#store.appendPending(
            {
              series,
              edits,
              ...(this.#inheritedPendingSend === series
                ? { inheritedSend: true }
                : {}),
            },
            () =>
              this.#pendingSeries === series &&
              this.#hasActiveSessionOwnership(),
          )) === "written";
      } catch {
        // The in-memory copy is retained for retry.
      }
      if (this.#pendingSeries !== series) return;
      this.#pendingWriteFailed = !written;
      if (written) this.#unwritten.splice(0, edits.length);
      this.#emit();
    });
  }

  #outdatedPendingMerge(
    original: MergeResult,
    groups: Iterable<Omit<PendingEdit, "seq">[]>,
  ): MergeResult {
    let result = original;
    const peerConflicts = new Map(
      original.conflicts.map((conflict) => [conflict.path, conflict] as const),
    );
    const editedConflicts = new Set<string>();
    for (const group of groups) {
      let shown = result.merged;
      for (const edit of group) {
        if (edit.diff.layer === "ui") continue;
        shown = resolveConflictChoice(
          shown,
          {
            layer: edit.diff.layer,
            path: edit.fieldPath,
            base: undefined,
            local: edit.baseDisplayValue,
            remote: undefined,
          },
          "local",
        );
      }
      const edited = applyDomainDiffs(
        shown,
        group.map(({ diff }) => diff),
        [],
      );
      result = mergeDocuments3Way(shown, edited.nextDocument, result.merged);
      for (const conflict of result.conflicts) {
        if (!editedConflicts.has(conflict.path)) {
          peerConflicts.set(conflict.path, conflict);
          editedConflicts.add(conflict.path);
        }
      }
    }
    const conflicts: ConflictItem[] = [];
    for (const conflict of peerConflicts.values()) {
      const local = readDocValueAtPath(result.merged, conflict.path);
      if (JSON.stringify(local) !== JSON.stringify(conflict.remote)) {
        conflicts.push({ ...conflict, local, source: "peer-tab" });
      }
    }
    return { ...result, conflicts };
  }

  async #reconcilePending(
    series: FrozenSeries,
    serverRevision: number,
    serverState: AppState,
    offline: boolean,
    operation?: SyncOperation,
  ): Promise<void> {
    const op = series.main.syncMeta.inFlight;
    if (!op || this.#pendingBusy || !this.#hasActiveSessionOwnership()) return;
    this.#pendingBusy = true;
    const epoch = this.#revokeEpoch;
    const saveGeneration = series.main.gate?.saveGeneration ?? 0;
    const current = () =>
      this.#revokeEpoch === epoch &&
      this.#pendingSeries === series &&
      this.#hasActiveSessionOwnership();
    const remote = appStateToLocalFirstDocument(serverState);
    try {
      let shown = series.outdated
        ? this.#outdatedPendingMerge(
            mergeDocuments3Way(
              series.main.committedBase,
              series.main.localState,
              remote,
            ),
            groupPendingEdits(this.#pendingEdits),
          ).merged
        : series.main.localState;
      if (!series.outdated) {
        for (const group of groupPendingEdits(this.#pendingEdits)) {
          if (
            group.some(
              (edit) =>
                JSON.stringify(edit.baseDisplayValue) !==
                JSON.stringify(readDocValueAtPath(shown, edit.fieldPath)),
            )
          ) {
            this.#pendingBlocked = true;
            return;
          }
          shown = applyDomainDiffs(
            shown,
            group.map(({ diff }) => diff),
            [],
          ).nextDocument;
        }
      }
      const display = applyDomainDiffsToAppState(
        serverState,
        computeDomainDiffs(remote, shown),
        [],
      );
      if (!display.ok) {
        this.#pendingBlocked = true;
        return;
      }
      if (this.#pendingWriteFailed && !this.#unwritten.length) return;
      this.#localDoc = shown;
      this.#currentState = display.nextState;
      if (offline) return;

      let committed =
        operation?.id === op.operationId &&
        operation.revision === op.baseRevision + 1 &&
        serverRevision === operation.revision;
      if (!committed) {
        await this.#readGate();
        if (!current() || this.#isHalted(op.operationId)) return;
        const key: AnswerKey = {
          foreign: this.#foreignAdvances,
          ticket: this.#ticketOf(op.operationId),
          saveGeneration,
        };
        let receipt: OperationCheckResult | null;
        try {
          receipt = await this.#createGatedTransport(
            key,
            "reconcile",
          ).checkOperation(op.operationId);
        } catch (error) {
          if (
            current() &&
            error instanceof OperationCheckError &&
            error.halt &&
            (await this.#haltLookups(op.operationId, key, error.message)) &&
            this.#heldCopy?.operationId === op.operationId
          )
            this.#heldCopy.halted = true;
          return;
        }
        // Refused, or no longer about the version the edits are based on.
        if (
          receipt === null ||
          !current() ||
          (await this.#reflect(op.operationId, key)) !== "latest" ||
          !current()
        )
          return;
        committed =
          receipt.found &&
          receipt.newRevision === op.baseRevision + 1 &&
          serverRevision >= receipt.newRevision;
        // Every successful diff atomically stamps the immediate successor,
        // and every canonical write increases the revision. A different
        // successor rules out both a past commit and a future CAS at this base.
        const foreignSuccessor =
          !receipt.found &&
          serverRevision === op.baseRevision + 1 &&
          (operation === undefined ||
            (operation.revision === serverRevision &&
              operation.id !== op.operationId));
        if (!committed && !foreignSuccessor) {
          if (
            !receipt.found &&
            serverRevision === op.baseRevision &&
            !this.#pendingConflicts &&
            !this.#pendingResendStopped &&
            series.main.syncMeta.lastErrorKind !== "permanent" &&
            !this.#outbox.isSending()
          ) {
            await this.#tabs.runAsSender(async () => {
              if (!current() || this.#unwritten.length) return;
              const eligible = () => current() && !this.#unwritten.length;
              const attempt = await this.#store.updatePendingResend(
                series,
                {
                  stage: "start",
                  editIds: this.#pendingEdits.map(({ id }) => id),
                },
                eligible,
              );
              if (!current()) return;
              if (attempt === "multiple-series") this.#pendingBlocked = true;
              if (attempt === "rejected") this.#pendingResendStopped = true;
              if (attempt !== "written") return;

              // Persist the attempt before dispatch so that closing while a
              // rejection is being recorded never silently restarts retries.
              this.#pendingResendStopped = true;
              const outcome = await this.#createGatedTransport(key, {
                resend: series,
              }).send(op);
              if (!current()) return;
              const permanent =
                (outcome.kind === "failed" &&
                  classifySyncFailure(outcome).kind === "permanent") ||
                (outcome.kind === "superseded" &&
                  this.#refusedRejectedId === op.operationId);
              const saved = await this.#store.updatePendingResend(
                series,
                { stage: "finish", permanent },
                current,
              );
              if (current() && saved === "written")
                this.#pendingResendStopped = permanent;
            });
          }
          return;
        }
      }

      await this.retryPendingEdits();
      if (!current() || this.#unwritten.length) return;
      await this.#enqueueIdbOp(async () => {
        if (!current() || this.#unwritten.length) return;
        const saved = await this.#store.readPending();
        if (
          !current() ||
          this.#unwritten.length ||
          !saved?.main ||
          !sameMain(saved.main, series.main)
        )
          return;
        const siblings = saved.series.filter(
          (item) => item.sessionToken === series.sessionToken,
        );
        const durable = siblings[0];
        if (siblings.length !== 1 || !durable || durable.id !== series.id) {
          this.#pendingBlocked = true;
          return;
        }
        const tail = durable.edits.at(-1);
        if (
          !tail ||
          durable.edits.length !== this.#pendingEdits.length ||
          durable.edits.some(
            (edit, index) => edit.id !== this.#pendingEdits[index]?.id,
          )
        ) {
          this.#pendingBlocked = true;
          return;
        }

        let mergeBase = series.main.committedBase;
        if (committed) {
          if (serverRevision === op.baseRevision + 1) {
            mergeBase = remote;
          } else {
            const originalBase = applyDomainDiffsToAppState(
              serverState,
              computeDomainDiffs(remote, mergeBase),
              [],
            );
            const committedOperation = originalBase.ok
              ? applyDomainDiffsToAppState(originalBase.nextState, op.diffs, [])
              : null;
            if (!committedOperation?.ok) return;
            mergeBase = committedOperation.nextDocument;
          }
        }
        const merge = series.outdated
          ? this.#outdatedPendingMerge(
              mergeDocuments3Way(mergeBase, series.main.localState, remote),
              groupPendingEdits(durable.edits),
            )
          : mergeDocuments3Way(mergeBase, this.#localDoc, remote);
        const explicitReturns = new Map<string, ConflictItem>();
        for (const edit of this.#pendingEdits) {
          if (edit.diff.layer === "ui") continue;
          for (const path of changedPendingPaths(
            edit.fieldPath,
            edit.baseDisplayValue,
            edit.newValue,
          )) {
            if (path.includes("].") && path.split("].")[1]?.includes("."))
              continue;
            const base = readDocValueAtPath(mergeBase, path);
            const local = readDocValueAtPath(this.#localDoc, path);
            const peer = readDocValueAtPath(remote, path);
            if (
              JSON.stringify(base) === JSON.stringify(local) &&
              JSON.stringify(peer) !== JSON.stringify(local)
            ) {
              explicitReturns.set(path, {
                path,
                layer: edit.diff.layer,
                base,
                local,
                remote: peer,
                source: "server",
              });
            }
          }
        }
        for (const conflict of explicitReturns.values()) {
          merge.merged = resolveConflictChoice(merge.merged, conflict, "local");
        }
        const queuedDiffs = computeDomainDiffs(remote, merge.merged);
        const applied = applyDomainDiffsToAppState(
          serverState,
          queuedDiffs,
          [],
        );
        if (!applied.ok) {
          this.#pendingBlocked = true;
          return;
        }
        const existing = [
          ...(series.main.syncMeta.pendingConflicts ?? []),
          ...(this.#pendingConflicts?.conflicts ?? []),
        ];
        const conflicts = this.#reevaluateConflicts(
          [existing],
          merge.merged,
          remote,
          [...merge.conflicts, ...explicitReturns.values()],
        );
        const nextOperation: OutboxOperation | null =
          !conflicts.length && queuedDiffs.length
            ? {
                operationId: this.#createId(),
                baseRevision: serverRevision,
                diffs: queuedDiffs,
                createdAt: this.#now(),
                status: "in-flight",
              }
            : null;
        const meta: SyncMeta = {
          ...series.main.syncMeta,
          serverRevision,
          inFlight: nextOperation,
          queuedDiffs: nextOperation ? [] : queuedDiffs,
          pendingConflicts: conflicts,
          unsyncedSince:
            queuedDiffs.length || conflicts.length ? this.#now() : null,
          consecutiveFailures: 0,
          lastErrorKind: null,
          lastErrorMessage: null,
        };
        const next: LocalFirstSnapshot = {
          localState: merge.merged,
          committedBase: remote,
          syncMeta: meta,
        };
        const guard: WriteGuard = {
          expected: saveGeneration,
          consume: {
            series: durable,
            main: series.main,
            throughSeq: tail.seq,
            onAbortReady: (abort) => {
              this.#abortPendingCommit = abort;
            },
          },
        };
        const savedOk = await this.#store.commitAtomic(
          next,
          () => current() && !this.#unwritten.length,
          guard,
        );
        this.#abortPendingCommit = undefined;
        if (!savedOk || !current()) return;
        this.#gate = guard.gate ?? createEmptyGate();
        this.#knownGeneration = this.#gate.saveGeneration;
        this.#lastStoredMain = { ...next, gate: this.#gate };
        this.#lastPersistedLocalDoc = next.localState;
        this.#committedBase = remote;
        this.#committedServerState = serverState;
        this.#fullStateRevision = serverRevision;
        this.#ownConfirmedRevision = serverRevision;
        this.#baseChanges += 1;
        this.#outbox = this.#createOutbox(meta);
        this.#setPendingConflicts(
          conflicts.length
            ? { conflicts, serverRevision, remoteDocument: remote }
            : null,
        );
        const arrivedDuringCommit = this.#unwritten;
        this.#unwritten = [];
        this.#pendingSeries = null;
        this.#heldCopy = null;
        this.#heldSnapshot = null;
        this.#unresolvedOperationId = null;
        this.#pendingEdits = [];
        this.#pendingWriteFailed = false;
        this.#pendingResendStopped = false;
        this.#inheritedPendingSend = null;
        this.#sendOutlivedOutbox = false;
        this.#localDoc = next.localState;
        this.#currentState = applied.nextState;
        if (arrivedDuringCommit.length) {
          // The transaction was already committed when these inputs arrived.
          // Retain them as edits behind the durable candidate and keep any
          // competing value visible instead of sweeping them into the deletion.
          const later = this.#outdatedPendingMerge(
            { merged: next.localState, conflicts, autoMergedPaths: [] },
            groupPendingEdits(arrivedDuringCommit),
          );
          const afterCommit = applyDomainDiffsToAppState(
            serverState,
            computeDomainDiffs(remote, later.merged),
            [],
          );
          if (!afterCommit.ok) {
            this.#unwritten = arrivedDuringCommit;
            this.#pendingWriteFailed = true;
            this.#pendingBlocked = true;
            return;
          }
          this.#localDoc = later.merged;
          this.#currentState = afterCommit.nextState;
          this.#setPendingConflicts(
            later.conflicts.length
              ? {
                  conflicts: later.conflicts,
                  serverRevision,
                  remoteDocument: remote,
                }
              : null,
          );
          this.#outbox = this.#createOutbox({
            ...meta,
            queuedDiffs: computeDomainDiffs(
              nextOperation ? next.localState : remote,
              later.merged,
            ),
            pendingConflicts: later.conflicts,
            unsyncedSince: meta.unsyncedSince ?? this.#now(),
          });
          this.#localEditGen += 1;
          this.#scheduleLocalPersist();
          this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
        }
        this.#tabs.broadcastUpdate();
        if (this.#pendingConflicts) this.#onConflicts?.(this.#pendingConflicts);
        else if (queuedDiffs.length) this.#scheduleServerFlush(0);
      });
    } finally {
      this.#abortPendingCommit = undefined;
      this.#pendingBusy = false;
      this.#emit();
    }
  }

  /**
   * Convenience helper for live payroll edits.
   */
  applyPayrollEdit(plan: PayrollPlan, kind: EditKind = "text-or-number"): void {
    if (!this.#currentState) return;
    const next = applyPayrollPlanToState(this.#currentState, plan);
    const nextDoc = appStateToLocalFirstDocument(next);
    if (
      this.#touchesConflict(
        nextDoc,
        computeDomainDiffs(this.#localDoc, nextDoc),
      )
    )
      return;
    this.applyStateEdit(next, kind);
  }

  /**
   * Immediately flushes pending local persistence and triggers a Single-Flight
   * Outbox send (called on blur, route change, tab hidden, or online recovery).
   */
  async flushNow(): Promise<void> {
    if (this.#isAuthRevoked()) return;
    this.#clearTimers();
    if (this.#localStoreUnverified && this.#currentState) {
      await this.reloadFromLocalStore();
    } else {
      await this.hydrateFromLocal();
    }
    if (this.#isAuthRevoked()) return;
    if (!this.#currentState && !this.hasPendingEdits()) return;
    if (this.#pendingSeries && this.#pendingEdits.length) {
      await this.retryPendingEdits();
      this.#sendOutlivedOutbox = true;
      this.#emit();
      return;
    }
    await this.#persistAtomic();
    if (this.#isAuthRevoked() || !this.#hasActiveSessionOwnership()) return;
    this.#tabs.broadcastUpdate();
    await this.#runOutboxStep();
  }

  #enqueueIdbOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#idbQueue.then(fn, fn);
    this.#idbQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  #readPurgePending():
    { ok: true; pendingToken: string | null } | { ok: false } {
    if (!this.#purgeStorage) return { ok: true, pendingToken: null };
    try {
      const raw = this.#purgeStorage.getItem(LOCAL_FIRST_PURGE_PENDING_KEY);
      return {
        ok: true,
        pendingToken: raw && raw.length > 0 ? raw : null,
      };
    } catch {
      return { ok: false };
    }
  }

  #setPurgePendingToken(token: string): boolean {
    if (!this.#purgeStorage) return true;
    try {
      this.#purgeStorage.setItem(LOCAL_FIRST_PURGE_PENDING_KEY, token);
      return true;
    } catch {
      return false;
    }
  }

  #clearPurgePendingIfMatches(expected: string): boolean {
    if (!this.#purgeStorage) return true;
    try {
      const current = this.#purgeStorage.getItem(LOCAL_FIRST_PURGE_PENDING_KEY);
      if (current === expected) {
        this.#purgeStorage.removeItem(LOCAL_FIRST_PURGE_PENDING_KEY);
      }
      return true;
    } catch {
      return false;
    }
  }

  #readSessionToken(): { ok: true; token: string | null } | { ok: false } {
    if (!this.#purgeStorage) return { ok: true, token: null };
    try {
      return {
        ok: true,
        token: this.#purgeStorage.getItem(LOCAL_FIRST_SESSION_TOKEN_KEY),
      };
    } catch {
      return { ok: false };
    }
  }

  #ensureSessionToken(): string | undefined {
    if (!this.#purgeStorage) return undefined;
    try {
      const existing = this.#purgeStorage.getItem(
        LOCAL_FIRST_SESSION_TOKEN_KEY,
      );
      if (existing) {
        if (this.#activeSessionToken !== existing) {
          // Another tab owns a different session generation; never silently adopt
          // a foreign token during persistence or overwrite its IDB data.
          return undefined;
        }
        return existing;
      }
      if (this.#activeSessionToken !== null) {
        // This tab belonged to an older session whose token was removed/invalidated;
        // never mint a fresh token on behalf of an invalidated session.
        return undefined;
      }
      const created = this.#createId();
      this.#purgeStorage.setItem(LOCAL_FIRST_SESSION_TOKEN_KEY, created);
      this.#activeSessionToken = created;
      return created;
    } catch {
      return undefined;
    }
  }

  #invalidateSessionTokenIfMatches(expectedToken: string | undefined): boolean {
    if (!this.#purgeStorage) return true;
    try {
      const current = this.#purgeStorage.getItem(LOCAL_FIRST_SESSION_TOKEN_KEY);
      if (
        expectedToken !== undefined &&
        current !== null &&
        current !== expectedToken
      ) {
        // Another tab has already re-authenticated with a newer session token;
        // do NOT invalidate the newer session's shared token or set purge-pending.
        return false;
      }
      this.#purgeStorage.removeItem(LOCAL_FIRST_SESSION_TOKEN_KEY);
      return true;
    } catch {
      // Fall back to rotating token if removeItem fails.
      try {
        this.#purgeStorage.setItem(
          LOCAL_FIRST_SESSION_TOKEN_KEY,
          this.#createId(),
        );
      } catch {
        // Both removeItem and setItem failed.
      }
      return true;
    }
  }

  #clearTargetForPendingMarker(marker: string): ClearMode {
    if (marker === "*" || marker === "1") return { mode: "all" };
    if (marker === "legacy") return { mode: "legacy-without-token" };
    return { mode: "token", token: marker };
  }

  revokeAndClearLocal(): Promise<boolean> {
    if (this.#isAuthRevoked() && this.#revokePromise) {
      return this.#revokePromise;
    }
    // Never infer the revocation target from shared storage at revocation time:
    // if this tab never held a session token, a token currently in storage may
    // belong to a newer re-authenticated session in another tab.
    const tokenToRevoke = this.#activeSessionToken ?? undefined;
    this.#authRevoked = true;
    this.#revokeEpoch += 1;
    this.#abortPendingCommit?.();
    this.#activeSessionToken = null;
    this.#localStoreUnverified = false;
    this.#observedForeignGeneration = false;
    this.#clearTimers();
    this.#hydratePromise = null;
    this.#currentState = null;
    this.#committedServerState = null;
    this.#localDoc = createEmptyDocument();
    this.#committedBase = createEmptyDocument();
    this.#lastPersistedLocalDoc = null;
    this.#pendingConflicts = null;
    this.#localEditGen = 0;
    this.#persistedEditGen = 0;
    this.#ownConfirmedRevision = 0;
    this.#fullStateRevision = 0;
    this.#heldCopy = null;
    this.#heldSnapshot = null;
    this.#lastStoredMain = null;
    this.#unresolvedOperationId = null;
    this.#pendingSeries = null;
    this.#unwritten = [];
    this.#pendingEdits = [];
    this.#pendingBlocked = false;
    this.#pendingWriteFailed = false;
    this.#pendingResendStopped = false;
    this.#inheritedPendingSend = null;
    this.#peerPending = false;
    this.#gate = createEmptyGate();
    this.#knownGeneration = 0;
    this.#foreignAdvances += 1;
    this.#outbox = this.#createOutbox(createEmptySyncMeta(0));
    let clearTarget: ClearMode;
    let pendingMarker: string | null = null;
    let markerWritten = false;
    if (!this.#purgeStorage) {
      clearTarget = { mode: "all" };
    } else if (tokenToRevoke !== undefined) {
      const ownsCurrentSession =
        this.#invalidateSessionTokenIfMatches(tokenToRevoke);
      pendingMarker = tokenToRevoke;
      markerWritten = ownsCurrentSession
        ? this.#setPurgePendingToken(pendingMarker)
        : false;
      clearTarget = { mode: "token", token: tokenToRevoke };
    } else {
      // This tab never held a session token, so it never wrote a tokenized IDB
      // snapshot. Only clear token-less legacy snapshots and never invalidate
      // another tab's active session token.
      const currentShared = this.#readSessionToken();
      if (currentShared.ok && currentShared.token === null) {
        pendingMarker = "legacy";
        markerWritten = this.#setPurgePendingToken(pendingMarker);
      }
      clearTarget = { mode: "legacy-without-token" };
    }
    const run = this.#enqueueIdbOp(async () => {
      const clearResult = await this.#store.clear(clearTarget);
      const ok = clearResult !== "failed";
      if (ok && markerWritten && pendingMarker) {
        this.#clearPurgePendingIfMatches(pendingMarker);
      }
      return ok;
    });
    this.#revokePromise = run;
    return run;
  }

  dispose(): void {
    this.#clearTimers();
    this.#tabs.close();
    this.#listeners.clear();
  }

  /** Returns whether the current snapshot is stored on this device. */
  async #persistAtomic(retried = false): Promise<boolean> {
    if (this.#heldCopy?.halted && !this.#localStoreUnverified)
      return this.#persistHeldCopy();
    if (
      this.#isAuthRevoked() ||
      this.#localStoreUnverified ||
      this.#heldCopy !== null ||
      this.#pendingSeries !== null ||
      this.#pendingBlocked
    )
      return false;
    const revokeEpochAtStart = this.#revokeEpoch;
    const genAtStart = this.#localEditGen;
    const sessionToken = this.#ensureSessionToken();
    if (this.#purgeStorage && !sessionToken) {
      this.#onEscalation?.({
        reason: "idb-write-failure",
        detail: "セッショントークンを保存できませんでした。",
        at: this.#now(),
      });
      return false;
    }
    const snap = this.snapshot();
    if (sessionToken) {
      snap.syncMeta = { ...snap.syncMeta, sessionToken };
    }
    const isGenerationStillActive = (): boolean => {
      if (
        this.#isAuthRevoked() ||
        this.#revokeEpoch !== revokeEpochAtStart ||
        this.#heldCopy !== null ||
        this.#pendingSeries !== null ||
        this.#pendingBlocked
      ) {
        return false;
      }
      if (this.#purgeStorage && sessionToken) {
        const currentToken = this.#readSessionToken();
        if (!currentToken.ok || currentToken.token !== sessionToken) {
          return false;
        }
      }
      return true;
    };
    let stale = false as boolean;
    let peerPending = false as boolean;
    const ok = await this.#enqueueIdbOp(async () => {
      if (!isGenerationStillActive()) {
        return false;
      }
      const guard: WriteGuard = { expected: this.#knownGeneration };
      const written = await this.#store.commitAtomic(
        snap,
        isGenerationStillActive,
        guard,
      );
      stale = guard.stale === true;
      peerPending = guard.pending === true;
      if (written && guard.gate && this.#revokeEpoch === revokeEpochAtStart) {
        this.#gate = guard.gate;
        this.#knownGeneration = guard.gate.saveGeneration;
      }
      return written;
    });
    if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
      return false;
    }
    if (peerPending) this.#notePeerPending();
    if (stale) {
      // Never write over a newer version: take it in first, then try once more.
      if (retried) return false;
      await this.reloadFromLocalStore();
      return this.#persistAtomic(true);
    }
    if (ok) {
      if (genAtStart > this.#persistedEditGen) {
        this.#persistedEditGen = genAtStart;
      }
      this.#lastStoredMain = { ...snap, gate: this.#gate };
      this.#lastPersistedLocalDoc = structuredClone(snap.localState);
      this.#tabs.broadcastUpdate();
    }
    return ok;
  }

  #scheduleLocalPersist(): void {
    if (this.#localTimer !== undefined) {
      globalThis.clearTimeout(this.#localTimer);
    }
    this.#localTimer = globalThis.setTimeout(() => {
      this.#localTimer = undefined;
      void (async () => {
        if (this.#localStoreUnverified && this.#currentState) {
          await this.reloadFromLocalStore();
        }
        await this.#persistAtomic();
      })();
    }, SYNC_DEBOUNCE_MS.localPersist) as unknown as number;
  }

  #scheduleServerFlush(delayMs: number): void {
    if (this.#serverTimer !== undefined) {
      globalThis.clearTimeout(this.#serverTimer);
    }
    this.#serverTimer = globalThis.setTimeout(() => {
      this.#serverTimer = undefined;
      void (async () => {
        if (this.#localStoreUnverified && this.#currentState) {
          await this.reloadFromLocalStore();
        }
        await this.#runOutboxStep();
      })();
    }, delayMs) as unknown as number;
  }

  #isAuthRevoked(): boolean {
    return this.#authRevoked;
  }

  #handleAuthRevoked(): void {
    void this.revokeAndClearLocal();
    this.#onAuthRevoked?.();
  }

  /** Records the outcome of a send that later edits were frozen behind. */
  async #finishInheritedSend(permanent: boolean): Promise<void> {
    const series = this.#inheritedPendingSend;
    if (!series || this.#pendingSeries !== series) return;
    await this.retryPendingEdits();
    const current = () =>
      this.#pendingSeries === series && this.#hasActiveSessionOwnership();
    if (!current()) return;
    const saved = await this.#store.updatePendingResend(
      series,
      { stage: "finish", permanent },
      current,
    );
    if (current() && saved === "written") {
      this.#inheritedPendingSend = null;
      this.#pendingResendStopped = permanent;
    }
  }

  /** Sends a held operation unchanged, and reports only a formal answer. */
  async #resendHeld(
    op: OutboxOperation,
    key: AnswerKey,
  ): Promise<"committed" | "rejected" | "halted" | "unknown"> {
    const transport = this.#createGatedTransport(key, "held");
    const locked = await this.#tabs.runAsSender(async () => {
      const outcome = await transport.send(op);
      let check: OperationCheckResult | null = null;
      if (outcome.kind === "failed" && outcome.status === 409) {
        try {
          check = await transport.checkOperation(op.operationId);
        } catch (error) {
          return error instanceof OperationCheckError &&
            error.halt &&
            (await this.#haltLookups(op.operationId, key, error.message))
            ? ("halted" as const)
            : ("unknown" as const);
        }
        if (check === null) return "unknown" as const;
      }
      let answer: "committed" | "rejected";
      if (outcome.kind === "confirmed" || check?.found) answer = "committed";
      else if (
        outcome.kind === "failed" &&
        !outcome.offline &&
        !outcome.timeout &&
        outcome.status !== undefined &&
        (check !== null ||
          !classifySyncFailure({ status: outcome.status }).retryable)
      )
        answer = "rejected";
      else return "unknown" as const;
      const mark = answer === "rejected" ? "rejected" : undefined;
      const reflected = await this.#reflect(op.operationId, key, mark);
      return reflected === "latest" ? answer : ("unknown" as const);
    });
    return locked.acquired ? locked.value : "unknown";
  }

  /** Only this adapter sees the raw transport. One key covers the whole
   * attempt, including a resend after a miss and a fresh lookup after 409. */
  #createGatedTransport(
    key: AnswerKey,
    source:
      SingleFlightOutbox | "held" | "reconcile" | { resend: FrozenSeries },
  ): OutboxTransport {
    const boundEpoch = this.#revokeEpoch;
    const isBound = () =>
      this.#revokeEpoch === boundEpoch && this.#hasActiveSessionOwnership();
    const inner =
      this.#customTransport ??
      createHttpDiffTransport(this.#fetchImpl, () => {
        if (isBound()) {
          this.#handleAuthRevoked();
        } else if (this.#revokeEpoch === boundEpoch) {
          // Cross-tab generation already moved on; revoke only this stale tab
          // locally without firing onAuthRevoked (forget(localStorage)) against the newer tab.
          void this.revokeAndClearLocal();
        }
      });
    const owner = source instanceof SingleFlightOutbox ? source : undefined;
    const resend =
      typeof source === "object" && "resend" in source ? source.resend : null;
    const sessionToken = this.#activeSessionToken;
    // Held copies and series are sent only after a lookup that found nothing.
    let missed = !owner;
    const current = () => isBound() && (!owner || this.#outbox === owner);
    const lookUp = async (operationId: string) => {
      if (!current()) return null;
      const check = await this.#startIfLatest(
        operationId,
        key,
        source === "reconcile" ? "reconcile" : "lookup",
        () => inner.checkOperation(operationId),
      );
      missed ||= check?.found === false;
      return check;
    };
    const send = async (op: OutboxOperation): Promise<OutboxSendOutcome> => {
      if (
        source === "reconcile" ||
        !current() ||
        (owner && owner.meta().inFlight?.operationId !== op.operationId)
      )
        return { kind: "superseded" };
      const attempt: SendAttempt = {
        id: crypto.randomUUID(),
        stage: "reserve",
        missed,
      };
      // Stored in a transaction of its own: a right that is not on disk
      // before the request leaves would not survive a closed tab.
      const reserved = await this.#startIfLatest(
        op.operationId,
        key,
        "post",
        () => Promise.resolve(true),
        resend,
        attempt,
      );
      if (attempt.spent === "until-lookup") {
        let check: OperationCheckResult | null;
        try {
          check = await lookUp(op.operationId);
        } catch {
          // The next step asks again, and stops if that cannot help.
          return { kind: "ambiguous" };
        }
        if (check === null) return { kind: "superseded" };
        return check.found
          ? { kind: "confirmed", newRevision: check.newRevision }
          : send(op);
      }
      // Its fate stays open: look it up again later, but never send it.
      if (attempt.spent) return { kind: "ambiguous" };
      if (!reserved) return { kind: "superseded" };
      attempt.stage = "use";
      const sent = await this.#startIfLatest(
        op.operationId,
        key,
        "post",
        async () => {
          // An edit made meanwhile freezes behind this very send.
          if (!resend) this.#normalSendingId = op.operationId;
          try {
            return await inner.send(op);
          } finally {
            if (!resend && this.#normalSendingId === op.operationId)
              this.#normalSendingId = null;
          }
        },
        resend,
        attempt,
      );
      // A formal refusal of this very request, whether or not edits wait
      // behind it. Stored before anyone acts on it.
      if (sent?.kind === "failed" && sent.status === 422) {
        await this.#enqueueIdbOp(() =>
          this.#store.recordRejected(
            { sessionToken, operationId: op.operationId, status: 422 },
            isBound,
          ),
        );
      } else if (sent === null) {
        await this.#settleAttempt(op.operationId, attempt, "unsent");
      } else if (sent.kind === "ambiguous" && sent.unresolved) {
        await this.#settleAttempt(op.operationId, attempt, "unresolved");
      } else if (
        sent.kind === "confirmed" ||
        (sent.kind === "failed" && sent.status !== undefined)
      ) {
        await this.#settleAttempt(op.operationId, attempt, "answered");
      } else {
        this.#lostAttemptId = attempt.id;
        globalThis.setTimeout(() => {
          void this.#settleAttempt(op.operationId, attempt, "answered");
        }, SETTLE_LOST_MS);
      }
      return sent ?? { kind: "superseded" };
    };
    return { send, checkOperation: lookUp };
  }

  #hasActiveSessionOwnership(): boolean {
    if (this.#isAuthRevoked() || this.#localStoreUnverified) return false;
    if (!this.#purgeStorage) return true;
    if (this.#activeSessionToken === null) return false;
    const current = this.#readSessionToken();
    return current.ok && current.token === this.#activeSessionToken;
  }

  async #runOutboxStep(): Promise<void> {
    if (
      this.#isAuthRevoked() ||
      this.#pendingConflicts !== null ||
      this.#heldCopy?.halted ||
      this.#pendingBlocked ||
      (this.#pendingSeries !== null && this.#pendingEdits.length > 0) ||
      this.#peerPending ||
      !this.#hasActiveSessionOwnership()
    )
      return;
    const stepEpoch = this.#revokeEpoch;
    const stepOutbox = this.#outbox;
    const lockResult = await this.#tabs.runAsSender(async () => {
      if (
        this.#revokeEpoch !== stepEpoch ||
        this.#outbox !== stepOutbox ||
        this.pendingConflicts() !== null ||
        !this.#hasActiveSessionOwnership()
      ) {
        return { state: "idle" as const, retryAfterMs: null };
      }
      // Store the operation id before the request leaves: after a crash it is the
      // only way to learn whether the server committed it.
      if (stepOutbox.prepare()) {
        const stored = await this.#persistAtomic();
        if (
          this.#revokeEpoch !== stepEpoch ||
          this.pendingConflicts() !== null ||
          !this.#hasActiveSessionOwnership()
        )
          return { state: "idle" as const, retryAfterMs: null };
        if (this.#outbox !== stepOutbox) {
          // Nothing was sent; the rebuilt queue carries these edits.
          this.#scheduleServerFlush(0);
          return { state: "idle" as const, retryAfterMs: null };
        }
        if (!stored) {
          // onWriteFailure already asked the user to check; keep it queued.
          this.#scheduleServerFlush(UNSTORED_RETRY_MS);
          return { state: "idle" as const, retryAfterMs: null };
        }
      }
      await this.#readGate();
      const operationId = stepOutbox.meta().inFlight?.operationId;
      if (
        this.#revokeEpoch !== stepEpoch ||
        this.#outbox !== stepOutbox ||
        this.#isHalted(operationId)
      )
        return { state: "idle" as const, retryAfterMs: null };
      if (this.#gate.operations[operationId ?? ""]?.state === "resumed")
        stepOutbox.checkFirst();
      const key: AnswerKey = {
        foreign: this.#foreignAdvances,
        ticket: this.#ticketOf(operationId ?? ""),
      };
      const before = stepOutbox.meta();
      const baseBeforeStep = before.serverRevision;
      const sentDiffs = before.inFlight?.diffs ?? before.queuedDiffs;
      const result = await stepOutbox.step(
        this.#createGatedTransport(key, stepOutbox),
      );
      if (this.#isAuthRevoked() || this.#revokeEpoch !== stepEpoch) {
        return { state: "idle" as const, retryAfterMs: null };
      }
      if (this.#outbox !== stepOutbox) {
        this.#sendOutlivedOutbox = result.state !== "idle";
        this.#resendAfterRefresh = result.state === "confirmed";
        return { state: "idle" as const, retryAfterMs: null };
      }
      if (this.#pendingSeries) {
        if (result.state === "halted" && operationId !== undefined)
          await this.#haltLookups(
            operationId,
            key,
            result.reason ?? "operation-check-halted",
          );
        await this.#finishInheritedSend(
          stepOutbox.meta().lastErrorKind === "permanent",
        );
        this.#sendOutlivedOutbox = true;
        this.#emit();
        return { state: "idle" as const, retryAfterMs: null };
      }
      if (
        result.state === "superseded" &&
        operationId !== undefined &&
        this.#refusedRejectedId === operationId
      ) {
        // Another attempt was refused for good: stop as if it were this one.
        this.#outbox = this.#createOutbox({
          ...before,
          queuedDiffs: stepOutbox.meta().queuedDiffs,
          lastErrorKind: "permanent",
          lastErrorMessage: "HTTP 422",
        });
        await this.#persistAtomic();
        this.#escalateHalt("HTTP 422");
        return { state: "idle" as const, retryAfterMs: null };
      }
      const answered =
        result.state !== "idle" &&
        result.state !== "busy" &&
        result.state !== "superseded";
      if (
        operationId !== undefined &&
        (answered || result.state === "superseded")
      ) {
        const mark =
          result.rejected || result.state === "stopped"
            ? ("rejected" as const)
            : undefined;
        let reflected: "latest" | "moved" | "replaced" = "moved";
        if (result.state === "halted") {
          const reason = result.reason ?? "operation-check-halted";
          if (await this.#haltLookups(operationId, key, reason))
            reflected = "latest";
        } else if (answered) {
          reflected = await this.#reflect(operationId, key, mark);
        }
        if (this.#revokeEpoch !== stepEpoch || this.#outbox !== stepOutbox)
          return { state: "idle" as const, retryAfterMs: null };
        // A confirmation of an operation that the stored copy never heard of
        // goes on: the guarded write below merges with that copy first.
        if (
          reflected !== "latest" &&
          !(reflected === "replaced" && result.state === "confirmed")
        ) {
          // An answer or a candidate of an older version: apply none of it,
          // and leave the stored values and the booked retry alone.
          this.#outbox = this.#createStoredOutbox({
            ...before,
            queuedDiffs: stepOutbox.meta().queuedDiffs,
          });
          this.#sendOutlivedOutbox = true;
          await this.reloadFromLocalStore();
          this.#emit();
          return { state: "idle" as const, retryAfterMs: null };
        }
        // Only a canonical read can show whether the base has really moved.
        if (result.rejected) this.#sendOutlivedOutbox = true;
      }
      if (result.state === "confirmed") {
        // Advance committedBase to match the confirmed server revision
        // only when no newer local diffs remain queued.
        const meta = stepOutbox.meta();
        this.#baseChanges += 1;
        if (baseBeforeStep === this.#fullStateRevision) {
          this.#fullStateRevision = meta.serverRevision;
          this.#ownConfirmedRevision = meta.serverRevision;
        }
        if (meta.queuedDiffs.length === 0 && !meta.inFlight) {
          this.#committedBase = structuredClone(this.#localDoc);
        } else if (this.#currentState) {
          this.#committedBase = this.#advanceDocument(
            this.#currentState,
            this.#committedBase,
            sentDiffs,
          );
        }
      }
      const after = stepOutbox.meta().inFlight;
      if (after?.status === "ambiguous") {
        this.#unresolvedOperationId = after.operationId;
      } else if (!after) {
        this.#unresolvedOperationId = null;
      }
      await this.#persistAtomic();
      return result;
    });

    if (!lockResult.acquired || this.#revokeEpoch !== stepEpoch) return;
    if (this.#outbox !== stepOutbox) {
      if (this.#sendOutlivedOutbox) this.#emit();
      return;
    }

    const { state, retryAfterMs, rejected } = lockResult.value;
    const meta = this.#outbox.meta();

    if (state === "stopped") {
      if (this.#isAuthRevoked()) return;
      this.#onEscalation?.({
        reason: "permanent-error",
        detail: meta.lastErrorMessage ?? "Permanent sync failure",
        at: this.#now(),
      });
      return;
    }

    if (state === "halted" || rejected) this.#emit();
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

    if (state === "confirmed") {
      this.#emit();
      if (retryAfterMs === 0) {
        this.#scheduleServerFlush(0);
      }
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

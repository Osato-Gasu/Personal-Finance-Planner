import { checked } from "../../../sync/client";
import {
  SaveCoordinator,
  archivedFullWrite,
  fullWriteMatchesServer,
  needsLegacyRatioCheck,
  operationResult,
  pendingDisplayBase,
  restoredLocalDocument,
} from "./save-coordinator";
import { businessState as parseFullOperation } from "../../../sync/state";
import { comparableJson } from "../../../data/file-storage";
import { isActualPath } from "../../../domain/savings-actuals";
import type { PayrollPlan } from "../../../domain/payroll";
import { endOutdatedSinglePayments } from "../../../domain/take-home-bonus-insurance";
import type { SyncOperation } from "../../../sync/state";
import type { AppState } from "../../../domain/state";
import { appStateToLocalFirstDocument } from "../../../sync/local-first-projection";
import {
  applyDomainDiffs,
  applyDomainDiffsToAppState,
  upgradeLegacyRatioDiff,
} from "../../../sync/diff-api";
export { appStateToLocalFirstDocument };
import {
  AtomicLocalStore,
  createIndexedDbBackend,
  LOCAL_FIRST_DB_NAME,
  MemoryLocalFirstBackend,
  type ClearMode,
  type LocalFirstIdbBackend,
  type OlderVersionListener,
  type WriteFailureEvent,
  type WriteGuard,
} from "./idb-store";
import {
  isGone,
  keysBelow,
  pathsOverlap,
  readDocValueAtPath,
  readInRecord,
  recordPathOf,
  writeDocValueAtPath,
} from "./document-path";
import { classifySyncFailure, computeBackoffMs } from "./error-classifier";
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
  changedItems,
  chosenCandidate,
  creditEdits,
  isBlockedByInner,
  isOwnCandidate,
  isSame,
  joinConflicts,
  joinStamps,
  keepAskedRecords,
  rebaseEdits,
  retypeCandidate,
  stampEdits,
  unseenReturns,
  writeIntoCandidates,
  type OwnEdits,
} from "./tab-edits";
import {
  createEmptyDocument,
  createEmptyGate,
  createEmptySyncMeta,
  SYNC_DEBOUNCE_MS,
  type ConflictChoice,
  type ConflictItem,
  type EditKind,
  type EditStamps,
  type LocalFirstDocument,
  type LocalFirstSnapshot,
  type DomainDiff,
  type MergeResult,
  type OperationGate,
  type SendRight,
  type SendRights,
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
  // Ended here too, not only on the server: an amount changed and changed back
  // before it is sent must not keep a confirmation (TASK-191).
  return endOutdatedSinglePayments(state, { ...state, payrollPlans });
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
  /** Asked before a copy of an earlier app version is converted. */
  onOlderVersion?: OlderVersionListener;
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

/** One choice, ready to be stored. */
interface Resolution {
  path: string;
  remaining: ConflictItem[];
  apply: (doc: LocalFirstDocument) => LocalFirstDocument;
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
  /** "conflict": its 409 is on record, and nothing was found since. */
  spent?: "for-good" | "until-lookup" | "conflict";
  /** The right to restore when nothing is sent after all. */
  previous?: SendRight | undefined;
  /** This one repeats an earlier POST: no other may follow by itself. */
  repeats?: boolean;
}

/** After a repeated POST: did it end without telling what to do next? */
function isExhausted(
  outcome: Extract<OutboxSendOutcome, { kind: "ambiguous" | "failed" }>,
  previous: SendRight | undefined,
): boolean {
  if (outcome.kind === "ambiguous") return true;
  // An explicitly resumed operation may be settled by its 409.
  if (outcome.status === 409) return previous?.resumed !== true;
  // A server that says it is unavailable is asked again later, as before.
  return outcome.status === undefined;
}

/**
 * A closing page sees its open request fail like a lost connection. Such an end
 * is stored only once the tab has outlived it by this much.
 */
const SETTLE_LOST_MS = 1000;
/** How often edits are stored again after the stored version had moved. */
const REFUSED_WRITE_RETRIES = 3;
const STALE_WRITE_RETRIES = 8;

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

// Main accepts a cashflow stamp only inside the full payload. Its ID is
// visible in /api/state, not in the diff receipt index.
function usesCashflowStamp(op: OutboxOperation): boolean {
  return (
    op.kind === "full" &&
    !!(JSON.parse(op.payload) as Partial<AppState>).cashflow
  );
}

function checkFullStamp(
  data: unknown,
  op: OutboxOperation,
): OperationCheckResult {
  const current = checked(data);
  const stamp = usesCashflowStamp(op)
    ? parseFullOperation(current.payload).cashflow?.operation
    : current.operation;
  const expected = op.baseRevision + 1;
  if (
    current.revision >= expected &&
    stamp?.id === op.operationId &&
    stamp.revision === expected
  )
    return { found: true, newRevision: expected };
  // A later version may replace the stamp. Its absence there cannot
  // establish that this operation missed its own revision.
  if (current.revision > expected || current.revision < op.baseRevision)
    throw new OperationCheckError("full-operation-unconfirmed", true);
  return { found: false };
}

/**
 * Default HTTP transport targeting Phase 2 Worker endpoints:
 * - POST /api/diff or /api/save
 * - GET /api/ops/<operationId> for diffs, /api/state for full writes
 */
export function createHttpDiffTransport(
  fetchImpl: typeof fetch = fetch,
  onAuthRevoked?: () => void,
): OutboxTransport {
  return {
    async send(op: OutboxOperation): Promise<OutboxSendOutcome> {
      try {
        const res = await fetchImpl(
          op.kind === "full" ? "/api/save" : "/api/diff",
          {
            method: "POST",
            signal: AbortSignal.timeout(30_000),
            headers: {
              "Content-Type": "application/json",
              "X-Pfp-Contract": "2",
              ...(op.kind === "full" && op.burdenRatioIntent
                ? { "X-Pfp-Burden-Ratio-Intent": op.burdenRatioIntent }
                : {}),
              ...(op.kind === "full" && !usesCashflowStamp(op)
                ? { "X-Pfp-Operation-Id": op.operationId }
                : {}),
              "If-Match": `"${String(op.baseRevision)}"`,
            },
            body:
              op.kind === "full"
                ? op.payload
                : JSON.stringify({
                    operationId: op.operationId,
                    baseRevision: op.baseRevision,
                    diffs: op.diffs.map(upgradeLegacyRatioDiff),
                  }),
            credentials: "same-origin",
            redirect: "manual",
          },
        );
        if (isAuthRevokedResponse(res)) {
          onAuthRevoked?.();
          return {
            kind: "failed",
            status: res.status || 403,
            message: "認証を確認できないため副本を消去しました。",
          };
        }
        if (res.ok) {
          const data = (await res.json()) as {
            newRevision?: number;
            revision?: number;
          };
          if (op.kind === "full")
            return data.revision === op.baseRevision + 1
              ? { kind: "confirmed", newRevision: data.revision }
              : { kind: "ambiguous" };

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
      } catch {
        return { kind: "ambiguous" };
      }
    },

    async checkOperation(operationId, operation) {
      if (operation && operation.operationId !== operationId) return null;
      const full = operation?.kind === "full" ? operation : undefined;
      const res = await fetchImpl(
        full ? "/api/state" : `/api/ops/${operationId}`,
        {
          method: "GET",
          signal: AbortSignal.timeout(30_000),
          headers: { Accept: "application/json" },
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
        },
      );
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
      const data: unknown = await res.json();
      return full
        ? checkFullStamp(data, full)
        : parseOperationCheck(data, operationId);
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

function isOffline(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "onLine" in navigator &&
    !navigator.onLine
  );
}

const UNSTORED_RETRY_MS = 5000;
const STALLED_UNSYNCED_MS = 3 * 60 * 1000;
/** Nothing tells a tab that another one let go of the sender lock: ask again. */
const SENDER_LOCK_RETRY_MS = 1000;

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
  readonly #saves: SaveCoordinator;
  get #outbox(): SingleFlightOutbox {
    return this.#saves.outbox;
  }
  set #outbox(value: SingleFlightOutbox) {
    this.#saves.outbox = value;
  }
  #localTimer: number | undefined;
  #serverTimer: number | undefined;
  #retryTimer: number | undefined;
  /** Booked when another tab held the sender lock; that was no send attempt. */
  #senderTimer: number | undefined;
  /** The backoff that a repeated step keeps to, by its stored failure count. */
  #backoff = { failures: 0, until: 0 };
  #disposed = false;
  #pendingConflicts: ConflictReport | null = null;
  /** The generation each listed conflict was shown in (see resolveConflict). */
  readonly #conflictGenerations = new WeakMap<ConflictItem, string>();
  /**
   * Counts the shared versions of others that this tab came across. Its own
   * saves do not count: the screen already shows what they stored.
   */
  #foreignVersions = 0;
  #hydratePromise: Promise<LocalFirstSnapshot | null> | null = null;
  #localEditGen = 0;
  #persistedEditGen = 0;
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
  /** The send rights as last seen by #readGate(). */
  #rights: SendRights = {};
  /** Save generation that this tab's document reflects. */
  #knownGeneration = 0;
  /** Edits of this tab since its last save, by item. */
  #ownEdits: OwnEdits = new Map();
  /** Every edit this tab ever made: what it knows without having read it. */
  readonly #ownIds = new Set<string>();
  /** The last stored edit of each item, as of #knownGeneration. */
  #stamps: EditStamps = {};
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
  /** Must not be followed by a POST, but that could not be stored yet. */
  #unrecordedAttemptId: string | null = null;
  #pendingWriteFailed = false;
  #pendingResendStopped = false;
  /** Stopped because the server refused the operation for good. */
  #pendingRejected = false;

  #inheritedPendingSend: FrozenSeries | null = null;
  #pendingBusy = false;
  #abortPendingCommit: (() => void) | undefined;
  #pendingSupported = false;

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
    if (this.#pendingEdits.length === 0) return "none";
    return this.#awaitsUser(this.#pendingSeries?.main.syncMeta.inFlight)
      ? "stopped"
      : "stored";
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
        ? createIndexedDbBackend(
            indexedDB,
            LOCAL_FIRST_DB_NAME,
            options.onOlderVersion,
          )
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

    this.#saves = new SaveCoordinator(
      this.#createOutbox(createEmptySyncMeta(0)),
    );

    this.#tabs.onRemoteTabUpdate(() => {
      void this.reloadFromLocalStore();
    });
  }

  #createOutbox(meta: SyncMeta): SingleFlightOutbox {
    return new SingleFlightOutbox({
      initialMeta: {
        ...meta,
        queuedDiffs: meta.queuedDiffs.map(upgradeLegacyRatioDiff),
      },
      now: this.#now,
      createId: this.#createId,
    });
  }

  /** Takes over the gate of a version that this tab now reflects. */
  #adoptGate(
    gate: OperationGate | undefined,
    stamps: EditStamps | undefined,
  ): void {
    this.#stamps = stamps ?? {};
    this.#gate = gate ?? createEmptyGate();
    if (this.#gate.saveGeneration !== this.#knownGeneration) {
      this.#foreignAdvances += 1;
      this.#foreignVersions += 1;
    }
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

  /**
   * The one resend had no usable end. A read may still find the operation on the
   * server and settle it; nothing is sent or issued anew before a resume.
   */
  #awaitsUser(op: { operationId: string } | null | undefined): boolean {
    return (
      op != null && this.#gate.operations[op.operationId]?.state === "confirm"
    );
  }

  /** Halted or resumed: its id, content and base stay until a formal answer. */
  #keepsBase({ inFlight }: SyncMeta): boolean {
    if (!inFlight) return false;
    const state = this.#gate.operations[inFlight.operationId]?.state;
    return state === "halted" || state === "resumed" || state === "confirm";
  }

  /** The stored version itself takes later edits: its lookup is stopped. */
  #isLookupHalted(): boolean {
    return (
      this.#heldCopy?.halted === true ||
      this.#isHalted(this.#outbox.meta().inFlight?.operationId)
    );
  }

  /** The operation goes no further until the user resumes it. */
  isOperationCheckHalted(): boolean {
    return (
      this.#isLookupHalted() ||
      this.#awaitsUser(this.#heldCopy) ||
      this.#awaitsUser(this.#outbox.meta().inFlight)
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
    let latestRights: SendRights = {};
    await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((_saved, gate, _pending, rights) => {
        latest = gate;
        latestRights = rights;
        return false;
      }),
    );
    if (latest) {
      this.#gate = latest;
      this.#rights = latestRights;
    }
  }

  /** Its one resend has left; only a formal refusal of it settles more. */
  #isResendUsed(operationId: string): boolean {
    const right = this.#rights[operationId];
    return (
      right?.state === "resent" &&
      !right.conflicted &&
      this.#gate.operations[operationId]?.state !== "rejected"
    );
  }

  /** Ends the automatic handling of an operation, in every tab. */
  async #stopForUser(operationId: string, key: AnswerKey): Promise<boolean> {
    const known = this.#awaitsUser({ operationId });
    if ((await this.#reflect(operationId, key, "confirm")) !== "latest")
      return false;
    if (!known) {
      this.#tabs.broadcastUpdate();
      this.#escalateHalt("operation-needs-confirmation");
    }
    return true;
  }

  /** The same outside of a send step. False while any tab is still sending. */
  async #stopUnlessSending(
    operationId: string,
    key: AnswerKey,
  ): Promise<boolean> {
    if (this.#outbox.isSending()) return false;
    const locked = await this.#tabs.runAsSender(() =>
      this.#stopForUser(operationId, key),
    );
    return locked.acquired && locked.value;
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
    mark?: "halted" | "rejected" | "confirm",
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
        if (
          !mark ||
          (mark === "confirm" && state === "confirm") ||
          (mark === "rejected" && state !== "resumed")
        )
          return true;
        // An answer that is still under way may settle it: keep the ticket.
        const ticket = mark === "confirm" ? key.ticket : gate.ticket + 1;
        seen.gate = {
          ...gate,
          ticket: Math.max(gate.ticket, ticket),
          operations: {
            ...gate.operations,
            [operationId]: { ticket, state: mark },
          },
        };
        return { gate: seen.gate };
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
    start: (operation: OutboxOperation) => Promise<T>,
    resend: FrozenSeries | null = null,
    attempt: SendAttempt | null = null,
    mayStart: () => boolean = () => true,
  ): Promise<T | null> {
    const epoch = this.#revokeEpoch;
    let started: Promise<T> | undefined;
    let refusal = null as "peer-pending" | "rejected" | null;
    const isPost = kind === "post";
    await this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((saved, gate, pending, rights) => {
        if (
          this.#disposed ||
          this.#revokeEpoch !== epoch ||
          !this.#hasActiveSessionOwnership() ||
          !mayStart() ||
          !saved?.syncMeta.inFlight ||
          // Read-only reconciliation needs the operation's fate to show
          // the conflict choices. Sending and recovery still wait for them.
          (kind !== "reconcile" && this.#pendingConflicts !== null) ||
          !this.#isLatest(saved, gate, operationId, key) ||
          gate.operations[operationId]?.state === "halted"
        )
          return false;
        if (isPost && gate.operations[operationId]?.state === "confirm") {
          if (attempt) attempt.spent = "for-good";
          return false;
        }
        if (isPost) {
          const isSameSession = (item: { sessionToken: string | null }) =>
            item.sessionToken === (saved.syncMeta.sessionToken ?? null);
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
            if (right && right.attemptId === this.#unrecordedAttemptId) {
              attempt.spent = "for-good";
              return {
                rights: {
                  ...rights,
                  [operationId]: { ...right, state: "unresolved" as const },
                },
              };
            }
            if (right?.conflicted && attempt.missed) {
              attempt.spent = "conflict";
              return false;
            }
            const isOpen =
              right?.state === "sent" ||
              right?.state === "reserved" ||
              right?.conflicted;
            // An unanswered first POST is taken over once, after a lookup.
            if (
              right &&
              (right.state !== "answered" || right.conflicted) &&
              right.attemptId !== this.#lostAttemptId &&
              !(isOpen && attempt.missed)
            ) {
              attempt.spent = isOpen ? "until-lookup" : "for-good";
              return false;
            }
            attempt.previous = right;
            attempt.repeats = right !== undefined;
            started = start(saved.syncMeta.inFlight);
            return {
              rights: {
                ...rights,
                [operationId]: {
                  attemptId: attempt.id,
                  state: right ? ("reserved" as const) : ("sent" as const),
                  ...(right?.resumed ? { resumed: true as const } : {}),
                },
              },
            };
          }
          // Started only when a crash from here on finds the POST on record.
          if (right?.attemptId !== attempt?.id || right?.state === "reserved")
            return false;
        }
        started = start(saved.syncMeta.inFlight);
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
   * Allows the one resend once the end of the first POST is known. Without this
   * record, because the tab was closed, one takeover is allowed instead. The
   * right of the resend itself comes back only if it never left, or if the server
   * answered that it is unavailable for now.
   */
  async #settleAttempt(
    operationId: string,
    attempt: SendAttempt,
    state: "resent" | "answered" | "conflicted" | "unresolved" | "unsent",
  ): Promise<boolean> {
    return this.#enqueueIdbOp(() =>
      this.#store.compareAndSet((_saved, gate, _pending, rights) => {
        const right = rights[operationId];
        if (right?.attemptId !== attempt.id) return false;
        const next = { ...rights };
        if (state === "conflicted")
          next[operationId] = {
            ...right,
            state: attempt.repeats ? "resent" : "answered",
            ...(gate.operations[operationId]?.state === "resumed"
              ? { conflicted: true as const }
              : {}),
          };
        else if (state !== "unsent") next[operationId] = { ...right, state };
        else if (attempt.previous) next[operationId] = attempt.previous;
        else Reflect.deleteProperty(next, operationId);
        return { rights: next };
      }),
    );
  }

  /** If this cannot be stored, this tab remembers it until it can be. */
  async #settleUnresolved(
    operationId: string,
    attempt: SendAttempt,
  ): Promise<void> {
    if (!(await this.#settleAttempt(operationId, attempt, "unresolved")))
      // Stored by the next attempt to send, which then sends nothing.
      this.#unrecordedAttemptId = attempt.id;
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
      this.#saves.unresolvedOperationId = openId;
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

  /**
   * Another tab's edits freeze the stored version, and that tab may be gone.
   * With nothing of its own to keep, this tab takes them over as a restarted one
   * would: every step for them is judged again on the stored records.
   */
  async #adoptPeerSeries(): Promise<void> {
    if (!this.#peerPending || this.#heldCopy || this.#hasOwnEdits()) return;
    const epoch = this.#revokeEpoch;
    let stored: Awaited<ReturnType<AtomicLocalStore["readPending"]>>;
    let key: string;
    try {
      stored = await this.#enqueueIdbOp(async () => this.#store.readPending());
      if (!stored?.main) return;
      key = await pendingMainKey(stored.main);
    } catch {
      return;
    }
    const eligible = stored.series.filter(
      ({ sessionToken }) => sessionToken === this.#activeSessionToken,
    );
    if (
      eligible.length !== 1 ||
      (stored.main.syncMeta.sessionToken ?? null) !==
        this.#activeSessionToken ||
      this.#revokeEpoch !== epoch ||
      !this.#hasActiveSessionOwnership() ||
      // An edit made meanwhile must not be replaced by the stored version.
      this.#hasOwnEdits()
    )
      return;
    this.#peerPending = false;
    this.#takeStoredVersion(stored.main, eligible, stored.rejected, key);
  }

  #hasOwnEdits(): boolean {
    return (
      this.#pendingSeries !== null ||
      this.#localEditGen > this.#persistedEditGen
    );
  }

  /**
   * Reads what other tabs did with the series of this one: takes the edits they
   * added to it, or goes on from the newer version once they have settled it.
   */
  async #syncPendingSeries(): Promise<void> {
    const series = this.#pendingSeries;
    if (!series) return;
    const epoch = this.#revokeEpoch;
    let stored: Awaited<ReturnType<AtomicLocalStore["readPending"]>>;
    try {
      stored = await this.#enqueueIdbOp(async () => this.#store.readPending());
    } catch {
      return;
    }
    if (
      this.#revokeEpoch !== epoch ||
      this.#pendingSeries !== series ||
      !this.#hasActiveSessionOwnership() ||
      !stored?.main ||
      (stored.main.syncMeta.sessionToken ?? null) !== series.sessionToken
    )
      return;
    const own = stored.series.find(({ id }) => id === series.id);
    if (sameMain(stored.main, series.main)) {
      if (own) this.#takeStoredEdits(own);
      return;
    }
    // The own copy is ahead of an older stored one: only the server settles it.
    if (
      own ||
      (series.outdated && this.isAheadOf(stored.main.syncMeta.serverRevision))
    )
      return;
    await this.#joinStoredVersion(stored.main);
  }

  /** The stored series is the record; edits not stored yet come after it. */
  #takeStoredEdits(stored: PendingSeries): void {
    const ids = new Set(stored.edits.map(({ id }) => id));
    this.#pendingEdits = [
      ...stored.edits,
      ...this.#unwritten.filter(({ id }) => !ids.has(id)),
    ];
    if (this.#inheritedPendingSend) return;
    this.#pendingRejected ||= stored.resendState === "permanent";
    this.#pendingResendStopped =
      this.#pendingRejected || stored.resendState !== undefined;
  }

  /**
   * Another tab settled the operation together with the stored edits. Its version
   * is the new base; only edits that are not in it yet go on top, as new ones.
   */
  async #joinStoredVersion(main: LocalFirstSnapshot): Promise<void> {
    const later = this.#unwritten;
    const previousId = this.#pendingSeries?.main.syncMeta.inFlight?.operationId;
    this.#pendingSeries = null;
    this.#pendingEdits = [];
    this.#unwritten = [];
    this.#pendingBlocked = false;
    this.#pendingWriteFailed = false;
    this.#pendingResendStopped = false;
    this.#pendingRejected = false;
    this.#inheritedPendingSend = null;
    this.#heldCopy = null;
    this.#heldSnapshot = null;
    this.#lastStoredMain = main;
    this.#noteAdoptedRevision(main.syncMeta.serverRevision);
    const seenGeneration = this.#knownGeneration;
    this.#adoptGate(main.gate, main.syncMeta.editStamps);
    this.#committedBase = main.committedBase;
    const local = restoredLocalDocument(main.localState, main.syncMeta);
    this.#lastPersistedLocalDoc = structuredClone(local);
    const kept = main.syncMeta.pendingConflicts ?? [];
    const merged = this.#outdatedPendingMerge(
      { merged: local, conflicts: kept, autoMergedPaths: [] },
      groupPendingEdits(later),
    );
    this.#localDoc = merged.merged;
    const conflicts = later.length ? merged.conflicts : structuredClone(kept);
    this.#noteLaterEdits(later, seenGeneration);
    creditEdits(conflicts, this.#ownEdits, this.#localDoc);
    this.#setPendingConflicts(
      conflicts.length
        ? {
            conflicts,
            serverRevision: main.syncMeta.serverRevision,
            remoteDocument: structuredClone(main.committedBase),
          }
        : null,
    );
    const { inFlight } = main.syncMeta;
    // The same operation is still open, only its record moved on.
    this.#saves.unresolvedOperationId =
      inFlight?.operationId === previousId && !conflicts.length
        ? (previousId ?? null)
        : null;
    this.#outbox = this.#createOutbox({
      ...main.syncMeta,
      queuedDiffs: later.length
        ? this.#diffsBehind(inFlight)
        : main.syncMeta.queuedDiffs,
      unsyncedSince:
        main.syncMeta.unsyncedSince ?? (later.length ? this.#now() : null),
      pendingConflicts: structuredClone(conflicts),
    });
    this.#rebuildCurrentStateFromDoc();
    this.#sendOutlivedOutbox = true;
    if (later.length) {
      this.#localEditGen += 1;
      await this.#persistAtomic();
      this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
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
    const held =
      this.#heldCopy?.halted || this.#awaitsUser(this.#heldCopy)
        ? this.#heldCopy
        : null;
    const own = this.#outbox.meta().inFlight;
    const operationId =
      held?.operationId ??
      (this.#awaitsUser(own) || this.#isHalted(own?.operationId)
        ? own?.operationId
        : undefined);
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
      this.#store.compareAndSet((saved, gate, pending, rights) => {
        const entry = gate.operations[operationId];
        if (
          this.#revokeEpoch !== epoch ||
          !saved ||
          (entry?.state !== "halted" && entry?.state !== "confirm") ||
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
        // The server replays an id it has applied and refuses a base that is
        // gone, so the same request can be repeated once for the user.
        return {
          gate: latest,
          ...(rights[operationId]
            ? {
                rights: {
                  ...rights,
                  [operationId]: {
                    attemptId: crypto.randomUUID(),
                    state: "answered" as const,
                    resumed: true as const,
                  },
                },
              }
            : {}),
          series: pending.series
            .filter(
              ({ sessionToken, resendState }) =>
                sessionToken === (saved.syncMeta.sessionToken ?? null) &&
                resendState === "attempting",
            )
            .map((series) => {
              const released = { ...series };
              Reflect.deleteProperty(released, "resendState");
              return released;
            }),
        };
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
    this.#pendingResendStopped = this.#pendingRejected;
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
      const edits = new Map(this.#ownEdits);
      // Nothing to add: writing would only make other tabs reload.
      if (
        edits.size === 0 &&
        computeDomainDiffs(persisted, localDoc).length === 0
      )
        return false;
      // Item by item, as the diffs replace whole records: this tab's edits go
      // onto the stored document without dropping the other tab's items.
      const { merged, conflicts } = mergeDocuments3Way(
        persisted,
        localDoc,
        saved.localState,
        true,
      );
      const savedStamps = saved.syncMeta.editStamps ?? {};
      // Only a value the other tab itself changed is a question for the user;
      // the rest merely comes from its older version.
      const asked = conflicts
        .filter(
          ({ path }) =>
            JSON.stringify(readDocValueAtPath(saved.localState, path)) !==
            JSON.stringify(readDocValueAtPath(saved.committedBase, path)),
        )
        .map((conflict) => ({ ...conflict, source: "peer-tab" as const }));
      asked.push(
        ...unseenReturns({
          merged,
          saved: saved.localState,
          savedBase: saved.committedBase,
          stamps: savedStamps,
          generation: this.#knownGeneration,
          ownIds: this.#ownIds,
          conflicts: asked,
        }).map((item) => ({ ...item, source: "peer-tab" as const })),
      );
      const guard: WriteGuard = {
        expected: saved.gate?.saveGeneration ?? 0,
      };
      const next: LocalFirstSnapshot = {
        localState: merged,
        committedBase: saved.committedBase,
        syncMeta: {
          ...saved.syncMeta,
          queuedDiffs: computeDomainDiffs(
            this.#advanceDocument(carrier, saved.committedBase, inFlight),
            merged,
          ),
          unsyncedSince: saved.syncMeta.unsyncedSince ?? this.#now(),
          pendingConflicts: this.#reevaluateConflicts([], merged, merged, [
            ...(saved.syncMeta.pendingConflicts ?? []),
            ...asked,
          ]),
          editStamps: stampEdits(savedStamps, edits, guard.expected + 1),
        },
      };
      const ok = await this.#store.commitAtomic(next, isAllowed, guard);
      if (ok) {
        held.saveGeneration = guard.gate?.saveGeneration ?? 0;
        this.#heldSnapshot = { ...next, gate: guard.gate ?? createEmptyGate() };
        this.#persistedEditGen = Math.max(this.#persistedEditGen, genAtStart);
        this.#lastPersistedLocalDoc = localDoc;
        this.#forgetStored(edits, merged, this.#knownGeneration);
      } else if (guard.pending) this.#notePeerPending();
      return ok;
    });
    if (stored) this.#tabs.broadcastUpdate();
    return stored;
  }

  /** `stored` are safe now; what was edited since goes on top of them. */
  #forgetStored(
    stored: OwnEdits,
    doc: LocalFirstDocument,
    generation: number,
  ): void {
    for (const [path, edit] of this.#ownEdits) {
      const known = stored.get(path);
      if (known && known.ids.at(-1) === edit.ids.at(-1)) {
        this.#ownEdits.delete(path);
        continue;
      }
      this.#ownEdits.set(path, {
        ...edit,
        generation,
        ...(known
          ? {
              base: structuredClone(readDocValueAtPath(doc, path)),
              recordBase: structuredClone(
                readDocValueAtPath(doc, recordPathOf(path)),
              ),
            }
          : {}),
      });
    }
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
    return this.#saves.documentRevision;
  }

  needsFullStateReload(): boolean {
    return this.#outbox.meta().serverRevision > this.#saves.documentRevision;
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
        [this.#revokeEpoch, report?.serverRevision, this.#foreignVersions].join(
          ":",
        ),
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
        const eligible = storedPending.filter(
          ({ sessionToken }) =>
            sessionToken === (saved.syncMeta.sessionToken ?? null),
        );
        const key =
          eligible.length > 0 && !this.#pendingSeries
            ? await pendingMainKey(saved)
            : null;
        if (
          key !== null &&
          (this.#isAuthRevoked() ||
            this.#revokeEpoch !== revokeEpochAtStart ||
            !this.#hasActiveSessionOwnership())
        )
          return markUnverified();
        this.#takeStoredVersion(saved, eligible, storedRejected, key);
        return saved;
      }
      return markUnverified();
    })();
    runRef = run;
    if (!force && !runState.unverified) this.#hydratePromise = run;
    return run;
  }

  /** `key`: the main key of `saved`, to take over the series `eligible`. */
  #takeStoredVersion(
    saved: LocalFirstSnapshot,
    eligible: readonly PendingSeries[],
    rejected: readonly RejectedOperation[],
    key: string | null,
  ): void {
    this.#lastStoredMain = saved;
    const { inFlight } = saved.syncMeta;
    this.#saves.unresolvedOperationId = inFlight?.operationId ?? null;
    if (key !== null) {
      const [series] = eligible;
      if (
        eligible.length === 1 &&
        series &&
        inFlight &&
        key === series.mainKey &&
        series.edits.every(
          (edit) =>
            edit.afterOpId === inFlight.operationId &&
            edit.baseConfirmedRev === inFlight.baseRevision,
        )
      ) {
        this.#pendingSeries = {
          id: series.id,
          sessionToken: series.sessionToken,
          outdated: series.outdated,
          main: saved,
        };
        this.#pendingRejected =
          rejected.some(
            ({ sessionToken, operationId }) =>
              sessionToken === series.sessionToken &&
              operationId === inFlight.operationId,
          ) || saved.syncMeta.lastErrorKind === "permanent";
        this.#takeStoredEdits(series);
        this.#sendOutlivedOutbox = true;
      } else {
        this.#pendingBlocked = true;
      }
    }
    this.#localDoc = restoredLocalDocument(saved.localState, saved.syncMeta);
    this.#committedBase = saved.committedBase;
    this.#lastPersistedLocalDoc = structuredClone(this.#localDoc);
    this.#noteAdoptedRevision(saved.syncMeta.serverRevision);
    this.#adoptGate(saved.gate, saved.syncMeta.editStamps);
    this.#ownEdits = new Map();
    this.#outbox = this.#createOutbox(saved.syncMeta);
    if (saved.syncMeta.pendingConflicts?.length) {
      this.#setPendingConflicts({
        conflicts: structuredClone(saved.syncMeta.pendingConflicts),
        serverRevision: saved.syncMeta.serverRevision,
        remoteDocument: structuredClone(saved.committedBase),
      });
    }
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
    const existing = existingLists.map((list) =>
      list.flatMap((prev): ConflictItem[] => {
        // Values of tabs stay as they are until one of them is chosen.
        if (prev.source === "peer-tab")
          return prev.others?.length || !isSame(prev.local, prev.remote)
            ? [prev]
            : [];
        const local = readDocValueAtPath(localDoc, prev.path);
        const remote = readDocValueAtPath(remoteDoc, prev.path);
        return isSame(local, remote) ? [] : [{ ...prev, local, remote }];
      }),
    );
    return joinConflicts([...existing, newConflicts]);
  }

  async reloadFromLocalStore(): Promise<void> {
    if (this.#isAuthRevoked()) return;
    if (this.#pendingSeries || this.#pendingBlocked) {
      // The document stays, unless another tab has settled it; a stop or a
      // resume of another tab counts in any case.
      await this.#syncPendingSeries();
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
        // A copy read before a save of this tab finished would take that very
        // edit off the screen again.
        let known: number;
        do {
          known = this.#knownGeneration;
          saved = await this.#store.load();
        } while (
          this.#revokeEpoch === revokeEpochAtStart &&
          this.#knownGeneration > known &&
          (saved?.gate?.saveGeneration ?? 0) < this.#knownGeneration
        );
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
          this.#adoptGate(undefined, undefined);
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
    const seenShared = this.#heldCopy?.saveGeneration ?? this.#knownGeneration;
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
      if (held.saveGeneration !== seenShared && this.#pendingConflicts) {
        // Not adopted, but the choices were offered before it: show them anew.
        this.#foreignVersions += 1;
        this.#setPendingConflicts(structuredClone(this.#pendingConflicts));
      }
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
          found = operationResult(
            inFlight,
            check,
            this.#outbox.meta().serverRevision,
          );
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
      if (!found && this.#awaitsUser(held)) {
        held.halted = true;
        await this.#persistHeldCopy();
        this.#emit();
        return;
      }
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
          held.halted = answer === "halted" || answer === "confirm";
          await this.#finishInheritedSend(answer === "rejected");
          this.#sendOutlivedOutbox = true;
          this.#emit();
          return;
        }
        if (answer === "halted" || answer === "confirm") {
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
    const seenGeneration = this.#knownGeneration;
    const ownStamps = this.#stamps;
    const savedStamps = saved.syncMeta.editStamps ?? {};
    this.#adoptGate(
      saved.gate,
      outdated ? joinStamps(ownStamps, savedStamps) : savedStamps,
    );
    if (!outdated) {
      this.#lastStoredMain = saved;
      this.#noteAdoptedRevision(saved.syncMeta.serverRevision);
    }
    if (outdated || this.#localEditGen > this.#persistedEditGen) {
      // Protect unsaved local edits in this tab by 3-way merging against
      // this tab's last persisted local document so own prior writes are never
      // misclassified as conflicts with peer edits.
      const meta = outdated ? this.#outbox.meta() : saved.syncMeta;
      let newConflicts: ConflictItem[] = [];
      let storedConflicts = saved.syncMeta.pendingConflicts ?? [];
      if (outdated) {
        const merged = this.#mergeOutdatedCopy(
          saved,
          persistedAtStart,
          openCommitted,
          seenGeneration,
        );
        this.#localDoc = merged.merged;
        newConflicts = merged.conflicts.map((conflict) => ({
          ...conflict,
          source: "peer-tab" as const,
        }));
      } else {
        const rebased = this.#rebaseOwnEdits(saved, savedStamps);
        this.#committedBase = saved.committedBase;
        this.#localDoc = rebased.doc;
        this.#ownEdits = rebased.edits;
        storedConflicts = rebased.conflicts;
      }
      const diffs = this.#diffsBehind(meta.inFlight);
      const allConflicts = this.#reevaluateConflicts(
        [outdated ? (meta.pendingConflicts ?? []) : [], storedConflicts],
        this.#localDoc,
        this.#committedBase,
        newConflicts,
      );
      if (outdated) creditEdits(allConflicts, this.#ownEdits, this.#localDoc);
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

    this.#localDoc = restoredLocalDocument(saved.localState, saved.syncMeta);
    this.#committedBase = saved.committedBase;
    this.#lastPersistedLocalDoc = structuredClone(this.#localDoc);
    // Preserve persisted peer-tab conflicts verbatim (do not overwrite peer unsent values with committedBase).
    const allConflicts = structuredClone(saved.syncMeta.pendingConflicts ?? []);
    this.#outbox = this.#createOutbox({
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
    seenGeneration: number,
  ): Pick<MergeResult, "merged" | "conflicts"> {
    const carrier = this.#committedServerState ?? this.#currentState;
    const { inFlight } = saved.syncMeta;
    const savedBase =
      inFlight && openCommitted && carrier
        ? this.#advanceDocument(carrier, saved.committedBase, inFlight)
        : saved.committedBase;
    const own = persisted ?? this.#localDoc;
    const local = restoredLocalDocument(
      saved.localState,
      saved.syncMeta,
      openCommitted,
    );
    const peer = mergeDocuments3Way(savedBase, own, local, true);
    const { merged, conflicts } = mergeDocuments3Way(
      own,
      this.#localDoc,
      peer.merged,
      true,
    );
    const open = peer.conflicts
      .map((conflict) => ({
        ...conflict,
        local: readDocValueAtPath(merged, conflict.path),
      }))
      .filter(
        ({ local, remote }) => JSON.stringify(local) !== JSON.stringify(remote),
      );
    const known = [...open, ...conflicts];
    return {
      merged,
      conflicts: [
        ...known,
        ...unseenReturns({
          merged,
          saved: local,
          savedBase,
          stamps: saved.syncMeta.editStamps ?? {},
          generation: seenGeneration,
          ownIds: this.#ownIds,
          conflicts: known,
        }),
      ],
    };
  }

  /** This tab's unsaved edits on top of the version that is stored now. */
  #rebaseOwnEdits(saved: LocalFirstSnapshot, stamps: EditStamps) {
    const rebased = rebaseEdits({
      own: this.#localDoc,
      edits: this.#ownEdits,
      ownIds: this.#ownIds,
      stored: restoredLocalDocument(saved.localState, saved.syncMeta),
      stamps,
      conflicts: saved.syncMeta.pendingConflicts ?? [],
    });
    if (this.#isValidDocument(rebased.doc)) return rebased;
    // Items that only make sense together were edited in two tabs: neither
    // version of such a record is taken apart, both are offered whole.
    const records = new Map(
      [...this.#ownEdits].map(([path, edit]) => [recordPathOf(path), edit]),
    );
    const whole: ConflictItem[] = [];
    for (const [path, edit] of records) {
      const local = readDocValueAtPath(this.#localDoc, path);
      const remote = readDocValueAtPath(saved.localState, path);
      if (isSame(remote, edit.recordBase) || isSame(remote, local)) continue;
      writeDocValueAtPath(rebased.doc, path, local);
      whole.push({
        layer: edit.layer,
        path,
        base: edit.recordBase,
        local,
        remote,
        source: "peer-tab",
        localOrigin: { ids: [...edit.ids], generation: edit.generation },
      });
    }
    const stored = saved.syncMeta.pendingConflicts ?? [];
    return {
      ...rebased,
      conflicts: joinConflicts([
        rebased.conflicts.filter(
          (item) =>
            stored.some(({ path }) => path === item.path) ||
            !whole.some(({ path }) => pathsOverlap(path, item.path)),
        ),
        whole,
      ]),
    };
  }

  #isValidDocument(doc: LocalFirstDocument): boolean {
    const carrier = this.#committedServerState ?? this.#currentState;
    return (
      !carrier ||
      applyDomainDiffsToAppState(
        carrier,
        computeDomainDiffs(appStateToLocalFirstDocument(carrier), doc),
        [],
      ).ok
    );
  }

  /** Edits that were kept behind an operation are unsaved edits again. */
  #noteLaterEdits(
    later: readonly Omit<PendingEdit, "seq">[],
    generation: number,
  ): void {
    for (const edit of later) {
      if (edit.diff.layer === "ui") continue;
      this.#ownIds.add(edit.id);
      const paths =
        isGone(edit.baseDisplayValue) !== isGone(edit.newValue)
          ? [edit.fieldPath]
          : changedPendingPaths(
              edit.fieldPath,
              edit.baseDisplayValue,
              edit.newValue,
            );
      for (const path of paths) {
        const known = this.#ownEdits.get(path);
        const keys = keysBelow(edit.fieldPath, path) ?? [];
        this.#ownEdits.set(path, {
          ids: [...(known?.ids ?? []), edit.id],
          generation: known?.generation ?? generation,
          layer: edit.diff.layer,
          base: known ? known.base : readInRecord(edit.baseDisplayValue, keys),
          recordBase: known?.recordBase ?? edit.baseDisplayValue,
        });
      }
    }
  }

  #rebuildCurrentStateFromDoc(): void {
    const server = this.#committedServerState ?? this.#currentState;
    if (!server) return;
    const baseState = pendingDisplayBase(
      server,
      this.#localDoc,
      this.#outbox.meta().inFlight,
    );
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
    const appliedAtStart = this.#saves.documentRevision;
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
    if (this.#peerPending) {
      await this.reloadFromLocalStore();
      await this.#adoptPeerSeries();
    }
    await this.#syncPendingSeries();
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
    // Check an open operation when the server moved, and before interpreting
    // an old ratio write even if the loaded copy still shows its base.
    const settled = new Map<string, boolean>();
    for (;;) {
      const { inFlight, serverRevision: known } = this.#outbox.meta();
      if (!inFlight || settled.has(inFlight.operationId)) break;
      if (needsLegacyRatioCheck(inFlight)) {
        if (offlineCopy || serverRevision < known) {
          this.#currentState ??= serverState;
          this.#sendOutlivedOutbox = true;
          this.#emit();
          return null;
        }
      } else if (serverRevision <= known) break;
      const { operationId } = inFlight;
      await this.#readGate();
      if (this.#isHalted(operationId)) break;
      this.#saves.unresolvedOperationId = operationId;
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
        found = operationResult(inFlight, check, serverRevision);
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
      // The base is gone, but whether the resend had been in time is the
      // user's to confirm. A tab that is still sending will tell itself.
      const isUserCase =
        found === false &&
        (inFlight.kind === "full" || this.#isResendUsed(operationId)) &&
        this.#outbox.meta().lastErrorKind !== "permanent" &&
        !this.#awaitsUser({ operationId });
      const current = isUserCase
        ? await this.#stopUnlessSending(operationId, key)
        : failure !== null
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
      if (found === null) break;
      this.#saves.unresolvedOperationId = null;
      settled.set(operationId, found);
    }
    // An own edit was confirmed after this copy was read, or a newer copy was
    // applied (here or by another tab) while this call waited: never step back.
    // isAheadOf() stays true, which tells the caller to read again.
    if (
      !offlineCopy &&
      this.isAheadOf(serverRevision) &&
      ((readMark !== undefined && readMark !== this.#baseChanges) ||
        appliedAtStart !== this.#saves.documentRevision)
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
      else if (!this.isOperationCheckHalted() && this.#retryTimer === undefined)
        this.#scheduleServerFlush(0);
      this.#emit();
      return this.#pendingConflicts;
    }
    if (serverRevision !== this.#saves.documentRevision) this.#baseChanges += 1;
    this.#committedServerState = structuredClone(serverState);
    this.#saves.documentRevision = serverRevision;
    const resendAfterRefresh = this.#resendAfterRefresh;
    this.#sendOutlivedOutbox = false;
    this.#resendAfterRefresh = false;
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

    if (meta.inFlight && settled.has(meta.inFlight.operationId))
      this.#localDoc = restoredLocalDocument(
        this.#localDoc,
        meta,
        settled.get(meta.inFlight.operationId),
      );

    // At the same revision, keep the original ID and the edits behind it
    // in order. The outbox checks again before a resend.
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
      else if (!this.isOperationCheckHalted() && this.#retryTimer === undefined)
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
        ? this.#advanceDocument(serverState, this.#committedBase, meta.inFlight)
        : this.#committedBase;
    // A full request lives in the outbox until confirmed. The old projection
    // must never be interpreted as an edit undoing that confirmation.
    if (sentCommitted && meta.inFlight?.kind === "full") {
      const behind = applyDomainDiffsToAppState(
        parseFullOperation(meta.inFlight.payload),
        meta.queuedDiffs,
        [],
      );
      if (behind.ok)
        this.#localDoc = appStateToLocalFirstDocument(behind.nextState);
    }
    const merge = mergeDocuments3Way(mergeBase, this.#localDoc, remoteDoc);
    const openConflicts = [
      ...(meta.pendingConflicts ?? []),
      ...(this.#pendingConflicts?.conflicts ?? []),
    ];
    merge.conflicts.push(
      ...keepAskedRecords(
        merge.merged,
        this.#localDoc,
        mergeBase,
        openConflicts,
      ),
    );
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
      [openConflicts],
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
    if (
      updatedDiffs.length > 0 &&
      (sentCommitted ||
        resendAfterRefresh ||
        updatedDiffs.every((diff) => isActualPath(diff.path)))
    )
      this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
    return null;
  }

  /** What still has to be sent once `inFlight` is committed. */
  #diffsBehind(
    inFlight: OutboxOperation | null,
    doc = this.#localDoc,
  ): DomainDiff[] {
    const carrier = this.#committedServerState ?? this.#currentState;
    return computeDomainDiffs(
      inFlight && carrier
        ? this.#advanceDocument(carrier, this.#committedBase, inFlight)
        : this.#committedBase,
      doc,
    );
  }

  /** `base` after `diffs`; `carrier` only supplies a valid AppState. */
  #advanceDocument(
    carrier: AppState,
    base: LocalFirstDocument,
    operation: OutboxOperation,
  ): LocalFirstDocument {
    if (operation.kind === "full")
      return appStateToLocalFirstDocument(
        structuredClone(parseFullOperation(operation.payload)),
      );
    // Replaying a Main operation through the new write contract would
    // invent a confirmation in the merge base, including during recovery.
    if (needsLegacyRatioCheck(operation))
      return applyDomainDiffs(base, operation.diffs, []).nextDocument;
    return this.#advanceDiffs(carrier, base, operation.diffs);
  }

  #advanceDiffs(
    carrier: AppState,
    base: LocalFirstDocument,
    diffs: readonly DomainDiff[],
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
   * Resolves one open conflict by an explicit choice and queues the resulting
   * diff for sync.
   * Returns false, changing nothing, when `conflict` is no longer the listed
   * candidate: the same amounts with another origin, base or generation are a
   * different choice. The same holds when another tab has stored anything
   * since: only the choice that is stored first counts.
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
        c.others ?? [],
        c.localOrigin ?? null,
        c.remoteOrigin ?? null,
      ]);
    const find = () =>
      this.#pendingSeries || this.#pendingBlocked || this.#peerPending
        ? undefined
        : this.#pendingConflicts?.conflicts.find(
            (c) =>
              seen !== undefined &&
              this.#conflictGenerations.get(c) === seen &&
              identity(c) === identity(conflict),
          );
    if (!find()) return false;
    if (this.#heldCopy) {
      // Its copy is not adopted: this tab's answer is merged into it later.
      const active = find();
      const resolution = active && this.#resolution(active, choice);
      if (!resolution) return false;
      this.#applyResolution(resolution);
      await this.#persistAtomic();
    } else {
      // The choice is stored by itself, on top of this tab's other edits.
      if (this.#ownEdits.size > 0 && !(await this.#persistAtomic()))
        return false;
      const stored = await this.#storeResolution(() => {
        const active = find();
        return active ? this.#resolution(active, choice) : null;
      });
      if (stored === "stale") await this.reloadFromLocalStore();
      if (stored !== "stored") return false;
    }
    this.#tabs.broadcastUpdate();
    this.#emit();
    const meta = this.#outbox.meta();
    if (
      this.#pendingConflicts === null &&
      (meta.inFlight !== null || meta.queuedDiffs.length > 0)
    ) {
      this.#scheduleServerFlush(SYNC_DEBOUNCE_MS.blurOrLeaveServer);
    }
    return true;
  }

  /** What a choice leaves behind. Null: it cannot be made (yet). */
  #resolution(active: ConflictItem, choice: ConflictChoice): Resolution | null {
    const listed = this.#pendingConflicts?.conflicts ?? [];
    if (isBlockedByInner(active, listed)) return null;
    const latestServerValue = readDocValueAtPath(
      this.#committedBase,
      active.path,
    );
    let chosen: { value: unknown } | null;
    if (choice !== "server") chosen = chosenCandidate(active, choice);
    else if (active.source === "peer-tab")
      chosen = { value: latestServerValue };
    else chosen = null;
    if (!chosen) return null;
    const { value } = chosen;
    const remaining = structuredClone(
      listed.filter((c) => c.path !== active.path),
    );
    // The record around it may itself be up for choice, in several versions.
    for (const item of remaining) writeIntoCandidates(item, active.path, value);
    // If a peer-tab unsent conflict was resolved while the server had already
    // advanced this same path beyond the conflict's base, surface a follow-up
    // server conflict between the chosen value and the latest server value so
    // all candidates remain selectable without silent overwrites.
    if (
      active.source === "peer-tab" &&
      // A held server conflict is asked even if the server now matches the base.
      (active.heldServer !== undefined ||
        !isSame(latestServerValue, active.base)) &&
      !isSame(value, latestServerValue)
    )
      remaining.push({
        layer: active.layer,
        path: active.path,
        base: structuredClone((active.heldServer ?? active).base),
        local: structuredClone(value),
        remote: structuredClone(latestServerValue),
        source: "server",
      });
    const apply = (doc: LocalFirstDocument): LocalFirstDocument => {
      const next = structuredClone(doc);
      writeDocValueAtPath(next, active.path, value);
      return next;
    };
    return { path: active.path, remaining, apply };
  }

  #resolvedMeta(doc: LocalFirstDocument, remaining: ConflictItem[]): SyncMeta {
    const meta = this.#outbox.meta();
    // An operation that may already have been sent goes first, unchanged.
    // A halted lookup proves no rejection: that operation stays.
    const inFlight =
      meta.lastErrorKind === "permanent" &&
      !this.#isHalted(meta.inFlight?.operationId)
        ? null
        : meta.inFlight;
    const queuedDiffs = this.#diffsBehind(inFlight, doc);
    return {
      ...meta,
      inFlight,
      queuedDiffs,
      pendingConflicts: structuredClone(remaining),
      unsyncedSince:
        inFlight !== null || queuedDiffs.length > 0 || remaining.length > 0
          ? (meta.unsyncedSince ?? this.#now())
          : null,
    };
  }

  #applyResolution({ remaining, apply }: Resolution): void {
    this.#localDoc = apply(this.#localDoc);
    this.#outbox = this.#createOutbox(
      this.#resolvedMeta(this.#localDoc, remaining),
    );
    this.#setPendingConflicts(
      remaining.length > 0 && this.#pendingConflicts
        ? { ...this.#pendingConflicts, conflicts: remaining }
        : null,
    );
    this.#rebuildCurrentStateFromDoc();
  }

  /**
   * Judges the candidates and stores the choice in one step: nothing is changed
   * on screen or in storage unless the version that offered them is still the
   * stored one.
   */
  async #storeResolution(
    resolve: () => Resolution | null,
  ): Promise<"stored" | "stale" | "refused"> {
    const epoch = this.#revokeEpoch;
    return this.#enqueueIdbOp(async () => {
      const resolution = resolve();
      if (!resolution || !this.#hasActiveSessionOwnership()) return "refused";
      const outbox = this.#outbox;
      const listed = this.#pendingConflicts;
      const localState = resolution.apply(this.#localDoc);
      const guard: WriteGuard = { expected: this.#knownGeneration };
      const editId = crypto.randomUUID();
      const editStamps = stampEdits(
        this.#stamps,
        [[resolution.path, { ids: [editId] }]],
        guard.expected + 1,
      );
      const next: LocalFirstSnapshot = {
        localState,
        committedBase: structuredClone(this.#committedBase),
        syncMeta: {
          ...this.#resolvedMeta(localState, resolution.remaining),
          editStamps,
          ...(this.#activeSessionToken
            ? { sessionToken: this.#activeSessionToken }
            : {}),
        },
      };
      const written = await this.#store.commitAtomic(
        next,
        () =>
          this.#revokeEpoch === epoch &&
          this.#hasActiveSessionOwnership() &&
          !this.#heldCopy &&
          !this.#pendingSeries &&
          !this.#pendingBlocked &&
          // This tab can retype a candidate while the write waits for IndexedDB.
          resolve() !== null,
        guard,
      );
      if (this.#revokeEpoch !== epoch) return "refused";
      if (!written) return guard.stale ? "stale" : "refused";
      this.#ownIds.add(editId);
      // Replaced meanwhile: the next save finds the stored choice and takes it.
      if (this.#outbox !== outbox || this.#pendingConflicts !== listed)
        return "stored";
      this.#gate = guard.gate ?? createEmptyGate();
      this.#knownGeneration = this.#gate.saveGeneration;
      this.#stamps = editStamps;
      this.#lastPersistedLocalDoc = structuredClone(localState);
      this.#lastStoredMain = { ...next, gate: this.#gate };
      // Edits of other items may have arrived during the save.
      this.#applyResolution(resolution);
      this.#forgetStored(new Map(), localState, this.#knownGeneration);
      return "stored";
    });
  }

  // Use the outbox only if the entire business change survives its round trip.
  // Schedule replacements, link approvals and other unsupported fields must
  // still go through the existing full-state CAS.
  applyEditorChange(displayed: AppState, edited: AppState): boolean {
    const current = this.#currentState;
    const same = (a: AppState, b: AppState) =>
      comparableJson(JSON.stringify(a)) === comparableJson(JSON.stringify(b));
    if (
      !current ||
      this.pendingEditStatus() !== "none" ||
      this.pendingConflicts() ||
      !same(displayed, current)
    )
      return false;
    const diffs = computeDomainDiffs(
      this.#localDoc,
      appStateToLocalFirstDocument(edited),
    );
    if (
      !diffs.length ||
      diffs.some(
        (d) =>
          d.domain !== "budget" &&
          d.domain !== "take-home" &&
          d.domain !== "ui",
      )
    )
      return false;
    const applied = applyDomainDiffsToAppState(current, diffs, []);
    if (
      !applied.ok ||
      !same({ ...edited, backup: current.backup }, applied.nextState)
    )
      return false;
    this.applyStateEdit(applied.nextState);
    return this.#currentState === applied.nextState;
  }

  /**
   * Applies a validated AppState edit immediately to the displayed state,
   * schedules atomic IndexedDB persistence (<=100ms), and enqueues domain
   * diffs for background Single-Flight Outbox sync.
   * `displayed`: the values that the edit replaced on the screen, if the screen
   * may be behind the current state.
   */
  applyStateEdit(
    nextState: AppState,
    kind: EditKind = "text-or-number",
    displayed?: LocalFirstDocument,
  ): void {
    const nextDoc = appStateToLocalFirstDocument(nextState);
    const diffs = computeDomainDiffs(this.#localDoc, nextDoc);
    // While halted, the stored version itself takes the later edits.
    const openId = this.#isLookupHalted()
      ? null
      : (this.#heldSnapshot?.syncMeta.inFlight?.operationId ??
        this.#saves.unresolvedOperationId);
    const isKept = Boolean(openId) || this.#pendingSeries !== null;
    if (this.#touchesConflict(nextDoc, diffs, isKept ? "none" : "server"))
      return;
    if (diffs.length > 0 && openId) this.#freezeStoredOperation(openId);
    if (diffs.length > 0 && this.#pendingSeries) {
      this.#applyPendingEdit(nextDoc, diffs);
      return;
    }
    if (this.#pendingBlocked) return;
    const previousDoc = this.#localDoc;
    this.#currentState = nextState;
    this.#localDoc = nextDoc;

    if (diffs.length > 0) {
      this.#noteOwnEdits(diffs, previousDoc, displayed);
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

  /**
   * An open conflict is answered by its choices, not by another edit. Only the
   * tab that entered the shown value can go on typing it ("own"); "server" also
   * lets a conflict with the server follow the shown value.
   */
  #touchesConflict(
    nextDoc: LocalFirstDocument,
    diffs: readonly DomainDiff[],
    allowed: "none" | "own" | "server",
  ): boolean {
    const conflicts = this.#pendingConflicts?.conflicts ?? [];
    if (conflicts.length === 0) return false;
    return changedItems(diffs, this.#localDoc, nextDoc).some((changed) =>
      conflicts.some(
        (item) =>
          pathsOverlap(changed.path, item.path) &&
          !(item.source === "peer-tab"
            ? allowed !== "none" &&
              item.path === changed.path &&
              isOwnCandidate(item, this.#ownIds)
            : allowed === "server"),
      ),
    );
  }

  /** Remembers what each edit was made on, before it is stored. */
  #noteOwnEdits(
    diffs: readonly DomainDiff[],
    before: LocalFirstDocument,
    displayed: LocalFirstDocument | undefined,
  ): void {
    const open = structuredClone(this.#pendingConflicts?.conflicts ?? []);
    const asked: ConflictItem[] = [];
    let followed = false;
    for (const { path, layer } of changedItems(diffs, before, this.#localDoc)) {
      const id = crypto.randomUUID();
      this.#ownIds.add(id);
      const known = this.#ownEdits.get(path);
      const record = recordPathOf(path);
      const present = readDocValueAtPath(before, path);
      const value = readDocValueAtPath(this.#localDoc, path);
      // The same value of another tab stays with that value.
      const earlier = known?.ids.filter((each) => this.#ownIds.has(each)) ?? [];
      const ids = [...earlier, id];
      const item = open.find((c) => c.source === "peer-tab" && c.path === path);
      const shown = displayed ? readDocValueAtPath(displayed, path) : present;
      // Another tab's value arrived, but the user typed over an older one.
      const isBlind =
        !item && !known && !isSame(shown, present) && !isSame(value, present);
      const generation =
        known?.generation ??
        // Before whatever brought the value that was not shown.
        (isBlind
          ? Math.max(0, (this.#stamps[path]?.generation ?? 1) - 1)
          : this.#knownGeneration);
      const base = known ? known.base : structuredClone(shown);
      this.#ownEdits.set(path, {
        ids,
        generation,
        layer,
        base,
        recordBase:
          known?.recordBase ??
          structuredClone(readDocValueAtPath(displayed ?? before, record)),
      });
      const localOrigin = { ids, generation };
      if (item) {
        const retyped = retypeCandidate(
          item,
          structuredClone(value),
          localOrigin,
          this.#ownIds,
        );
        open.splice(open.indexOf(item), 1, ...(retyped ? [retyped] : []));
        followed = true;
      } else if (isBlind) {
        const stamp = this.#stamps[path];
        asked.push({
          layer,
          path,
          base,
          local: structuredClone(value),
          remote: structuredClone(present),
          source: "peer-tab",
          localOrigin,
          ...(stamp ? { remoteOrigin: structuredClone(stamp) } : {}),
        });
      }
    }
    if (!followed && asked.length === 0) return;
    const conflicts = this.#reevaluateConflicts(
      [open],
      this.#localDoc,
      this.#committedBase,
      asked,
    );
    this.#outbox = this.#createOutbox({
      ...this.#outbox.meta(),
      pendingConflicts: structuredClone(conflicts),
    });
    this.#setPendingConflicts(
      conflicts.length > 0
        ? {
            conflicts,
            serverRevision: this.#outbox.meta().serverRevision,
            remoteDocument: structuredClone(this.#committedBase),
          }
        : null,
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
    if (this.#saves.sendingId === operationId) {
      this.#inheritedPendingSend = this.#pendingSeries;
    }
    this.#pendingRejected = main.syncMeta.lastErrorKind === "permanent";
    this.#pendingResendStopped =
      this.#inheritedPendingSend !== null || this.#pendingRejected;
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
    this.#ownEdits = new Map();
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

  async retryPendingEdits(attempt = 0): Promise<void> {
    const series = this.#pendingSeries;
    if (!series || this.#unwritten.length === 0) return;
    let refused = false as boolean;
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
        refused = !written;
      } catch {
        // The in-memory copy is retained for retry.
      }
      if (this.#pendingSeries !== series) return;
      this.#pendingWriteFailed = !written;
      if (written) this.#unwritten.splice(0, edits.length);
      this.#emit();
    });
    if (!refused || this.#pendingSeries !== series) return;
    // The stored version was not the one these edits were made on. Unless they
    // go onto a newer one now, it has come back meanwhile: store them again.
    await this.#syncPendingSeries();
    if (this.#pendingSeries === series && attempt < REFUSED_WRITE_RETRIES)
      await this.retryPendingEdits(attempt + 1);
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
    // What was still to be chosen before these edits stays to be chosen.
    const open = original.conflicts.filter(
      ({ path, source }) =>
        source === "peer-tab" ||
        (source === "server" && editedConflicts.has(path)),
    );
    return { ...result, conflicts: joinConflicts([open, conflicts]) };
  }

  /** Puts the kept edits on the frozen version. False: they do not fit it. */
  #showPendingEdits(
    series: FrozenSeries,
    remote: LocalFirstDocument,
    serverState: AppState,
  ): boolean {
    const local = restoredLocalDocument(
      series.main.localState,
      series.main.syncMeta,
    );
    let shown = series.outdated
      ? this.#outdatedPendingMerge(
          mergeDocuments3Way(series.main.committedBase, local, remote),
          groupPendingEdits(this.#pendingEdits),
        ).merged
      : local;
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
          return false;
        }
        shown = applyDomainDiffs(
          shown,
          group.map(({ diff }) => diff),
          [],
        ).nextDocument;
      }
    }
    const displayBase = pendingDisplayBase(
      serverState,
      shown,
      series.main.syncMeta.inFlight,
    );
    const display = applyDomainDiffsToAppState(
      displayBase,
      computeDomainDiffs(
        displayBase === serverState
          ? remote
          : appStateToLocalFirstDocument(displayBase),
        shown,
      ),
      [],
    );
    if (!display.ok) {
      this.#pendingBlocked = true;
      return false;
    }
    if (this.#pendingWriteFailed && !this.#unwritten.length) return false;
    this.#localDoc = shown;
    this.#currentState = display.nextState;
    return true;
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
      if (!this.#showPendingEdits(series, remote, serverState) || offline)
        return;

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
        const state = this.#gate.operations[op.operationId]?.state;
        if (!committed && !receipt.found) {
          if (state === "confirm") return;
          // Resent once already, or behind other versions that do not show
          // whether it was applied in between: the user decides to go on.
          if (
            !this.#pendingRejected &&
            (this.#isResendUsed(op.operationId) ||
              (serverRevision > op.baseRevision + 1 &&
                state !== "resumed" &&
                state !== "rejected"))
          ) {
            await this.#stopUnlessSending(op.operationId, key);
            return;
          }
        }
        const foreignSuccessor =
          !receipt.found &&
          serverRevision === op.baseRevision + 1 &&
          (operation === undefined ||
            (operation.revision === serverRevision &&
              operation.id !== op.operationId));
        // The server refused the resumed operation, and its base is gone.
        const refusedForGood =
          !receipt.found &&
          state === "rejected" &&
          serverRevision > op.baseRevision;
        if (!committed && !foreignSuccessor && !refusedForGood) {
          if (
            !receipt.found &&
            (serverRevision === op.baseRevision || state === "resumed") &&
            !this.#pendingConflicts &&
            !this.#pendingRejected &&
            !this.#inheritedPendingSend &&
            series.main.syncMeta.lastErrorKind !== "permanent" &&
            !this.#outbox.isSending()
          ) {
            await this.#tabs.runAsSender(async () => {
              if (current() && !this.#unwritten.length)
                await this.#resendPending(
                  series,
                  op,
                  key,
                  current,
                  () =>
                    void this.#showPendingEdits(series, remote, serverState),
                );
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
        // Edits that another tab added to the series are settled with it.
        if (durable.edits.length > this.#pendingEdits.length) {
          this.#takeStoredEdits(durable);
          if (!this.#showPendingEdits(series, remote, serverState)) return;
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
          if (needsLegacyRatioCheck(op)) {
            mergeBase = this.#advanceDocument(serverState, mergeBase, op);
          } else if (serverRevision === op.baseRevision + 1) {
            mergeBase = remote;
          } else {
            const originalBase = applyDomainDiffsToAppState(
              serverState,
              computeDomainDiffs(remote, mergeBase),
              [],
            );
            const committedOperation = originalBase.ok
              ? op.kind === "full"
                ? {
                    ok: true as const,
                    nextDocument: appStateToLocalFirstDocument(
                      structuredClone(parseFullOperation(op.payload)),
                    ),
                  }
                : applyDomainDiffsToAppState(
                    originalBase.nextState,
                    op.diffs,
                    [],
                  )
              : null;
            if (!committedOperation?.ok) return;
            mergeBase = committedOperation.nextDocument;
          }
        }
        const local = restoredLocalDocument(
          series.outdated ? series.main.localState : this.#localDoc,
          series.main.syncMeta,
          committed,
        );
        const merge = series.outdated
          ? this.#outdatedPendingMerge(
              mergeDocuments3Way(mergeBase, local, remote),
              groupPendingEdits(durable.edits),
            )
          : mergeDocuments3Way(mergeBase, local, remote);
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
        const existing = [
          ...(series.main.syncMeta.pendingConflicts ?? []),
          ...(this.#pendingConflicts?.conflicts ?? []),
        ];
        merge.conflicts.push(
          ...keepAskedRecords(
            merge.merged,
            this.#localDoc,
            mergeBase,
            existing,
          ),
        );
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
          editStamps: this.#stampPending(durable.edits, saveGeneration + 1),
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
        if (saveGeneration !== this.#knownGeneration)
          this.#foreignVersions += 1;
        this.#knownGeneration = this.#gate.saveGeneration;
        this.#stamps = meta.editStamps ?? {};
        this.#ownEdits = new Map();
        this.#lastStoredMain = { ...next, gate: this.#gate };
        this.#lastPersistedLocalDoc = next.localState;
        this.#committedBase = remote;
        this.#committedServerState = serverState;
        this.#saves.documentRevision = serverRevision;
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
        this.#saves.unresolvedOperationId = null;
        this.#pendingEdits = [];
        this.#pendingWriteFailed = false;
        this.#pendingResendStopped = false;
        this.#pendingRejected = false;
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
          this.#noteLaterEdits(arrivedDuringCommit, saveGeneration);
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

  #stampPending(edits: readonly PendingEdit[], generation: number): EditStamps {
    return stampEdits(
      this.#pendingSeries?.main.syncMeta.editStamps ?? {},
      edits.flatMap(({ id, fieldPath, baseDisplayValue, newValue }) =>
        (isGone(baseDisplayValue) !== isGone(newValue)
          ? [fieldPath]
          : changedPendingPaths(fieldPath, baseDisplayValue, newValue)
        ).map((path) => [path, { ids: [id] }] as const),
      ),
      generation,
    );
  }

  /** The one resend on behalf of the pending edits, inside the sender lock. */
  async #resendPending(
    series: FrozenSeries,
    op: OutboxOperation,
    key: AnswerKey,
    current: () => boolean,
    show: () => void,
  ): Promise<void> {
    const reserve = () =>
      this.#store.updatePendingResend(
        series,
        { stage: "start", editIds: this.#pendingEdits.map(({ id }) => id) },
        () => current() && !this.#unwritten.length,
      );
    let reserved = await reserve();
    if (reserved === "edits-changed") {
      // Judge the latest stored edits, not the ones this tab remembers.
      await this.#syncPendingSeries();
      if (!current()) return;
      show();
      if (this.#pendingBlocked) return;
      reserved = await reserve();
    }
    if (!current()) return;
    if (reserved === "multiple-series") this.#pendingBlocked = true;
    if (reserved === "rejected") {
      this.#pendingRejected = true;
      this.#pendingResendStopped = true;
    }
    if (reserved === "exhausted") await this.#stopForUser(op.operationId, key);
    if (reserved !== "written") return;

    // Persist the attempt before dispatch so that closing while a
    // rejection is being recorded never silently restarts retries.
    this.#pendingResendStopped = true;
    const transport = this.#createGatedTransport(key, { resend: series });
    const outcome = await transport.send(op);
    if (!current()) return;
    const exhausted =
      (outcome.kind === "ambiguous" || outcome.kind === "failed") &&
      outcome.exhausted === true;
    const conflicted = outcome.kind === "failed" && outcome.status === 409;
    if (conflicted && !exhausted) {
      // Resumed by the user: a formal answer settles it at the next read.
      try {
        const check = await transport.checkOperation(op.operationId);
        if (check?.found === false) {
          if (op.kind === "full") await this.#stopForUser(op.operationId, key);
          else await this.#reflect(op.operationId, key, "rejected");
        }
      } catch {
        // Unknown: the next read asks again.
      }
      if (!current()) return;
    }
    const permanent =
      (outcome.kind === "failed" &&
        !conflicted &&
        classifySyncFailure(outcome).kind === "permanent") ||
      (outcome.kind === "superseded" &&
        this.#refusedRejectedId === op.operationId);
    const saved = await this.#store.updatePendingResend(
      series,
      { stage: "finish", permanent },
      current,
    );
    if (current() && saved === "written") {
      this.#pendingRejected = permanent;
      this.#pendingResendStopped = permanent;
    }
    if (exhausted && current()) await this.#stopForUser(op.operationId, key);
  }

  /**
   * Convenience helper for live payroll edits.
   */
  applyPayrollEdit(
    plan: PayrollPlan,
    kind: EditKind = "text-or-number",
    displayedPlan?: PayrollPlan,
  ): void {
    if (!this.#currentState) return;
    const next = applyPayrollPlanToState(this.#currentState, plan);
    const nextDoc = appStateToLocalFirstDocument(next);
    if (
      this.#touchesConflict(
        nextDoc,
        computeDomainDiffs(this.#localDoc, nextDoc),
        "own",
      )
    )
      return;
    let displayed: LocalFirstDocument | undefined;
    if (displayedPlan) {
      displayed = structuredClone(this.#localDoc);
      displayed.actuals.payroll[plan.id] = structuredClone(displayedPlan);
    }
    this.applyStateEdit(next, kind, displayed);
  }

  hasFullWrite(): boolean {
    return this.#saves.hasFullWrite();
  }

  /** A newer canonical copy settles a full CAS conflict only after the exact
   * old operation has been atomically archived when its acceptance is unknown. */
  async settleFullWriteAgainstLatest(
    revision: number,
    serverState: AppState,
    operation?: SyncOperation,
  ): Promise<{
    state: "none" | "accepted" | "archived" | "pending";
    count: number;
  }> {
    const meta = this.#outbox.meta();
    const op = meta.inFlight;
    if (op?.kind !== "full" || revision <= op.baseRevision)
      return { state: "none", count: 0 };
    if (
      this.#outbox.isSending() ||
      this.#saves.sendingId !== null ||
      this.#localStoreUnverified ||
      this.#pendingSeries !== null ||
      this.#pendingBlocked ||
      this.#peerPending ||
      !this.#hasActiveSessionOwnership()
    )
      return { state: "pending", count: 0 };
    const accepted = fullWriteMatchesServer(op, serverState, operation);
    // Edits made behind the full write are preserved with it. They must not
    // be silently replayed against a newly adopted base.
    const archive =
      !accepted || meta.queuedDiffs.length > 0 || this.#ownEdits.size > 0
        ? archivedFullWrite(
            op,
            this.#localDoc,
            meta.queuedDiffs,
            revision,
            this.#now(),
          )
        : undefined;
    const nextOutbox = this.#createOutbox(meta);
    if (!nextOutbox.settleSupersededFull(op.operationId, revision))
      return { state: "pending", count: 0 };
    const remoteDoc = appStateToLocalFirstDocument(serverState);
    const nextMeta = {
      ...nextOutbox.meta(),
      queuedDiffs: [],
      unsyncedSince: null,
      pendingConflicts: [],
    };
    const token = this.#ensureSessionToken();
    if (this.#purgeStorage && !token) return { state: "pending", count: 0 };
    const snapshot: LocalFirstSnapshot = {
      localState: remoteDoc,
      committedBase: remoteDoc,
      syncMeta: { ...nextMeta, ...(token ? { sessionToken: token } : {}) },
    };
    const guard: WriteGuard = {
      expected: this.#knownGeneration,
      settleFullOperationId: op.operationId,
      ...(archive ? { archiveFull: archive } : {}),
    };
    const epoch = this.#revokeEpoch;
    const written = await this.#enqueueIdbOp(() =>
      this.#store.commitAtomic(
        snapshot,
        () => this.#revokeEpoch === epoch && this.#hasActiveSessionOwnership(),
        guard,
      ),
    );
    if (!written || this.#revokeEpoch !== epoch) {
      if (guard.stale) await this.reloadFromLocalStore();
      return { state: "pending", count: 0 };
    }
    this.#gate = guard.gate ?? this.#gate;
    this.#knownGeneration = this.#gate.saveGeneration;
    this.#lastStoredMain = { ...snapshot, gate: this.#gate };
    this.#lastPersistedLocalDoc = structuredClone(remoteDoc);
    this.#ownEdits = new Map();
    this.#persistedEditGen = this.#localEditGen;
    this.#localDoc = remoteDoc;
    this.#committedBase = remoteDoc;
    this.#committedServerState = structuredClone(serverState);
    this.#currentState = structuredClone(serverState);
    this.#outbox = this.#createOutbox(snapshot.syncMeta);
    this.#saves.documentRevision = revision;
    this.#saves.unresolvedOperationId = null;
    this.#baseChanges += 1;
    this.#sendOutlivedOutbox = false;
    this.#setPendingConflicts(null);
    this.#tabs.broadcastUpdate();
    this.#emit();
    const count = archive ? (guard.archiveCount ?? 1) : 0;
    return { state: archive ? "archived" : "accepted", count };
  }

  async submitFullWrite(
    payload: string,
    baseRevision: number,
  ): Promise<number> {
    if (
      this.#isStepBarred() ||
      this.hasPendingEdits() ||
      this.needsCanonicalRefresh()
    )
      throw new Error("先の変更を同期してから保存してください。");
    if (!this.#committedServerState)
      throw Error("先の変更を同期してから保存してください。");
    return this.#saves.submitFull(
      payload,
      baseRevision,
      this.#createId(),
      this.#committedServerState.budget,
      () => this.#runOutboxStep(),
    );
  }

  /** Persist local edits and request a sender step on blur, leave or reconnect. */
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
    this.#ownEdits = new Map();
    this.#stamps = {};
    this.#pendingConflicts = null;
    this.#localEditGen = 0;
    this.#persistedEditGen = 0;
    this.#saves.documentRevision = 0;
    this.#heldCopy = null;
    this.#heldSnapshot = null;
    this.#lastStoredMain = null;
    this.#saves.unresolvedOperationId = null;
    this.#pendingSeries = null;
    this.#unwritten = [];
    this.#pendingEdits = [];
    this.#pendingBlocked = false;
    this.#pendingWriteFailed = false;
    this.#pendingResendStopped = false;
    this.#pendingRejected = false;
    this.#rights = {};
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
    this.#store.endHold();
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
    this.#disposed = true;
    this.#clearTimers();
    this.#tabs.close();
    this.#listeners.clear();
  }

  /** Returns whether the current snapshot is stored on this device. */
  async #persistAtomic(attempt = 0): Promise<boolean> {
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
    const sessionToken = this.#ensureSessionToken();
    if (this.#purgeStorage && !sessionToken) {
      this.#onEscalation?.({
        reason: "idb-write-failure",
        detail: "セッショントークンを保存できませんでした。",
        at: this.#now(),
      });
      return false;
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
      // Taken together: the document and the version it was built on. Read
      // earlier, the document could lack what a reload brought meanwhile.
      const guard: WriteGuard = { expected: this.#knownGeneration };
      const genAtStart = this.#localEditGen;
      const edits = new Map(this.#ownEdits);
      const snap = this.snapshot();
      const editStamps = stampEdits(this.#stamps, edits, guard.expected + 1);
      snap.syncMeta = {
        ...snap.syncMeta,
        editStamps,
        ...(sessionToken ? { sessionToken } : {}),
      };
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
        this.#stamps = editStamps;
        this.#persistedEditGen = Math.max(this.#persistedEditGen, genAtStart);
        this.#lastStoredMain = { ...snap, gate: this.#gate };
        this.#lastPersistedLocalDoc = structuredClone(snap.localState);
        this.#forgetStored(edits, snap.localState, this.#knownGeneration);
      }
      return written;
    });
    if (this.#isAuthRevoked() || this.#revokeEpoch !== revokeEpochAtStart) {
      return false;
    }
    if (peerPending) this.#notePeerPending();
    if (stale) {
      // Never write over a newer version: take it in first, then try again.
      if (attempt >= STALE_WRITE_RETRIES) {
        if (this.#ownEdits.size > 0) this.#scheduleLocalPersist();
        return false;
      }
      await this.reloadFromLocalStore();
      return this.#persistAtomic(attempt + 1);
    }
    if (ok) this.#tabs.broadcastUpdate();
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
    // That step asks for the sender lock itself.
    this.#clearSenderTimer();
    this.#serverTimer = globalThis.setTimeout(() => {
      this.#serverTimer = undefined;
      void this.#runBookedStep();
    }, delayMs) as unknown as number;
  }

  async #runBookedStep(isSenderRetry = false): Promise<void> {
    if (this.#localStoreUnverified && this.#currentState) {
      await this.reloadFromLocalStore();
    }
    await this.#runOutboxStep(isSenderRetry);
  }

  #hasStepToSend(): boolean {
    const { inFlight, queuedDiffs, lastErrorKind } = this.#outbox.meta();
    return (
      (inFlight !== null || queuedDiffs.length > 0) &&
      lastErrorKind !== "permanent" &&
      !this.isOperationCheckHalted()
    );
  }

  /**
   * Repeats a step that another holder of the sender lock kept from starting.
   * Any other booked step, such as a backoff, takes its place: it asks for the
   * lock as well, and comes back here if that is still held.
   */
  #scheduleSenderRetry(delayMs = SENDER_LOCK_RETRY_MS): void {
    if (
      this.#disposed ||
      this.#senderTimer !== undefined ||
      this.#serverTimer !== undefined ||
      this.#retryTimer !== undefined ||
      !this.#hasStepToSend()
    )
      return;
    this.#senderTimer = globalThis.setTimeout(() => {
      this.#senderTimer = undefined;
      if (this.#retryTimer !== undefined || !this.#hasStepToSend()) return;
      if (isOffline()) this.#scheduleSenderRetry();
      else void this.#runBookedStep(true);
    }, delayMs) as unknown as number;
  }

  /**
   * The tab that held the lock may have failed to send meanwhile. Its backoff
   * counts for this tab too, which knows no more of it than the stored count.
   * Asked with the lock in hand: a failure is stored before the lock is let go.
   */
  async #backoffOfOthers(): Promise<number | null> {
    let failures = 0;
    try {
      const saved = await this.#store.load();
      failures = saved?.syncMeta.consecutiveFailures ?? 0;
    } catch {
      // The guarded steps that follow judge a store that cannot be read.
    }
    // Zero may be this tab's own count, stored over that of the other one.
    if (failures !== 0 && failures !== this.#backoff.failures)
      this.#backoff = {
        failures,
        until: Date.now() + computeBackoffMs(failures),
      };
    // Never longer than one backoff, even if the clock was set back.
    const leftMs = Math.min(
      this.#backoff.until - Date.now(),
      computeBackoffMs(this.#backoff.failures),
    );
    return leftMs > 0 ? leftMs : null;
  }

  #clearSenderTimer(): void {
    if (this.#senderTimer !== undefined) {
      globalThis.clearTimeout(this.#senderTimer);
      this.#senderTimer = undefined;
    }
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
      this.#pendingRejected = permanent;
      this.#pendingResendStopped = permanent;
    }
  }

  /** Sends a held operation unchanged, and reports only a formal answer. */
  async #resendHeld(
    op: OutboxOperation,
    key: AnswerKey,
  ): Promise<"committed" | "rejected" | "halted" | "confirm" | "unknown"> {
    const transport = this.#createGatedTransport(key, "held");
    const locked = await this.#tabs.runAsSender(async () => {
      const outcome = await transport.send(op);
      if (
        (outcome.kind === "ambiguous" || outcome.kind === "failed") &&
        outcome.exhausted
      )
        return (await this.#stopForUser(op.operationId, key))
          ? ("confirm" as const)
          : ("unknown" as const);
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
        if (op.kind === "full" && !check.found)
          return (await this.#stopForUser(op.operationId, key))
            ? ("confirm" as const)
            : ("unknown" as const);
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
    mayStart?: () => boolean,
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
        (operation) => inner.checkOperation(operationId, operation),
        null,
        null,
        mayStart,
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
        mayStart,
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
      if (attempt.spent === "conflict")
        return { kind: "failed", status: 409, message: "HTTP 409" };
      // Its fate stays open, and nobody sends it again without the user.
      if (attempt.spent) return { kind: "ambiguous", exhausted: true };
      if (!reserved) return { kind: "superseded" };
      // On record in a transaction of its own: if the browser dies while the
      // POST leaves, nobody may take it for one that never did.
      if (
        attempt.repeats &&
        !(await this.#settleAttempt(op.operationId, attempt, "resent"))
      )
        return { kind: "superseded" };
      attempt.stage = "use";
      const sent = await this.#startIfLatest(
        op.operationId,
        key,
        "post",
        async () => {
          // An edit made meanwhile freezes behind this very send.
          return this.#saves.send(op, inner);
        },
        resend,
        attempt,
        mayStart,
      );
      // A formal refusal of this very request, whether or not edits wait
      // behind it. Stored before anyone acts on it.
      if (sent?.kind === "failed" && sent.status === 422) {
        const recorded = await this.#enqueueIdbOp(() =>
          this.#store.recordRejected(
            { sessionToken, operationId: op.operationId, status: 422 },
            isBound,
          ),
        );
        if (!recorded) {
          // Not on record: its fate stays open, but it is not sent again.
          await this.#settleUnresolved(op.operationId, attempt);
          return { kind: "ambiguous", unresolved: true, exhausted: true };
        }
      } else if (sent === null) {
        await this.#settleAttempt(op.operationId, attempt, "unsent");
      } else if (sent.kind === "failed" && sent.status === 409) {
        await this.#settleAttempt(op.operationId, attempt, "conflicted");
      } else if (
        attempt.repeats &&
        !(
          sent.kind === "failed" &&
          sent.status !== undefined &&
          classifySyncFailure(sent).retryable
        )
      ) {
        // Its right stays used, whatever the end was.
      } else if (sent.kind === "ambiguous" && sent.unresolved) {
        await this.#settleUnresolved(op.operationId, attempt);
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
      if (sent === null) return { kind: "superseded" };
      return attempt.repeats &&
        sent.kind !== "superseded" &&
        sent.kind !== "confirmed" &&
        isExhausted(sent, attempt.previous)
        ? { ...sent, exhausted: true }
        : sent;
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

  #isStepBarred(): boolean {
    return (
      this.#isAuthRevoked() ||
      this.#pendingConflicts !== null ||
      this.#heldCopy?.halted === true ||
      this.#pendingBlocked ||
      (this.#pendingSeries !== null && this.#pendingEdits.length > 0) ||
      this.#peerPending ||
      !this.#hasActiveSessionOwnership()
    );
  }

  /**
   * A step ended before it sent anything, because its outbox was replaced: the
   * edits in the new one still need the wake-up that this step was. Any step
   * booked already is that wake-up, and keeps its time. Offline nothing is
   * booked: the return of the connection starts a step by itself.
   */
  #bookReplacedStep(): void {
    if (!this.#isStepBarred() && !isOffline()) this.#scheduleSenderRetry(0);
  }

  /** `isSenderRetry`: booked by #scheduleSenderRetry(), nobody asked for it. */
  async #runOutboxStep(isSenderRetry = false): Promise<void> {
    if (this.#isStepBarred()) return;
    const stepEpoch = this.#revokeEpoch;
    const stepOutbox = this.#outbox;
    let replacedUnsent = false as boolean;
    let retryDelayMs = null as number | null;
    // A POST without a connection would use up a send right for nothing.
    const mayStart = () => {
      if (!isSenderRetry || !isOffline()) return true;
      retryDelayMs = SENDER_LOCK_RETRY_MS;
      return false;
    };
    const lockResult = await this.#tabs.runAsSender(async () => {
      if (isSenderRetry) {
        retryDelayMs = await this.#backoffOfOthers();
        if (retryDelayMs !== null)
          return { state: "idle" as const, retryAfterMs: null };
      }
      this.#backoff = { failures: 0, until: 0 };
      if (
        this.#revokeEpoch !== stepEpoch ||
        this.#outbox !== stepOutbox ||
        this.pendingConflicts() !== null ||
        !this.#hasActiveSessionOwnership()
      ) {
        replacedUnsent = this.#outbox !== stepOutbox;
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
      ) {
        replacedUnsent = this.#outbox !== stepOutbox;
        return { state: "idle" as const, retryAfterMs: null };
      }
      if (this.#gate.operations[operationId ?? ""]?.state === "resumed")
        stepOutbox.checkFirst();
      const key: AnswerKey = {
        foreign: this.#foreignAdvances,
        ticket: this.#ticketOf(operationId ?? ""),
      };
      const before = stepOutbox.meta();
      const baseBeforeStep = before.serverRevision;
      const sent = before.inFlight;
      const { result, receipt } = await this.#saves.step(
        sent,
        this.#createGatedTransport(key, stepOutbox, mayStart),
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
        if (result.exhausted && operationId !== undefined)
          await this.#stopForUser(operationId, key);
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
        } else if (result.exhausted) {
          if (await this.#stopForUser(operationId, key)) reflected = "latest";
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
          this.#outbox = this.#createOutbox({
            ...before,
            queuedDiffs: stepOutbox.meta().queuedDiffs,
          });
          this.#sendOutlivedOutbox = true;
          await this.reloadFromLocalStore();
          this.#emit();
          return { state: "idle" as const, retryAfterMs: null };
        }
        // Only a canonical read can show whether the base has really moved.
        if (result.rejected && sent?.kind !== "full")
          this.#sendOutlivedOutbox = true;
        if (sent?.kind === "full" && result.state === "stopped") {
          // Only a permanent refusal can discard this full request.
          stepOutbox.discardRejectedFull(sent.operationId);
          this.#saves.unresolvedOperationId = null;
          await this.#persistAtomic();
          return { state: "idle" as const, retryAfterMs: null };
        }
      }
      if (result.state === "confirmed") {
        // Advance only through the acknowledged operation, keeping later edits.
        const meta = stepOutbox.meta();
        if (receipt !== null) {
          this.#localDoc = restoredLocalDocument(
            this.#localDoc,
            { ...before, queuedDiffs: meta.queuedDiffs },
            receipt,
          );
          this.#rebuildCurrentStateFromDoc();
          // A receipt alone cannot tell which contract wrote the server copy.
          if (receipt) this.#sendOutlivedOutbox = true;
        }
        this.#baseChanges += 1;
        if (
          sent?.kind === "full" ||
          baseBeforeStep === this.#saves.documentRevision
        ) {
          this.#saves.documentRevision = meta.serverRevision;
        }
        if (sent?.kind === "full") {
          const confirmed = parseFullOperation(sent.payload);
          this.#committedServerState = confirmed;
          this.#committedBase = appStateToLocalFirstDocument(confirmed);
          const behind = meta.queuedDiffs.length
            ? applyDomainDiffsToAppState(confirmed, meta.queuedDiffs, [])
            : null;
          this.#currentState = behind?.ok ? behind.nextState : confirmed;
          this.#localDoc = appStateToLocalFirstDocument(this.#currentState);
        } else if (meta.queuedDiffs.length === 0 && !meta.inFlight) {
          this.#committedBase = structuredClone(this.#localDoc);
        } else if (receipt && sent && this.#currentState) {
          this.#committedBase = this.#advanceDocument(
            this.#currentState,
            this.#committedBase,
            sent,
          );
        } else if (this.#currentState) {
          this.#committedBase = this.#advanceDiffs(
            this.#currentState,
            this.#committedBase,
            sent?.diffs ?? before.queuedDiffs,
          );
        }
      }
      const after = stepOutbox.meta().inFlight;
      if (after?.status === "ambiguous") {
        this.#saves.unresolvedOperationId = after.operationId;
      } else if (!after) {
        this.#saves.unresolvedOperationId = null;
      }
      await this.#persistAtomic();
      return result;
    });

    if (this.#revokeEpoch !== stepEpoch) return;
    if (!lockResult.acquired) {
      this.#scheduleSenderRetry();
      return;
    }
    if (retryDelayMs !== null) this.#scheduleSenderRetry(retryDelayMs);
    if (this.#outbox !== stepOutbox) {
      if (replacedUnsent) this.#bookReplacedStep();
      if (this.#sendOutlivedOutbox) this.#emit();
      return;
    }

    const { state, retryAfterMs, rejected, exhausted } = lockResult.value;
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

    if (state === "halted" || rejected || exhausted) this.#emit();
    if (state === "retry") {
      if (exhausted) return;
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
          const failures = this.#outbox.meta().consecutiveFailures;
          this.#backoff = { failures, until: 0 };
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
    this.#clearSenderTimer();
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}

import type { BudgetUi } from "../../../domain/budget-ui";

/**
 * Phase 1 Local-First data boundary & sync protocol types.
 *
 * Strictly separates:
 * - Actuals: master/confirmed records (accounts, real payroll, budget actuals)
 * - Assumptions: simulator parameters (expected returns, simulated contributions/payoffs)
 * - UiPreferences: non-financial display preferences (sort order, filters) where LWW is allowed
 */

export type DomainName =
  | "payroll"
  | "take-home"
  | "budget"
  | "nisa"
  | "repayment"
  | "savings"
  | "accounts"
  | "ui";

export type DataLayer = "actuals" | "assumptions" | "ui";

export interface TombstoneRecord {
  id: string;
  deletedAt: string;
  updatedBy: string;
}

export interface IdentifiableRow {
  id: string;
  deletedAt?: string | null;
  [key: string]: unknown;
}

export interface ActualsState {
  payroll: Record<string, unknown>;
  budgetItems: IdentifiableRow[];
  accounts: IdentifiableRow[];
  monthEnds: IdentifiableRow[];
}

export interface AssumptionsState {
  budget?: Record<string, unknown>;
  takeHomeParams: Record<string, unknown>;
  nisaSim: Record<string, unknown>;
  repaymentSim: Record<string, unknown>;
  savingsSim: Record<string, unknown>;
}

export interface UiPreferencesState extends BudgetUi {
  sortOrder?: string;
  filters?: Record<string, string>;
}

export interface LocalFirstDocument {
  actuals: ActualsState;
  assumptions: AssumptionsState;
  ui: UiPreferencesState;
}

export type FieldPath = string;

/** Which edits gave a value, and what they had seen when they were made. */
export interface EditOrigin {
  /** Every edit that gave this very value. */
  ids: string[];
  /** Save generation the first of them was based on. */
  generation: number;
}

/** A value that can be chosen. `undefined` stands for a deletion. */
export interface ConflictCandidate {
  value: unknown;
  origin?: EditOrigin;
}

export interface ConflictItem {
  layer: Exclude<DataLayer, "ui">;
  path: FieldPath;
  base: unknown;
  local: unknown;
  remote: unknown;
  source?: "server" | "peer-tab";
  /** The server conflict this peer-tab one took over, still to be asked. */
  heldServer?: { base: unknown };
  localOrigin?: EditOrigin;
  remoteOrigin?: EditOrigin;
  /** Further values that tabs of this device gave the same item. */
  others?: ConflictCandidate[];
}

/**
 * `other`: position in `others`. "server": the confirmed value, in place of all
 * values of the tabs.
 */
export type ConflictChoice = "local" | "remote" | "server" | { other: number };

/** The last stored edit of one item, by its path. */
export interface EditStamp {
  /** The edits that gave the stored value; several if they agreed. */
  ids: string[];
  /** Save generation that brought it. */
  generation: number;
}
export type EditStamps = Record<FieldPath, EditStamp>;

export interface MergeResult {
  merged: LocalFirstDocument;
  conflicts: ConflictItem[];
  autoMergedPaths: FieldPath[];
}

export interface DomainDiff {
  burdenRatioIntent?: "unchanged" | "confirm";
  domain: DomainName;
  layer: DataLayer;
  path: FieldPath;
  op: "set" | "delete" | "tombstone";
  value?: unknown;
  rowId?: string;
  deletedAt?: string;
}

type OutboxOperationCommon = {
  operationId: string;
  baseRevision: number;
  createdAt: string;
  status: "pending" | "in-flight" | "ambiguous";
};
export type OutboxOperation = OutboxOperationCommon &
  (
    | { kind?: "diff"; diffs: readonly DomainDiff[]; payload?: never }
    | {
        kind: "full";
        payload: string;
        diffs?: never;
        burdenRatioIntent?: "unchanged" | "confirm";
      }
  );
/** An unaccepted full write retained separately from the confirmed snapshot. */
export interface ArchivedFullWrite {
  operation: OutboxOperation & { kind: "full" };
  localState: LocalFirstDocument;
  queuedDiffs: readonly DomainDiff[];
  archivedAt: string;
  observedRevision: number;
}
export interface SyncMeta {
  serverRevision: number;
  inFlight: OutboxOperation | null;
  queuedDiffs: DomainDiff[];
  unsyncedSince: string | null;
  consecutiveFailures: number;
  lastErrorKind: "transient" | "permanent" | null;
  lastErrorMessage: string | null;
  lastSyncedAt: string | null;
  pendingConflicts?: ConflictItem[];
  /** Tells an edit apart from a value that merely looks unchanged. */
  editStamps?: EditStamps;
  sessionToken?: string;
}

/**
 * Stop/resume order and save generation shared by the tabs of this device. It is
 * a record of its own: saving a snapshot never writes a stop or a resume, so an
 * old copy cannot bring one back.
 */
export interface OperationGate {
  /** Advances with every change of the stored content; never goes back. */
  saveGeneration: number;
  /** Last issued stop/resume ticket. */
  ticket: number;
  operations: Record<
    string,
    {
      ticket: number;
      /** "confirm": resent once without a usable end; only the user goes on. */
      state: "halted" | "resumed" | "rejected" | "confirm";
    }
  >;
}

/**
 * The one-time right to POST an operation, stored before the request leaves, so
 * that a closed tab cannot leave a second POST to the next one.
 * - sent: the first POST left. If its tab vanished, one takeover is allowed.
 * - answered: the sending tab outlived the first POST, or the user resumed the
 *   operation explicitly; one more POST is allowed.
 * - reserved: one more POST is wanted, but cannot have left. Another tab may
 *   take it over like "sent".
 * - resent: stored before that one more POST may leave. Nobody sends again
 *   before an explicit resume, unless the server answered that it is
 *   unavailable for now.
 * - unresolved: answered by something that is not known to be the server.
 */
export interface SendRight {
  attemptId: string;
  state: "sent" | "reserved" | "resent" | "answered" | "unresolved";
  /** The repeated POST was allowed by an explicit resume. */
  resumed?: true;
  /**
   * The resumed operation met a 409. Once a later lookup does not find it, that
   * answer settles it: it is not sent again.
   */
  conflicted?: true;
}

/** By operation id. */
export type SendRights = Record<string, SendRight>;

export function createEmptyGate(): OperationGate {
  return { saveGeneration: 0, ticket: 0, operations: {} };
}

export interface LocalFirstSnapshot {
  localState: LocalFirstDocument;
  committedBase: LocalFirstDocument;
  syncMeta: SyncMeta;
  /** Filled on read; ignored on write. */
  gate?: OperationGate;
}

export type EditKind = "text-or-number" | "discrete-list" | "blur-or-leave";

export const SYNC_DEBOUNCE_MS = {
  localPersist: 100,
  textOrNumberServer: 900,
  discreteListServer: 250,
  blurOrLeaveServer: 0,
} as const;

export function createEmptySyncMeta(serverRevision = 0): SyncMeta {
  return {
    serverRevision,
    inFlight: null,
    queuedDiffs: [],
    unsyncedSince: null,
    consecutiveFailures: 0,
    lastErrorKind: null,
    lastErrorMessage: null,
    lastSyncedAt: null,
  };
}

export function createEmptyDocument(): LocalFirstDocument {
  return {
    actuals: {
      payroll: {},
      budgetItems: [],
      accounts: [],
      monthEnds: [],
    },
    assumptions: {
      budget: {},
      takeHomeParams: {},
      nisaSim: {},
      repaymentSim: {},
      savingsSim: {},
    },
    ui: {},
  };
}

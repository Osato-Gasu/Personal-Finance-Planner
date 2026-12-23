import type { DomainDiff, LocalFirstSnapshot } from "./types";

export interface PendingEdit {
  id: string;
  seq: number;
  group: string;
  fieldPath: string;
  baseConfirmedRev: number;
  afterOpId: string;
  baseDisplayValue: unknown;
  newValue: unknown;
  isDeleted: boolean;
  editedAt: string;
  diff: DomainDiff;
}

export interface PendingSeries {
  id: string;
  sessionToken: string | null;
  mainKey: string;
  outdated: boolean;
  resendState?: "attempting" | "permanent";
  /** "attempting" is the ordinary POST that the edits were frozen behind. */
  inheritedSend?: true;
  edits: PendingEdit[];
}

/**
 * The server refused this operation for good (422): no tab may POST the same id
 * again. Kept apart from the edit series, so it exists without one and outlives
 * its consumption. It does not prove that the operation was never applied.
 */
export interface RejectedOperation {
  id: string;
  kind: "operation";
  sessionToken: string | null;
  operationId: string;
  status: number;
}

export interface PendingRecords {
  series: PendingSeries[];
  rejected: RejectedOperation[];
}

export function emptyPending(): PendingRecords {
  return { series: [], rejected: [] };
}

export function isOperationRecord(
  item: PendingSeries | RejectedOperation,
): item is RejectedOperation {
  return "kind" in item;
}

export function rejectedOperationKey({
  sessionToken,
  operationId,
}: Pick<RejectedOperation, "sessionToken" | "operationId">): string {
  return "operation:" + JSON.stringify([sessionToken, operationId]);
}

export type FrozenSeries = Omit<
  PendingSeries,
  "edits" | "mainKey" | "resendState" | "inheritedSend"
> & {
  main: LocalFirstSnapshot;
};

export type PendingAppend = {
  series: FrozenSeries;
  edits: Omit<PendingEdit, "seq">[];
  inheritedSend?: true;
};

/**
 * What pending edits are based on: the stored content and its save generation,
 * so that a version that merely looks the same again is told apart. Stop/resume
 * tickets are left out, because they do not change that version.
 */
function mainIdentity(main: LocalFirstSnapshot | null): string {
  return JSON.stringify(
    main && [
      main.localState,
      main.committedBase,
      main.syncMeta,
      main.gate?.saveGeneration ?? 0,
    ],
  );
}

export function sameMain(
  actual: LocalFirstSnapshot | null,
  expected: LocalFirstSnapshot,
): boolean {
  return mainIdentity(actual) === mainIdentity(expected);
}

export async function pendingMainKey(
  main: LocalFirstSnapshot,
): Promise<string> {
  const bytes = new TextEncoder().encode(mainIdentity(main));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function changedPendingPaths(
  path: string,
  before: unknown,
  after: unknown,
): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const left = record(before);
  const right = record(after);
  if (!left || !right) return [path];
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap(
    (key) => changedPendingPaths(path + "." + key, left[key], right[key]),
  );
}

export function groupPendingEdits(edits: readonly Omit<PendingEdit, "seq">[]) {
  const groups = new Map<string, Omit<PendingEdit, "seq">[]>();
  for (const edit of edits) {
    let group = groups.get(edit.group);
    if (!group) {
      group = [];
      groups.set(edit.group, group);
    }
    group.push(edit);
  }
  return groups.values();
}

export type PendingResend =
  | { stage: "start"; editIds: readonly string[] }
  | { stage: "finish"; permanent: boolean };

import { readBurdenRatio } from "../../../domain/state";
import { isActualPath } from "../../../domain/savings-actuals";
import { isGone, writeDocValueAtPath } from "./document-path";
import type {
  ConflictItem,
  DataLayer,
  DomainDiff,
  DomainName,
  FieldPath,
  IdentifiableRow,
  LocalFirstDocument,
  MergeResult,
} from "./types";

// Normalize snapshots from older tabs before comparison, without writing them.
function normalizedBudget(budget: Record<string, unknown>) {
  return "globalSelfShareBasisPoints" in budget || "selfSharePercent" in budget
    ? { burdenRatio: readBurdenRatio(budget) }
    : budget;
}

function isPlainEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  ) {
    return false;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergePlainRecordFields(
  layer: Exclude<DataLayer, "ui">,
  prefixPath: string,
  bVal: Record<string, unknown>,
  lVal: Record<string, unknown>,
  rVal: Record<string, unknown>,
  conflicts: ConflictItem[],
): Record<string, unknown> {
  const fieldKeys = new Set([
    ...Object.keys(bVal),
    ...Object.keys(lVal),
    ...Object.keys(rVal),
  ]);
  const mergedObj: Record<string, unknown> = {};
  for (const fk of fieldKeys) {
    const bf = bVal[fk];
    const lf = lVal[fk];
    const rf = rVal[fk];
    const lc = !isPlainEqual(lf, bf);
    const rc = !isPlainEqual(rf, bf);
    const fieldPath = `${prefixPath}.${fk}`;
    if (!lc && !rc) {
      if (bf !== undefined) mergedObj[fk] = bf;
    } else if (lc && !rc) {
      if (lf !== undefined) mergedObj[fk] = lf;
    } else if (!lc && rc) {
      if (rf !== undefined) mergedObj[fk] = rf;
    } else if (isPlainEqual(lf, rf)) {
      if (lf !== undefined) mergedObj[fk] = lf;
    } else if (isPlainRecord(bf) && isPlainRecord(lf) && isPlainRecord(rf)) {
      mergedObj[fk] = mergePlainRecordFields(
        layer,
        fieldPath,
        bf,
        lf,
        rf,
        conflicts,
      );
    } else {
      // Preserve non-overlapping merged fields while surfacing leaf-level conflict.
      if (lf !== undefined) mergedObj[fk] = lf;
      conflicts.push({
        layer,
        path: fieldPath,
        base: bf,
        local: lf,
        remote: rf,
      });
    }
  }
  return mergedObj;
}

function mergeRecord(
  layer: Exclude<DataLayer, "ui">,
  prefix: FieldPath,
  base: Record<string, unknown>,
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
  conflicts: ConflictItem[],
  autoMergedPaths: FieldPath[],
): Record<string, unknown> {
  const keys = new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ]);
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const path = `${prefix}.${key}`;
    const bVal = base[key];
    const lVal = local[key];
    const rVal = remote[key];
    const localChanged = !isPlainEqual(lVal, bVal);
    const remoteChanged = !isPlainEqual(rVal, bVal);
    if (!localChanged && !remoteChanged) {
      if (bVal !== undefined) out[key] = bVal;
    } else if (localChanged && (!remoteChanged || isActualPath(path))) {
      if (lVal !== undefined) out[key] = lVal;
      autoMergedPaths.push(path);
    } else if (!localChanged && remoteChanged) {
      if (rVal !== undefined) out[key] = rVal;
      autoMergedPaths.push(path);
    } else if (isPlainEqual(lVal, rVal)) {
      if (lVal !== undefined) out[key] = lVal;
    } else if (
      prefix !== "assumptions.budget" &&
      isPlainRecord(bVal) &&
      isPlainRecord(lVal) &&
      isPlainRecord(rVal)
    ) {
      // Recursive field-level 3-way merge for structured records (including nested commutingFuelEstimate).
      out[key] = mergePlainRecordFields(
        layer,
        path,
        bVal,
        lVal,
        rVal,
        conflicts,
      );
      if (!conflicts.some((c) => c.path.startsWith(`${path}.`))) {
        autoMergedPaths.push(path);
      }
    } else {
      // True conflict: keep local value temporarily while surfacing explicit 2-choice.
      if (lVal !== undefined) out[key] = lVal;
      conflicts.push({ layer, path, base: bVal, local: lVal, remote: rVal });
    }
  }
  return out;
}

/**
 * 3-way merge for UUID-keyed list collections using Tombstone logical deletion.
 * - Rows added only locally or only remotely are both preserved.
 * - Rows tombstoned (deletedAt set) on either side stay deleted unless the other
 *   side modified fields concurrently (in which case fields are still merged and
 *   tombstone wins only when no conflicting edit exists, or surfaced as conflict).
 * - Non-overlapping field edits on the same row auto-merge cleanly.
 */
function mergeRowList(
  layer: Exclude<DataLayer, "ui">,
  prefix: FieldPath,
  baseList: readonly IdentifiableRow[],
  localList: readonly IdentifiableRow[],
  remoteList: readonly IdentifiableRow[],
  conflicts: ConflictItem[],
  autoMergedPaths: FieldPath[],
  askDeletions: boolean,
): IdentifiableRow[] {
  const toMap = (rows: readonly IdentifiableRow[]) =>
    new Map(rows.map((row) => [row.id, row]));
  const baseMap = toMap(baseList);
  const localMap = toMap(localList);
  const remoteMap = toMap(remoteList);
  const ids = new Set([
    ...baseMap.keys(),
    ...localMap.keys(),
    ...remoteMap.keys(),
  ]);
  const out: IdentifiableRow[] = [];

  for (const id of ids) {
    const bRow = baseMap.get(id);
    const lRow = localMap.get(id);
    const rRow = remoteMap.get(id);
    const rowPath = `${prefix}[${id}]`;

    if (lRow && !rRow && !bRow) {
      out.push(lRow);
      autoMergedPaths.push(rowPath);
      continue;
    }
    if (!lRow && rRow && !bRow) {
      out.push(rRow);
      autoMergedPaths.push(rowPath);
      continue;
    }
    if (!lRow && !rRow) continue;

    if (askDeletions && !isGone(bRow) && isGone(lRow) !== isGone(rRow)) {
      const kept = isGone(lRow) ? rRow : lRow;
      if (!isPlainEqual(kept, bRow)) {
        // One side deleted the row that the other one edited.
        out.push(...(lRow ? [lRow] : []));
        conflicts.push({
          layer,
          path: rowPath,
          base: bRow,
          local: lRow,
          remote: rRow,
        });
        continue;
      }
      const gone = isGone(lRow) ? lRow : rRow;
      if (gone) out.push(gone);
      autoMergedPaths.push(rowPath);
      continue;
    }

    const lDeleted = Boolean(lRow?.deletedAt);
    const rDeleted = Boolean(rRow?.deletedAt);
    const bDeleted = Boolean(bRow?.deletedAt);

    if ((lDeleted && !bDeleted) || (rDeleted && !bDeleted)) {
      const winner =
        lDeleted && rDeleted
          ? (lRow?.deletedAt ?? "") >= (rRow?.deletedAt ?? "")
            ? lRow
            : rRow
          : lDeleted
            ? lRow
            : rRow;
      if (winner) {
        out.push(winner);
        autoMergedPaths.push(`${rowPath}.deletedAt`);
      }
      continue;
    }

    // A choice for an amount must also choose its provenance and share.
    // A field-by-field merge could turn a cleared provisional amount into
    // an actual null or pair an old percentage with new basis points.
    if (
      prefix === "actuals.budgetItems" &&
      bRow &&
      lRow &&
      rRow &&
      [bRow, lRow, rRow].some(
        (row) =>
          row.origin !== undefined ||
          row.archived !== undefined ||
          row.selfSharePercent !== undefined,
      )
    ) {
      const b = comparableExpense(bRow),
        l = comparableExpense(lRow),
        r = comparableExpense(rRow);
      if (!isPlainEqual(l, b) && !isPlainEqual(r, b) && !isPlainEqual(l, r)) {
        conflicts.push({
          layer,
          path: rowPath,
          base: bRow,
          local: lRow,
          remote: rRow,
        });
        out.push(lRow);
      } else out.push(isPlainEqual(l, b) ? rRow : lRow);
      continue;
    }
    const mergedFields = mergeRecord(
      layer,
      rowPath,
      bRow ?? { id },
      lRow ?? { id },
      rRow ?? { id },
      conflicts,
      autoMergedPaths,
    );
    out.push({ ...mergedFields, id });
  }
  return out;
}

/**
 * Pure 3-way merge of `local` and `remote` against `committedBase`.
 * - Non-overlapping changes auto-merge silently (zero data loss).
 * - UI preferences (`ui`) allow silent Last-Write-Wins (local wins).
 * - True conflicts on Actuals/Assumptions are returned explicitly.
 */
export function mergeDocuments3Way(
  base: LocalFirstDocument,
  local: LocalFirstDocument,
  remote: LocalFirstDocument,
  /** Between tabs: ask before a deleted row takes an edit with it. */
  askDeletions = false,
): MergeResult {
  const conflicts: ConflictItem[] = [];
  const autoMergedPaths: FieldPath[] = [];

  const merged: LocalFirstDocument = {
    actuals: {
      payroll: mergeRecord(
        "actuals",
        "actuals.payroll",
        base.actuals.payroll,
        local.actuals.payroll,
        remote.actuals.payroll,
        conflicts,
        autoMergedPaths,
      ),
      budgetItems: mergeRowList(
        "actuals",
        "actuals.budgetItems",
        base.actuals.budgetItems,
        local.actuals.budgetItems,
        remote.actuals.budgetItems,
        conflicts,
        autoMergedPaths,
        askDeletions,
      ),
      accounts: mergeRowList(
        "actuals",
        "actuals.accounts",
        base.actuals.accounts,
        local.actuals.accounts,
        remote.actuals.accounts,
        conflicts,
        autoMergedPaths,
        askDeletions,
      ),
      monthEnds: mergeRowList(
        "actuals",
        "actuals.monthEnds",
        base.actuals.monthEnds,
        local.actuals.monthEnds,
        remote.actuals.monthEnds,
        conflicts,
        autoMergedPaths,
        askDeletions,
      ),
    },
    assumptions: {
      budget: mergeRecord(
        "assumptions",
        "assumptions.budget",
        normalizedBudget(base.assumptions.budget ?? {}),
        normalizedBudget(
          local.assumptions.budget ?? base.assumptions.budget ?? {},
        ),
        normalizedBudget(
          remote.assumptions.budget ?? base.assumptions.budget ?? {},
        ),
        conflicts,
        autoMergedPaths,
      ),
      takeHomeParams: mergeRecord(
        "assumptions",
        "assumptions.takeHomeParams",
        base.assumptions.takeHomeParams,
        local.assumptions.takeHomeParams,
        remote.assumptions.takeHomeParams,
        conflicts,
        autoMergedPaths,
      ),
      nisaSim: mergeRecord(
        "assumptions",
        "assumptions.nisaSim",
        base.assumptions.nisaSim,
        local.assumptions.nisaSim,
        remote.assumptions.nisaSim,
        conflicts,
        autoMergedPaths,
      ),
      repaymentSim: mergeRecord(
        "assumptions",
        "assumptions.repaymentSim",
        base.assumptions.repaymentSim,
        local.assumptions.repaymentSim,
        remote.assumptions.repaymentSim,
        conflicts,
        autoMergedPaths,
      ),
      savingsSim: mergeRecord(
        "assumptions",
        "assumptions.savingsSim",
        base.assumptions.savingsSim,
        local.assumptions.savingsSim,
        remote.assumptions.savingsSim,
        conflicts,
        autoMergedPaths,
      ),
    },
    // UI preferences explicitly use LWW (local wins).
    ui: { ...remote.ui, ...local.ui },
  };

  // The editor only wins for a display order it actually changed.
  // Origin entries use independent keys, so simultaneous additions survive.
  if (isPlainEqual(base.ui.budgetOrder, local.ui.budgetOrder)) {
    if (remote.ui.budgetOrder) merged.ui.budgetOrder = remote.ui.budgetOrder;
    else delete merged.ui.budgetOrder;
  }
  return { merged, conflicts, autoMergedPaths };
}

/**
 * Applies explicit user choice ("local" | "remote") to resolve a single conflict.
 */
export function resolveConflictChoice(
  doc: LocalFirstDocument,
  conflict: ConflictItem,
  choice: "local" | "remote",
): LocalFirstDocument {
  const next = structuredClone(doc);
  const chosenValue = choice === "local" ? conflict.local : conflict.remote;
  writeDocValueAtPath(next, conflict.path, chosenValue);
  return next;
}

function diffRecord(
  domain: DomainName,
  layer: DataLayer,
  prefix: FieldPath,
  base: Record<string, unknown>,
  next: Record<string, unknown>,
  out: DomainDiff[],
): void {
  const keys = new Set([...Object.keys(base), ...Object.keys(next)]);
  for (const key of keys) {
    const compare = (value: unknown) => {
      if (prefix !== "actuals.payroll" || !isPlainRecord(value)) return value;
      const { origin, archived = false, ...fields } = value;
      return {
        ...fields,
        archived,
        origin: isPlainRecord(origin)
          ? Object.entries(origin)
              .filter(([, v]) => v !== "actual")
              .sort(([a], [b]) => (a < b ? -1 : 1))
          : (origin ?? []),
      };
    };
    if (isPlainEqual(compare(base[key]), compare(next[key]))) continue;
    const path = `${prefix}.${key}`;
    if (next[key] === undefined) {
      out.push({ domain, layer, path, op: "delete" });
    } else {
      out.push({ domain, layer, path, op: "set", value: next[key] });
    }
  }
}

// Compare defaults without materializing them in untouched records.
function comparableExpense(row: IdentifiableRow | undefined) {
  if (!row || row.kind !== "living-expense") return row;
  const {
    origin = "actual",
    archived = false,
    selfSharePercent,
    ...rest
  } = row;
  return {
    ...rest,
    origin,
    archived,
    selfSharePercent:
      selfSharePercent === undefined
        ? typeof row.selfShareBasisPoints === "number"
          ? row.selfShareBasisPoints / 100
          : 100
        : selfSharePercent,
  };
}

function diffRowList(
  domain: DomainName,
  layer: DataLayer,
  prefix: FieldPath,
  baseList: readonly IdentifiableRow[],
  nextList: readonly IdentifiableRow[],
  out: DomainDiff[],
): void {
  const baseMap = new Map(baseList.map((row) => [row.id, row]));
  const nextMap = new Map(nextList.map((row) => [row.id, row]));
  const ids = new Set([...baseMap.keys(), ...nextMap.keys()]);
  for (const id of ids) {
    const bRow = baseMap.get(id);
    const nRow = nextMap.get(id);
    if (isPlainEqual(comparableExpense(bRow), comparableExpense(nRow)))
      continue;
    const rowPath = `${prefix}[${id}]`;
    if (nRow?.deletedAt && !bRow?.deletedAt) {
      out.push({
        domain,
        layer,
        path: rowPath,
        op: "tombstone",
        rowId: id,
        deletedAt: nRow.deletedAt,
      });
    } else if (nRow) {
      out.push({
        domain,
        layer,
        path: rowPath,
        op: "set",
        rowId: id,
        value: nRow,
      });
    }
  }
}

/**
 * Computes domain-level diffs between `base` and `next`.
 * Returns an empty array when changes cancel out (zero-diff -> skip sending).
 */
export function computeDomainDiffs(
  base: LocalFirstDocument,
  next: LocalFirstDocument,
): DomainDiff[] {
  const diffs: DomainDiff[] = [];
  diffRecord(
    "payroll",
    "actuals",
    "actuals.payroll",
    base.actuals.payroll,
    next.actuals.payroll,
    diffs,
  );
  diffRowList(
    "budget",
    "actuals",
    "actuals.budgetItems",
    base.actuals.budgetItems,
    next.actuals.budgetItems,
    diffs,
  );
  diffRowList(
    "accounts",
    "actuals",
    "actuals.accounts",
    base.actuals.accounts,
    next.actuals.accounts,
    diffs,
  );
  diffRowList(
    "accounts",
    "actuals",
    "actuals.monthEnds",
    base.actuals.monthEnds,
    next.actuals.monthEnds,
    diffs,
  );
  if (base.assumptions.budget && next.assumptions.budget) {
    const before = normalizedBudget(base.assumptions.budget).burdenRatio;
    const after = normalizedBudget(next.assumptions.budget).burdenRatio;
    if (after !== undefined && !isPlainEqual(before, after))
      diffs.push({
        domain: "budget",
        layer: "assumptions",
        path: "assumptions.budget.burdenRatio",
        op: "set",
        value: after,
        burdenRatioIntent: "confirm",
      });
  }
  diffRecord(
    "take-home",
    "assumptions",
    "assumptions.takeHomeParams",
    base.assumptions.takeHomeParams,
    next.assumptions.takeHomeParams,
    diffs,
  );
  diffRecord(
    "nisa",
    "assumptions",
    "assumptions.nisaSim",
    base.assumptions.nisaSim,
    next.assumptions.nisaSim,
    diffs,
  );
  diffRecord(
    "repayment",
    "assumptions",
    "assumptions.repaymentSim",
    base.assumptions.repaymentSim,
    next.assumptions.repaymentSim,
    diffs,
  );
  diffRecord(
    "savings",
    "assumptions",
    "assumptions.savingsSim",
    base.assumptions.savingsSim,
    next.assumptions.savingsSim,
    diffs,
  );
  diffRecord(
    "ui",
    "ui",
    "ui",
    base.ui as Record<string, unknown>,
    next.ui as Record<string, unknown>,
    diffs,
  );
  return diffs;
}

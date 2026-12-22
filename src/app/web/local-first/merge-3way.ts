import type {
  ConflictChoice,
  ConflictItem,
  DataLayer,
  DomainDiff,
  DomainName,
  FieldPath,
  IdentifiableRow,
  LocalFirstDocument,
  MergeResult,
} from "./types";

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
    } else if (localChanged && !remoteChanged) {
      if (lVal !== undefined) out[key] = lVal;
      autoMergedPaths.push(path);
    } else if (!localChanged && remoteChanged) {
      if (rVal !== undefined) out[key] = rVal;
      autoMergedPaths.push(path);
    } else if (isPlainEqual(lVal, rVal)) {
      if (lVal !== undefined) out[key] = lVal;
    } else if (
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
      ),
      accounts: mergeRowList(
        "actuals",
        "actuals.accounts",
        base.actuals.accounts,
        local.actuals.accounts,
        remote.actuals.accounts,
        conflicts,
        autoMergedPaths,
      ),
      monthEnds: mergeRowList(
        "actuals",
        "actuals.monthEnds",
        base.actuals.monthEnds,
        local.actuals.monthEnds,
        remote.actuals.monthEnds,
        conflicts,
        autoMergedPaths,
      ),
    },
    assumptions: {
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

  return { merged, conflicts, autoMergedPaths };
}

/**
 * Merge base while a sent operation has no result yet. A field the server holds
 * at the sent value, or that was sent and then returned locally to the base
 * value while the server moved on, is compared with the sent value. Otherwise
 * the return would look like "not edited" and the server value would win.
 */
export function mergeBaseForSentEdit(
  base: LocalFirstDocument,
  sent: LocalFirstDocument,
  local: LocalFirstDocument,
  remote: LocalFirstDocument,
): LocalFirstDocument {
  const pick = (b: unknown, s: unknown, l: unknown, r: unknown): unknown => {
    if (isPlainEqual(s, b) || isPlainEqual(r, b)) return b;
    if (
      isPlainRecord(b) &&
      isPlainRecord(s) &&
      isPlainRecord(l) &&
      isPlainRecord(r)
    ) {
      const out: Record<string, unknown> = {};
      for (const key of new Set([...Object.keys(b), ...Object.keys(s)])) {
        const value = pick(b[key], s[key], l[key], r[key]);
        if (value !== undefined) out[key] = value;
      }
      return out;
    }
    return isPlainEqual(r, s) || isPlainEqual(l, b) ? s : b;
  };
  return pick(base, sent, local, remote) as LocalFirstDocument;
}

/**
 * Applies explicit user choice ("local" | "remote") to resolve a single conflict.
 */
export function resolveConflictChoice(
  doc: LocalFirstDocument,
  conflict: ConflictItem,
  choice: ConflictChoice,
): LocalFirstDocument {
  const next = structuredClone(doc);
  const chosenValue = choice === "local" ? conflict.local : conflict.remote;
  const bracketMatch = /^([^.]+)\.([^[]+)\[([^\]]+)\]\.(.+)$/.exec(
    conflict.path,
  );
  if (bracketMatch) {
    const [, layerKey, listKey, rowId, fieldKey] = bracketMatch;
    if (
      (layerKey === "actuals" || layerKey === "assumptions") &&
      listKey &&
      rowId &&
      fieldKey
    ) {
      const container = next[layerKey] as unknown as Record<
        string,
        IdentifiableRow[]
      >;
      const list = container[listKey];
      const row = list?.find((item) => item.id === rowId);
      if (row) {
        if (chosenValue === undefined) {
          Reflect.deleteProperty(row, fieldKey);
        } else {
          row[fieldKey] = chosenValue;
        }
      }
    }
    return next;
  }
  const parts = conflict.path.split(".");
  if (parts.length >= 4) {
    const [layerKey, sectionKey, recordKey, ...nestedKeys] = parts;
    if (
      (layerKey === "actuals" || layerKey === "assumptions") &&
      sectionKey &&
      recordKey &&
      nestedKeys.length > 0
    ) {
      const section = (
        next[layerKey] as unknown as Record<string, Record<string, unknown>>
      )[sectionKey];
      let target: unknown = section?.[recordKey];
      for (let i = 0; i < nestedKeys.length - 1; i++) {
        const seg = nestedKeys[i];
        if (!seg || !isPlainRecord(target)) {
          target = undefined;
          break;
        }
        const child = target[seg];
        if (!isPlainRecord(child)) {
          const created: Record<string, unknown> = {};
          target[seg] = created;
          target = created;
        } else {
          target = child;
        }
      }
      const leafKey = nestedKeys[nestedKeys.length - 1];
      if (leafKey && isPlainRecord(target)) {
        if (chosenValue === undefined) {
          Reflect.deleteProperty(target, leafKey);
        } else {
          target[leafKey] = structuredClone(chosenValue);
        }
      }
    }
    return next;
  }
  if (parts.length === 3) {
    const [layerKey, sectionKey, fieldKey] = parts;
    if (
      (layerKey === "actuals" || layerKey === "assumptions") &&
      sectionKey &&
      fieldKey
    ) {
      const section = (
        next[layerKey] as unknown as Record<string, Record<string, unknown>>
      )[sectionKey];
      if (section) {
        if (chosenValue === undefined) {
          Reflect.deleteProperty(section, fieldKey);
        } else {
          section[fieldKey] = chosenValue;
        }
      }
    }
  }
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
    if (isPlainEqual(base[key], next[key])) continue;
    const path = `${prefix}.${key}`;
    if (next[key] === undefined) {
      out.push({ domain, layer, path, op: "delete" });
    } else {
      out.push({ domain, layer, path, op: "set", value: next[key] });
    }
  }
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
    if (isPlainEqual(bRow, nRow)) continue;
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

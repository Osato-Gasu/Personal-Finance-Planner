import { isBudgetOriginKey, parseBudgetUi } from "../domain/budget-ui";
import {
  actualKey,
  changeActual,
  isActualPath,
  validAmount,
} from "../domain/savings-actuals";
import { savingsFor } from "../domain/state";
import type { AppState } from "../domain/state";
import { endOutdatedSinglePayments } from "../domain/take-home-bonus-insurance";
import {
  createEmptyDocument,
  type DataLayer,
  type DomainDiff,
  type DomainName,
  type IdentifiableRow,
  type LocalFirstDocument,
} from "../app/web/local-first/types";
import { appStateToLocalFirstDocument } from "./local-first-projection";
import { businessState, validOperationId } from "./state";

export const DIFF_PAYLOAD_LIMIT = 1_999_000;

export interface DiffRequestBody {
  operationId: string;
  baseRevision: number;
  diffs: DomainDiff[];
}

export interface TombstoneEntry {
  collection: ListCollectionKey;
  rowId: string;
  deletedAt: string;
}

export type ListCollectionKey = "budgetItems" | "accounts" | "monthEnds";

export type DiffValidationError = {
  status: 400 | 422;
  error: string;
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const ALLOWED_DOMAINS = new Set<DomainName>([
  "payroll",
  "take-home",
  "budget",
  "nisa",
  "repayment",
  "savings",
  "accounts",
  "ui",
]);

const ALLOWED_LAYERS = new Set<DataLayer>(["actuals", "assumptions", "ui"]);

const ALLOWED_OPS = new Set<DomainDiff["op"]>(["set", "delete", "tombstone"]);

const RECORD_PATH_RULES: Record<
  string,
  { domain: DomainName; layer: DataLayer; section: string }
> = {
  "actuals.payroll": {
    domain: "payroll",
    layer: "actuals",
    section: "payroll",
  },
  "assumptions.budget": {
    domain: "budget",
    layer: "assumptions",
    section: "budget",
  },
  "assumptions.takeHomeParams": {
    domain: "take-home",
    layer: "assumptions",
    section: "takeHomeParams",
  },
  "assumptions.nisaSim": {
    domain: "nisa",
    layer: "assumptions",
    section: "nisaSim",
  },
  "assumptions.repaymentSim": {
    domain: "repayment",
    layer: "assumptions",
    section: "repaymentSim",
  },
  "assumptions.savingsSim": {
    domain: "savings",
    layer: "assumptions",
    section: "savingsSim",
  },
  ui: {
    domain: "ui",
    layer: "ui",
    section: "ui",
  },
};

const LIST_PATH_RULES: Record<
  string,
  { domain: DomainName; layer: "actuals"; collection: ListCollectionKey }
> = {
  "actuals.budgetItems": {
    domain: "budget",
    layer: "actuals",
    collection: "budgetItems",
  },
  "actuals.accounts": {
    domain: "accounts",
    layer: "actuals",
    collection: "accounts",
  },
  "actuals.monthEnds": {
    domain: "accounts",
    layer: "actuals",
    collection: "monthEnds",
  },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeKey(key: string): boolean {
  return key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  return !Number.isNaN(Date.parse(value));
}

function validateDiffItem(
  raw: unknown,
  index: number,
): DiffValidationError | null {
  if (!isPlainObject(raw)) {
    return { status: 422, error: `diffs[${String(index)}] must be an object` };
  }
  const { domain, layer, path, op, value, rowId, deletedAt } = raw;
  if (
    typeof domain !== "string" ||
    !ALLOWED_DOMAINS.has(domain as DomainName)
  ) {
    return { status: 422, error: `diffs[${String(index)}].domain is invalid` };
  }
  if (typeof layer !== "string" || !ALLOWED_LAYERS.has(layer as DataLayer)) {
    return { status: 422, error: `diffs[${String(index)}].layer is invalid` };
  }
  if (typeof op !== "string" || !ALLOWED_OPS.has(op as DomainDiff["op"])) {
    return { status: 422, error: `diffs[${String(index)}].op is invalid` };
  }
  if (typeof path !== "string" || path.length === 0) {
    return { status: 422, error: `diffs[${String(index)}].path is invalid` };
  }

  const listMatch = /^([^[]+)\[([^\]]+)\]$/.exec(path);
  if (listMatch) {
    const [, prefix, parsedRowId] = listMatch;
    if (!prefix || !parsedRowId || !isSafeKey(parsedRowId)) {
      return { status: 422, error: `diffs[${String(index)}].path is invalid` };
    }
    const rule = LIST_PATH_RULES[prefix];
    if (!rule) {
      return {
        status: 422,
        error: `diffs[${String(index)}].path targets unknown collection`,
      };
    }
    if (domain !== rule.domain || layer !== rule.layer) {
      return {
        status: 422,
        error: `diffs[${String(index)}] domain/layer does not match path boundary`,
      };
    }
    if (rowId !== undefined && rowId !== parsedRowId) {
      return {
        status: 422,
        error: `diffs[${String(index)}].rowId does not match path`,
      };
    }
    if (op === "delete") {
      return {
        status: 422,
        error: `diffs[${String(index)}].op must be set or tombstone for list paths`,
      };
    }
    if (op === "tombstone") {
      if (!isValidIsoTimestamp(deletedAt)) {
        return {
          status: 422,
          error: `diffs[${String(index)}].deletedAt must be a valid timestamp`,
        };
      }
      return null;
    }
    if (op === "set") {
      if (!isPlainObject(value) || value.id !== parsedRowId) {
        return {
          status: 422,
          error: `diffs[${String(index)}].value must be an object with matching id`,
        };
      }
      if (
        value.deletedAt !== undefined &&
        value.deletedAt !== null &&
        !isValidIsoTimestamp(value.deletedAt)
      ) {
        return {
          status: 422,
          error: `diffs[${String(index)}].value.deletedAt must be a valid timestamp`,
        };
      }
      return null;
    }
    return {
      status: 422,
      error: `diffs[${String(index)}] list rows must use set or tombstone`,
    };
  }

  if (op === "tombstone") {
    return {
      status: 422,
      error: `diffs[${String(index)}] tombstone is only valid for UUID list rows`,
    };
  }

  const lastDot = path.lastIndexOf(".");
  if (lastDot <= 0) {
    return { status: 422, error: `diffs[${String(index)}].path is invalid` };
  }
  const prefix = path.slice(0, lastDot);
  const key = path.slice(lastDot + 1);
  if (!isSafeKey(key)) {
    return {
      status: 422,
      error: `diffs[${String(index)}].path key is forbidden`,
    };
  }
  const rule = RECORD_PATH_RULES[prefix];
  if (!rule) {
    return {
      status: 422,
      error: `diffs[${String(index)}].path targets unknown section`,
    };
  }
  if (domain !== rule.domain || layer !== rule.layer) {
    return {
      status: 422,
      error: `diffs[${String(index)}] domain/layer does not match path boundary`,
    };
  }
  if (op === "tombstone") {
    return {
      status: 422,
      error: `diffs[${String(index)}].op tombstone is only valid for list paths`,
    };
  }
  if (op === "set" && value === undefined) {
    return {
      status: 422,
      error: `diffs[${String(index)}].value is required for set`,
    };
  }
  return null;
}

export function parseAndValidateDiffRequest(
  rawBody: string,
  ifMatchHeader: string | null,
):
  | { ok: true; data: DiffRequestBody }
  /** `operationId`: the valid id of a request that is refused otherwise. */
  | { ok: false; error: DiffValidationError; operationId?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, error: { status: 400, error: "Invalid JSON body" } };
  }
  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: { status: 400, error: "Body must be an object" },
    };
  }
  const { operationId, baseRevision, diffs } = parsed;
  if (!validOperationId(operationId)) {
    return {
      ok: false,
      error: { status: 400, error: "Invalid operationId (expected UUID v4)" },
    };
  }
  if (
    typeof baseRevision !== "number" ||
    !Number.isSafeInteger(baseRevision) ||
    baseRevision < 0
  ) {
    return {
      ok: false,
      error: { status: 400, error: "Invalid baseRevision" },
    };
  }
  if (ifMatchHeader !== null) {
    if (!/^"(0|[1-9]\d*)"$/.test(ifMatchHeader)) {
      return {
        ok: false,
        error: { status: 400, error: "Invalid If-Match header" },
      };
    }
    const headerRev = Number(ifMatchHeader.slice(1, -1));
    if (headerRev !== baseRevision) {
      return {
        ok: false,
        error: {
          status: 400,
          error: "If-Match header does not match baseRevision",
        },
      };
    }
  }
  if (!Array.isArray(diffs)) {
    return {
      ok: false,
      operationId,
      error: { status: 422, error: "diffs must be an array" },
    };
  }
  for (let i = 0; i < diffs.length; i++) {
    const err = validateDiffItem(diffs[i], i);
    if (err) return { ok: false, operationId, error: err };
  }
  return {
    ok: true,
    data: {
      operationId,
      baseRevision,
      diffs: diffs as DomainDiff[],
    },
  };
}

export function applyDomainDiffs(
  current: LocalFirstDocument | null,
  diffs: readonly DomainDiff[],
  existingTombstones: readonly TombstoneEntry[],
): {
  nextDocument: LocalFirstDocument;
  tombstonesToPersist: TombstoneEntry[];
} {
  const nextDocument = current
    ? structuredClone(current)
    : createEmptyDocument();

  const tombstoneMap = new Map<string, string>();
  for (const entry of existingTombstones) {
    tombstoneMap.set(`${entry.collection}:${entry.rowId}`, entry.deletedAt);
  }
  for (const collection of ["budgetItems", "accounts", "monthEnds"] as const) {
    for (const row of nextDocument.actuals[collection]) {
      if (row.deletedAt) {
        const key = `${collection}:${row.id}`;
        const prev = tombstoneMap.get(key);
        if (!prev || row.deletedAt > prev) {
          tombstoneMap.set(key, row.deletedAt);
        }
      }
    }
  }

  const tombstonesToPersist: TombstoneEntry[] = [];

  for (const diff of diffs) {
    const listMatch = /^([^[]+)\[([^\]]+)\]$/.exec(diff.path);
    if (listMatch) {
      const [, prefix, rowId] = listMatch;
      const rule = prefix ? LIST_PATH_RULES[prefix] : undefined;
      if (!rule || !rowId) continue;
      const list = nextDocument.actuals[rule.collection];
      const idx = list.findIndex((row) => row.id === rowId);
      const tKey = `${rule.collection}:${rowId}`;
      const existingDeletedAt = tombstoneMap.get(tKey);

      if (diff.op === "tombstone") {
        const nextDeletedAt = diff.deletedAt ?? new Date().toISOString();
        const effectiveDeletedAt =
          existingDeletedAt && existingDeletedAt > nextDeletedAt
            ? existingDeletedAt
            : nextDeletedAt;
        tombstoneMap.set(tKey, effectiveDeletedAt);
        tombstonesToPersist.push({
          collection: rule.collection,
          rowId,
          deletedAt: effectiveDeletedAt,
        });
        if (idx >= 0) {
          const existingRow = list[idx];
          if (existingRow) {
            list[idx] = { ...existingRow, deletedAt: effectiveDeletedAt };
          }
        } else {
          list.push({ id: rowId, deletedAt: effectiveDeletedAt });
        }
        continue;
      }

      if (diff.op === "set") {
        const incomingRow = diff.value as IdentifiableRow;
        if (existingDeletedAt) {
          // Never resurrect a tombstoned row via non-tombstone set.
          const mergedDeletedAt =
            incomingRow.deletedAt && incomingRow.deletedAt > existingDeletedAt
              ? incomingRow.deletedAt
              : existingDeletedAt;
          if (idx >= 0) {
            const existingRow = list[idx];
            if (existingRow) {
              list[idx] = { ...existingRow, deletedAt: mergedDeletedAt };
            }
          } else {
            list.push({ id: rowId, deletedAt: mergedDeletedAt });
          }
          continue;
        }
        if (incomingRow.deletedAt) {
          tombstoneMap.set(tKey, incomingRow.deletedAt);
          tombstonesToPersist.push({
            collection: rule.collection,
            rowId,
            deletedAt: incomingRow.deletedAt,
          });
        }
        if (idx >= 0) {
          list[idx] = structuredClone(incomingRow);
        } else {
          list.push(structuredClone(incomingRow));
        }
      }
      continue;
    }

    const lastDot = diff.path.lastIndexOf(".");
    const prefix = diff.path.slice(0, lastDot);
    const key = diff.path.slice(lastDot + 1);
    const rule = RECORD_PATH_RULES[prefix];
    if (!rule) continue;

    let target: Record<string, unknown>;
    if (rule.layer === "ui") {
      target = nextDocument.ui as Record<string, unknown>;
    } else if (rule.layer === "actuals") {
      target = nextDocument.actuals.payroll;
    } else if (rule.section === "budget") {
      target = nextDocument.assumptions.budget ??= {};
    } else {
      target =
        nextDocument.assumptions[
          rule.section as Exclude<
            keyof LocalFirstDocument["assumptions"],
            "budget"
          >
        ];
    }

    if (diff.op === "delete") {
      Reflect.deleteProperty(target, key);
    } else if (diff.op === "set") {
      target[key] = structuredClone(diff.value);
    }
  }

  return { nextDocument, tombstonesToPersist };
}

function mergeRecordById<T extends { id: string }>(
  existing: readonly T[],
  record: Record<string, unknown>,
): T[] | null {
  const next: T[] = [];
  const seen = new Set<string>();
  for (const item of existing) {
    if (Object.prototype.hasOwnProperty.call(record, item.id)) {
      const candidate = record[item.id];
      if (!isPlainObject(candidate) || candidate.id !== item.id) return null;
      next.push(structuredClone(candidate) as T);
      seen.add(item.id);
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (seen.has(key)) continue;
    if (!isPlainObject(value) || value.id !== key) return null;
    next.push(structuredClone(value) as T);
  }
  return next;
}

// Main emitted this set only for an edited whole percentage. A legacy
// snapshot alone does not carry the same evidence of explicit adoption.
export function upgradeLegacyRatioDiff(diff: DomainDiff): DomainDiff {
  if (
    diff.path !== "assumptions.budget.globalSelfShareBasisPoints" ||
    diff.domain !== "budget" ||
    diff.layer !== "assumptions" ||
    diff.op !== "set" ||
    diff.burdenRatioIntent !== undefined ||
    typeof diff.value !== "number" ||
    !Number.isInteger(diff.value / 100) ||
    diff.value < 0 ||
    diff.value > 10000
  )
    return diff;
  return {
    ...diff,
    path: "assumptions.budget.burdenRatio",
    burdenRatioIntent: "confirm",
    value: { burdenRatioBps: diff.value, burdenRatioAdopted: true },
  };
}

export function applyDomainDiffsToAppState(
  currentState: AppState,
  incoming: readonly DomainDiff[],
  existingTombstones: readonly TombstoneEntry[],
):
  | {
      ok: true;
      nextState: AppState;
      nextPayload: string;
      nextDocument: LocalFirstDocument;
      tombstonesToPersist: TombstoneEntry[];
    }
  | {
      ok: false;
      error: DiffValidationError;
    } {
  const diffs = incoming.map(upgradeLegacyRatioDiff);
  // Both wire formats address the same atomic (value, adoption) pair.
  let hasRatio = false;
  for (let i = 0; i < diffs.length; i++) {
    const diff = diffs[i];
    if (!diff) continue;
    if (diff.path.startsWith("assumptions.budget.")) {
      const value = diff.value;
      if (
        hasRatio ||
        diff.path !== "assumptions.budget.burdenRatio" ||
        diff.op !== "set" ||
        diff.domain !== "budget" ||
        diff.layer !== "assumptions" ||
        !isPlainObject(value) ||
        Object.keys(value).length !== 2 ||
        typeof value.burdenRatioBps !== "number" ||
        !Number.isInteger(value.burdenRatioBps) ||
        value.burdenRatioBps < 0 ||
        value.burdenRatioBps > 10000 ||
        (diff.burdenRatioIntent === "confirm"
          ? value.burdenRatioAdopted !== true
          : diff.burdenRatioIntent !== "unchanged" ||
            value.burdenRatioBps !== currentState.budget.burdenRatioBps ||
            value.burdenRatioAdopted !== currentState.budget.burdenRatioAdopted)
      )
        return {
          ok: false,
          error: { status: 422, error: "invalid budget share" },
        };
      hasRatio = true;
    }
    if (
      (diff.domain === "ui" &&
        diff.path !== "ui.budgetOrder" &&
        !(
          diff.path.startsWith("ui.") && isBudgetOriginKey(diff.path.slice(3))
        )) ||
      diff.path.startsWith("actuals.accounts[") ||
      diff.path.startsWith("assumptions.nisaSim.") ||
      diff.path.startsWith("assumptions.repaymentSim.")
    ) {
      return {
        ok: false,
        error: {
          status: 422,
          error: `diffs[${String(i)}] targets a domain not supported via /api/diff`,
        },
      };
    }
    if (
      diff.path.startsWith("assumptions.savingsSim.") &&
      !isActualPath(diff.path) &&
      (diff.path !== "assumptions.savingsSim.scenarios" || diff.op === "delete")
    ) {
      return {
        ok: false,
        error: {
          status: 422,
          error: `diffs[${String(i)}] targets an unsupported savingsSim operation`,
        },
      };
    }
  }

  const currentDoc = appStateToLocalFirstDocument(currentState);
  const { nextDocument, tombstonesToPersist } = applyDomainDiffs(
    currentDoc,
    diffs,
    existingTombstones,
  );

  const nextState = structuredClone(currentState);
  for (const diff of diffs.filter((entry) => entry.domain === "ui")) {
    const key = diff.path.slice(3);
    if (diff.op === "set" && !parseBudgetUi({ [key]: diff.value })) {
      return {
        ok: false,
        error: { status: 422, error: "Invalid budget UI metadata" },
      };
    }
  }
  if (diffs.some((diff) => diff.domain === "ui")) {
    const ui = parseBudgetUi(nextDocument.ui);
    if (ui) nextState.ui = ui;
    else delete nextState.ui;
  }
  const touchedPayroll = diffs.some((d) =>
    d.path.startsWith("actuals.payroll."),
  );
  const touchedTakeHome = diffs.some((d) =>
    d.path.startsWith("assumptions.takeHomeParams."),
  );
  const touchedBudget = diffs.some((d) =>
    d.path.startsWith("actuals.budgetItems["),
  );
  const touchedMonthEnds = diffs.some((d) =>
    d.path.startsWith("actuals.monthEnds["),
  );
  const touchedSavings = diffs.some((d) =>
    d.path.startsWith("assumptions.savingsSim."),
  );

  if (touchedPayroll) {
    const merged = mergeRecordById<AppState["payrollPlans"][number]>(
      nextState.payrollPlans,
      nextDocument.actuals.payroll,
    );
    if (!merged) {
      return {
        ok: false,
        error: { status: 422, error: "Invalid payroll diff value" },
      };
    }
    nextState.payrollPlans = merged;
  }

  if (touchedTakeHome) {
    const merged = mergeRecordById<AppState["takeHomePlans"][number]>(
      nextState.takeHomePlans,
      nextDocument.assumptions.takeHomeParams,
    );
    if (!merged) {
      return {
        ok: false,
        error: { status: 422, error: "Invalid take-home diff value" },
      };
    }
    nextState.takeHomePlans = merged;
  }

  if (hasRatio) {
    const ratio = nextDocument.assumptions.budget?.burdenRatio;
    if (!isPlainObject(ratio))
      return {
        ok: false,
        error: { status: 422, error: "invalid budget share" },
      };
    nextState.budget.burdenRatioBps = ratio.burdenRatioBps as number;
    nextState.budget.burdenRatioAdopted = ratio.burdenRatioAdopted as boolean;
  }
  if (touchedBudget) {
    nextState.budget = {
      ...nextState.budget,
      items: nextDocument.actuals.budgetItems
        .filter((row) => !row.deletedAt)
        .map(
          (row) =>
            structuredClone(
              row,
            ) as unknown as AppState["budget"]["items"][number],
        ),
    };
  }

  if (touchedMonthEnds) {
    nextState.monthEnds = nextDocument.actuals.monthEnds
      .filter((row) => !row.deletedAt)
      .map((row) => {
        const clone = structuredClone(row) as Record<string, unknown>;
        Reflect.deleteProperty(clone, "id");
        Reflect.deleteProperty(clone, "deletedAt");
        return clone as unknown as NonNullable<AppState["monthEnds"]>[number];
      });
  }

  if (touchedSavings) {
    const memberId = savingsFor(currentState)[0].memberId;
    for (const diff of diffs) {
      if (!isActualPath(diff.path)) continue;
      const month = diff.path.slice(-7);
      if (
        diff.path !== "assumptions.savingsSim." + actualKey(memberId, month) ||
        diff.op !== "set" ||
        (diff.value !== null && !validAmount(diff.value))
      )
        return {
          ok: false,
          error: { status: 422, error: "Invalid monthly actual" },
        };
      Object.assign(
        nextState,
        changeActual(nextState, memberId, month, diff.value),
      );
    }
    const scenarios = nextDocument.assumptions.savingsSim.scenarios;
    if (scenarios !== undefined) {
      if (!Array.isArray(scenarios)) {
        return {
          ok: false,
          error: { status: 422, error: "Invalid savings scenarios diff value" },
        };
      }
      if (scenarios.length === 0) {
        Reflect.deleteProperty(nextState, "savingsScenarios");
      } else {
        nextState.savingsScenarios = structuredClone(
          scenarios,
        ) as unknown as NonNullable<AppState["savingsScenarios"]>;
      }
    }
  }

  // A diff changes the payroll without the reducer: the single-bonus
  // confirmation (TASK-191) ends in the same version as what it was given for.
  const nextPayload = JSON.stringify(
    endOutdatedSinglePayments(currentState, nextState),
  );
  let validated: AppState;
  try {
    validated = businessState(nextPayload);
  } catch {
    return {
      ok: false,
      error: {
        status: 422,
        error: "Diff produces an invalid canonical AppState",
      },
    };
  }

  return {
    ok: true,
    nextState: validated,
    nextPayload,
    nextDocument: appStateToLocalFirstDocument(validated),
    tombstonesToPersist,
  };
}

import {
  createEmptyDocument,
  type DataLayer,
  type DomainDiff,
  type DomainName,
  type IdentifiableRow,
  type LocalFirstDocument,
} from "../app/web/local-first/types";
import { validOperationId } from "./state";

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
  | { ok: false; error: DiffValidationError } {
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
      error: { status: 422, error: "diffs must be an array" },
    };
  }
  for (let i = 0; i < diffs.length; i++) {
    const err = validateDiffItem(diffs[i], i);
    if (err) return { ok: false, error: err };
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
    } else {
      target =
        nextDocument.assumptions[
          rule.section as keyof LocalFirstDocument["assumptions"]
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

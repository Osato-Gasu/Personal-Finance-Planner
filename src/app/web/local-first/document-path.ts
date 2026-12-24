import type { FieldPath, IdentifiableRow, LocalFirstDocument } from "./types";

/**
 * Where a path such as `actuals.payroll.p1.baseMonthlyYen` or
 * `actuals.budgetItems[row-1].label` leads: the record it belongs to, and the
 * keys inside that record (none for the record itself).
 */
interface ParsedPath {
  layer: "actuals" | "assumptions";
  section: string;
  id: string;
  isRow: boolean;
  keys: string[];
}

function parsePath(path: FieldPath): ParsedPath | null {
  const row = /^([^.]+)\.([^[]+)\[([^\]]+)\](?:\.(.+))?$/.exec(path);
  const [layer, section, id, ...keys] = row
    ? [row[1], row[2], row[3], ...(row[4]?.split(".") ?? [])]
    : path.split(".");
  if ((layer !== "actuals" && layer !== "assumptions") || !section || !id)
    return null;
  return {
    layer,
    section,
    id,
    isRow: row !== null,
    keys: keys.filter((key): key is string => key !== undefined),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sectionOf(doc: LocalFirstDocument, path: ParsedPath): unknown {
  return (doc[path.layer] as unknown as Record<string, unknown>)[path.section];
}

export function readInRecord(record: unknown, keys: readonly string[]) {
  let value = record;
  for (const key of keys) {
    if (!isRecord(value)) return undefined;
    value = value[key];
  }
  return value;
}

/** Undefined removes the key. False: there is no record to write into. */
export function writeInRecord(
  record: unknown,
  keys: readonly string[],
  value: unknown,
): boolean {
  let target = record;
  for (const key of keys.slice(0, -1)) {
    if (!isRecord(target)) return false;
    if (!isRecord(target[key])) target[key] = {};
    target = target[key];
  }
  const leaf = keys.at(-1);
  if (leaf === undefined || !isRecord(target)) return false;
  if (value === undefined) Reflect.deleteProperty(target, leaf);
  else target[leaf] = structuredClone(value);
  return true;
}

export function readDocValueAtPath(
  doc: LocalFirstDocument,
  path: FieldPath,
): unknown {
  const parsed = parsePath(path);
  if (!parsed) return undefined;
  const section = sectionOf(doc, parsed);
  const record = parsed.isRow
    ? (section as IdentifiableRow[] | undefined)?.find(
        ({ id }) => id === parsed.id,
      )
    : (section as Record<string, unknown> | undefined)?.[parsed.id];
  return readInRecord(record, parsed.keys);
}

/** Changes `doc`. A value inside a missing record is not written. */
export function writeDocValueAtPath(
  doc: LocalFirstDocument,
  path: FieldPath,
  value: unknown,
): boolean {
  const parsed = parsePath(path);
  if (!parsed) return false;
  const section = sectionOf(doc, parsed);
  if (!parsed.isRow) {
    if (!isRecord(section)) return false;
    return parsed.keys.length > 0
      ? writeInRecord(section[parsed.id], parsed.keys, value)
      : writeInRecord(section, [parsed.id], value);
  }
  const rows = section as IdentifiableRow[] | undefined;
  if (!rows) return false;
  const index = rows.findIndex(({ id }) => id === parsed.id);
  if (parsed.keys.length > 0)
    return index >= 0 && writeInRecord(rows[index], parsed.keys, value);
  if (value === undefined) {
    if (index >= 0) rows.splice(index, 1);
  } else if (isRecord(value) && value.id === parsed.id) {
    const row = structuredClone(value) as IdentifiableRow;
    if (index >= 0) rows[index] = row;
    else rows.push(row);
  } else return false;
  return true;
}

/** The whole record or row that `path` lies in; `path` itself for one. */
export function recordPathOf(path: FieldPath): FieldPath {
  const parsed = parsePath(path);
  if (!parsed) return path;
  const { layer, section, id, isRow } = parsed;
  return isRow ? `${layer}.${section}[${id}]` : `${layer}.${section}.${id}`;
}

/** The keys that lead from `ancestor` to `path`; null if it is not inside. */
export function keysBelow(ancestor: FieldPath, path: FieldPath) {
  return path.startsWith(ancestor + ".")
    ? path.slice(ancestor.length + 1).split(".")
    : null;
}

export function pathsOverlap(left: FieldPath, right: FieldPath): boolean {
  return (
    left === right ||
    left.startsWith(right + ".") ||
    right.startsWith(left + ".")
  );
}

/** Never there, or marked as deleted. */
export function isGone(record: unknown): boolean {
  return (
    record === undefined || (isRecord(record) && Boolean(record.deletedAt))
  );
}

import { isActualPath } from "../../../domain/savings-actuals";
import {
  isGone,
  keysBelow,
  pathsOverlap,
  readDocValueAtPath,
  readInRecord,
  recordPathOf,
  writeDocValueAtPath,
  writeInRecord,
} from "./document-path";
import type {
  ConflictCandidate,
  ConflictItem,
  DomainDiff,
  EditOrigin,
  EditStamp,
  EditStamps,
  FieldPath,
  LocalFirstDocument,
} from "./types";
import { changedPendingPaths } from "./pending-edits";

/** An edit of this tab that is not stored yet. Its value is in the document. */
export interface OwnEdit extends EditOrigin {
  layer: ConflictItem["layer"];
  /** What the item showed before the first of these edits. */
  base: unknown;
  /** The whole record at that time. */
  recordBase: unknown;
}
export type OwnEdits = Map<FieldPath, OwnEdit>;

export const isSame = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const isPeer = (item: ConflictItem) => item.source === "peer-tab";

const joinIds = (...lists: (readonly string[] | undefined)[]) => [
  ...new Set(lists.flatMap((ids) => ids ?? [])),
];

function joinOrigins(
  left: EditOrigin | undefined,
  right: EditOrigin | undefined,
): EditOrigin | undefined {
  if (!left || !right) return left ?? right;
  return {
    ids: joinIds(left.ids, right.ids),
    generation: Math.min(left.generation, right.generation),
  };
}

/**
 * The items a change touches. Deleting or restoring a row is one change of the
 * whole row, whatever else differs in it.
 */
export function changedItems(
  diffs: readonly DomainDiff[],
  before: LocalFirstDocument,
  after: LocalFirstDocument,
): { path: FieldPath; layer: ConflictItem["layer"] }[] {
  return diffs.flatMap(({ path, layer }) => {
    if (layer === "ui") return [];
    const from = readDocValueAtPath(before, path);
    const to = readDocValueAtPath(after, path);
    const paths =
      isGone(from) !== isGone(to)
        ? [path]
        : changedPendingPaths(path, from, to);
    return paths.map((changed) => ({ path: changed, layer }));
  });
}

/** `edits` as stored with the save that brings `generation`. */
export function stampEdits(
  stamps: EditStamps,
  edits: Iterable<readonly [FieldPath, { ids: readonly string[] }]>,
  generation: number,
): EditStamps {
  const next = { ...stamps };
  for (const [path, { ids }] of edits)
    next[path] = { ids: [...ids], generation };
  return next;
}

/** The later one of each item. */
export function joinStamps(left: EditStamps, right: EditStamps): EditStamps {
  const next = { ...left };
  for (const [path, stamp] of Object.entries(right)) {
    const known = next[path];
    if (!known || known.generation < stamp.generation) next[path] = stamp;
  }
  return next;
}

/** Whether somebody else stored an edit that a tab at `generation` has not seen. */
function isUnseen(
  stamp: EditStamp | undefined,
  generation: number,
  ownIds: ReadonlySet<string>,
): stamp is EditStamp {
  return (
    stamp !== undefined &&
    stamp.generation > generation &&
    // An edit of this tab may share the value with one it has not seen.
    !stamp.ids.every((id) => ownIds.has(id))
  );
}

function unseenOrigin(
  stamps: EditStamps,
  path: FieldPath,
  generation: number,
  ownIds: ReadonlySet<string>,
): EditOrigin | undefined {
  let origin: EditOrigin | undefined;
  // For a whole record, also an edit of anything in it.
  for (const [stamped, stamp] of Object.entries(stamps))
    if (
      (stamped === path || keysBelow(path, stamped)) &&
      isUnseen(stamp, generation, ownIds)
    )
      origin = joinOrigins(origin, {
        ...stamp,
        ids: stamp.ids.filter((id) => !ownIds.has(id)),
      });
  return origin;
}

/**
 * One item that keeps every value of both. The value in the document is the one
 * of `latest`; a value that both have is listed once, with all its edits.
 */
export function combineCandidates(
  held: ConflictItem,
  latest: ConflictItem,
): ConflictItem | null {
  let localOrigin = latest.localOrigin;
  const rest: ConflictCandidate[] = [];
  const add = (value: unknown, origin: EditOrigin | undefined) => {
    if (isSame(value, latest.local)) {
      localOrigin = joinOrigins(localOrigin, origin);
      return;
    }
    const known = rest.find((candidate) => isSame(candidate.value, value));
    const joined = joinOrigins(known?.origin, origin);
    if (!known) rest.push({ value, ...(joined ? { origin: joined } : {}) });
    else if (joined) known.origin = joined;
  };
  add(held.local, held.localOrigin);
  for (const item of [held, latest]) {
    add(item.remote, item.remoteOrigin);
    for (const { value, origin } of item.others ?? []) add(value, origin);
  }
  const [remote, ...others] = rest;
  if (!remote) return null;
  const heldServer = held.heldServer ?? latest.heldServer;
  return {
    layer: held.layer,
    path: held.path,
    base: held.base,
    local: latest.local,
    remote: remote.value,
    source: "peer-tab",
    ...(heldServer ? { heldServer } : {}),
    ...(localOrigin ? { localOrigin } : {}),
    ...(remote.origin ? { remoteOrigin: remote.origin } : {}),
    ...(others.length > 0 ? { others } : {}),
  };
}

/** Adds `items` to the open ones: no value of a tab gives way to another one. */
export function joinConflicts(
  lists: readonly (readonly ConflictItem[])[],
): ConflictItem[] {
  const byPath = new Map<FieldPath, ConflictItem>();
  for (const item of lists.flat()) {
    const held = byPath.get(item.path);
    if (!held) byPath.set(item.path, structuredClone(item));
    else if (isPeer(held) && isPeer(item)) {
      const combined = combineCandidates(held, structuredClone(item));
      if (combined) byPath.set(item.path, combined);
      else byPath.delete(item.path);
    } else if (isPeer(item))
      // Kept beside the peer-tab candidate, whose own base stays as it is.
      byPath.set(item.path, {
        ...structuredClone(item),
        heldServer: { base: structuredClone(held.base) },
      });
    // A server value never replaces the values of tabs: it is asked after them.
    else if (!isPeer(held)) byPath.set(item.path, structuredClone(item));
  }
  return [...byPath.values()];
}

/**
 * The tab that entered the shown value replaces it. If another tab has entered
 * the same one, that value stays beside the new one. Null: nothing to choose.
 */
export function retypeCandidate(
  item: ConflictItem,
  value: unknown,
  origin: EditOrigin,
  ownIds: ReadonlySet<string>,
): ConflictItem | null {
  const ids = item.localOrigin?.ids.filter((id) => !ownIds.has(id)) ?? [];
  const latest = { ...item, local: value, localOrigin: origin };
  const { localOrigin, ...rest } = item;
  return combineCandidates(
    localOrigin && ids.length > 0
      ? { ...item, localOrigin: { ...localOrigin, ids } }
      : { ...rest, local: value },
    latest,
  );
}

/** Edits that gave the very value of a candidate belong to that candidate. */
export function creditEdits(
  items: readonly ConflictItem[],
  edits: Iterable<readonly [FieldPath, EditOrigin]>,
  doc: LocalFirstDocument,
): void {
  for (const [path, { ids, generation }] of edits) {
    const item = items.find((each) => isPeer(each) && each.path === path);
    if (!item || !isSame(item.local, readDocValueAtPath(doc, path))) continue;
    const joined = joinOrigins(item.localOrigin, { ids: [...ids], generation });
    if (joined) item.localOrigin = joined;
  }
}

/** The same change in every value of a whole record that is still to be chosen. */
export function writeIntoCandidates(
  item: ConflictItem,
  path: FieldPath,
  value: unknown,
  isAllowed: (candidate: unknown, keys: readonly string[]) => boolean = () =>
    true,
): void {
  const keys = keysBelow(item.path, path);
  if (!keys) return;
  for (const candidate of [
    item.local,
    item.remote,
    ...(item.others ?? []).map((other) => other.value),
  ])
    if (isAllowed(candidate, keys)) writeInRecord(candidate, keys, value);
}

export interface Rebased {
  doc: LocalFirstDocument;
  /** The stored items as this tab's edits leave them, and the new ones. */
  conflicts: ConflictItem[];
  /** The edits with those that gave the very same stored value. */
  edits: OwnEdits;
}

/**
 * Puts this tab's edits, and nothing else of its document, onto the version that
 * is stored now. An edit that did not know the stored value is a conflict; one
 * that was made on top of it replaces it.
 */
export function rebaseEdits(input: {
  own: LocalFirstDocument;
  edits: OwnEdits;
  ownIds: ReadonlySet<string>;
  stored: LocalFirstDocument;
  stamps: EditStamps;
  conflicts: readonly ConflictItem[];
}): Rebased {
  const { own, ownIds, stored, stamps } = input;
  const doc = structuredClone(stored);
  doc.ui = { ...stored.ui, ...own.ui };
  const kept = structuredClone([...input.conflicts]);
  const added: ConflictItem[] = [];
  const edits: OwnEdits = new Map();
  const ask = (
    path: FieldPath,
    { ids, generation, layer }: OwnEdit,
    base: unknown,
    remoteOrigin: EditOrigin | undefined,
  ) => {
    const local = readDocValueAtPath(own, path);
    added.push({
      layer,
      path,
      base,
      local,
      remote: readDocValueAtPath(stored, path),
      source: "peer-tab",
      localOrigin: { ids: [...ids], generation },
      ...(remoteOrigin ? { remoteOrigin } : {}),
    });
    writeDocValueAtPath(doc, path, local);
  };

  for (const [path, edit] of input.edits) {
    edits.set(path, edit);
    const record = recordPathOf(path);
    const unseen = (at: FieldPath) =>
      unseenOrigin(stamps, at, edit.generation, ownIds);
    if (path !== record && isGone(readDocValueAtPath(stored, record))) {
      // The record is gone: the edit is a choice between it and the deletion.
      if (!isGone(readDocValueAtPath(own, record)))
        ask(record, edit, edit.recordBase, unseen(record));
      continue;
    }
    const value = readDocValueAtPath(own, path);
    const present = readDocValueAtPath(stored, path);
    if (isSame(value, present)) {
      const stamp = stamps[path];
      if (stamp)
        edits.set(path, { ...edit, ids: joinIds(edit.ids, stamp.ids) });
      creditEdits(kept, [[path, edit]], stored);
      continue;
    }
    const origin = unseen(path);
    if (!isActualPath(path) && (origin || !isSame(present, edit.base))) {
      ask(path, edit, edit.base, origin ?? stamps[path]);
    } else {
      writeDocValueAtPath(doc, path, value);
      const open = kept.find((item) => isPeer(item) && item.path === path);
      if (open && isOwnCandidate(open, ownIds)) {
        // Goes on typing the value that this tab itself has put up for choice.
        const { ids, generation } = edit;
        const retyped = retypeCandidate(
          open,
          structuredClone(value),
          { ids: [...ids], generation },
          ownIds,
        );
        kept.splice(kept.indexOf(open), 1, ...(retyped ? [retyped] : []));
      } else if (open) ask(path, edit, edit.base, stamps[path]);
    }
    for (const item of kept)
      // The rest of a record whose deletion is still to be decided on.
      if (isPeer(item))
        writeIntoCandidates(item, path, value, (candidate, keys) =>
          isSame(readInRecord(candidate, keys), edit.base),
        );
  }
  return { doc, conflicts: joinConflicts([kept, added]), edits };
}

/** Whether the value in the document is one that this tab entered. */
export function isOwnCandidate(
  item: ConflictItem,
  ownIds: ReadonlySet<string>,
): boolean {
  return (
    isPeer(item) &&
    (item.localOrigin?.ids.some((id) => ownIds.has(id)) ?? false)
  );
}

/**
 * Edits in `saved` that a merge of values cannot see, because they lead back to
 * the value of `savedBase`, although `merged` has another one by now.
 */
export function unseenReturns(input: {
  merged: LocalFirstDocument;
  saved: LocalFirstDocument;
  savedBase: LocalFirstDocument;
  stamps: EditStamps;
  generation: number;
  ownIds: ReadonlySet<string>;
  conflicts: readonly ConflictItem[];
}): ConflictItem[] {
  const { merged, saved, savedBase, stamps, generation, ownIds } = input;
  return Object.entries(stamps).flatMap(([path, stamp]): ConflictItem[] => {
    if (
      isActualPath(path) ||
      !isUnseen(stamp, generation, ownIds) ||
      input.conflicts.some((item) => pathsOverlap(item.path, path))
    )
      return [];
    const remote = readDocValueAtPath(saved, path);
    const local = readDocValueAtPath(merged, path);
    return isSame(local, remote) ||
      !isSame(remote, readDocValueAtPath(savedBase, path)) ||
      isGone(readDocValueAtPath(merged, recordPathOf(path)))
      ? []
      : [
          {
            layer: path.startsWith("actuals.") ? "actuals" : "assumptions",
            path,
            base: remote,
            local,
            remote,
            source: "peer-tab",
            remoteOrigin: { ...stamp },
          },
        ];
  });
}

/**
 * A confirmed version deleted a record in which values of tabs are still to be
 * chosen: the deletion is a choice as well, and the record stays until then.
 */
export function keepAskedRecords(
  merged: LocalFirstDocument,
  before: LocalFirstDocument,
  base: LocalFirstDocument,
  items: readonly ConflictItem[],
): ConflictItem[] {
  const asked = new Map<FieldPath, ConflictItem>();
  for (const item of items) {
    const path = recordPathOf(item.path);
    const local = readDocValueAtPath(before, path);
    const remote = readDocValueAtPath(merged, path);
    if (
      !isPeer(item) ||
      path === item.path ||
      isGone(local) ||
      !isGone(remote) ||
      asked.has(path)
    )
      continue;
    writeDocValueAtPath(merged, path, local);
    asked.set(path, {
      layer: item.layer,
      path,
      base: readDocValueAtPath(base, path),
      local,
      remote,
      source: "server",
    });
  }
  return [...asked.values()];
}

/** The value that a choice stands for. Null: there is no such candidate. */
export function chosenCandidate(
  item: ConflictItem,
  choice: "local" | "remote" | { other: number },
): ConflictCandidate | null {
  if (choice === "local") return { value: item.local };
  if (choice === "remote") return { value: item.remote };
  return item.others?.[choice.other] ?? null;
}

/** An item inside a record that is itself to be chosen has to go first. */
export function isBlockedByInner(
  item: ConflictItem,
  items: readonly ConflictItem[],
): boolean {
  return items.some(({ path }) => keysBelow(item.path, path) !== null);
}

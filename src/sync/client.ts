import { businessState, validOperationId, type Current } from "./state";
export class SaveRejected extends Error {}
// 409 only. A browser may resend a POST whose response it lost after the
// server committed it, so the caller must still read the result by GET.
export class SaveConflict extends SaveRejected {}

export const key = "pfp:private:confirmed:v1";
export type Copy = { current: Current; syncedAt: string };

export function checked(data: unknown): Current {
  if (
    !data ||
    typeof data !== "object" ||
    !("payload" in data) ||
    typeof data.payload !== "string" ||
    !("revision" in data) ||
    typeof data.revision !== "number" ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1 ||
    !("savedAt" in data) ||
    typeof data.savedAt !== "string" ||
    !("history" in data) ||
    !Array.isArray(data.history) ||
    !data.history.every((n) => Number.isSafeInteger(n))
  )
    throw Error();
  businessState(data.payload);
  const result: Current = {
    ...("contractVersion" in data && data.contractVersion === 2
      ? { contractVersion: 2 as const }
      : {}),
    revision: data.revision,
    payload: data.payload,
    savedAt: data.savedAt,
    history: data.history as number[],
  };
  if ("operation" in data && data.operation !== undefined) {
    const operation = data.operation;
    if (
      !operation ||
      typeof operation !== "object" ||
      !("id" in operation) ||
      !validOperationId(operation.id) ||
      !("revision" in operation) ||
      operation.revision !== data.revision
    )
      throw Error();
    result.operation = { id: operation.id, revision: data.revision };
  }
  return result;
}
export function readOffline(storage: Storage): Copy | null {
  if (pending.has(storage)) {
    finishErase(storage);
    return null;
  }
  const raw = storage.getItem(key);
  if (!raw) return null;
  const copy: unknown = JSON.parse(raw);
  if (
    !copy ||
    typeof copy !== "object" ||
    !("current" in copy) ||
    !("syncedAt" in copy) ||
    typeof copy.syncedAt !== "string" ||
    new Date(copy.syncedAt).toISOString() !== copy.syncedAt
  )
    throw Error();
  // Legacy copies have no generation. They are usable only before the
  // first revocation, never after a failed erase or a late stale write.
  const generation = "generation" in copy ? copy.generation : null;
  if (generation !== storage.getItem(invalidation)) {
    discard(storage);
    return null;
  }
  return { current: checked(copy.current), syncedAt: copy.syncedAt };
}
export const invalidation = key + ":invalidated";
// "<time>|<generation>": when the first authenticated read of that generation
// started. The time lets the page judge a denial recorded
// by the service worker, which cannot read this storage.
const established = key + ":established";
// A revocation must hide the screen even when an older request observed it.
export class Revoked extends Error {}
let hide = () => {};
// The observing tab gets no storage event. Hide it before the erase, which
// can wait for another tab's lock.
export function onRevoke(listener: () => void) {
  hide = listener;
}
// Block reads and automatic refresh even when storage itself is unavailable.
// Keep the guard until both the generation and the erase have succeeded.
const pending = new WeakSet<Storage>();
function discard(storage: Storage) {
  try {
    storage.removeItem(key);
  } catch {
    // A failed remove must not leave personal data in a readable value.
    storage.setItem(key, "");
  }
}
function finishErase(storage: Storage) {
  if (!pending.has(storage)) return;
  try {
    discard(storage);
    // Fence off opt-in requests started while the erase was waiting.
    // This also retries a failed first marker write after freeing quota.
    storage.setItem(invalidation, crypto.randomUUID());
    pending.delete(storage);
  } catch {
    throw new Revoked("副本を消去できません。");
  }
}
export async function forget(storage: Storage) {
  hide();
  pending.add(storage);
  try {
    // Notify other tabs and invalidate the stored generation before waiting.
    storage.setItem(invalidation, crypto.randomUUID());
    await navigator.locks.request(key, () => finishErase(storage));
  } catch {
    // Failing to acquire the lock must not skip the actual erase.
    finishErase(storage);
    throw new Revoked("副本を消去できません。");
  }
}
// Queue behind a pending erase so a copy being revoked is never read.
export function readLatest(storage: Storage) {
  return navigator.locks.request(key, () => readOffline(storage));
}
// Do not resurrect data after a concurrent sign-out, or let a slow tab
// overwrite a newer confirmation. Serialize the comparison and the write.
export async function remember(
  storage: Storage,
  copy: Copy,
  expected: string | null,
  enable = false,
) {
  await navigator.locks.request(key, () => {
    const previous = readOffline(storage);
    if (storage.getItem(invalidation) !== expected)
      throw Error("端末設定が変更されました。再読込してください。");
    if (previous && previous.current.revision > copy.current.revision)
      throw Error("新しい確定版があります。再読込してください。");
    if (enable || previous)
      storage.setItem(key, JSON.stringify({ ...copy, generation: expected }));
  });
}
// The request predates the session in use. Its denial says nothing about
// that session.
export class SessionChanged extends Error {}
// Call after an authenticated read. Only its start time proves anything: a
// denied request that started later may have met an expired session.
export function establish(
  storage: Storage,
  expected: string | null,
  startedAt: number,
) {
  try {
    if (storage.getItem(invalidation) !== expected) return;
    const suffix = "|" + (expected ?? "");
    if (!storage.getItem(established)?.endsWith(suffix))
      storage.setItem(established, String(startedAt) + suffix);
  } catch {
    // Without the record a late denial erases the copy, as it always did.
  }
}
// Whether an authenticated read of the current generation started after the
// request. Otherwise there is no newer session to protect: erase again.
export function predatesSession(storage: Storage, startedAt: number) {
  try {
    const [start, owner] = (storage.getItem(established) ?? "").split("|");
    const time = Number(start);
    if (owner !== (storage.getItem(invalidation) ?? "")) return false;
    // A session from the future means that the clock has been set back.
    return (
      Number.isSafeInteger(startedAt) &&
      Number.isSafeInteger(time) &&
      startedAt > 0 &&
      startedAt < time &&
      time <= Date.now()
    );
  } catch {
    return false;
  }
}
// Call before a request, and the result if the request is denied. Erase the
// shared copy unless its generation was revoked in the meantime or a newer
// session is proven. There is no await between the decision and the new
// generation. An unreadable generation proves nothing.
export function guardDenial(storage: Storage) {
  const startedAt = Date.now();
  const read = () => {
    try {
      return storage.getItem(invalidation);
    } catch {
      return undefined;
    }
  };
  const requested = read();
  return async (): Promise<never> => {
    const latest = read();
    if (
      (requested !== undefined &&
        latest !== undefined &&
        latest !== requested) ||
      predatesSession(storage, startedAt)
    )
      throw new SessionChanged(
        "端末設定が変更されました。再読込してください。",
      );
    await forget(storage);
    throw new Revoked("認証を確認できないため副本を消去しました。");
  };
}
export async function exchange(
  storage: Storage,
  write?: {
    action: "import" | "save" | "restore";
    revision: number;
    body: string;
    operationId?: string;
  },
) {
  const denied = guardDenial(storage);
  const response = await fetch("/api/" + (write?.action ?? "state"), {
    cache: "no-store",
    redirect: "manual",
    credentials: "same-origin",
    mode: "same-origin",
    ...(write
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Pfp-Contract": "2",
            "If-Match": JSON.stringify(String(write.revision)),
            ...(write.operationId
              ? { "X-Pfp-Operation-Id": write.operationId }
              : {}),
          },
          body: write.body,
        }
      : {}),
  });
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.type === "opaqueredirect" ||
    response.headers.get("Content-Type")?.includes("text/html")
  )
    await denied();
  if (response.status === 409)
    throw new SaveConflict(
      "別の端末で更新されました。再読込して内容を確認してください。",
    );
  if (response.status === 413)
    throw new SaveRejected(
      "容量上限を超えています。元の保存を保持してください。",
    );
  if (write && response.status === 400)
    throw new SaveRejected(
      "保存内容を確認してください。現在の確定版は保持されています。",
    );
  if (
    !response.ok ||
    !response.headers.get("Content-Type")?.includes("application/json")
  )
    throw Error("確定を確認できません。再読込してください。");
  if (write) return null;
  const data: unknown = await response.json();
  return data === null ? null : checked(data);
}

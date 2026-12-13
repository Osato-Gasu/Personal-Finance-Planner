import { businessState, type Current } from "./state";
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
  return {
    revision: data.revision,
    payload: data.payload,
    savedAt: data.savedAt,
    history: data.history as number[],
  };
}
export function readOffline(storage: Storage): Copy | null {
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
  return { current: checked(copy.current), syncedAt: copy.syncedAt };
}
export const invalidation = key + ":invalidated";
// A revocation must hide the screen even when an older request observed it.
export class Revoked extends Error {}
let hide = () => {};
// The observing tab gets no storage event. Hide it before the erase, which
// can wait for another tab's lock.
export function onRevoke(listener: () => void) {
  hide = listener;
}
export async function forget(storage: Storage) {
  hide();
  try {
    await navigator.locks.request(key, () => {
      storage.removeItem(key);
      storage.setItem(invalidation, crypto.randomUUID());
    });
  } catch {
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
    if (storage.getItem(invalidation) !== expected)
      throw Error("端末設定が変更されました。再読込してください。");
    const previous = readOffline(storage);
    if (previous && previous.current.revision > copy.current.revision)
      throw Error("新しい確定版があります。再読込してください。");
    if (enable || previous) storage.setItem(key, JSON.stringify(copy));
  });
}
export async function exchange(
  storage: Storage,
  write?: {
    action: "import" | "save" | "restore";
    revision: number;
    body: string;
  },
) {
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
            "If-Match": JSON.stringify(String(write.revision)),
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
  ) {
    await forget(storage);
    throw new Revoked("認証を確認できないため副本を消去しました。");
  }
  if (response.status === 409)
    throw Error("別の端末で更新されました。再読込して内容を確認してください。");
  if (response.status === 413)
    throw Error("容量上限を超えています。元の保存を保持してください。");
  if (
    !response.ok ||
    !response.headers.get("Content-Type")?.includes("application/json")
  )
    throw Error("確定を確認できません。再読込してください。");
  if (write) return null;
  const data: unknown = await response.json();
  return data === null ? null : checked(data);
}

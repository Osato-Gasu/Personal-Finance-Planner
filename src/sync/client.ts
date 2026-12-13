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
export function remember(storage: Storage, copy: Copy, enable = false) {
  if (enable || storage.getItem(key) !== null)
    storage.setItem(key, JSON.stringify(copy));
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
    storage.removeItem(key);
    throw Error("認証を確認できないため副本を消去しました。");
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

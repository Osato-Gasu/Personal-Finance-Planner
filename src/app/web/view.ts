export type Snapshot = { revision: number; syncedAt: string; balance: number };
type Online =
  | { state: "verified"; confirmed: Snapshot }
  | { state: "denied" | "unknown" | "signedOut" };
export type Session = {
  read: () => Online;
  synthetic?: boolean;
  signOut?: () => void;
};

export function decode(value: string | null): Snapshot | null {
  if (!value) return null;
  try {
    const data: unknown = JSON.parse(value);
    if (
      !data ||
      typeof data !== "object" ||
      !("revision" in data) ||
      !("syncedAt" in data) ||
      !("balance" in data)
    )
      return null;
    const { revision, syncedAt, balance } = data;
    if (
      typeof revision !== "number" ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      typeof syncedAt !== "string" ||
      new Date(syncedAt).toISOString() !== syncedAt ||
      typeof balance !== "number" ||
      !Number.isSafeInteger(balance)
    )
      return null;
    return { revision, syncedAt, balance };
  } catch {
    return null;
  }
}

export function resolveView(
  session: Session,
  online: boolean,
  storage: Storage,
  action?: "enable" | "disable",
) {
  const key = "pfp:synthetic:confirmed:v1";
  // Only the isolated fixture build has a session capable of opting in.
  if (!session.synthetic)
    return { message: "認証を確認できないため表示できません。" };
  const result = online ? session.read() : null;
  if (
    action === "disable" ||
    result?.state === "denied" ||
    result?.state === "signedOut"
  )
    storage.removeItem(key);
  const saved = decode(storage.getItem(key));
  if (!result)
    return {
      message: saved
        ? "オフライン・閲覧のみ"
        : "オフライン用の副本はありません。",
      snapshot: saved,
      enabled: !!saved,
    };
  if (result.state !== "verified")
    return {
      message: "認証を確認できないため表示できません。",
      enabled: !!saved,
    };
  const snapshot = result.confirmed;
  const enabled = action === "enable" || !!saved;
  if (
    enabled &&
    (saved?.revision !== snapshot.revision ||
      saved.syncedAt !== snapshot.syncedAt)
  ) {
    storage.setItem(key, JSON.stringify(snapshot));
  }
  return { message: "合成データ・確定済み", snapshot, enabled, verified: true };
}

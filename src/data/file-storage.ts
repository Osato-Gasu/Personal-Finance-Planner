import {
  LEGACY_STORAGE_KEY,
  PREVIOUS_STORAGE_KEY,
  SCHEMA_VERSION_3_STORAGE_KEY,
  SCHEMA_VERSION_4_STORAGE_KEY,
  SCHEMA_VERSION_5_STORAGE_KEY,
  SCHEMA_VERSION_6_STORAGE_KEY,
  SCHEMA_VERSION_7_STORAGE_KEY,
  SCHEMA_VERSION_8_STORAGE_KEY,
  SCHEMA_VERSION_9_STORAGE_KEY,
  STORAGE_KEY,
  type StorageRepository,
  type StorageLike,
} from "./storage-repository";

export const HANDOFF_KEY = "personal-finance-planner:file-handoff:v1";
const WRITE_LOCK = "personal-finance-planner:file-write:v1";

const legacyKeys = [
  STORAGE_KEY,
  SCHEMA_VERSION_9_STORAGE_KEY,
  SCHEMA_VERSION_8_STORAGE_KEY,
  SCHEMA_VERSION_7_STORAGE_KEY,
  SCHEMA_VERSION_6_STORAGE_KEY,
  SCHEMA_VERSION_5_STORAGE_KEY,
  SCHEMA_VERSION_4_STORAGE_KEY,
  SCHEMA_VERSION_3_STORAGE_KEY,
  PREVIOUS_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
];

export function fileLocation(href: string): URL {
  const url = new URL(href);
  if (url.protocol !== "file:") throw new Error("file URL required");
  url.hash = "";
  url.search = "";
  return url;
}

export function fileStateKey(href: string): string {
  return `personal-finance-planner:file-state:v1:${fileLocation(href).href}`;
}

export type WriteGate = <T>(write: () => T, immediate?: boolean) => Promise<T>;

export function fileWriteGate(locks: LockManager | undefined): WriteGate {
  return async (write, immediate) => {
    if (!locks) throw new Error("この環境では安全に保存できません。");
    if (!immediate)
      return locks.request(WRITE_LOCK, { mode: "exclusive" }, () => write());
    return locks.request(
      WRITE_LOCK,
      { mode: "exclusive", ifAvailable: true },
      (lock) => {
        if (!lock) throw new Error("別の操作で保存中のため、増減できません。");
        return write();
      },
    );
  };
}

export interface LegacySnapshot {
  readonly key: string;
  readonly bytes: string;
}

interface Handoff {
  destination: string;
  backupJson: string;
}

export function comparableJson(bytes: string): string {
  // Migration may append properties in a different order than a v10 reload.
  const value: unknown = JSON.parse(bytes);
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      return entry;
    const values = entry as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(values)
        .sort()
        .map((name) => [name, values[name]]),
    );
  });
}

/**
 * The one shared handoff record is both the durable backup and the initial
 * state of its chosen file. Publishing one native Storage item is atomic.
 * No claim or new destination is published on failed validation or write.
 */
export class FileStorage implements StorageLike {
  readonly #storage: StorageLike;
  readonly key: string;
  #expected: string | null;

  constructor(storage: StorageLike, href: string) {
    this.#storage = storage;
    this.key = fileStateKey(href);
    this.#expected = this.#current();
  }

  legacyOffers(): LegacySnapshot[] {
    if (this.#expected !== null || this.#storage.getItem(HANDOFF_KEY) !== null)
      return [];
    return legacyKeys.flatMap((key) => {
      const bytes = this.#storage.getItem(key);
      return bytes === null ? [] : [{ key, bytes }];
    });
  }

  backup(): string | null {
    const record = this.#handoff();
    return record?.destination === this.key ? record.backupJson : null;
  }

  // Call only while holding the same lock used by ordinary file writes.
  inherit(snapshot: LegacySnapshot, repository: StorageRepository): void {
    if (this.#current() !== null || this.#storage.getItem(HANDOFF_KEY) !== null)
      throw new Error(
        "別のタブで保存または引き継ぎ済みです。再読込してください。",
      );
    if (
      !legacyKeys.includes(snapshot.key) ||
      this.#storage.getItem(snapshot.key) !== snapshot.bytes
    )
      throw new Error("旧データが変更されました。再読込して確認してください。");

    const prepared = repository.prepareImport(snapshot.bytes);
    const backupJson = prepared.serialized;
    if (
      comparableJson(
        repository.prepareImport(new TextEncoder().encode(backupJson))
          .serialized,
      ) !== comparableJson(prepared.serialized)
    )
      throw new Error("退避JSONから同じ内容を復元できません。");

    // Old HTML does not participate in the lock. The verified snapshot, not a
    // continuously synchronized source, is the content we agree to migrate.
    if (this.#storage.getItem(snapshot.key) !== snapshot.bytes)
      throw new Error("旧データが変更されました。再読込して確認してください。");
    const handoff: Handoff = { destination: this.key, backupJson };
    this.#storage.setItem(HANDOFF_KEY, JSON.stringify(handoff));
    this.#expected = backupJson;
  }

  getItem(key: string): string | null {
    return key === STORAGE_KEY ? this.#current() : null;
  }

  setItem(key: string, value: string): void {
    if (key !== STORAGE_KEY) throw new Error("unexpected file storage key");
    if (this.#current() !== this.#expected)
      throw new Error("別のタブでデータが更新されました。再読込してください。");
    this.#storage.setItem(this.key, value);
    this.#expected = value;
  }

  removeItem(): void {
    // Native localStorage setItem changes nothing when it throws. No rollback
    // deletes are needed or allowed for file storage.
    throw new Error("file storage deletion is not supported");
  }

  #current(): string | null {
    return this.#storage.getItem(this.key) ?? this.backup();
  }

  #handoff(): Handoff | null {
    const bytes = this.#storage.getItem(HANDOFF_KEY);
    if (bytes === null) return null;
    const record: unknown = JSON.parse(bytes);
    if (
      !record ||
      typeof record !== "object" ||
      !("destination" in record) ||
      typeof record.destination !== "string" ||
      !("backupJson" in record) ||
      typeof record.backupJson !== "string"
    )
      throw new Error("引き継ぎ記録を読み込めません。");
    return { destination: record.destination, backupJson: record.backupJson };
  }
}

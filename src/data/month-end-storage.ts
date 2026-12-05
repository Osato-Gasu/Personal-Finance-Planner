import { fileWriteGate, type WriteGate } from "./file-storage";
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
  type StorageLike,
} from "./storage-repository";

const previousKeys = [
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

interface SavedGeneration {
  generation: number;
  state: string;
}

// Both file and HTTP app writers use a namespace inaccessible to pre-change HTML.
// Copy-on-write leaves the old bytes intact and rejects a changed source on first save.
export class MonthEndStorage implements StorageLike {
  readonly write: WriteGate;
  readonly key: string;
  #expected: string | null;
  #legacy: string | null;
  #writing = false;

  constructor(
    private readonly storage: StorageLike,
    private readonly previous: StorageLike,
    locks: LockManager | undefined,
    fileKey?: string,
  ) {
    this.key = fileKey
      ? `personal-finance-planner:monthly:v1:${fileKey}`
      : "personal-finance-planner:monthly:v1";
    this.#expected = storage.getItem(this.key);
    this.#legacy = this.#expected === null ? this.#source() : null;
    const gate = fileWriteGate(locks);
    this.write = (operation) =>
      gate(() => {
        this.#checkGeneration();
        this.#writing = true;
        try {
          return operation();
        } finally {
          this.#writing = false;
        }
      });
  }

  #source(): string | null {
    for (const key of previousKeys) {
      const value = this.previous.getItem(key);
      if (value !== null) return value;
    }
    return null;
  }

  #checkGeneration(): void {
    if (
      this.storage.getItem(this.key) !== this.#expected ||
      (this.#expected === null && this.#source() !== this.#legacy)
    )
      throw new Error("別のタブでデータが更新されました。再読込してください。");
  }

  #envelope(): SavedGeneration | null {
    if (this.#expected === null) return null;
    const data = JSON.parse(this.#expected) as Partial<SavedGeneration> | null;
    if (
      !data ||
      typeof data.generation !== "number" ||
      !Number.isSafeInteger(data.generation) ||
      data.generation < 1 ||
      typeof data.state !== "string"
    )
      throw new Error("保存世代が不正です。");
    return { generation: data.generation, state: data.state };
  }

  getItem(key: string): string | null {
    if (key !== STORAGE_KEY) return null;
    return this.#envelope()?.state ?? this.#legacy;
  }

  revision(): string | null {
    return this.#expected;
  }

  setItem(key: string, state: string): void {
    if (key !== STORAGE_KEY || !this.#writing)
      throw new Error("排他外では保存できません。");
    this.#checkGeneration();
    const generation = (this.#envelope()?.generation ?? 0) + 1;
    if (!Number.isSafeInteger(generation))
      throw new Error("保存世代の上限です。");
    const bytes = JSON.stringify({ generation, state });
    this.storage.setItem(this.key, bytes);
    this.#expected = bytes;
  }

  removeItem(): void {
    throw new Error("保存の直接削除には対応していません。");
  }
}

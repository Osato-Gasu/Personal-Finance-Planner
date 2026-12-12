import { FileStorage, fileWriteGate, type WriteGate } from "./file-storage";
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
  legacy: (string | null)[] | null;
}

export const legacyChangeMessage = "旧版で変更がありました";

export interface LegacyChange {
  readonly observed: readonly (string | null)[];
  readonly records: readonly {
    label: string;
    before: string | null;
    after: string | null;
  }[];
}

function sameLegacy(
  left: readonly (string | null)[],
  right: readonly (string | null)[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

// Both file and HTTP app writers use a namespace inaccessible to pre-change HTML.
// The witnessed old bytes travel atomically with the new payload and generation.
export class MonthEndStorage implements StorageLike {
  readonly write: WriteGate;
  readonly key: string;
  readonly #gate: WriteGate;
  readonly #initialLegacy: (string | null)[];
  #expected: string | null;
  #legacy: string | null;
  #writing = false;
  onLegacyChange: (() => void) | undefined;

  constructor(
    private readonly storage: StorageLike,
    private readonly previous: StorageLike,
    locks: LockManager | undefined,
    private readonly fileKey?: string,
  ) {
    this.key = fileKey
      ? `personal-finance-planner:monthly:v1:${fileKey}`
      : "personal-finance-planner:monthly:v1";
    this.#expected = storage.getItem(this.key);
    this.#initialLegacy = this.#observeLegacy();
    this.#legacy = this.#expected === null ? this.#source() : null;
    this.#gate = fileWriteGate(locks);
    this.write = (operation, immediate) =>
      this.#gate(() => {
        this.#checkGeneration();
        this.#writing = true;
        try {
          return operation();
        } finally {
          this.#writing = false;
        }
      }, immediate);
  }

  #legacyLabels(): string[] {
    return this.fileKey
      ? ["この場所の旧保存", "この場所の引き継ぎ記録", ...previousKeys]
      : previousKeys.slice();
  }

  #observeLegacy(): (string | null)[] {
    const shared = previousKeys.map((key) => this.storage.getItem(key));
    return this.fileKey
      ? [
          this.storage.getItem(this.fileKey),
          this.previous instanceof FileStorage ? this.previous.backup() : null,
          ...shared,
        ]
      : shared;
  }

  legacyChange(): LegacyChange | null {
    const observed = this.#observeLegacy();
    const saved = this.#envelope();
    const baseline = saved ? saved.legacy : this.#initialLegacy;
    if (baseline && sameLegacy(baseline, observed)) return null;
    return {
      observed,
      records: this.#legacyLabels().flatMap((label, index) => {
        const before = baseline?.[index] ?? null;
        const after = observed[index] ?? null;
        return before !== after || (!baseline && after !== null)
          ? [{ label, before, after }]
          : [];
      }),
    };
  }

  async acknowledgeLegacy(change: LegacyChange): Promise<void> {
    await this.#gate(() => {
      this.#checkCurrent();
      const saved = this.#envelope();
      const latest = this.legacyChange();
      if (!saved || !latest || !sameLegacy(change.observed, latest.observed))
        throw new Error(
          "確認中に保存内容が変更されました。再読込して確認し直してください。",
        );
      // Preserve the complete newer payload, including its history. Only the
      // baseline (and generation) advances, never the older storage.
      this.#publish(saved.state, saved.generation + 1, latest.observed);
    });
  }

  async readCurrentBackup(): Promise<string> {
    return this.#gate(() => {
      this.#checkCurrent();
      const saved = this.#envelope();
      if (!saved) throw new Error("退避する新版の保存がありません。");
      return saved.state;
    });
  }

  #source(): string | null {
    for (const key of previousKeys) {
      const value = this.previous.getItem(key);
      if (value !== null) return value;
    }
    return null;
  }

  #checkCurrent(): void {
    if (this.storage.getItem(this.key) !== this.#expected)
      throw new Error("別のタブでデータが更新されました。再読込してください。");
  }

  #checkGeneration(): (string | null)[] {
    this.#checkCurrent();
    const expectedLegacy =
      this.#expected === null ? this.#initialLegacy : this.#envelope()?.legacy;
    const observed = this.#observeLegacy();
    if (!expectedLegacy || !sameLegacy(expectedLegacy, observed)) {
      this.onLegacyChange?.();
      throw new Error(
        `${legacyChangeMessage}。書き込まずに停止しました。変更の確認と復旧手順を参照してください。`,
      );
    }
    return observed;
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
    // A candidate predating the witness cannot prove the old bytes it saw.
    // Do not silently establish a baseline from potentially changed data.
    const legacy = data.legacy ?? null;
    if (
      legacy !== null &&
      (!Array.isArray(legacy) ||
        legacy.length !== this.#legacyLabels().length ||
        legacy.some((item) => item !== null && typeof item !== "string"))
    )
      throw new Error("旧保存の照合記録が不正です。");
    return { generation: data.generation, state: data.state, legacy };
  }

  getItem(key: string): string | null {
    if (key !== STORAGE_KEY) return null;
    return this.#envelope()?.state ?? this.#legacy;
  }

  isLegacyRead(): boolean {
    return this.#expected === null && this.#legacy !== null;
  }

  revision(): string | null {
    return this.#expected;
  }

  setItem(key: string, state: string): void {
    if (key !== STORAGE_KEY || !this.#writing)
      throw new Error("排他外では保存できません。");
    const observed = this.#checkGeneration();
    const generation = (this.#envelope()?.generation ?? 0) + 1;
    this.#publish(state, generation, observed);
  }

  #publish(
    state: string,
    generation: number,
    legacy: readonly (string | null)[],
  ): void {
    if (!Number.isSafeInteger(generation))
      throw new Error("保存世代の上限です。");
    const bytes = JSON.stringify({ generation, state, legacy });
    this.storage.setItem(this.key, bytes);
    this.#expected = bytes;
  }

  removeItem(): void {
    throw new Error("保存の直接削除には対応していません。");
  }
}

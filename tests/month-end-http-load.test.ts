import { describe, expect, it, vi } from "vitest";
import { MonthEndStorage } from "../src/data/month-end-storage";
import {
  SCHEMA_VERSION_9_STORAGE_KEY,
  STORAGE_KEY,
  StorageRepository,
  type StorageLike,
} from "../src/data/storage-repository";
import { createInitialState } from "../src/domain/state";

// TASK-063（報告 #8）の反証を固定する回帰試験。
// HTTP 経路と同じ配線（StorageRepository の保存先が MonthEndStorage）では、
// 旧キー（v9〜v1）が存在しても StorageRepository.load() は保存せず例外を出さない。
// MonthEndStorage.getItem は現行キー以外を null で返し、旧値は現行キー経由で
// メモリ内から返るため、旧キー分岐の save（排他外例外の発生源）には到達しない。
// 合成データのみを使用し、実データは使わない。

function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("missing test fixture");
  return value;
}

function rawStorage(): { bytes: Map<string, string>; raw: StorageLike } {
  const bytes = new Map<string, string>();
  const raw: StorageLike = {
    getItem: (key) => bytes.get(key) ?? null,
    setItem: vi.fn((key, value) => {
      bytes.set(key, value);
    }),
    removeItem: vi.fn((key) => {
      bytes.delete(key);
    }),
  };
  return { bytes, raw };
}

function syntheticVersion9Bytes(): string {
  const previous = structuredClone(createInitialState()) as unknown as Record<
    string,
    unknown
  >;
  previous.schemaVersion = 9;
  delete previous.monthEnds;
  for (const plan of previous.payrollPlans as Record<string, unknown>[]) {
    delete plan.commutingAllowanceMode;
    delete plan.nonTaxableCommutingAllowanceYenPerWorkday;
  }
  return JSON.stringify(previous);
}

describe("TASK-063 regression: load() over MonthEndStorage never saves", () => {
  it("migrates a v9 save in memory without writing or throwing", () => {
    const { bytes, raw } = rawStorage();
    const v9Bytes = syntheticVersion9Bytes();
    bytes.set(SCHEMA_VERSION_9_STORAGE_KEY, v9Bytes);
    const before = [...bytes.entries()];

    const persistence = new MonthEndStorage(raw, raw, undefined);
    const repository = new StorageRepository(persistence);

    // ラッパー経由では旧キーを常に読めない（旧キー分岐が到達不能であることの固定）。
    expect(persistence.getItem(SCHEMA_VERSION_9_STORAGE_KEY)).toBeNull();

    const first = repository.loadWithStatus();
    let loaded: ReturnType<StorageRepository["load"]> | undefined;
    expect(() => {
      loaded = repository.load();
    }).not.toThrow();
    expect(loaded?.schemaVersion).toBe(10);
    expect(first).toStrictEqual({
      status: "migrated-unsaved",
      state: loaded,
      sourceKey: STORAGE_KEY,
      persisted: false,
    });
    expect(raw.setItem).not.toHaveBeenCalled();
    expect(raw.removeItem).not.toHaveBeenCalled();

    // 起動読取では何も書かない: 現行キー・保存封筒は作られず、旧バイトは不変。
    expect([...bytes.entries()]).toEqual(before);
    expect(bytes.has(STORAGE_KEY)).toBe(false);
    expect(bytes.has(persistence.key)).toBe(false);
    expect(bytes.get(SCHEMA_VERSION_9_STORAGE_KEY)).toBe(v9Bytes);
  });

  it("saves through the write gate after load and keeps the old bytes", async () => {
    const { bytes, raw } = rawStorage();
    const v9Bytes = syntheticVersion9Bytes();
    bytes.set(SCHEMA_VERSION_9_STORAGE_KEY, v9Bytes);
    const locks = {
      request<T>(
        _name: string,
        options: LockOptions,
        work: (lock: Lock) => T,
      ): Promise<T> {
        expect(options.mode).toBe("exclusive");
        // ifAvailable 付きの即時要求でも取得できたものとしてロックを渡す。
        return Promise.resolve(work({} as Lock));
      },
    } as LockManager;

    const persistence = new MonthEndStorage(raw, raw, locks);
    const repository = new StorageRepository(persistence);
    const loaded = required(repository.load());

    const edited = { ...loaded, activeRoute: "budget" as const };
    await persistence.write(() => repository.save(edited), true);

    const envelope = required(
      JSON.parse(bytes.get(persistence.key) ?? "null") as {
        generation: number;
        state: string;
        legacy: (string | null)[];
      } | null,
    );
    expect(envelope.generation).toBe(1);
    expect(envelope.legacy[0]).toBeNull();
    expect(envelope.legacy[1]).toBe(v9Bytes);
    expect(
      (JSON.parse(envelope.state) as { schemaVersion: number }).schemaVersion,
    ).toBe(10);
    // 現行キーは直書きされず、旧バイトも不変のまま。
    expect(bytes.has(STORAGE_KEY)).toBe(false);
    expect(bytes.get(SCHEMA_VERSION_9_STORAGE_KEY)).toBe(v9Bytes);

    // A fresh reader must prefer the committed, edited state to the old bytes.
    const reloaded = new StorageRepository(
      new MonthEndStorage(raw, raw, undefined),
    );
    expect(reloaded.loadWithStatus()).toStrictEqual({
      status: "current",
      state: edited,
      sourceKey: STORAGE_KEY,
      persisted: true,
    });
    expect(raw.setItem).toHaveBeenCalledTimes(1);
    expect(raw.removeItem).not.toHaveBeenCalled();
  });

  it("reports empty without changing storage when neither save exists", () => {
    const { bytes, raw } = rawStorage();
    const repository = new StorageRepository(
      new MonthEndStorage(raw, raw, undefined),
    );

    expect(repository.loadWithStatus()).toStrictEqual({
      status: "empty",
      state: null,
      sourceKey: null,
      persisted: false,
    });
    expect(bytes.size).toBe(0);
    expect(raw.setItem).not.toHaveBeenCalled();
    expect(raw.removeItem).not.toHaveBeenCalled();
  });
});

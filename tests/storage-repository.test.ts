import { describe, expect, it } from "vitest";
import { Store } from "../src/app/store";
import { commitPreparedImport } from "../src/data/import-coordinator";
import {
  LEGACY_STORAGE_KEY,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_NESTING_DEPTH,
  LEGACY_TAKE_HOME_REPAIR_REQUIRED,
  SCHEMA_VERSION_9_STORAGE_KEY,
  STORAGE_KEY,
  StorageRepository,
  type StorageLike,
} from "../src/data/storage-repository";
import type { AppState } from "../src/domain/state";
import { createCalculatedTakeHomePlan } from "../src/domain/take-home-plan";
import { changeMonthEnd, emptyMonthEnd } from "../src/domain/month-end";
import { createFixtureState, createLegacyFixtureState } from "./fixtures/state";

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();
  failWrites: false | "before" | "after" = false;

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites === "before") throw new Error("write failed");
    this.values.set(key, value);
    if (this.failWrites === "after") throw new Error("write failed");
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe("StorageRepository export/import transaction", () => {
  it("loads, saves, and exports valid state under a versioned key", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const state = createFixtureState();
    repository.save(state);
    expect(STORAGE_KEY).toContain(":v10");
    expect(repository.load()).toEqual(state);
    expect(repository.loadWithStatus()).toEqual({
      status: "current",
      state,
      sourceKey: STORAGE_KEY,
      persisted: true,
    });
    expect(JSON.parse(repository.export(state))).toEqual(state);
  });

  it("reports empty status when no persisted state exists", () => {
    const repository = new StorageRepository(new MemoryStorage());
    expect(repository.loadWithStatus()).toEqual({
      status: "empty",
      state: null,
      sourceKey: null,
      persisted: false,
    });
  });

  it("prepares without changing current state or persistence", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const current = createFixtureState();
    repository.save(current);
    const before = storage.getItem(STORAGE_KEY);
    const incoming = createFixtureState();
    incoming.activeRoute = "budget";
    const prepared = repository.prepareImport(JSON.stringify(incoming));
    expect(prepared.preview.activeRoute).toBe("budget");
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("commits valid import before replacing Store state", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const current = createFixtureState();
    repository.save(current);
    const store = new Store(current, repository);
    const incoming = createFixtureState();
    incoming.activeRoute = "settings";
    const prepared = repository.prepareImport(JSON.stringify(incoming));
    commitPreparedImport(repository, store, prepared);
    expect(store.getState().activeRoute).toBe("settings");
    expect(repository.load()?.activeRoute).toBe("settings");
  });

  it("rejects invalid JSON", () => {
    const repository = new StorageRepository(new MemoryStorage());
    expect(() => repository.prepareImport("{invalid")).toThrow("invalid JSON");
  });

  it("rejects unsupported schema without migration", () => {
    const repository = new StorageRepository(new MemoryStorage());
    const state = { ...createFixtureState(), schemaVersion: 999 };
    expect(() => repository.prepareImport(JSON.stringify(state))).toThrow(
      "unsupported schema",
    );
  });

  it("runs the migration hook before invariant validation", () => {
    const repository = new StorageRepository(new MemoryStorage(), (value) => {
      const record = value as Record<string, unknown>;
      return { ...record, schemaVersion: 1 };
    });
    const state = { ...createLegacyFixtureState(), schemaVersion: 0 };
    expect(
      repository.prepareImport(JSON.stringify(state)).preview.schemaVersion,
    ).toBe(10);
  });

  it("rejects invariant violations", () => {
    const repository = new StorageRepository(new MemoryStorage());
    const state = createFixtureState();
    const self = state.members[0];
    if (!self) throw new Error("fixture self is missing");
    self.role = "partner";
    expect(() => repository.prepareImport(JSON.stringify(state))).toThrow(
      "self must occur exactly once",
    );
  });

  it("rejects an import with inactive self", () => {
    const repository = new StorageRepository(new MemoryStorage());
    const state = createFixtureState();
    const self = state.members.find((member) => member.role === "self");
    if (!self) throw new Error("fixture self is missing");
    self.active = false;
    expect(() => repository.prepareImport(JSON.stringify(state))).toThrow(
      "self must be active",
    );
  });

  it("preserves persisted bytes when an invalid Store action is rejected", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const current = createFixtureState();
    repository.save(current);
    const before = storage.getItem(STORAGE_KEY);
    const store = new Store(current, repository);

    expect(() =>
      store.dispatch({
        type: "rename-member",
        memberId: "missing",
        displayName: "不明",
      }),
    ).toThrow("rename member is missing");
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("rejects prototype pollution keys recursively", () => {
    const repository = new StorageRepository(new MemoryStorage());
    const serialized = JSON.stringify(createFixtureState()).replace(
      '"members":',
      '"__proto__":{"polluted":true},"members":',
    );
    expect(() => repository.prepareImport(serialized)).toThrow(
      "unsafe import key",
    );
    expect(
      (Object.prototype as { polluted?: boolean }).polluted,
    ).toBeUndefined();
  });

  it("rejects oversized imports before parsing", () => {
    const repository = new StorageRepository(new MemoryStorage());
    expect(() =>
      repository.prepareImport("x".repeat(MAX_IMPORT_BYTES + 1)),
    ).toThrow("import exceeds size limit");
  });

  it("preserves Store and persisted bytes when commit save fails", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const current = createFixtureState();
    repository.save(current);
    const before = storage.getItem(STORAGE_KEY);
    const store = new Store(current, repository);
    const incoming = createFixtureState();
    incoming.activeRoute = "investments";
    const prepared = repository.prepareImport(JSON.stringify(incoming));
    storage.failWrites = "before";
    expect(() => commitPreparedImport(repository, store, prepared)).toThrow(
      "write failed",
    );
    expect(store.getState().activeRoute).toBe("overview");
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("restores exact bytes when import storage throws after mutation", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const current = createFixtureState();
    repository.save(current);
    const before = storage.getItem(STORAGE_KEY);
    const store = new Store(current, repository);
    const incoming = createFixtureState();
    incoming.activeRoute = "settings";
    const prepared = repository.prepareImport(JSON.stringify(incoming));
    storage.failWrites = "after";
    expect(() => commitPreparedImport(repository, store, prepared)).toThrow(
      "write failed",
    );
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
    expect(store.getState()).toEqual(current);
  });
});

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function createStateWithExactStandardJsonBytes(
  targetBytes: number,
  options: {
    monthEndsMode: "none" | "empty" | "present";
    multibyte?: boolean;
  },
) {
  const state = createFixtureState();
  if (options.monthEndsMode === "none") {
    Reflect.deleteProperty(state, "monthEnds");
  } else if (options.monthEndsMode === "empty") {
    state.monthEnds = [];
  } else {
    const values = emptyMonthEnd();
    values.cash = { yen: 1_000_000, source: "合成明細", confirmed: true };
    const selfId = state.members[0]?.id;
    if (!selfId) throw new Error("fixture self is missing");
    state.monthEnds = changeMonthEnd([], selfId, {
      memberId: selfId,
      month: "2026-08",
      expectedActiveId: null,
      values,
      finalization: {
        id: "rev-1",
        reason: "",
        at: "2026-08-31T00:00:00.000Z",
      },
    });
  }
  const self = state.members[0];
  if (!self) throw new Error("fixture self is missing");
  self.displayName = "X";
  const canonicalForSize = () =>
    state.monthEnds === undefined ? { ...state, monthEnds: [] } : state;
  const baseBytes = utf8Bytes(JSON.stringify(canonicalForSize(), null, 2));
  const extraBytes = targetBytes - baseBytes;
  if (extraBytes < 0) {
    throw new Error(`targetBytes ${String(targetBytes)} is smaller than base`);
  }
  if (options.multibyte) {
    const kanaCount = Math.floor(extraBytes / 3);
    const remainder = extraBytes % 3;
    self.displayName = "X" + "あ".repeat(kanaCount) + "a".repeat(remainder);
  } else {
    self.displayName = "X" + "a".repeat(extraBytes);
  }
  const actual = utf8Bytes(JSON.stringify(canonicalForSize(), null, 2));
  if (actual !== targetBytes) {
    throw new Error(
      `expected ${String(targetBytes)} bytes, got ${String(actual)}`,
    );
  }
  return state;
}

describe("TASK-066 unified standard JSON byte limit", () => {
  for (const monthEndsMode of ["none", "empty", "present"] as const) {
    for (const multibyte of [false, true]) {
      const label = `monthEnds=${monthEndsMode}, ${multibyte ? "multibyte" : "ASCII"}`;

      it(`allows exact limit (${label}) across save, export, prepareImport, and commitImport`, () => {
        const storage = new MemoryStorage();
        const repository = new StorageRepository(storage);
        const exact = createStateWithExactStandardJsonBytes(MAX_IMPORT_BYTES, {
          monthEndsMode,
          multibyte,
        });
        const below = createStateWithExactStandardJsonBytes(
          MAX_IMPORT_BYTES - 1,
          { monthEndsMode, multibyte },
        );

        repository.save(below);
        expect(utf8Bytes(repository.export(below))).toBe(MAX_IMPORT_BYTES - 1);

        repository.save(exact);
        const exported = repository.export(exact);
        expect(utf8Bytes(exported)).toBe(MAX_IMPORT_BYTES);

        const targetStorage = new MemoryStorage();
        const targetRepo = new StorageRepository(targetStorage);
        const prepared = targetRepo.prepareImport(exported);
        const restored = targetRepo.commitImport(prepared);
        const expectedRestored =
          monthEndsMode === "none" ? { ...exact, monthEnds: [] } : exact;
        expect(restored).toEqual(expectedRestored);
        expect(targetRepo.load()).toEqual(expectedRestored);
      });

      it(`rejects over-limit (${label}) in save, export, and prepareImport without mutating storage`, () => {
        const storage = new MemoryStorage();
        const repository = new StorageRepository(storage);
        const initial = createFixtureState();
        repository.save(initial);
        const before = storage.getItem(STORAGE_KEY);

        const over = createStateWithExactStandardJsonBytes(
          MAX_IMPORT_BYTES + 1,
          { monthEndsMode, multibyte },
        );

        expect(() => repository.save(over)).toThrow("容量上限");
        expect(storage.getItem(STORAGE_KEY)).toBe(before);

        expect(() => repository.export(over)).toThrow("標準形式では");
        expect(storage.getItem(STORAGE_KEY)).toBe(before);

        // Even when compact JSON is under MAX_IMPORT_BYTES, formatted standard JSON exceeds it.
        const compactOver = JSON.stringify(over);
        expect(utf8Bytes(compactOver)).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
        expect(() => repository.prepareImport(compactOver)).toThrow(
          "標準形式では",
        );
        expect(storage.getItem(STORAGE_KEY)).toBe(before);
      });
    }
  }

  it("still loads existing oversized persisted state but refuses standard export", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const oversized = createStateWithExactStandardJsonBytes(
      MAX_IMPORT_BYTES + 1,
      { monthEndsMode: "empty" },
    );
    storage.setItem(STORAGE_KEY, JSON.stringify(oversized));

    expect(repository.load()).toEqual(oversized);
    expect(() => repository.export(oversized)).toThrow("標準形式では");
  });

  it("loads oversized legacy v1 state without writing over-limit current key or deleting legacy key", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const legacy = createLegacyFixtureState();
    const self = legacy.members[0];
    if (!self) throw new Error("legacy self is missing");
    self.displayName = "a".repeat(999_000);
    const rawLegacy = JSON.stringify(legacy);
    storage.setItem(LEGACY_STORAGE_KEY, rawLegacy);

    const loaded = repository.load();
    expect(loaded).not.toBeNull();
    expect(loaded?.schemaVersion).toBe(10);
    expect(loaded?.members[0]?.displayName).toBe(self.displayName);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(rawLegacy);
  });

  it("preserves allowMonthEndRestore=false restriction", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage, (value) => value, false);
    const withMonthEnd = createStateWithExactStandardJsonBytes(
      MAX_IMPORT_BYTES,
      { monthEndsMode: "present" },
    );
    const prepared = repository.prepareImport(JSON.stringify(withMonthEnd));
    expect(() => repository.commitImport(prepared)).toThrow(
      "この環境では月末実績を含む保存を復元できません。",
    );
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("StorageRepository structural JSON validation (#21)", () => {
  it("rejects deeply nested external JSON without stack overflow and leaves existing storage untouched", () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const current = createFixtureState();
    repository.save(current);
    const before = storage.getItem(STORAGE_KEY);

    const depth = MAX_IMPORT_NESTING_DEPTH + 10;
    const deeplyNested = `${'{"a":'.repeat(depth)}1${"}".repeat(depth)}`;
    expect(() => repository.prepareImport(deeplyNested)).toThrow(
      "invalid JSON structure: nesting depth exceeds limit",
    );
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("rejects deeply nested and circular structures returned by migrationHook without mutating storage", () => {
    const storage = new MemoryStorage();
    const current = createFixtureState();
    new StorageRepository(storage).save(current);
    const before = storage.getItem(STORAGE_KEY);

    const deepRepo = new StorageRepository(storage, (value) => {
      let nested: Record<string, unknown> = { leaf: true };
      for (let i = 0; i <= MAX_IMPORT_NESTING_DEPTH + 5; i += 1) {
        nested = { next: nested };
      }
      return { ...(value as Record<string, unknown>), extra: nested };
    });
    expect(() =>
      deepRepo.prepareImport(JSON.stringify(createFixtureState())),
    ).toThrow("invalid JSON structure: nesting depth exceeds limit");
    expect(storage.getItem(STORAGE_KEY)).toBe(before);

    const cyclicRepo = new StorageRepository(storage, (value) => {
      const record = { ...(value as Record<string, unknown>) };
      record.self = record;
      return record;
    });
    expect(() =>
      cyclicRepo.prepareImport(JSON.stringify(createFixtureState())),
    ).toThrow("invalid JSON structure: circular reference");
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("rejects dangerous keys returned by migrationHook while accepting valid shared non-cyclic references", () => {
    const storage = new MemoryStorage();
    const dangerousRepo = new StorageRepository(storage, (value) => {
      const record = { ...(value as Record<string, unknown>) };
      record.extra = JSON.parse('{"__proto__": {"polluted": true}}') as unknown;
      return record;
    });
    expect(() =>
      dangerousRepo.prepareImport(JSON.stringify(createFixtureState())),
    ).toThrow("unsafe import key: __proto__");

    const sharedMeta = {
      lastSuccessfulSaveAt: null,
      lastExportedAt: null,
      reminderIntervalDays: 30,
      reminderDismissedUntil: null,
    };
    const dagRepo = new StorageRepository(storage, (value) => ({
      ...(value as Record<string, unknown>),
      backup: sharedMeta,
      ignoredDuplicateRef: sharedMeta,
    }));
    const prepared = dagRepo.prepareImport(
      JSON.stringify(createFixtureState()),
    );
    expect(prepared.preview.schemaVersion).toBe(10);
  });

  it("enforces nesting depth on shared subtrees regardless of property order", () => {
    const storage = new MemoryStorage();
    const buildChain = (levels: number, leaf: object): object => {
      let current: object = leaf;
      for (let i = 0; i < levels; i += 1) {
        current = { next: current };
      }
      return current;
    };
    const sharedSubtree = buildChain(5, { leaf: 1 });
    const deepWrapper = buildChain(MAX_IMPORT_NESTING_DEPTH - 3, sharedSubtree);

    const shallowFirstRepo = new StorageRepository(storage, (value) => ({
      ...(value as Record<string, unknown>),
      shallow: sharedSubtree,
      deep: deepWrapper,
    }));
    const deepFirstRepo = new StorageRepository(storage, (value) => ({
      ...(value as Record<string, unknown>),
      deep: deepWrapper,
      shallow: sharedSubtree,
    }));

    const raw = JSON.stringify(createFixtureState());
    expect(() => shallowFirstRepo.prepareImport(raw)).toThrow(
      "invalid JSON structure: nesting depth exceeds limit",
    );
    expect(() => deepFirstRepo.prepareImport(raw)).toThrow(
      "invalid JSON structure: nesting depth exceeds limit",
    );
  });

  it("preserves depth-first dangerous key reporting order (descendant before later sibling)", () => {
    const repository = new StorageRepository(new MemoryStorage());
    const payload =
      '{"schemaVersion":10,"first":{"nested":{"prototype":1}},"constructor":2}';
    expect(() => repository.prepareImport(payload)).toThrow(
      "unsafe import key: prototype",
    );
  });
});

describe("TASK-078 取込確定前の既存保存の確認は副作用なし", () => {
  const REFUSED = "この環境では月末実績を含む保存を復元できません。";

  function withMonthEnd(state: AppState): AppState {
    return {
      ...state,
      monthEnds: [
        {
          memberId: "self",
          month: "2026-01",
          closingDate: "2026-01-31",
          draft: emptyMonthEnd(),
          revisions: [],
          activeId: null,
        },
      ],
    };
  }

  function withUnrepairedPlan(state: AppState): AppState {
    const plan = createCalculatedTakeHomePlan({
      id: "synthetic-078",
      memberId: "self",
      targetYear: 2026,
      birthDate: "1990-01-01",
      residencePrefecture: "JP-13",
    });
    Object.assign(plan.socialInsurance, {
      mode: "manual",
      standardRemunerationMode: "exact-standard-remuneration",
    });
    return { ...state, links: [], takeHomePlans: [{ ...plan, active: false }] };
  }

  // Legacy schemas cannot carry month ends, so a legacy key can only hold them
  // as current-schema bytes. Reading is by the stored schemaVersion.
  const legacyBytes = (state: AppState) =>
    JSON.stringify({ ...state, schemaVersion: 9 });

  function observed(key: string, bytes: string) {
    const storage = new MemoryStorage();
    storage.values.set(key, bytes);
    const writes: string[] = [];
    const repository = new StorageRepository(
      {
        getItem: (name) => storage.getItem(name),
        setItem: (name, value) => {
          writes.push(`set ${name}`);
          storage.setItem(name, value);
        },
        removeItem: (name) => {
          writes.push(`remove ${name}`);
          storage.removeItem(name);
        },
      },
      undefined,
      false,
    );
    const incoming = repository.prepareImport(
      JSON.stringify(createFixtureState()),
    );
    return { repository, values: storage.values, writes, incoming };
  }

  it.each([STORAGE_KEY, SCHEMA_VERSION_9_STORAGE_KEY])(
    "rejects over month ends in %s without writing",
    (key) => {
      const bytes = JSON.stringify(withMonthEnd(createFixtureState()));
      const { repository, values, writes, incoming } = observed(key, bytes);
      expect(() => repository.commitImport(incoming)).toThrow(REFUSED);
      expect(writes).toEqual([]);
      expect([...values]).toEqual([[key, bytes]]);
    },
  );

  it.each([STORAGE_KEY, SCHEMA_VERSION_9_STORAGE_KEY])(
    "performs only the committing write when %s has no month ends",
    (key) => {
      const state = createFixtureState();
      const bytes =
        key === STORAGE_KEY ? JSON.stringify(state) : legacyBytes(state);
      const { repository, values, writes, incoming } = observed(key, bytes);
      repository.commitImport(incoming);
      expect(writes).toEqual([`set ${STORAGE_KEY}`]);
      expect(values.get(STORAGE_KEY)).toBe(incoming.serialized);
      if (key !== STORAGE_KEY) expect(values.get(key)).toBe(bytes);
    },
  );

  it("keeps the legacy repair observation across a rejected import", () => {
    const state = withUnrepairedPlan(withMonthEnd(createFixtureState()));
    const bytes = JSON.stringify(state);
    const { repository, values, writes, incoming } = observed(
      SCHEMA_VERSION_9_STORAGE_KEY,
      bytes,
    );
    const loaded = repository.load();
    expect(repository.requiresLegacyTakeHomeRepair()).toBe(true);
    expect(() => repository.commitImport(incoming)).toThrow(REFUSED);
    expect(repository.requiresLegacyTakeHomeRepair()).toBe(true);
    expect(() => repository.save(loaded as AppState)).toThrow(
      LEGACY_TAKE_HOME_REPAIR_REQUIRED,
    );
    expect(writes).toEqual([]);
    expect([...values]).toEqual([[SCHEMA_VERSION_9_STORAGE_KEY, bytes]]);
  });

  // Only a committed earlier write tells a kept pending state from a lost one:
  // after an abort the original observation is correct either way.
  it.each(["commits", "aborts"])(
    "keeps a pending repair write across a rejected import when it %s",
    (outcome) => {
      let durable = JSON.stringify(
        withUnrepairedPlan(withMonthEnd(createFixtureState())),
      );
      let staging: string | undefined;
      const repository = new StorageRepository(
        {
          getItem: (key) => (key === STORAGE_KEY ? (staging ?? durable) : null),
          setItem: (_key, value) => {
            staging = value;
          },
          removeItem: () => {
            throw new Error("unexpected removal");
          },
        },
        undefined,
        false,
      );
      const loaded = repository.load() as AppState;
      repository.save({ ...loaded, activeRoute: "budget" });
      const before = { durable, staging };
      const incoming = repository.prepareImport(
        JSON.stringify(createFixtureState()),
      );
      expect(() => repository.commitImport(incoming)).toThrow(REFUSED);
      expect({ durable, staging }).toEqual(before);
      if (outcome === "commits") durable = staging as unknown as string;
      staging = undefined;
      repository.save({ ...loaded, activeRoute: "settings" });
      expect(
        (JSON.parse(staging as unknown as string) as AppState).activeRoute,
      ).toBe("settings");
    },
  );
});

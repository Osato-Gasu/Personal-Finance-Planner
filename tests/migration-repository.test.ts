import { describe, expect, it, vi } from "vitest";
import { Store } from "../src/app/store";
import { tryCalculateBudgetSummary } from "../src/domain/budget";
import { migrateToCurrentState } from "../src/domain/migration";
import { emptyMonthEnd } from "../src/domain/month-end";
import {
  LEGACY_STORAGE_KEY,
  MAX_IMPORT_BYTES,
  SCHEMA_VERSION_9_STORAGE_KEY,
  STORAGE_KEY,
  StorageRepository,
  type StorageLike,
} from "../src/data/storage-repository";
import {
  validateAppState,
  reduceState,
  type AppState,
  type LegacyAppState,
} from "../src/domain/state";
import { createFixtureState, createLegacyFixtureState } from "./fixtures/state";

function required<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

class ByteStorage implements StorageLike {
  readonly values = new Map<string, string>();
  fail: "none" | "before" | "after" = "none";

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.fail === "before") throw new Error("write failed");
    this.values.set(key, value);
    if (this.fail === "after") throw new Error("write failed");
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function withoutPartnerAndTargets(): LegacyAppState {
  const legacy = createLegacyFixtureState();
  legacy.members = legacy.members.filter((member) => member.role === "self");
  legacy.takeHomeInputs = legacy.takeHomeInputs.filter(
    (input) => input.memberId === "self",
  );
  legacy.incomeTargets = [];
  legacy.links = [];
  legacy.livingExpenses = [];
  return legacy;
}

describe("schema version 1 to 2 migration", () => {
  it("preserves legacy entities and migrates living expenses traceably", () => {
    const legacy = createLegacyFixtureState();
    const migrated = migrateToCurrentState(legacy);
    expect(migrated.schemaVersion).toBe(10);
    expect(migrated.members).toEqual(legacy.members);
    expect(migrated.takeHomePlans).toEqual(
      legacy.takeHomeInputs.map((input) => ({
        id: input.id,
        memberId: input.memberId,
        targetYear: null,
        mode: "legacy-manual",
        manualAverageMonthlyTakeHomeYen: input.fixtureMonthlyTakeHomeYen,
        active: true,
      })),
    );
    expect(migrated.incomeTargets).toEqual(legacy.incomeTargets);
    expect(migrated.links).toEqual(legacy.links);
    expect(migrated.contributionSources).toEqual(legacy.contributionSources);
    expect(migrated.budget.categories).toHaveLength(1);
    expect(migrated.budget.items).toMatchObject([
      {
        id: "legacy-living-self",
        amountYen: 12_345,
        cycleValue: 1,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
        scope: "self",
        memo: "v1:legacy-living-self",
        active: true,
      },
    ]);
  });

  it("does not invent categories or items for an empty legacy budget", () => {
    const migrated = migrateToCurrentState(withoutPartnerAndTargets());
    expect(migrated.budget.categories).toEqual([]);
    expect(migrated.budget.items).toEqual([]);
  });

  it("preserves a valid zero-yen legacy expense without inventing value", () => {
    const legacy = createLegacyFixtureState();
    required(legacy.livingExpenses[0], "legacy expense").amountYen = 0;
    const migrated = migrateToCurrentState(legacy);
    expect(
      required(migrated.budget.items[0], "migrated expense").amountYen,
    ).toBe(0);
  });

  it.each([
    ["surrounding whitespace", " 本人 "],
    ["more than 50 characters", "長".repeat(51)],
    ["CR", "本人\r旧版"],
    ["LF", "本人\n旧版"],
    ["CRLF", "本人\r\n旧版"],
  ])(
    "preserves a baseline-valid legacy display name with %s",
    (_label, displayName) => {
      const legacy = createLegacyFixtureState();
      required(
        legacy.members.find((member) => member.role === "self"),
        "legacy self",
      ).displayName = displayName;
      const legacyBefore = JSON.stringify(legacy);
      const migrated = migrateToCurrentState(legacy);
      expect(
        required(
          migrated.members.find((member) => member.role === "self"),
          "migrated self",
        ).displayName,
      ).toBe(displayName);
      expect(JSON.stringify(legacy)).toBe(legacyBefore);
      validateAppState(migrated);
    },
  );

  it.each(["\r", "\n", "\r\n"])(
    "preserves a legacy newline through unrelated household save: %j",
    (newline) => {
      const legacy = createLegacyFixtureState();
      const self = required(
        legacy.members.find((member) => member.role === "self"),
        "legacy self",
      );
      self.displayName = `本人${newline}旧版`;
      const migrated = migrateToCurrentState(legacy);
      const currentSelf = required(
        migrated.members.find((member) => member.role === "self"),
        "current self",
      );
      const partner = required(
        migrated.members.find((member) => member.role === "partner"),
        "partner",
      );
      const updated = reduceState(migrated, {
        type: "update-household",
        selfName: currentSelf.displayName,
        partnerName: partner.displayName,
        partnerActive: partner.active,
        burdenRatioUpdate: { kind: "unchanged" },
      });
      expect(
        required(
          updated.members.find((member) => member.role === "self"),
          "updated self",
        ).displayName,
      ).toBe(self.displayName);
    },
  );

  it("rejects an empty legacy display name without changing v1 or v2 bytes", () => {
    const storage = new ByteStorage();
    const legacy = createLegacyFixtureState();
    required(legacy.members[0], "legacy member").displayName = "";
    const legacyBytes = JSON.stringify(legacy);
    const currentBytes = storage.getItem(STORAGE_KEY);
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    expect(() => new StorageRepository(storage).load()).toThrow(
      "displayName must be a non-empty string",
    );
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
    expect(storage.getItem(STORAGE_KEY)).toBe(currentBytes);
  });

  it("adds one inactive partner and missing manual income targets", () => {
    const migrated = migrateToCurrentState(withoutPartnerAndTargets());
    const partner = migrated.members.find(
      (member) => member.role === "partner",
    );
    expect(partner).toMatchObject({ active: false, displayName: "相手" });
    expect(migrated.incomeTargets).toHaveLength(2);
    expect(
      migrated.members.every((member) =>
        migrated.incomeTargets.some((target) => target.memberId === member.id),
      ),
    ).toBe(true);
  });

  it("is idempotent for schema version 2", () => {
    const once = migrateToCurrentState(createLegacyFixtureState());
    const twice = migrateToCurrentState(once);
    expect(twice).toEqual(once);
  });

  it("rejects a missing active link source during migration", () => {
    const legacy = createLegacyFixtureState();
    required(legacy.links[0], "legacy link").sourceId = "missing";
    expect(() => migrateToCurrentState(legacy)).toThrow(
      "active link source is missing",
    );
  });

  it("rejects active link member mismatch during migration", () => {
    const legacy = createLegacyFixtureState();
    required(legacy.links[0], "legacy link").sourceId = "take-home-partner";
    expect(() => migrateToCurrentState(legacy)).toThrow("members must match");
  });
});

describe("versioned repository migration and active link integrity", () => {
  it("loads v1 only when v2 is absent, preserves v1 bytes, and writes validated v2", () => {
    const storage = new ByteStorage();
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    const loaded = new StorageRepository(storage).load();
    expect(loaded?.schemaVersion).toBe(10);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
    expect(
      migrateToCurrentState(
        JSON.parse(required(storage.getItem(STORAGE_KEY), "v2 bytes")),
      ).schemaVersion,
    ).toBe(10);
  });

  it("does not fall back to valid v1 when v2 is corrupt", () => {
    const storage = new ByteStorage();
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    storage.values.set(STORAGE_KEY, "{broken");
    expect(() => new StorageRepository(storage).load()).toThrow("invalid JSON");
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
    expect(storage.getItem(STORAGE_KEY)).toBe("{broken");
  });

  it.each(["before", "after"] as const)(
    "returns validated state and reports unsaved failure when migration save fails %s mutation",
    (fail) => {
      const storage = new ByteStorage();
      const legacyBytes = JSON.stringify(createLegacyFixtureState());
      storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
      storage.fail = fail;
      const repository = new StorageRepository(storage);

      const result = repository.loadWithStatus();
      if (result.status !== "migrated-unsaved" || !result.saveFailure) {
        throw new Error(
          `expected migrated-unsaved with saveFailure, got ${result.status}`,
        );
      }
      expect(result.persisted).toBe(false);
      expect(result.sourceKey).toBe(LEGACY_STORAGE_KEY);
      expect(result.state.schemaVersion).toBe(10);
      expect(result.saveFailure.reason).toBe("write-failed");
      expect(result.saveFailure.currentKeyState).toBe(
        fail === "before" ? "unchanged" : "unknown",
      );
      expect(result.saveFailure.error).toBeInstanceOf(Error);
      expect((result.saveFailure.error as Error).message).toBe("write failed");

      expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
      expect(storage.getItem(STORAGE_KEY)).toBe(
        fail === "before" ? null : JSON.stringify(result.state),
      );
      expect(repository.load()).toEqual(result.state);
    },
  );

  it("distinguishes save gate rejection from write failure without bypassing save limits", () => {
    const storage = new ByteStorage();
    const base = createFixtureState();
    const oversizedDraft = emptyMonthEnd();
    oversizedDraft.takeHome = {
      yen: 300_000,
      source: "x".repeat(MAX_IMPORT_BYTES + 100),
      confirmed: true,
    };
    const oversizedCurrent: AppState = {
      ...base,
      monthEnds: [
        {
          memberId: "self",
          month: "2026-01",
          closingDate: "2026-01-31",
          draft: oversizedDraft,
          revisions: [],
          activeId: null,
        },
      ],
    };
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    storage.values.set(SCHEMA_VERSION_9_STORAGE_KEY, legacyBytes);
    const setItemSpy = vi.spyOn(storage, "setItem");

    const repository = new StorageRepository(storage, () => oversizedCurrent);
    const result = repository.loadWithStatus();
    if (result.status !== "migrated-unsaved" || !result.saveFailure) {
      throw new Error(
        `expected migrated-unsaved with saveFailure, got ${result.status}`,
      );
    }
    expect(result.persisted).toBe(false);
    expect(result.sourceKey).toBe(SCHEMA_VERSION_9_STORAGE_KEY);
    expect(result.state.schemaVersion).toBe(10);
    expect(result.saveFailure.reason).toBe("rejected");
    expect(result.saveFailure.currentKeyState).toBe("unchanged");
    expect(result.saveFailure.error).toBeInstanceOf(Error);
    expect((result.saveFailure.error as Error).message).toContain("容量上限");
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(storage.getItem(SCHEMA_VERSION_9_STORAGE_KEY)).toBe(legacyBytes);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("preserves identical current bytes committed by another writer during a failed migration", () => {
    const storage = new ByteStorage();
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    const writeError = new Error("write failed during concurrent migration");
    const concurrentWriter = new StorageRepository(storage);
    const setItem = vi.fn<StorageLike["setItem"]>(() => {
      concurrentWriter.loadWithStatus();
      throw writeError;
    });
    const removeItem = vi.spyOn(storage, "removeItem");

    const result = new StorageRepository({
      getItem: (key) => storage.getItem(key),
      setItem,
      removeItem: (key) => storage.removeItem(key),
    }).loadWithStatus();
    if (result.status !== "migrated-unsaved" || !result.saveFailure) {
      throw new Error(
        `expected migrated-unsaved with saveFailure, got ${result.status}`,
      );
    }
    expect(result.persisted).toBe(false);
    expect(result.state.schemaVersion).toBe(10);
    expect(result.saveFailure).toEqual({
      reason: "write-failed",
      error: writeError,
      currentKeyState: "unknown",
    });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(removeItem).not.toHaveBeenCalled();
    expect(storage.getItem(STORAGE_KEY)).toBe(setItem.mock.calls[0]?.[1]);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
  });

  it("marks currentKeyState as unknown when post-failure verification read throws", () => {
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    let currentGets = 0;
    const unreadableAfterFail: StorageLike = {
      getItem: (key) => {
        if (key === STORAGE_KEY) {
          currentGets += 1;
          if (currentGets >= 3) throw new Error("storage unreadable");
          return null;
        }
        return key === LEGACY_STORAGE_KEY ? legacyBytes : null;
      },
      setItem: () => {
        throw new Error("write failed");
      },
      removeItem: () => {},
    };

    const result = new StorageRepository(unreadableAfterFail).loadWithStatus();
    if (result.status !== "migrated-unsaved" || !result.saveFailure) {
      throw new Error(
        `expected migrated-unsaved with saveFailure, got ${result.status}`,
      );
    }
    expect(result.persisted).toBe(false);
    expect(result.saveFailure.reason).toBe("write-failed");
    expect(result.saveFailure.currentKeyState).toBe("unknown");
  });

  it("does not overwrite a concurrent current key that appears before migration save", () => {
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    const concurrentState = createFixtureState();
    concurrentState.activeRoute = "settings";
    const concurrentBytes = JSON.stringify(concurrentState);
    const values = new Map<string, string>([[LEGACY_STORAGE_KEY, legacyBytes]]);
    let currentGets = 0;
    let setCalls = 0;
    let removeCalls = 0;
    const racingStorage: StorageLike = {
      getItem: (key) => {
        if (key === STORAGE_KEY) {
          currentGets += 1;
          if (currentGets === 1) return null;
          values.set(STORAGE_KEY, concurrentBytes);
          return values.get(STORAGE_KEY) ?? null;
        }
        return values.get(key) ?? null;
      },
      setItem: (key, value) => {
        setCalls += 1;
        values.set(key, value);
      },
      removeItem: (key) => {
        removeCalls += 1;
        values.delete(key);
      },
    };

    const result = new StorageRepository(racingStorage).loadWithStatus();
    if (result.status !== "migrated-unsaved" || !result.saveFailure) {
      throw new Error(
        `expected migrated-unsaved with saveFailure, got ${result.status}`,
      );
    }
    expect(result.persisted).toBe(false);
    expect(result.state.schemaVersion).toBe(10);
    expect(result.saveFailure.reason).toBe("rejected");
    expect(result.saveFailure.currentKeyState).toBe("unknown");
    expect(setCalls).toBe(0);
    expect(removeCalls).toBe(0);
    expect(values.get(STORAGE_KEY)).toBe(concurrentBytes);
    expect(values.get(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
  });

  it("preserves a concurrent writer's current key and reports unknown when migration write fails", () => {
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    const concurrentState = createFixtureState();
    concurrentState.activeRoute = "budget";
    const concurrentBytes = JSON.stringify(concurrentState);
    const values = new Map<string, string>([[LEGACY_STORAGE_KEY, legacyBytes]]);
    let removeCalls = 0;
    const racingWriteFailStorage: StorageLike = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key) => {
        values.set(key, concurrentBytes);
        throw new Error("write failed during concurrent update");
      },
      removeItem: (key) => {
        removeCalls += 1;
        values.delete(key);
      },
    };

    const result = new StorageRepository(
      racingWriteFailStorage,
    ).loadWithStatus();
    if (result.status !== "migrated-unsaved" || !result.saveFailure) {
      throw new Error(
        `expected migrated-unsaved with saveFailure, got ${result.status}`,
      );
    }
    expect(result.persisted).toBe(false);
    expect(result.state.schemaVersion).toBe(10);
    expect(result.saveFailure.reason).toBe("write-failed");
    expect(result.saveFailure.currentKeyState).toBe("unknown");
    expect(removeCalls).toBe(0);
    expect(values.get(STORAGE_KEY)).toBe(concurrentBytes);
    expect(values.get(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
  });

  it("reports migrated status with persisted true on successful legacy migration", () => {
    const storage = new ByteStorage();
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    const result = new StorageRepository(storage).loadWithStatus();
    if (result.status !== "migrated") {
      throw new Error(`expected migrated, got ${result.status}`);
    }
    expect(result.persisted).toBe(true);
    expect(result.sourceKey).toBe(LEGACY_STORAGE_KEY);
    expect(result.state.schemaVersion).toBe(10);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
  });

  it("previews v1 import as v2 without changing persisted bytes", () => {
    const storage = new ByteStorage();
    const current = createFixtureState();
    storage.values.set(STORAGE_KEY, JSON.stringify(current));
    const v2Before = storage.getItem(STORAGE_KEY);
    const legacyBytes = JSON.stringify(createLegacyFixtureState());
    const prepared = new StorageRepository(storage).prepareImport(legacyBytes);
    expect(prepared.preview.schemaVersion).toBe(10);
    expect(storage.getItem(STORAGE_KEY)).toBe(v2Before);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it("imports valid v2", () => {
    const repository = new StorageRepository(new ByteStorage());
    expect(
      repository.prepareImport(JSON.stringify(createFixtureState())).preview,
    ).toEqual(createFixtureState());
  });

  it.each(["state", "load", "import"])(
    "rejects a missing active link source during %s",
    (operation) => {
      const invalid = createFixtureState();
      required(invalid.links[0], "active link").sourceId = "missing";
      const bytes = JSON.stringify(invalid);
      if (operation === "state") {
        expect(() => validateAppState(invalid)).toThrow(
          "active link source is missing",
        );
        return;
      }
      const storage = new ByteStorage();
      const currentBytes = JSON.stringify(createFixtureState());
      storage.values.set(
        STORAGE_KEY,
        operation === "load" ? bytes : currentBytes,
      );
      const repository = new StorageRepository(storage);
      if (operation === "load")
        expect(() => repository.load()).toThrow(
          "active link source is missing",
        );
      else
        expect(() => repository.prepareImport(bytes)).toThrow(
          "active link source is missing",
        );
      expect(storage.getItem(STORAGE_KEY)).toBe(
        operation === "load" ? bytes : currentBytes,
      );
    },
  );

  it("allows an inactive link to retain a missing historical source", () => {
    const state = createFixtureState();
    const link = required(state.links[0], "active link");
    link.active = false;
    link.sourceId = "missing";
    validateAppState(state);
    const storage = new ByteStorage();
    const repository = new StorageRepository(storage);
    repository.save(state);
    expect(repository.load()?.links[0]).toMatchObject({
      active: false,
      sourceId: "missing",
    });
  });

  it("accepts a valid active link and recalculates from its source", () => {
    const storage = new ByteStorage();
    const state = createFixtureState();
    new StorageRepository(storage).save(state);
    const loaded = required(
      new StorageRepository(storage).load(),
      "loaded state",
    );
    expect(loaded.links[0]).toMatchObject({
      sourceId: "take-home-self",
      targetId: "budget-income-self",
      active: true,
    });
  });

  it("preserves current v1 and v2 bytes when invalid import is rejected", () => {
    const storage = new ByteStorage();
    const v1 = JSON.stringify(createLegacyFixtureState());
    const v2 = JSON.stringify(createFixtureState());
    storage.values.set(LEGACY_STORAGE_KEY, v1);
    storage.values.set(STORAGE_KEY, v2);
    const invalid: AppState = createFixtureState();
    required(invalid.links[0], "active link").sourceId = "missing";
    expect(() =>
      new StorageRepository(storage).prepareImport(JSON.stringify(invalid)),
    ).toThrow("active link source is missing");
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(v1);
    expect(storage.getItem(STORAGE_KEY)).toBe(v2);
  });

  it("preserves legacy names byte-exactly through unrelated household saves and reload", () => {
    const storage = new ByteStorage();
    const legacy = createLegacyFixtureState();
    legacy.links = [];
    required(
      legacy.members.find((member) => member.role === "self"),
      "legacy self",
    ).displayName = " 本人 ";
    required(
      legacy.members.find((member) => member.role === "partner"),
      "legacy partner",
    ).displayName = "長".repeat(51);
    const legacyBytes = JSON.stringify(legacy);
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    const repository = new StorageRepository(storage);
    const migrated = required(repository.load(), "migrated state");
    const writer = { save: vi.fn((state: AppState) => repository.save(state)) };
    const store = new Store(migrated, writer);

    store.dispatch({
      type: "update-household",
      selfName: " 本人 ",
      partnerName: "長".repeat(51),
      partnerActive: true,
      selfManualYen: 345_678,
      partnerManualYen: 234_567,
      burdenRatioUpdate: { kind: "confirm", value: 5000 },
    });
    store.dispatch({
      type: "update-household",
      selfName: " 本人 ",
      partnerName: "長".repeat(51),
      partnerActive: true,
      burdenRatioUpdate: { kind: "confirm", value: 6400 },
    });
    store.dispatch({
      type: "update-household",
      selfName: " 本人 ",
      partnerName: "長".repeat(51),
      partnerActive: false,
      burdenRatioUpdate: { kind: "confirm", value: 6400 },
    });

    const persistedBytes = required(storage.getItem(STORAGE_KEY), "v2 bytes");
    const persisted = JSON.parse(persistedBytes) as AppState;
    expect(persisted.members.map((member) => member.displayName)).toEqual([
      " 本人 ",
      "長".repeat(51),
    ]);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
    const reloaded = required(repository.load(), "reloaded state");
    expect(reloaded.members.map((member) => member.displayName)).toEqual([
      " 本人 ",
      "長".repeat(51),
    ]);
    expect(reloaded.budget.burdenRatioBps).toBe(6400);
    expect(
      reloaded.members.find((member) => member.role === "partner")?.active,
    ).toBe(false);
    expect(writer.save).toHaveBeenCalledTimes(3);
  });

  it("accepts an intentional valid legacy-name change", () => {
    const migrated = migrateToCurrentState(createLegacyFixtureState());
    required(
      migrated.members.find((member) => member.role === "self"),
      "self",
    ).displayName = " 本人 ";
    const store = new Store(migrated);
    store.dispatch({
      type: "update-household",
      selfName: "本人更新",
      partnerName: "相手",
      partnerActive: true,
      burdenRatioUpdate: { kind: "confirm", value: 5000 },
    });
    expect(
      store.getState().members.find((member) => member.role === "self")
        ?.displayName,
    ).toBe("本人更新");
  });

  it.each([
    ["CR", "本人\r旧版"],
    ["LF", "本人\n旧版"],
    ["CRLF", "本人\r\n旧版"],
    ["surrounding whitespace", " 本人 "],
    ["more than 50 characters", "長".repeat(51)],
  ])(
    "persists an explicit %s legacy-name edit exactly",
    (_label, legacyName) => {
      const migrated = migrateToCurrentState(createLegacyFixtureState());
      const self = required(
        migrated.members.find((member) => member.role === "self"),
        "self",
      );
      self.displayName = legacyName;
      const submitted = `${legacyName}更新`;
      const store = new Store(migrated);
      store.dispatch({
        type: "update-household",
        selfName: submitted,
        partnerName: "相手",
        partnerActive: true,
        burdenRatioUpdate: { kind: "confirm", value: 5000 },
      });
      expect(
        store.getState().members.find((member) => member.role === "self")
          ?.displayName,
      ).toBe(submitted);
    },
  );

  it("rejects an invalid intentional legacy-name change without effects", () => {
    const storage = new ByteStorage();
    const migrated = migrateToCurrentState(createLegacyFixtureState());
    required(
      migrated.members.find((member) => member.role === "self"),
      "self",
    ).displayName = " 本人 ";
    const repository = new StorageRepository(storage);
    repository.save(migrated);
    const beforeBytes = required(storage.getItem(STORAGE_KEY), "before bytes");
    const writer = { save: vi.fn((state: AppState) => repository.save(state)) };
    const listener = vi.fn();
    const store = new Store(migrated, writer);
    store.subscribe(listener);
    const beforeState = JSON.stringify(store.getState());
    expect(() =>
      store.dispatch({
        type: "update-household",
        selfName: " ",
        partnerName: "相手",
        partnerActive: true,
        selfManualYen: 999_999,
        burdenRatioUpdate: { kind: "confirm", value: 7000 },
      }),
    ).toThrow("self name");
    expect(JSON.stringify(store.getState())).toBe(beforeState);
    expect(storage.getItem(STORAGE_KEY)).toBe(beforeBytes);
    expect(writer.save).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it("loads and previews structurally valid overflow data without changing existing bytes", () => {
    const overflow = createFixtureState();
    overflow.links = [];
    overflow.budget.items = [
      {
        ...required(overflow.budget.items[0], "fixture item"),
        amountYen: Number.MAX_SAFE_INTEGER,
      },
      {
        ...required(overflow.budget.items[0], "fixture item"),
        id: "overflow-second",
        amountYen: 1,
      },
    ];
    const overflowBytes = JSON.stringify(overflow);
    const loadStorage = new ByteStorage();
    loadStorage.values.set(STORAGE_KEY, overflowBytes);
    const loaded = required(
      new StorageRepository(loadStorage).load(),
      "overflow state",
    );
    expect(tryCalculateBudgetSummary(loaded).status).toBe("out-of-range");
    expect(loadStorage.getItem(STORAGE_KEY)).toBe(overflowBytes);

    const importStorage = new ByteStorage();
    const currentBytes = JSON.stringify(createFixtureState());
    importStorage.values.set(STORAGE_KEY, currentBytes);
    const prepared = new StorageRepository(importStorage).prepareImport(
      overflowBytes,
    );
    expect(tryCalculateBudgetSummary(prepared.preview).status).toBe(
      "out-of-range",
    );
    expect(importStorage.getItem(STORAGE_KEY)).toBe(currentBytes);
  });

  it("preserves baseline-valid v1 bytes when migrated totals exceed the calculation range", () => {
    const legacy = createLegacyFixtureState();
    required(legacy.livingExpenses[0], "legacy expense").amountYen =
      Number.MAX_SAFE_INTEGER;
    legacy.livingExpenses.push({
      id: "legacy-overflow-second",
      memberId: "self",
      kind: "living-expense",
      amountYen: 1,
    });
    const legacyBytes = JSON.stringify(legacy);
    const storage = new ByteStorage();
    storage.values.set(LEGACY_STORAGE_KEY, legacyBytes);
    const loaded = required(
      new StorageRepository(storage).load(),
      "migrated overflow state",
    );
    expect(tryCalculateBudgetSummary(loaded).status).toBe("out-of-range");
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(legacyBytes);
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
  });

  it("keeps input immutability and reference independence across v1 migration without redundant clones", () => {
    const legacy = createLegacyFixtureState();
    const snapshot = structuredClone(legacy);
    const migrated = migrateToCurrentState(legacy);

    expect(legacy).toEqual(snapshot);

    const firstMember = required(migrated.members[0], "migrated member");
    firstMember.displayName = "変更後";
    expect(legacy).toEqual(snapshot);

    const reMigrated = migrateToCurrentState(legacy);
    expect(
      required(reMigrated.members[0], "re-migrated member").displayName,
    ).toBe(required(snapshot.members[0], "snapshot member").displayName);
  });
});

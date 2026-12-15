import { describe, expect, it, vi } from "vitest";
import { Store } from "../src/app/store";
import { selectBackupReminder } from "../src/domain/backup";
import { migrateToCurrentState } from "../src/domain/migration";
import { reduceState } from "../src/domain/state";
import {
  MAX_IMPORT_BYTES,
  StorageRepository,
  type StorageLike,
} from "../src/data/storage-repository";
import { saveBackup } from "../src/modules/settings/settings-view";
import { createFixtureState } from "./fixtures/state";

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe("schema v6 backup metadata", () => {
  it("migrates schema v5 without changing existing domain bytes", () => {
    const current = createFixtureState();
    const oldState = structuredClone(current) as Partial<typeof current>;
    Reflect.deleteProperty(oldState, "backup");
    Reflect.deleteProperty(oldState, "lifePlan");
    Reflect.deleteProperty(oldState, "payrollPlans");
    Reflect.deleteProperty(oldState, "takeHomeCompensationBindings");
    Reflect.deleteProperty(oldState, "budgetIncomePolicies");
    Reflect.deleteProperty(oldState, "monthEnds");
    const v5 = { ...oldState, schemaVersion: 5 };
    const before = JSON.stringify(v5);
    const migrated = migrateToCurrentState(v5);
    expect(JSON.stringify(v5)).toBe(before);
    const {
      backup,
      lifePlan,
      payrollPlans,
      takeHomeCompensationBindings,
      budgetIncomePolicies,
      monthEnds,
      ...domain
    } = migrated;
    expect(domain).toEqual({ ...v5, schemaVersion: 10 });
    expect(monthEnds).toEqual([]);
    expect(payrollPlans).toEqual([]);
    expect(takeHomeCompensationBindings).toEqual([]);
    expect(budgetIncomePolicies).toEqual([]);
    expect(lifePlan).toEqual({
      baseReferenceDate: null,
      projectionStartYear: null,
      startingLiquidAssetsYen: 0,
      projectionYears: 30,
      events: [],
    });
    expect(backup).toEqual({
      lastSuccessfulSaveAt: null,
      lastExportedAt: null,
      reminderIntervalDays: 30,
      reminderDismissedUntil: null,
    });
  });

  it.each(["2026-02-29", "2026-04-31", "0000-01-01", "invalid"])(
    "rejects an invalid reminder reference date %s",
    (date) => {
      expect(() =>
        selectBackupReminder(createFixtureState().backup, date),
      ).toThrow("referenceDate is invalid");
    },
  );

  it("accepts leap day and keeps the dismissal boundary on that day", () => {
    const { backup } = createFixtureState();
    backup.reminderDismissedUntil = "2024-02-29T00:00:00.000Z";
    expect(selectBackupReminder(backup, "2024-02-28").due).toBe(false);
    expect(selectBackupReminder(backup, "2024-02-29").due).toBe(true);
  });

  it("distinguishes never exported, due, current, and dismissed reminders", () => {
    const state = createFixtureState();
    expect(selectBackupReminder(state.backup, "2026-08-13").due).toBe(true);
    state.backup.lastExportedAt = "2026-08-01T00:00:00.000Z";
    expect(selectBackupReminder(state.backup, "2026-08-13").due).toBe(false);
    expect(selectBackupReminder(state.backup, "2026-09-01").due).toBe(true);
    state.backup.reminderDismissedUntil = "2026-09-02T00:00:00.000Z";
    expect(selectBackupReminder(state.backup, "2026-09-01").due).toBe(false);
  });

  it("records export only through the explicit success action", () => {
    const state = createFixtureState();
    expect(state.backup.lastExportedAt).toBeNull();
    const next = reduceState(state, {
      type: "record-export-success",
      at: "2026-08-13T00:00:00.000Z",
    });
    expect(next.backup.lastExportedAt).toBe("2026-08-13T00:00:00.000Z");
    expect(state.backup.lastExportedAt).toBeNull();
  });

  it("updates export metadata only after the download handoff succeeds", async () => {
    const repository = new StorageRepository(new MemoryStorage());
    const store = new Store(
      createFixtureState(),
      repository,
      () => "2026-08-13T00:00:00.000Z",
    );
    await expect(
      saveBackup(
        repository,
        store,
        () => {
          throw new Error("download failed");
        },
        () => "2026-08-13T00:00:00.000Z",
      ),
    ).rejects.toThrow("download failed");
    expect(store.getState().backup.lastExportedAt).toBeNull();
    const download = vi.fn();
    await saveBackup(
      repository,
      store,
      download,
      () => "2026-08-13T00:00:00.000Z",
    );
    expect(store.getState().backup.lastExportedAt).toBe(
      "2026-08-13T00:00:00.000Z",
    );
    expect(download).toHaveBeenCalledOnce();
  });

  it("refuses oversized standard backup export without downloading or recording export history", async () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const state = createFixtureState();
    const self = state.members[0];
    if (!self) throw new Error("fixture self is missing");
    self.displayName = "あ".repeat(340_000);
    const store = new Store(
      state,
      repository,
      () => "2026-08-13T00:00:00.000Z",
    );
    const download = vi.fn();
    await expect(
      saveBackup(repository, store, download, () => "2026-08-13T00:00:00.000Z"),
    ).rejects.toThrow("標準形式では");
    expect(download).not.toHaveBeenCalled();
    expect(store.getState().backup.lastExportedAt).toBeNull();
  });

  it("succeeds download at exact 1,000,000-byte boundary and skips history save when timestamp would exceed limit", async () => {
    const storage = new MemoryStorage();
    const repository = new StorageRepository(storage);
    const state = createFixtureState();
    const self = state.members[0];
    if (!self) throw new Error("fixture self is missing");
    self.displayName = "X";
    const baseBytes = new TextEncoder().encode(
      JSON.stringify(state, null, 2),
    ).byteLength;
    self.displayName = "X" + "a".repeat(MAX_IMPORT_BYTES - baseBytes);
    expect(
      new TextEncoder().encode(JSON.stringify(state, null, 2)).byteLength,
    ).toBe(MAX_IMPORT_BYTES);
    repository.save(state);

    const store = new Store(
      state,
      repository,
      () => "2026-08-13T00:00:00.000Z",
    );
    const download = vi.fn();
    const result = await saveBackup(
      repository,
      store,
      download,
      () => "2026-08-13T00:00:00.000Z",
    );
    expect(result).toEqual({ historyRecorded: false });
    expect(download).toHaveBeenCalledOnce();
    expect(store.getState().backup.lastExportedAt).toBeNull();
  });

  it("records successful saves without mutating the caller state", () => {
    const state = createFixtureState();
    const save = vi.fn();
    const store = new Store(state, { save }, () => "2026-08-13T01:02:03.000Z");
    store.dispatch({ type: "navigate", route: "settings" });
    expect(store.getState().backup.lastSuccessfulSaveAt).toBe(
      "2026-08-13T01:02:03.000Z",
    );
    expect(state.backup.lastSuccessfulSaveAt).toBeNull();
    expect(save).toHaveBeenCalledOnce();
  });

  it.each([
    ["lastSuccessfulSaveAt", "2026-02-29T00:00:00.000Z"],
    ["lastExportedAt", "2026-04-31T23:00:00-03:00"],
    ["reminderDismissedUntil", "2025-02-29"],
    ["reminderDismissedUntil", "9999"],
    ["lastSuccessfulSaveAt", "9999-01-01T00:00:00Z\0bad"],
    ["lastExportedAt", "9999-01-01T00:00:00Z\0bad"],
    ["reminderDismissedUntil", "9999-01-01T00:00:00Z\0bad"],
    ["lastExportedAt", "2026-04"],
    ["lastSuccessfulSaveAt", "02/29/2025"],
  ] as const)(
    "rejects invalid dates in %s (%s) before preview",
    (field, value) => {
      const storage = new MemoryStorage();
      const repository = new StorageRepository(storage);
      const incoming = createFixtureState();
      incoming.backup[field] = value;
      const write = vi.spyOn(storage, "setItem");
      expect(() => repository.prepareImport(JSON.stringify(incoming))).toThrow(
        field,
      );
      expect(write).not.toHaveBeenCalled();
    },
  );

  it("honors a valid dismissal until its expiry after import preview", () => {
    const incoming = createFixtureState();
    incoming.backup.lastSuccessfulSaveAt = "2026-12-01T00:00:00.000Z";
    incoming.backup.lastExportedAt = null;
    incoming.backup.reminderDismissedUntil = "2026-12-13T09:00:00+09:00";
    const repository = new StorageRepository(new MemoryStorage());
    const { backup } = repository.prepareImport(
      JSON.stringify(incoming),
    ).preview;
    expect(backup).toEqual(incoming.backup);
    expect(selectBackupReminder(backup, "2026-12-12").due).toBe(false);
    expect(selectBackupReminder(backup, "2026-12-13").due).toBe(true);
  });

  it("preserves valid local calendar dates across UTC day boundaries", () => {
    const incoming = createFixtureState();
    incoming.backup.lastExportedAt = "2024-02-29T23:30:00-03:00";
    incoming.backup.reminderDismissedUntil = "2024-03-01";
    const repository = new StorageRepository(new MemoryStorage());
    expect(
      repository.prepareImport(JSON.stringify(incoming)).preview.backup,
    ).toEqual(incoming.backup);
  });

  it.each([0, 366, 1.5])("rejects invalid reminder interval %s", (days) => {
    const store = new Store(createFixtureState());
    expect(() =>
      store.dispatch({ type: "set-backup-reminder-interval", days }),
    ).toThrow("reminderIntervalDays");
  });
});

describe("記載日を基準とする通知", () => {
  it.each([
    "",
    "T00:00:00Z",
    "T15:00:00Z",
    "T23:30:00-08:00",
    "T00:30:00+09:00",
    "T12:00:00",
  ])("時刻と時差に依存しない %s", (suffix) => {
    const backup = {
      ...createFixtureState().backup,
      reminderIntervalDays: 7,
      lastExportedAt: "2026-12-25" + suffix,
      reminderDismissedUntil: null,
    };
    expect(selectBackupReminder(backup, "2026-12-31").due).toBe(false);
    expect(selectBackupReminder(backup, "2027-01-01").due).toBe(true);
    const held = {
      ...backup,
      lastExportedAt: null,
      reminderDismissedUntil: "2027-01-01" + suffix,
    };
    expect(selectBackupReminder(held, "2026-12-31").due).toBe(false);
    expect(selectBackupReminder(held, "2027-01-01").due).toBe(true);
    expect(
      selectBackupReminder(
        { ...held, lastExportedAt: "2026-12-31" + suffix },
        "2027-01-01",
      ).due,
    ).toBe(false);
  });
});

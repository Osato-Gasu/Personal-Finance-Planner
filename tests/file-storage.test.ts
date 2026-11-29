import { describe, expect, it } from "vitest";
import {
  FileStorage,
  HANDOFF_KEY,
  fileStateKey,
} from "../src/data/file-storage";
import {
  LEGACY_STORAGE_KEY,
  MAX_IMPORT_BYTES,
  STORAGE_KEY,
  StorageRepository,
} from "../src/data/storage-repository";
import { createFixtureState, createLegacyFixtureState } from "./fixtures/state";

const a = "file:///C:/A%20%E5%88%86%E9%9B%A2/planner.html";
const b = "file:///C:/B%20%E5%88%86%E9%9B%A2/planner.html";

class Storage {
  readonly values = new Map<string, string>();
  blocked = false;
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.blocked) throw new DOMException("quota", "QuotaExceededError");
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

function start(storage: Storage, href: string) {
  const file = new FileStorage(storage, href);
  const repository = new StorageRepository(file);
  return { file, repository, offer: file.legacyOffers()[0] };
}

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing fixture");
  return value;
}

describe("file state and one-time handoff", () => {
  it("depends on the document URL, not its hash or query, and does not mix paths", () => {
    expect(fileStateKey(a + "?mode=x#/budget")).toBe(fileStateKey(a));
    expect(fileStateKey(b)).not.toBe(fileStateKey(a));
    const storage = new Storage();
    const left = start(storage, a);
    const right = start(storage, b);
    expect(left.offer).toBeUndefined();
    const state = createFixtureState();
    left.repository.save(state);
    expect(start(storage, a).repository.load()).toEqual(state);
    expect(right.repository.load()).toBeNull();
    right.repository.save({ ...state, activeRoute: "budget" });
    expect(start(storage, a).repository.load()).toEqual(state);
  });

  it("leaves old bytes untouched, atomically binds only the confirmed path and retains the restore-validated backup", () => {
    const storage = new Storage();
    const old = JSON.stringify(createLegacyFixtureState());
    storage.setItem(LEGACY_STORAGE_KEY, old);
    const left = start(storage, a),
      right = start(storage, b);
    expect(left.offer && right.offer).toBeTruthy();
    expect(left.repository.load()).toBeNull();
    expect(right.repository.load()).toBeNull();
    expect([...storage.values]).toEqual([[LEGACY_STORAGE_KEY, old]]);
    left.file.inherit(required(left.offer), left.repository);
    expect([...storage.values.keys()]).toEqual([
      LEGACY_STORAGE_KEY,
      HANDOFF_KEY,
    ]);
    const backup = left.file.backup();
    expect(backup).not.toBeNull();
    const checked = left.repository.prepareImport(required(backup));
    expect(start(storage, a).repository.load()).toEqual(checked.preview);
    expect(start(storage, a).offer).toBeUndefined();
    expect(start(storage, b).offer).toBeUndefined();
    expect(start(storage, b).repository.load()).toBeNull();
    expect(right.file.backup()).toBeNull();
    expect(() =>
      right.file.inherit(required(right.offer), right.repository),
    ).toThrow("引き継ぎ済み");
    left.repository.save({ ...checked.preview, activeRoute: "settings" });
    expect(start(storage, a).repository.load()?.activeRoute).toBe("settings");
    expect(start(storage, a).file.backup()).toBe(backup);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(old);
  });

  it("refuses to replace a destination created in another tab or by another import", () => {
    const storage = new Storage();
    storage.setItem(STORAGE_KEY, JSON.stringify(createFixtureState()));
    const first = start(storage, a),
      second = start(storage, a);
    first.repository.save({ ...createFixtureState(), activeRoute: "settings" });
    const before = [...storage.values];
    expect(() =>
      second.file.inherit(required(second.offer), second.repository),
    ).toThrow("別のタブ");
    expect(() => second.repository.save(createFixtureState())).toThrow(
      "別のタブ",
    );
    expect([...storage.values]).toEqual(before);
    expect(start(storage, a).offer).toBeUndefined();
  });

  it.each(["quota", "invalid", "too large", "old tab changed"])(
    "publishes nothing when %s",
    (failure) => {
      const storage = new Storage();
      const state = JSON.stringify(createFixtureState());
      storage.setItem(
        STORAGE_KEY,
        failure === "invalid"
          ? "{"
          : failure === "too large"
            ? " ".repeat(MAX_IMPORT_BYTES) + state
            : state,
      );
      const tab = start(storage, a);
      if (failure === "quota") storage.blocked = true;
      if (failure === "old tab changed")
        storage.setItem(STORAGE_KEY, state + " ");
      const before = [...storage.values];
      expect(() =>
        tab.file.inherit(required(tab.offer), tab.repository),
      ).toThrow();
      expect([...storage.values]).toEqual(before);
      expect(start(storage, a).repository.load()).toBeNull();
    },
  );
});

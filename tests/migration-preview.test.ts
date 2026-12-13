import { expect, it, vi } from "vitest";
import { fileStateKey } from "../src/data/file-storage";
import {
  migrationInventory,
  previewMigration,
} from "../src/data/migration-preview";
import { completeArchive, type Ledger } from "../src/data/portable-storage";
import {
  STORAGE_KEY,
  LEGACY_STORAGE_KEY,
} from "../src/data/storage-repository";
import { createInitialState } from "../src/domain/state";
import { migrateToCurrentState } from "../src/domain/migration";
import { createLegacyFixtureState } from "./fixtures/state";
import { syntheticHistory } from "./fixtures/migration";

const href = "file:///C:/synthetic/one.html";
const entry = fileStateKey(href);
const history = syntheticHistory();
const bytes = JSON.stringify(history);
const counts = migrationInventory(history);
const legacy = createLegacyFixtureState();
function memory() {
  const map = new Map([
    [LEGACY_STORAGE_KEY, JSON.stringify(legacy)],
    [STORAGE_KEY, bytes],
  ]);
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  };
  return {
    map,
    storage,
    source: { kind: "localStorage" as const, storage, key: STORAGE_KEY },
  };
}
function ledger(): Ledger {
  return {
    version: 1,
    region: "synthetic-region",
    entry,
    revision: 17,
    paths: {
      [entry]: { state: bytes, generation: 5 },
      [fileStateKey("file:///C:/synthetic/two.html")]: {
        state: JSON.stringify(createInitialState()),
        generation: 1,
      },
    },
    receipt: null,
    handoffClosed: false,
    source: {},
    witness: {},
    pathWitness: {},
    retiredWitness: [],
    recovery: null,
  };
}
it("selects just v1 without promoting it, and repeats v10 without drift", async () => {
  const { source, storage, map } = memory();
  const selected = await previewMigration({
    ...source,
    key: LEGACY_STORAGE_KEY,
  });
  const migrated = migrateToCurrentState(legacy);
  const payload = await selected.confirm(migrationInventory(migrated));
  expect(JSON.parse(payload)).toEqual(migrated);
  expect(map.get(STORAGE_KEY)).toBe(bytes);
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(storage.removeItem).not.toHaveBeenCalled();
  const second = await previewMigration({
    ...source,
    storage: { ...storage, getItem: () => payload },
  });
  expect(await second.confirm(migrationInventory(migrated))).toBe(payload);
});
it("shows the current revision, keeps the entire chain and consumes one confirmation", async () => {
  const preview = await previewMigration(memory().source);
  expect(preview.display).toContain("2026-01 有効版 second 履歴 2");
  expect(preview.inventory).toMatchObject({
    確定月: 1,
    訂正: 1,
    月末対象: 1,
    確定履歴: 2,
    世帯員: 2,
  });
  const result = await Promise.allSettled([
    preview.confirm(counts),
    preview.confirm(counts),
  ]);
  expect(result.map((item) => item.status)).toEqual(["fulfilled", "rejected"]);
  expect(
    result[0].status === "fulfilled" && JSON.parse(result[0].value),
  ).toEqual(history);
});
it("rejects a missing history, cancellation, stale bytes and malformed input without writing", async () => {
  const { source, storage, map } = memory();
  const cancelled = await previewMigration(source);
  cancelled.cancel();
  await expect(cancelled.confirm(counts)).rejects.toThrow();
  const pending = await previewMigration(source);
  map.set(STORAGE_KEY, JSON.stringify(createInitialState()));
  await expect(pending.confirm(counts)).rejects.toThrow(/変更/);
  await expect(
    (await previewMigration(source)).confirm(counts),
  ).rejects.toThrow(/履歴/);
  map.set(STORAGE_KEY, bytes.replace('"parentId":"first"', '"parentId":null'));
  await expect(previewMigration(source)).rejects.toThrow(/履歴/);
  map.set(STORAGE_KEY, "{");
  await expect(previewMigration(source)).rejects.toThrow();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(storage.removeItem).not.toHaveBeenCalled();
});
it("compares ordinary JSON without admitting it as a full archive", async () => {
  const p = await previewMigration({ kind: "json", text: bytes });
  expect(p.inventory).toEqual(counts);
  await expect(p.confirm(counts)).rejects.toThrow(/通常JSON/);
  await expect(
    previewMigration({ kind: "json", text: bytes + " ".repeat(1000000) }),
  ).rejects.toThrow(/size/);
});
it("selects only one archive path, excluding ledger metadata and checking integrity", async () => {
  const text = await completeArchive(crypto, ledger());
  const source = { kind: "archive" as const, text, href };
  const result = await (await previewMigration(source)).confirm(counts);
  expect(JSON.parse(result)).toEqual(history);
  expect(result).not.toMatch(
    /synthetic-region|file:|witness|generation|handoffClosed/,
  );
  await expect(
    previewMigration({
      ...source,
      text: text.replace("synthetic-region", "synthetic-other"),
    }),
  ).rejects.toThrow();
  await expect(
    previewMigration({ ...source, href: href + "x" }),
  ).rejects.toThrow();
});
it("checks the monthly generation and the underlying legacy witness", async () => {
  const { storage, map } = memory();
  const key = "personal-finance-planner:monthly:v1";
  const envelope = {
    state: bytes,
    generation: 1,
    legacy: [bytes, ...Array<null>(8).fill(null), JSON.stringify(legacy)],
  };
  map.set(key, JSON.stringify(envelope));
  const source = { kind: "monthly" as const, storage };
  const p = await previewMigration(source);
  map.set(key, JSON.stringify({ ...envelope, generation: 2 }));
  await expect(p.confirm(counts)).rejects.toThrow(/変更/);
  map.delete(LEGACY_STORAGE_KEY);
  await expect(previewMigration(source)).rejects.toThrow(/変更/);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it("rejects a different active revision even when all counts agree", async () => {
  const { source, map } = memory();
  map.set(STORAGE_KEY, bytes.replaceAll('"second"', '"other"'));
  const p = await previewMigration(source);
  await expect(p.confirm(counts)).rejects.toThrow(/履歴/);
});

import { migrationSelection } from "../src/app/migration-selection";
import {
  migrationInventory,
  previewMigration,
} from "../src/data/migration-preview";
import { fileStateKey, comparableJson } from "../src/data/file-storage";
import {
  initializePortable,
  readPortable,
  PortablePersistence,
  oldBackup,
  prepareCutover,
} from "../src/data/portable-storage";
import { STORAGE_KEY } from "../src/data/storage-repository";
import { syntheticHistory } from "./fixtures/migration";

export async function run() {
  const href = location.href;
  if (
    location.protocol !== "file:" ||
    localStorage.length ||
    (await indexedDB.databases()).length
  )
    throw new Error("隔離領域ではありません。");
  const state = syntheticHistory();
  const bytes = JSON.stringify(state);
  const entry = fileStateKey(href);
  localStorage.setItem(entry, bytes);
  const source = { [entry]: bytes };
  const backup = await oldBackup(crypto, source, entry);
  const ledger = await prepareCutover(
    crypto,
    {
      format: "personal-finance-planner:cutover-record:v1",
      entry,
      region: "synthetic-region",
      mode: "migrate",
      sha256: backup.sha256,
      challenge: "synthetic",
      issuedAt: "2026-12-01T00:00:00Z",
    },
    source,
  );
  await initializePortable(indexedDB, ledger, localStorage, source);
  const current = {
    kind: "IndexedDB" as const,
    factory: indexedDB,
    legacy: localStorage,
    href,
  };
  const expected = migrationInventory(state);
  const select = migrationSelection();
  const payload = await select(current, expected);
  if (!payload || comparableJson(payload) !== comparableJson(bytes))
    throw new Error("履歴が不一致です。");
  const blocked = async (work: Promise<unknown>, pattern: RegExp) => {
    try {
      await work;
    } catch (e) {
      if (e instanceof Error && pattern.test(e.message)) return;
      throw e;
    }
    throw new Error("拒否されませんでした。");
  };
  await blocked(select(current, expected), /選択済み/);
  if ((await migrationSelection()(current, expected, () => false)) !== null)
    throw new Error("取消失敗");
  const stale = await previewMigration(current);
  const saved = await readPortable(indexedDB);
  if (
    !saved ||
    comparableJson(JSON.stringify(saved.root)) !==
      comparableJson(JSON.stringify(ledger))
  )
    throw new Error("読取時に台帳が変わりました。");
  const writer = new PortablePersistence(
    saved.db,
    localStorage,
    href,
    navigator.locks,
    saved.root,
  );
  try {
    await writer.write(() => writer.setItem(STORAGE_KEY, bytes));
  } finally {
    writer.close();
  }
  await blocked(stale.confirm(expected), /変更/);
  const after = await readPortable(indexedDB);
  if (!after) throw new Error("台帳がありません。");
  after.db.close();
  if (
    after.root.revision !== 2 ||
    after.root.paths[entry]?.generation !== 2 ||
    after.root.paths[entry].state !== bytes ||
    localStorage.getItem(entry) !== bytes
  )
    throw new Error("競合後の保存が不一致です。");
  return true;
}

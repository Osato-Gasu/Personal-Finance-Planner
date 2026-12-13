import type { AppState } from "../domain/state";
import { comparableJson, FileStorage, fileStateKey } from "./file-storage";
import { MonthEndStorage } from "./month-end-storage";
import {
  PortablePersistence,
  readPortable,
  restoreArchive,
  type Ledger,
} from "./portable-storage";
import {
  LEGACY_STORAGE_KEYS,
  STORAGE_KEY,
  StorageRepository,
  type StorageLike,
} from "./storage-repository";

export type MigrationSource =
  | { kind: "localStorage"; storage: StorageLike; key: string }
  | { kind: "monthly"; storage: StorageLike; href?: string }
  | { kind: "IndexedDB"; factory: IDBFactory; legacy: Storage; href: string }
  | { kind: "archive"; text: string; href: string }
  | { kind: "json"; text: string };

const readOnly = (): never => {
  throw new Error("移行元は読み取り専用です。");
};
const parser = new StorageRepository({
  getItem: () => null,
  setItem: readOnly,
  removeItem: readOnly,
});
const conflict = "移行元が変更されたか、旧保存との照合が必要です。";
function selected(root: Ledger, href: string) {
  const record = root.paths[fileStateKey(href)];
  if (root.recovery || !record)
    throw new Error("復旧照合済みの保存先を一つ指定してください。");
  return {
    bytes: record.state,
    stamp: JSON.stringify([root.region, root.revision, record.generation]),
  };
}

async function snapshot(source: MigrationSource) {
  switch (source.kind) {
    case "archive":
      return selected(await restoreArchive(crypto, source.text), source.href);
    case "IndexedDB": {
      const found = await readPortable(source.factory);
      if (!found) throw new Error("保存台帳がありません。");
      const { db, root } = found;
      try {
        const current = new PortablePersistence(
          db,
          source.legacy,
          source.href,
          undefined,
          root,
        );
        if (current.legacyChange()) throw new Error(conflict);
        return selected(root, source.href);
      } finally {
        db.close();
      }
    }
    case "json":
      return { bytes: source.text, stamp: null };
    case "localStorage": {
      if (![STORAGE_KEY, ...LEGACY_STORAGE_KEYS].includes(source.key))
        throw new Error("保存キーが不正です。");
      return { bytes: source.storage.getItem(source.key), stamp: null };
    }
    case "monthly": {
      const { storage, href } = source;
      const previous =
        href === undefined ? storage : new FileStorage(storage, href);
      const current = new MonthEndStorage(
        storage,
        previous,
        undefined,
        previous instanceof FileStorage ? previous.key : undefined,
      );
      if (current.legacyChange()) throw new Error(conflict);
      // An absent monthly envelope must not implicitly select a shared legacy key.
      if (current.revision() === null && !(previous instanceof FileStorage))
        throw new Error("月末保存がありません。");
      return { bytes: current.getItem(STORAGE_KEY), stamp: current.revision() };
    }
  }
}

export function migrationInventory(state: AppState) {
  const months = state.monthEnds ?? [];
  return {
    世帯員: state.members.length,
    給与: state.payrollPlans.length,
    手取り: state.takeHomePlans.length,
    給与連携: state.takeHomeCompensationBindings.length,
    収入対象: state.incomeTargets.length,
    収入設定: state.budgetIncomePolicies.length,
    連携: state.links.length,
    家計分類: state.budget.categories.length,
    支出: state.budget.items.length,
    積立原資: state.contributionSources.length,
    NISA: state.nisaPlans.length,
    運用シナリオ: state.investmentScenarios.length,
    iDeCo: state.idecoPlans.length,
    ライフイベント: state.lifePlan.events.length,
    月末対象: months.length,
    月別履歴: JSON.stringify(
      months.map((m) => [
        m.memberId,
        m.month,
        m.activeId,
        m.revisions.map((r) => r.id),
        m.draft !== null,
      ]),
    ),
    下書き: months.filter((m) => m.draft !== null).length,
    確定月: months.filter((m) => m.activeId !== null).length,
    確定履歴: months.reduce((n, m) => n + m.revisions.length, 0),
    訂正: months.reduce((n, m) => n + Math.max(0, m.revisions.length - 1), 0),
  };
}

// One selection per attempt. The caller supplies counts independently checked
// against the original. No durable cutover or cloud revision is issued here.
export async function previewMigration(input: MigrationSource) {
  const source = { ...input };
  const before = await snapshot(source);
  if (before.bytes === null) throw new Error("選択した保存がありません。");
  const state =
    source.kind === "json"
      ? parser.prepareImport(before.bytes).preview
      : parser.inspectSaved(before.bytes);
  const inventory = Object.freeze(migrationInventory(state));
  const payload = comparableJson(JSON.stringify(state));
  const bytes = new TextEncoder().encode(payload).byteLength;
  const label =
    source.kind === "json"
      ? "通常JSON（照合専用）"
      : source.kind === "archive"
        ? "完全復旧用アーカイブ"
        : source.kind;
  const display = [
    label + " → v10 (" + String(bytes) + " bytes)",
    ...Object.entries(inventory)
      .filter(([key]) => key !== "月別履歴")
      .map(([name, n]) => name + " " + String(n)),
    ...(state.monthEnds ?? []).map(
      (m) =>
        m.month +
        " 有効版 " +
        (m.activeId ?? "未確定") +
        " 履歴 " +
        String(m.revisions.length) +
        " (" +
        m.revisions.map((r) => r.id).join(" → ") +
        ")",
    ),
  ].join("\n");
  let closed = false;
  return Object.freeze({
    inventory,
    display,
    bytes,
    cancel() {
      closed = true;
    },
    async confirm(expected: typeof inventory) {
      if (closed) throw new Error("この選択は終了しました。");
      closed = true;
      if (source.kind === "json")
        throw new Error("通常JSONは完全復旧用アーカイブではありません。");
      for (const key of Object.keys(inventory) as (keyof typeof inventory)[]) {
        if (expected[key] !== inventory[key])
          throw new Error("移行元の対象数・履歴が一致しません。");
      }
      const after = await snapshot(source);
      if (before.bytes !== after.bytes || before.stamp !== after.stamp)
        throw new Error(conflict);
      return payload;
    },
  });
}

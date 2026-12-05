import { describe, expect, it } from "vitest";
import { Store } from "../src/app/store";
import { FileStorage } from "../src/data/file-storage";
import { commitPreparedImport } from "../src/data/import-coordinator";
import { MonthEndStorage } from "../src/data/month-end-storage";
import {
  STORAGE_KEY,
  StorageRepository,
  type StorageLike,
} from "../src/data/storage-repository";
import {
  changeMonthEnd,
  emptyActual,
  emptyMonthEnd,
  type MonthEnd,
} from "../src/domain/month-end";
import { createInitialState } from "../src/domain/state";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing test fixture");
  return value;
}

const self = "member-self";
const feb = "2024-02";
const march = "2024-03";
const at = "2024-02-29T00:00:00.000Z";
const revision = (
  id: string,
  expectedActiveId: string | null,
  amount = 120,
) => {
  const values = emptyMonthEnd();
  values.cash = { yen: amount, source: "合成明細", confirmed: true };
  for (const [debtId, yen] of [
    ["debt-a", 99],
    ["debt-b", 22],
  ] as const) {
    values.debts.push({
      id: debtId,
      name: "同名借入",
      principal: { yen, source: "合成明細", confirmed: true },
      unpaidInterest: emptyActual(),
      accruedInterest: emptyActual(),
    });
  }
  return {
    memberId: self,
    month: feb,
    expectedActiveId,
    values,
    finalization: { id, reason: expectedActiveId ? "合成訂正" : "", at },
  };
};

function rig(file = false) {
  const bytes = new Map<string, string>();
  const raw: StorageLike = {
    getItem(key) {
      return bytes.get(key) ?? null;
    },
    setItem(key, value) {
      bytes.set(key, value);
    },
    removeItem(key) {
      bytes.delete(key);
    },
  };
  let tail: Promise<unknown> = Promise.resolve();
  const locks = {
    request<T>(_name: string, options: LockOptions, work: () => T): Promise<T> {
      expect(options.mode).toBe("exclusive");
      const result = tail.then(work);
      tail = result.catch(() => undefined);
      return result;
    },
  } as LockManager;
  const tab = (providedLocks: LockManager | null = locks) => {
    const previous = file
      ? new FileStorage(raw, "file:///synthetic/planner.html")
      : raw;
    const storage = new MonthEndStorage(
      raw,
      previous,
      providedLocks ?? undefined,
      previous instanceof FileStorage ? previous.key : undefined,
    );
    const repository = new StorageRepository(storage);
    const store = new Store(
      repository.load() ?? createInitialState(),
      repository,
      () => at,
      storage.write,
    );
    const confirm = (id: string, parent: string | null, amount?: number) =>
      store.dispatchFromUi({
        type: "change-month-end",
        change: revision(id, parent, amount),
      });
    const restore = (input: string) => {
      const candidate = repository.prepareImport(input);
      return store.write(() =>
        commitPreparedImport(repository, store, candidate),
      );
    };
    return { repository, storage, store, confirm, restore };
  };
  return { bytes, raw, tab };
}

describe("month-end commit and backup", () => {
  it("runs only one of two racing amendments from the same Rev1", async () => {
    const { raw, tab } = rig(true);
    await tab().confirm("rev1", null);
    const [a, b] = [tab(), tab()];
    const result = await Promise.allSettled([
      a.confirm("rev2a", "rev1", 310),
      b.confirm("rev2b", "rev1", 999),
    ]);
    expect(result.map((item) => item.status)).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const bytes = raw.getItem(a.storage.key);
    const [entry] = tab().store.getState().monthEnds ?? [];
    expect(
      entry?.revisions.map((item) => [
        item.id,
        item.parentId,
        item.values.cash.yen,
      ]),
    ).toEqual([
      ["rev1", null, 120],
      ["rev2a", "rev1", 310],
    ]);
    expect(entry?.activeId).toBe("rev2a");
    await expect(b.confirm("rev2c", "rev1")).rejects.toThrow("再読込");
    expect(raw.getItem(a.storage.key)).toBe(bytes);
  });

  it.each(["settings", "restore"] as const)(
    "keeps the leading %s writer and rejects stale snapshot",
    async (kind) => {
      const { raw, tab } = rig();
      await tab().confirm("rev1", null);
      const [a, b] = [tab(), tab()];
      if (kind === "settings")
        await a.store.dispatchFromUi({
          type: "rename-member",
          memberId: self,
          displayName: "合成名称",
        });
      else await a.restore(JSON.stringify(createInitialState()));
      const saved = raw.getItem(a.storage.key);
      await expect(b.confirm("rev2", "rev1")).rejects.toThrow("再読込");
      expect(raw.getItem(a.storage.key)).toBe(saved);
    },
  );

  it("rejects delayed cross-tab and same-tab restore after another save, even when payload is identical", async () => {
    const { raw, tab } = rig();
    await tab().confirm("rev1", null);
    const [a, b] = [tab(), tab()];
    const stale = b.repository.prepareImport(
      JSON.stringify(createInitialState()),
    );
    await a.confirm("rev2", "rev1");
    const current = raw.getItem(a.storage.key);
    await expect(
      b.store.write(() => commitPreparedImport(b.repository, b.store, stale)),
    ).rejects.toThrow("再読込");
    expect(raw.getItem(a.storage.key)).toBe(current);
    const next = a.repository.prepareImport(
      JSON.stringify(createInitialState()),
    );
    await a.storage.write(() =>
      a.repository.save(structuredClone(a.store.getState())),
    );
    const advanced = raw.getItem(a.storage.key);
    expect(advanced).not.toBe(current);
    await expect(
      a.store.write(() => commitPreparedImport(a.repository, a.store, next)),
    ).rejects.toThrow("プレビュー後");
    expect(raw.getItem(a.storage.key)).toBe(advanced);
  });

  it.each([true, false])(
    "does not overwrite the pre-change writer or let it overwrite new state (file=%s)",
    async (file) => {
      const { raw, tab } = rig(file);
      const oldKey = file
        ? new FileStorage(raw, "file:///synthetic/planner.html").key
        : STORAGE_KEY;
      const old = createInitialState();
      delete old.monthEnds;
      raw.setItem(oldKey, JSON.stringify(old));
      const stale = tab();
      expect(stale.store.getState().monthEnds).toEqual([]);
      old.activeRoute = "budget";
      raw.setItem(oldKey, JSON.stringify(old));
      await expect(stale.confirm("rev1", null)).rejects.toThrow(
        "旧版で変更がありました",
      );
      expect(raw.getItem(stale.storage.key)).toBeNull();
      const current = tab();
      await current.confirm("rev1", null);
      expect(raw.getItem(oldKey)).toBe(JSON.stringify(old));
      const saved = raw.getItem(current.storage.key);
      old.activeRoute = "investments";
      raw.setItem(oldKey, JSON.stringify(old));
      expect(raw.getItem(current.storage.key)).toBe(saved);
      for (const a of [current, tab()]) {
        const oldBytes = raw.getItem(oldKey);
        const reject = async (operation: Promise<unknown>) => {
          await expect(operation).rejects.toThrow("旧版で変更がありました");
          expect(raw.getItem(current.storage.key)).toBe(saved);
          expect(raw.getItem(oldKey)).toBe(oldBytes);
        };
        await reject(a.confirm("rev2", "rev1"));
        await reject(
          a.store.dispatchFromUi({
            type: "rename-member",
            memberId: self,
            displayName: "合成名",
          }),
        );
        await reject(a.restore(JSON.stringify(createInitialState())));
      }
      const recovery = tab();
      const view = recovery.storage.legacyChange();
      expect(view?.records.length).toBeGreaterThan(0);
      old.activeRoute = "overview";
      raw.setItem(oldKey, JSON.stringify(old));
      await expect(
        recovery.storage.acknowledgeLegacy(required(view ?? undefined)),
      ).rejects.toThrow("確認中");
      expect(raw.getItem(current.storage.key)).toBe(saved);
      const latest = required(recovery.storage.legacyChange() ?? undefined);
      const state = structuredClone(recovery.store.getState());
      await recovery.storage.acknowledgeLegacy(latest);
      expect(raw.getItem(oldKey)).toBe(JSON.stringify(old));
      expect(tab().storage.legacyChange()).toBeNull();
      expect(tab().store.getState()).toEqual(state);
    },
  );

  it("detects an old write immediately after the last comparison, also after reload", async () => {
    const { raw, tab } = rig();
    const a = tab();
    const setItem = raw.setItem.bind(raw);
    raw.setItem = (key, value) => {
      if (key === a.storage.key)
        setItem(STORAGE_KEY, JSON.stringify(createInitialState()));
      setItem(key, value);
    };
    await a.confirm("rev1", null);
    const afterRace = raw.getItem(a.storage.key);
    for (const page of [a, tab()]) {
      expect(page.storage.legacyChange()).not.toBeNull();
      await expect(page.confirm("rev2", "rev1")).rejects.toThrow(
        "旧版で変更がありました",
      );
      expect(raw.getItem(a.storage.key)).toBe(afterRace);
    }
  });

  it("guards a first finalization after draft creation and an unwitnessed old candidate", async () => {
    const { raw, tab } = rig();
    const a = tab();
    const { memberId, month, expectedActiveId, values } = revision(
      "unused",
      null,
    );
    await a.store.dispatchFromUi({
      type: "change-month-end",
      change: { memberId, month, expectedActiveId, values },
    });
    raw.setItem(STORAGE_KEY, JSON.stringify(createInitialState()));
    const bytes = raw.getItem(a.storage.key);
    await expect(a.confirm("rev1", null)).rejects.toThrow(
      "旧版で変更がありました",
    );
    expect(raw.getItem(a.storage.key)).toBe(bytes);
    const prior = JSON.parse(required(bytes ?? undefined)) as {
      generation: number;
      state: string;
      legacy?: unknown;
    };
    delete prior.legacy;
    raw.setItem(a.storage.key, JSON.stringify(prior));
    const reloaded = tab();
    expect(reloaded.storage.legacyChange()).not.toBeNull();
    await expect(reloaded.confirm("rev1", null)).rejects.toThrow(
      "旧版で変更がありました",
    );
  });

  it("does not persist without a lock or outside the write gate", async () => {
    const { bytes, tab } = rig();
    const a = tab(null);
    await expect(a.confirm("rev1", null)).rejects.toThrow("安全に保存");
    expect(() => a.repository.save(createInitialState())).toThrow("排他外");
    expect(bytes.size).toBe(0);
  });

  it("rejects broken restore chains and invalid values, preserving all bytes", async () => {
    const { bytes, tab } = rig();
    const a = tab();
    await a.confirm("rev1", null);
    await a.confirm("rev2", "rev1");
    await a.store.dispatchFromUi({
      type: "change-month-end",
      change: {
        ...revision("rev3", null),
        expectedActiveId: null,
        month: march,
        finalization: {
          id: "rev3",
          reason: "",
          at: "2024-03-31T00:00:00.000Z",
        },
      },
    });
    const before = [...bytes];
    const valid = a.repository.export(structuredClone(a.store.getState()));
    const invalidate = [
      (
        entry: NonNullable<
          ReturnType<typeof createInitialState>["monthEnds"]
        >[number],
      ) => {
        entry.activeId = null;
      },
      (entry: MonthEnd) => {
        entry.activeId = "rev1";
      },
      (entry: MonthEnd) => {
        entry.revisions.push({
          ...required(entry.revisions[1]),
          id: "branch",
          number: 3,
        });
        entry.activeId = "branch";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).parentId = "missing";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[0]).parentId = "rev2";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).parentId = "rev3";
      },
      (entry: MonthEnd) => {
        entry.memberId = "member-partner";
      },
      (entry: MonthEnd) => {
        entry.closingDate = "2024-02-28";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).reason = " ";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).number = 1;
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).id = "rev1";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).values.cash.yen = -1;
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).values.cash.yen =
          Number.MAX_SAFE_INTEGER + 1;
      },
      (entry: MonthEnd) => {
        required(entry.revisions[1]).values.cash.yen = null;
      },
      (entry: MonthEnd) => {
        required(required(entry.revisions[1]).values.debts[1]).id = "debt-a";
      },
      (entry: MonthEnd) => {
        required(entry.revisions[0]).finalizedAt = "2024-02-28T14:59:59.000Z";
      },
    ];
    for (const alter of invalidate) {
      const candidate = structuredClone(a.store.getState());
      alter(required(candidate.monthEnds?.[0]));
      expect(() =>
        a.repository.prepareImport(JSON.stringify(candidate)),
      ).toThrow("月末実績");
      expect([...bytes]).toEqual(before);
    }
    const preview = a.repository.prepareImport(valid);
    expect(preview.preview.monthEnds?.[0]?.activeId).toBe("rev2");
    expect([...bytes]).toEqual(before); // cancellation leaves preview uncommitted
    await a.restore(valid);
    expect(tab().store.getState().monthEnds).toEqual(preview.preview.monthEnds);
    const old = createInitialState();
    delete old.monthEnds;
    await a.restore(JSON.stringify(old));
    expect(tab().store.getState().monthEnds).toEqual([]);
  });

  it("keeps drafts inactive, separates same-name loan IDs, and never edits old versions", () => {
    const command = revision("rev1", null);
    const draft = changeMonthEnd([], self, {
      memberId: self,
      month: feb,
      expectedActiveId: null,
      values: command.values,
    });
    expect(draft[0]?.activeId).toBeNull();
    expect(draft[0]?.revisions).toEqual([]);
    const finalized = changeMonthEnd(draft, self, command);
    required(command.values.debts[0]).principal.yen = 555;
    const next = changeMonthEnd(finalized, self, revision("rev2", "rev1"));
    expect(
      next[0]?.revisions[0]?.values.debts.map((debt) => [
        debt.id,
        debt.name,
        debt.principal.yen,
      ]),
    ).toEqual([
      ["debt-a", "同名借入", 99],
      ["debt-b", "同名借入", 22],
    ]);
    expect(next[0]?.revisions[1]?.values.takeHome.yen).toBeNull();
    expect(() => changeMonthEnd(next, self, revision("rev3", "rev1"))).toThrow(
      "有効版",
    );
  });
});

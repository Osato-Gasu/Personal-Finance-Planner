import type { OutboxOperation as TestOperation } from "../src/app/web/local-first/types";
function testDiffs(op: TestOperation) {
  if (op.kind === "full") throw new Error("expected diff operation");
  return op.diffs;
}
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appStateToLocalFirstDocument,
  LocalFirstController,
} from "../src/app/web/local-first/controller";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
import type {
  OutboxSendOutcome,
  OutboxTransport,
} from "../src/app/web/local-first/outbox";
import { joinConflicts } from "../src/app/web/local-first/tab-edits";
import type {
  ConflictItem,
  LocalFirstDocument,
  OutboxOperation,
} from "../src/app/web/local-first/types";
import type { PayrollPlan } from "../src/domain/payroll";
import type { AppState } from "../src/domain/state";
import { applyDomainDiffsToAppState } from "../src/sync/diff-api";
import { syntheticHistory } from "./fixtures/migration";

const BASE = "actuals.payroll.p1.baseMonthlyYen";

function plan(change: Partial<PayrollPlan> = {}, id = "p1"): PayrollPlan {
  return {
    id,
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 100000,
    taxableAllowanceMonthlyYen: 20000,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9600,
    overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: 200,
      roundTripDistanceKmTenths: 100,
      fuelEfficiencyKmPerLiterTenths: 150,
      gasolinePriceYenPerLiter: 170,
    },
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
    ...change,
  };
}

function budgetState(): AppState {
  const state = { ...syntheticHistory(), payrollPlans: [plan()] };
  const category = {
    id: "category-1",
    name: "合成の費目",
    description: "",
    shareMode: "inherit" as const,
    sortOrder: 0,
    active: true,
  };
  const item = (id: string) => ({
    id,
    categoryId: category.id,
    purpose: "合成",
    kind: "living-expense" as const,
    scope: "shared" as const,
    amountYen: 80000,
    cycleValue: 1,
    cycleUnit: "month" as const,
    occurrencesPerCycle: 1,
    shareMode: "inherit" as const,
    source: { type: "manual" as const },
    memo: "旧メモ",
    active: true,
  });
  state.budget = {
    ...state.budget,
    categories: [...state.budget.categories, category],
    items: [item("row-1"), item("row-2")],
  };
  return state;
}

describe("edits of several tabs (TASK-172)", () => {
  const opened: LocalFirstController[] = [];
  afterEach(() => {
    vi.useRealTimers();
    for (const tab of opened.splice(0)) tab.dispose();
  });

  /** Tabs of one profile. No notice is ever delivered; each test orders reads. */
  function world(initial: AppState = budgetState()) {
    const backend = new MemoryLocalFirstBackend();
    const server = {
      online: false,
      revision: 1,
      state: initial,
      operations: new Map<string, number>(),
      sent: [] as OutboxOperation[],
    };
    const commit = (op: OutboxOperation): OutboxSendOutcome => {
      const known = server.operations.get(op.operationId);
      if (known) return { kind: "confirmed", newRevision: known };
      if (op.baseRevision !== server.revision)
        return { kind: "failed", status: 409, message: "HTTP 409" };
      const applied = applyDomainDiffsToAppState(
        server.state,
        testDiffs(op),
        [],
      );
      if (!applied.ok)
        return { kind: "failed", status: 422, message: "HTTP 422" };
      server.state = applied.nextState;
      server.revision += 1;
      server.operations.set(op.operationId, server.revision);
      return { kind: "confirmed", newRevision: server.revision };
    };
    let held: Promise<void> | undefined;
    const transport: OutboxTransport = {
      async send(op) {
        if (!server.online)
          return { kind: "failed", offline: true, message: "offline" };
        server.sent.push(op);
        const outcome = commit(op);
        await held;
        return outcome;
      },
      checkOperation(id) {
        if (!server.online) return Promise.reject(new Error("offline"));
        const newRevision = server.operations.get(id);
        return Promise.resolve(
          newRevision ? { found: true, newRevision } : { found: false },
        );
      },
    };
    let isLocked = false;
    const open = async (options: { unlocked?: boolean } = {}) => {
      const tab = new LocalFirstController({
        backend,
        transport,
        channel: {
          postMessage: () => undefined,
          subscribe: () => () => undefined,
          close: () => undefined,
        },
        locks: {
          async tryExclusive(_name, task) {
            if (options.unlocked)
              return { acquired: true, value: await task() };
            if (isLocked) return { acquired: false };
            isLocked = true;
            try {
              return { acquired: true, value: await task() };
            } finally {
              isLocked = false;
            }
          },
        },
      });
      opened.push(tab);
      await tab.reconcileServerState(server.revision, server.state);
      return tab;
    };
    const stored = async () => {
      const copy = await backend.readAll();
      if (!copy) throw new Error("nothing stored");
      return copy;
    };
    return {
      backend,
      server,
      open,
      stored,
      holdAnswers(until: Promise<void> | undefined) {
        held = until;
      },
      /** Until the server has everything and nothing is left on the device. */
      async settle(tab: LocalFirstController) {
        server.online = true;
        for (let round = 0; round < 8; round++) {
          await tab.reconcileServerState(server.revision, server.state);
          await tab.flushNow();
          if (!tab.hasPendingEdits()) break;
        }
        expect(tab.hasPendingEdits()).toBe(false);
        // The device keeps the mark of a deleted row, the server drops the row;
        // a row that comes back stands last.
        const rows = (doc: LocalFirstDocument) => ({
          ...doc,
          actuals: {
            ...doc.actuals,
            budgetItems: doc.actuals.budgetItems
              .filter(({ deletedAt }) => !deletedAt)
              .sort((left, right) => left.id.localeCompare(right.id)),
          },
        });
        expect(rows((await stored()).localState)).toEqual(
          rows(appStateToLocalFirstDocument(server.state)),
        );
      },
      /** What another device saves. */
      elsewhere(change: (state: AppState) => AppState) {
        server.online = true;
        server.state = change(structuredClone(server.state));
        server.revision += 1;
      },
    };
  }
  type World = ReturnType<typeof world>;

  const shownPlan = (tab: LocalFirstController, id = "p1") =>
    tab.currentState()?.payrollPlans.find((item) => item.id === id);
  /** Types into fields of the plan that this tab has at the moment. */
  const type = (tab: LocalFirstController, change: Partial<PayrollPlan>) => {
    const current = shownPlan(tab);
    if (!current) throw new Error("no plan");
    tab.applyPayrollEdit({ ...structuredClone(current), ...change });
  };
  const changeRows = (
    tab: LocalFirstController,
    change: (rows: Record<string, unknown>[]) => void,
  ) => {
    const next = structuredClone(tab.currentState());
    if (!next) throw new Error("no state");
    change(next.budget.items as unknown as Record<string, unknown>[]);
    tab.applyStateEdit(next);
  };
  const listed = (tab: LocalFirstController) =>
    tab.pendingConflicts()?.conflicts ?? [];
  const only = (tab: LocalFirstController): ConflictItem => {
    const [item, ...rest] = listed(tab);
    if (!item || rest.length > 0)
      throw new Error("expected one conflict: " + JSON.stringify(listed(tab)));
    return item;
  };
  const values = (item: ConflictItem) => [
    item.local,
    item.remote,
    ...(item.others ?? []).map(({ value }) => value),
  ];
  const sorted = (item: ConflictItem) =>
    values(item).sort((a, b) => Number(a) - Number(b));
  const orders = [
    ["A first", [0, 1]],
    ["B first", [1, 0]],
  ] as const;

  async function saveInOrder(
    tabs: LocalFirstController[],
    order: readonly number[],
  ) {
    for (const index of order) await tabs[index]?.flushNow();
  }

  describe("M2: the same item", () => {
    it.each(orders)("keeps both values, %s", async (_name, order) => {
      const w = world();
      const tabs = [await w.open(), await w.open()];
      const [a, b] = tabs as [LocalFirstController, LocalFirstController];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      await saveInOrder(tabs, order);
      const item = (await w.stored()).syncMeta.pendingConflicts?.[0];
      if (!item) throw new Error("no conflict stored");
      expect(sorted(item)).toEqual([110000, 120000]);
      expect(item.base).toBe(100000);
      expect(item.localOrigin?.ids).toHaveLength(1);
      expect(item.remoteOrigin?.ids).toHaveLength(1);
      expect(item.localOrigin?.ids).not.toEqual(item.remoteOrigin?.ids);
    });

    it("keeps both values when both saves start together", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      await Promise.all([a.flushNow(), b.flushNow()]);
      const item = (await w.stored()).syncMeta.pendingConflicts?.[0];
      expect(item && sorted(item)).toEqual([110000, 120000]);
    });

    it.each([110000, 120000] as const)(
      "keeps them through a restart and a server update, then settles on %i",
      async (yen) => {
        const w = world();
        const [a, b] = [await w.open(), await w.open()];
        type(a, { baseMonthlyYen: 110000 });
        type(b, { baseMonthlyYen: 120000 });
        await a.flushNow();
        await b.flushNow();
        a.dispose();
        b.dispose();
        w.elsewhere((state) => ({
          ...state,
          payrollPlans: [plan({ taxableAllowanceMonthlyYen: 26000 })],
        }));
        const c = await w.open();
        expect(sorted(only(c))).toEqual([110000, 120000]);
        w.server.online = true;
        await c.flushNow();
        expect(w.server.sent).toHaveLength(0);
        const choice = only(c).local === yen ? "local" : "remote";
        expect(await c.resolveConflict(only(c), choice)).toBe(true);
        expect(listed(c)).toEqual([]);
        await w.settle(c);
        expect(w.server.state.payrollPlans[0]).toMatchObject({
          baseMonthlyYen: yen,
          taxableAllowanceMonthlyYen: 26000,
        });
      },
    );

    it.each([110000, 120000, 130000])(
      "three tabs: %i can be chosen in one step",
      async (yen) => {
        const w = world();
        const tabs = [await w.open(), await w.open(), await w.open()];
        for (const [index, tab] of tabs.entries())
          type(tab, { baseMonthlyYen: 110000 + index * 10000 });
        for (const tab of tabs) await tab.flushNow();
        const d = await w.open();
        const item = only(d);
        expect(sorted(item)).toEqual([110000, 120000, 130000]);
        const index = values(item).indexOf(yen);
        expect(
          await d.resolveConflict(
            item,
            index === 0
              ? "local"
              : index === 1
                ? "remote"
                : { other: index - 2 },
          ),
        ).toBe(true);
        expect(listed(d)).toEqual([]);
        await w.settle(d);
        expect(w.server.state.payrollPlans[0]?.baseMonthlyYen).toBe(yen);
      },
    );

    it("keeps listed candidates while a third tab saves, reloads and the server moves", async () => {
      const w = world();
      const [a, b, c] = [await w.open(), await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      await a.flushNow();
      await b.flushNow();
      await a.reloadFromLocalStore();
      const shown = structuredClone(only(a));
      type(c, { taxableAllowanceMonthlyYen: 25000 });
      await c.flushNow();
      await a.reloadFromLocalStore();
      expect(only(a)).toEqual(shown);
      w.elsewhere((state) => ({
        ...state,
        payrollPlans: [plan({ averageMonthlyOvertimeMinutes: 900 })],
      }));
      for (const tab of [a, b, c])
        await tab.reconcileServerState(w.server.revision, w.server.state);
      await a.reloadFromLocalStore();
      expect(only(a)).toEqual(shown);
      expect(shownPlan(a)).toMatchObject({
        taxableAllowanceMonthlyYen: 25000,
        averageMonthlyOvertimeMinutes: 900,
      });
    });

    it.each([110000, 120000, 400000])(
      "two tabs and another device: %i can be chosen",
      async (yen) => {
        const w = world();
        const [a, b] = [await w.open(), await w.open()];
        type(a, { baseMonthlyYen: 110000 });
        type(b, { baseMonthlyYen: 120000 });
        await a.flushNow();
        await b.flushNow();
        w.elsewhere((state) => ({
          ...state,
          payrollPlans: [plan({ baseMonthlyYen: 400000 })],
        }));
        await b.reconcileServerState(w.server.revision, w.server.state);
        expect(sorted(only(b))).toEqual([110000, 120000]);
        if (yen === 400000) {
          expect(await b.resolveConflict(only(b), "server")).toBe(true);
          expect(listed(b)).toEqual([]);
        } else {
          const choice = only(b).local === yen ? "local" : "remote";
          expect(await b.resolveConflict(only(b), choice)).toBe(true);
          expect(values(only(b))).toEqual([yen, 400000]);
          expect(await b.resolveConflict(only(b), "local")).toBe(true);
        }
        await w.settle(b);
        expect(w.server.state.payrollPlans[0]?.baseMonthlyYen).toBe(yen);
      },
    );

    it("an edit made on top of the received value is no conflict", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      await b.reloadFromLocalStore();
      type(b, { baseMonthlyYen: 120000 });
      await b.flushNow();
      expect(listed(b)).toEqual([]);
      expect((await w.stored()).localState.actuals.payroll.p1).toMatchObject({
        baseMonthlyYen: 120000,
      });
    });

    it("typing over a value that the screen did not show yet is a conflict", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      const displayed = structuredClone(shownPlan(b));
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      await b.reloadFromLocalStore();
      const current = shownPlan(b);
      if (!current || !displayed) throw new Error("no plan");
      b.applyPayrollEdit(
        { ...current, baseMonthlyYen: 12 },
        undefined,
        displayed,
      );
      expect(sorted(only(b))).toEqual([12, 110000]);
      // The same tab goes on typing its own value.
      type(b, { baseMonthlyYen: 120000 });
      expect(sorted(only(b))).toEqual([110000, 120000]);
      await b.flushNow();
      type(b, { baseMonthlyYen: 125000 });
      await b.flushNow();
      const c = await w.open();
      expect(sorted(only(c))).toEqual([110000, 125000]);
      // Another tab answers by a choice only.
      type(c, { baseMonthlyYen: 1 });
      expect(shownPlan(c)?.baseMonthlyYen).toBe(125000);
    });

    it.each(orders)(
      "an explicit return to the old amount is a value too, %s",
      async (_name, order) => {
        const w = world();
        const tabs = [await w.open(), await w.open()];
        const [a, b] = tabs as [LocalFirstController, LocalFirstController];
        type(a, { baseMonthlyYen: 110000 });
        type(a, { baseMonthlyYen: 100000 });
        type(b, { baseMonthlyYen: 120000 });
        await saveInOrder(tabs, order);
        const c = await w.open();
        expect(sorted(only(c))).toEqual([100000, 120000]);
      },
    );

    it("an explicit return in two saves is a value too", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(b, { baseMonthlyYen: 120000 });
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      type(a, { baseMonthlyYen: 100000 });
      await a.flushNow();
      await b.flushNow();
      expect(sorted(only(b))).toEqual([100000, 120000]);
    });

    it("lists the same value once and remembers every edit that gave it", async () => {
      const w = world();
      const tabs = [await w.open(), await w.open(), await w.open()];
      const [a, b, c] = tabs as [
        LocalFirstController,
        LocalFirstController,
        LocalFirstController,
      ];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 110000 });
      type(c, { baseMonthlyYen: 130000 });
      await a.flushNow();
      await b.flushNow();
      expect(listed(b)).toEqual([]);
      await c.flushNow();
      expect(sorted(only(c))).toEqual([110000, 130000]);
      expect(only(c).remoteOrigin?.ids).toHaveLength(2);
    });

    describe("the value of a third tab that equals an open candidate", () => {
      async function sameAsB() {
        const w = world();
        const [a, b, c] = [await w.open(), await w.open(), await w.open()];
        type(a, { baseMonthlyYen: 110000 });
        type(b, { baseMonthlyYen: 120000 });
        type(c, { baseMonthlyYen: 120000 });
        await a.flushNow();
        await b.flushNow();
        await c.flushNow();
        return { w, a, b, c };
      }

      it.each([
        ["before it hears of the third one", false, "B"],
        ["after it heard of the third one", true, "B"],
        ["when the third one goes on typing", true, "C"],
      ] as const)("stays when a tab types on %s", async (_name, hears, who) => {
        const { w, b, c } = await sameAsB();
        expect(sorted(only(c))).toEqual([110000, 120000]);
        const tab = who === "B" ? b : c;
        if (hears) await tab.reloadFromLocalStore();
        type(tab, { baseMonthlyYen: 125000 });
        type(tab, { baseMonthlyYen: 130000 });
        await tab.flushNow();
        type(tab, { baseMonthlyYen: 135000 });
        await tab.flushNow();
        const d = await w.open();
        expect(sorted(only(d))).toEqual([110000, 120000, 135000]);
        const index = values(only(d)).indexOf(120000);
        expect(
          await d.resolveConflict(
            only(d),
            index === 1 ? "remote" : { other: index - 2 },
          ),
        ).toBe(true);
        await w.settle(d);
        expect(w.server.state.payrollPlans[0]?.baseMonthlyYen).toBe(120000);
      });

      it("stays without an open conflict, if it was not known", async () => {
        const w = world();
        const [b, c] = [await w.open(), await w.open()];
        type(b, { baseMonthlyYen: 120000 });
        type(c, { baseMonthlyYen: 120000 });
        await b.flushNow();
        await c.flushNow();
        type(b, { baseMonthlyYen: 130000 });
        await b.flushNow();
        expect(sorted(only(b))).toEqual([120000, 130000]);
      });

      it("goes when only the tab that entered it types on", async () => {
        const w = world();
        const [a, b] = [await w.open(), await w.open()];
        type(a, { baseMonthlyYen: 110000 });
        type(b, { baseMonthlyYen: 120000 });
        await a.flushNow();
        await b.flushNow();
        type(b, { baseMonthlyYen: 130000 });
        await b.flushNow();
        expect(sorted(only(b))).toEqual([110000, 130000]);
      });
    });

    it("tells an empty entry and a filled one apart", async () => {
      const w = world();
      const tabs = [await w.open(), await w.open()];
      for (const [index, memo] of ["", "新メモ"].entries()) {
        const tab = tabs[index];
        if (tab)
          changeRows(tab, ([row]) => {
            if (row) row.memo = memo;
          });
      }
      for (const tab of tabs) await tab.flushNow();
      const c = await w.open();
      const item = only(c);
      expect(item.path).toBe("actuals.budgetItems[row-1].memo");
      expect(values(item).sort()).toEqual(["", "新メモ"]);
      await c.resolveConflict(item, item.local === "" ? "local" : "remote");
      await w.settle(c);
      expect(w.server.state.budget.items[0]?.memo).toBe("");
    });

    it("lists deleted, unset, empty and zero as values of their own", () => {
      const candidate = (local: unknown, id: string): ConflictItem => ({
        layer: "actuals",
        path: "actuals.budgetItems[row-1].memo",
        base: "旧",
        local,
        remote: undefined,
        source: "peer-tab",
        localOrigin: { ids: [id], generation: 1 },
        remoteOrigin: { ids: ["deletion"], generation: 1 },
      });
      const [item] = joinConflicts([
        [candidate(null, "n")],
        [candidate("", "e")],
        [candidate(0, "z")],
      ]);
      expect(item && values(item)).toEqual([0, "", null, undefined]);
      expect(item?.others?.at(-1)?.origin?.ids).toEqual(["deletion"]);
    });

    it.each([
      ["plan", "keep"],
      ["plan", "delete"],
      ["row", "keep"],
      ["row", "delete"],
    ] as const)(
      "a deleted %s against an edit inside it: %s",
      async (kind, wanted) => {
        for (const [, order] of orders) {
          const w = world();
          const tabs = [await w.open(), await w.open()];
          const [a, b] = tabs as [LocalFirstController, LocalFirstController];
          if (kind === "plan") {
            const state = a.currentState();
            if (!state) throw new Error("no state");
            a.applyStateEdit({ ...state, payrollPlans: [] });
            type(b, { baseMonthlyYen: 120000 });
          } else {
            changeRows(a, ([row]) => {
              if (row) row.deletedAt = "2026-12-24T00:00:00.000Z";
            });
            changeRows(b, ([row]) => {
              if (row) row.amountYen = 90000;
            });
          }
          await saveInOrder(tabs, order);
          const c = await w.open();
          const item = only(c);
          expect(item.path).toBe(
            kind === "plan"
              ? "actuals.payroll.p1"
              : "actuals.budgetItems[row-1]",
          );
          const isDeleted = (value: unknown) =>
            value === undefined ||
            Boolean((value as { deletedAt?: string }).deletedAt);
          expect(values(item).map(isDeleted).sort()).toEqual([false, true]);
          expect(
            await c.resolveConflict(
              item,
              isDeleted(item.local) === (wanted === "delete")
                ? "local"
                : "remote",
            ),
          ).toBe(true);
          await w.settle(c);
          const { payrollPlans, budget } = w.server.state;
          if (kind === "plan")
            expect(payrollPlans.map((item) => item.baseMonthlyYen)).toEqual(
              wanted === "keep" ? [120000] : [],
            );
          else
            expect(budget.items.map((item) => item.amountYen).sort()).toEqual(
              wanted === "keep" ? [80000, 90000] : [80000],
            );
          for (const tab of [...tabs, c]) tab.dispose();
        }
      },
    );

    it("asks for the inner value before the record around it", async () => {
      const w = world();
      const [a, b, c] = [await w.open(), await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      const state = c.currentState();
      if (!state) throw new Error("no state");
      c.applyStateEdit({ ...state, payrollPlans: [] });
      await a.flushNow();
      await b.flushNow();
      await c.flushNow();
      const inner = listed(c).find(({ path }) => path === BASE);
      const outer = () => {
        const item = listed(c).find(
          ({ path }) => path === "actuals.payroll.p1",
        );
        if (!item) throw new Error("no record conflict");
        return item;
      };
      if (!inner) throw new Error("no inner conflict");
      expect(await c.resolveConflict(outer(), "local")).toBe(false);
      const lower = inner.local === 110000 ? "local" : "remote";
      expect(await c.resolveConflict(inner, lower)).toBe(true);
      expect(outer().local).toBeUndefined();
      expect(outer().remote).toMatchObject({ baseMonthlyYen: 110000 });
      expect(await c.resolveConflict(outer(), "remote")).toBe(true);
      await w.settle(c);
      expect(w.server.state.payrollPlans[0]?.baseMonthlyYen).toBe(110000);
    });

    it("offers whole records when two edits do not make sense together", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      const fuel = plan().commutingFuelEstimate;
      type(a, { commutingAllowanceMode: "car-daily" });
      type(b, {
        commutingFuelEstimate: { ...fuel, averageWorkdaysPerMonthTenths: null },
      });
      await a.flushNow();
      await b.flushNow();
      const item = only(b);
      expect(item.path).toBe("actuals.payroll.p1");
      expect(item.local).toMatchObject({
        commutingAllowanceMode: "none",
        commutingFuelEstimate: { averageWorkdaysPerMonthTenths: null },
      });
      expect(item.remote).toMatchObject({
        commutingAllowanceMode: "car-daily",
        commutingFuelEstimate: { averageWorkdaysPerMonthTenths: 200 },
      });
      expect(await b.resolveConflict(item, "remote")).toBe(true);
      await w.settle(b);
      expect(w.server.state.payrollPlans[0]?.commutingAllowanceMode).toBe(
        "car-daily",
      );
    });

    it("a record deleted on another device waits for the open choice in it", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(b, { baseMonthlyYen: 120000 });
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      type(a, { baseMonthlyYen: 100000 });
      await a.flushNow();
      await b.flushNow();
      await b.resolveConflict(only(b), "remote");
      type(b, { baseMonthlyYen: 100000 });
      await b.flushNow();
      const c = await w.open();
      type(c, { baseMonthlyYen: 100000 });
      w.elsewhere((state) => ({ ...state, payrollPlans: [] }));
      await a.reconcileServerState(w.server.revision, w.server.state);
      for (const item of listed(a))
        expect(values(item).some((value) => value !== undefined)).toBe(true);
    });
  });

  describe("choices", () => {
    async function twoCandidates() {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      await a.flushNow();
      await b.flushNow();
      await a.reloadFromLocalStore();
      return { w, a, b };
    }

    it("only the first of two simultaneous choices counts", async () => {
      const { w, a, b } = await twoCandidates();
      const results = await Promise.all([
        a.resolveConflict(only(a), "local"),
        b.resolveConflict(only(b), "remote"),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const { local, remote } = { local: 120000, remote: 110000 };
      const winner = results[0] ? local : remote;
      expect(listed(a)).toEqual([]);
      expect(listed(b)).toEqual([]);
      expect((await w.stored()).localState.actuals.payroll.p1).toMatchObject({
        baseMonthlyYen: winner,
      });
      await w.settle(a);
      expect(w.server.state.payrollPlans[0]?.baseMonthlyYen).toBe(winner);
    });

    it("a choice on an old screen changes nothing and shows the present state", async () => {
      const { w, a, b } = await twoCandidates();
      const old = only(a);
      await b.resolveConflict(only(b), "remote");
      const before = await w.stored();
      expect(await a.resolveConflict(old, "local")).toBe(false);
      expect(await w.stored()).toEqual(before);
      expect(shownPlan(a)?.baseMonthlyYen).toBe(110000);
    });

    it.each(["local", "remote"] as const)(
      "a choice (%s) shown before another item was saved elsewhere is asked again",
      async (choice) => {
        const { w, a } = await twoCandidates();
        const c = await w.open();
        const old = only(a);
        type(c, { taxableAllowanceMonthlyYen: 25000 });
        await c.flushNow();
        // The notice arrives: A takes in the newer version, same candidates.
        await a.reloadFromLocalStore();
        const before = await w.stored();
        expect(await a.resolveConflict(old, choice)).toBe(false);
        expect(await w.stored()).toEqual(before);
        expect(sorted(only(a))).toEqual([110000, 120000]);
        // Chosen again from what is shown now.
        const yen = choice === "local" ? only(a).local : only(a).remote;
        expect(await a.resolveConflict(only(a), choice)).toBe(true);
        await w.settle(a);
        expect(w.server.state.payrollPlans[0]).toMatchObject({
          baseMonthlyYen: yen,
          taxableAllowanceMonthlyYen: 25000,
        });
      },
    );

    it("a choice on top of an unsaved edit does not skip a newer version", async () => {
      const { w, a } = await twoCandidates();
      const c = await w.open();
      const old = only(a);
      type(c, { taxableAllowanceMonthlyYen: 25000 });
      await c.flushNow();
      type(a, { averageMonthlyOvertimeMinutes: 900 });
      expect(await a.resolveConflict(old, "local")).toBe(false);
      expect(sorted(only(a))).toEqual([110000, 120000]);
      expect((await w.stored()).localState.actuals.payroll.p1).toMatchObject({
        taxableAllowanceMonthlyYen: 25000,
        averageMonthlyOvertimeMinutes: 900,
      });
    });

    it("a save of this tab itself leaves its shown choice valid", async () => {
      const { w, a } = await twoCandidates();
      const shown = only(a);
      type(a, { taxableAllowanceMonthlyYen: 25000 });
      await a.flushNow();
      expect(await a.resolveConflict(shown, "local")).toBe(true);
      expect((await w.stored()).syncMeta.pendingConflicts).toEqual([]);
    });

    it("a choice made without the third candidate is asked again", async () => {
      const w = world();
      const [a, b, c] = [await w.open(), await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      type(c, { baseMonthlyYen: 130000 });
      await a.flushNow();
      await b.flushNow();
      const old = only(b);
      await c.flushNow();
      expect(await b.resolveConflict(old, "local")).toBe(false);
      expect(sorted(only(b))).toEqual([110000, 120000, 130000]);
    });

    it("a third tab's unsaved value is asked after the choice", async () => {
      const w = world();
      const [a, b, c] = [await w.open(), await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      type(b, { baseMonthlyYen: 120000 });
      type(c, { baseMonthlyYen: 130000 });
      await a.flushNow();
      await b.flushNow();
      await b.resolveConflict(only(b), "local");
      await c.flushNow();
      expect(sorted(only(c))).toEqual([120000, 130000]);
    });

    it("a choice that cannot be stored is not made", async () => {
      const { w, b } = await twoCandidates();
      const before = await w.stored();
      w.backend.failNextWrite(new Error("quota"));
      expect(await b.resolveConflict(only(b), "remote")).toBe(false);
      expect(await w.stored()).toEqual(before);
      expect(sorted(only(b))).toEqual([110000, 120000]);
      expect(await b.resolveConflict(only(b), "remote")).toBe(true);
    });

    it("rejects a choice when this tab retypes its candidate before the write", async () => {
      const { w, b } = await twoCandidates();
      const shown = only(b);
      expect(shown.local).toBe(120000);
      const before = await w.stored();
      const write = w.backend.writeAtomic.bind(w.backend);
      vi.spyOn(w.backend, "writeAtomic").mockImplementationOnce((...args) => {
        type(b, { baseMonthlyYen: 130000 });
        return write(...args);
      });

      expect.soft(await b.resolveConflict(shown, "local")).toBe(false);
      expect(await w.stored()).toEqual(before);
      expect(sorted(only(b))).toEqual([110000, 130000]);
      w.server.online = true;
      await b.flushNow();
      expect(sorted(only(b))).toEqual([110000, 130000]);
      expect((await w.stored()).syncMeta.pendingConflicts).toEqual(listed(b));
      expect(w.server.sent).toEqual([]);
    });

    it("an edit of another item during the choice is kept", async () => {
      const { w, b } = await twoCandidates();
      const choosing = b.resolveConflict(only(b), "remote");
      type(b, { taxableAllowanceMonthlyYen: 25000 });
      expect(await choosing).toBe(true);
      await b.flushNow();
      await w.settle(b);
      expect(w.server.state.payrollPlans[0]).toMatchObject({
        baseMonthlyYen: 110000,
        taxableAllowanceMonthlyYen: 25000,
      });
    });
  });

  describe("M3: different items", () => {
    it.each(orders)(
      "keeps fields, rows and leaves of one row, %s",
      async (_name, order) => {
        const w = world();
        const tabs = [await w.open(), await w.open()];
        const [a, b] = tabs as [LocalFirstController, LocalFirstController];
        type(a, { baseMonthlyYen: 110000 });
        changeRows(a, ([first, second]) => {
          if (first) first.amountYen = 81000;
          if (second) second.memo = "Aのメモ";
        });
        type(b, { taxableAllowanceMonthlyYen: 25000 });
        changeRows(b, ([first]) => {
          if (first) first.memo = "Bのメモ";
        });
        await saveInOrder(tabs, order);
        expect((await w.stored()).syncMeta.pendingConflicts).toEqual([]);
        // The tabs are gone, and a new one sends everything once.
        a.dispose();
        b.dispose();
        const c = await w.open();
        await w.settle(c);
        expect(w.server.state.payrollPlans[0]).toMatchObject({
          baseMonthlyYen: 110000,
          taxableAllowanceMonthlyYen: 25000,
        });
        expect(
          w.server.state.budget.items.map(({ amountYen, memo }) => [
            amountYen,
            memo,
          ]),
        ).toEqual([
          [81000, "Bのメモ"],
          [80000, "Aのメモ"],
        ]);
      },
    );

    it("keeps alternating saves without any notice", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      type(b, { taxableAllowanceMonthlyYen: 25000 });
      await b.flushNow();
      type(a, { baseMonthlyYen: 111000 });
      await a.flushNow();
      type(b, { taxableAllowanceMonthlyYen: 26000 });
      await b.flushNow();
      expect((await w.stored()).syncMeta.pendingConflicts).toEqual([]);
      expect((await w.stored()).localState.actuals.payroll.p1).toMatchObject({
        baseMonthlyYen: 111000,
        taxableAllowanceMonthlyYen: 26000,
      });
    });

    it("saves again when the stored version keeps moving", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      const write = w.backend.writeAtomic.bind(w.backend);
      let interruptions = 5;
      vi.spyOn(w.backend, "writeAtomic").mockImplementation(
        async (snapshot, isAllowed, guard) => {
          if (interruptions > 0) {
            interruptions -= 1;
            const copy = await w.stored();
            copy.localState.actuals.payroll[`x${String(interruptions)}`] = plan(
              { targetYear: 2030 + interruptions },
              `x${String(interruptions)}`,
            );
            await write(copy);
          }
          return write(snapshot, isAllowed, guard);
        },
      );
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      type(b, { taxableAllowanceMonthlyYen: 25000 });
      await b.flushNow();
      const { payroll } = (await w.stored()).localState.actuals;
      expect(Object.keys(payroll)).toHaveLength(6);
      expect(payroll.p1).toMatchObject({
        baseMonthlyYen: 110000,
        taxableAllowanceMonthlyYen: 25000,
      });
    });
  });

  describe("sending", () => {
    it("sends nothing from an old tab once a conflict is stored", async () => {
      const w = world();
      const [a, b] = [await w.open(), await w.open()];
      type(a, { baseMonthlyYen: 110000 });
      await a.flushNow();
      type(b, { baseMonthlyYen: 120000 });
      await b.flushNow();
      w.server.online = true;
      // A has heard of nothing and still holds a sendable operation.
      expect(listed(a)).toEqual([]);
      await a.flushNow();
      expect(w.server.sent).toHaveLength(0);
      expect(sorted(only(a))).toEqual([110000, 120000]);
    });

    it.each([false, true])(
      "a late answer settles only its own operation (without locks: %s)",
      async (unlocked) => {
        const w = world();
        const [a, b, c] = [
          await w.open({ unlocked }),
          await w.open({ unlocked }),
          await w.open({ unlocked }),
        ];
        type(b, { baseMonthlyYen: 120000 });
        type(c, { baseMonthlyYen: 130000 });
        type(a, { baseMonthlyYen: 110000 });
        let release: () => void = () => undefined;
        w.holdAnswers(
          new Promise((resolve) => {
            release = resolve;
          }),
        );
        w.server.online = true;
        const sending = a.flushNow();
        await vi.waitFor(() => {
          expect(w.server.sent).toHaveLength(1);
        });
        const savingB = b.flushNow();
        await vi.waitFor(async () => {
          expect((await w.stored()).syncMeta.pendingConflicts).toHaveLength(1);
        });
        const savingC = c.flushNow();
        await vi.waitFor(() => {
          expect(listed(c)).toHaveLength(1);
        });
        release();
        w.holdAnswers(undefined);
        await Promise.all([sending, savingB, savingC]);
        expect(w.server.sent).toHaveLength(1);
        const d = await w.open({ unlocked });
        expect(sorted(only(d))).toEqual([110000, 120000, 130000]);
        const index = values(only(d)).indexOf(130000);
        await d.resolveConflict(
          only(d),
          index === 0 ? "local" : index === 1 ? "remote" : { other: index - 2 },
        );
        for (const item of listed(d)) await d.resolveConflict(item, "local");
        await w.settle(d);
        expect(w.server.state.payrollPlans[0]?.baseMonthlyYen).toBe(130000);
        expect(
          new Set(w.server.sent.map(({ operationId }) => operationId)).size,
        ).toBe(w.server.operations.size);
      },
    );
  });

  /**
   * Any order of edits, saves, reloads, choices and server updates: a value that
   * was entered is still there, unless somebody who had received it replaced it.
   */
  it("never drops a value in random orders", { timeout: 60_000 }, async () => {
    let seed = 172;
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * limit);
    };
    const fields = [
      "baseMonthlyYen",
      "taxableAllowanceMonthlyYen",
      "averageMonthlyOvertimeMinutes",
    ] as const;
    for (let run = 0; run < 150; run++) {
      const w: World = world();
      const tabs = [await w.open(), await w.open(), await w.open()];
      const log: string[] = [];
      let next = 200000;
      // Values that must be somewhere, by field.
      const alive = new Map(fields.map((field) => [field, new Set<number>()]));
      for (let step = 0; step < 14; step++) {
        const index = random(tabs.length);
        const tab = tabs[index];
        const field = fields[random(fields.length)];
        if (!tab || !field) continue;
        const action = random(6);
        const values = alive.get(field) ?? new Set();
        if (action < 3) {
          const before = shownPlan(tab)?.[field];
          next += 1;
          type(tab, { [field]: next });
          if (shownPlan(tab)?.[field] === next) {
            if (before !== undefined) values.delete(before);
            values.add(next);
            log.push(
              `${String(index)} ${field} ${String(before)}->${String(next)}`,
            );
          }
        } else if (action === 3) {
          log.push(`${String(index)} save`);
          await tab.flushNow();
        } else if (action === 4) {
          log.push(`${String(index)} reload`);
          await tab.reloadFromLocalStore();
        } else {
          log.push("all save");
          await Promise.all(tabs.map((each) => each.flushNow()));
        }
      }
      await Promise.all(tabs.map((each) => each.flushNow()));
      for (const tab of tabs) await tab.flushNow();
      const reader = await w.open();
      for (const field of fields) {
        const item = listed(reader).find(({ path }) => path.endsWith(field));
        const present = new Set([
          shownPlan(reader)?.[field],
          ...(item ? values(item) : []),
        ]);
        for (const value of alive.get(field) ?? [])
          expect(
            present.has(value),
            `run ${String(run)}: ${field} ${String(value)} lost, ${JSON.stringify([...present])}\n${log.join("\n")}`,
          ).toBe(true);
      }
      for (const tab of [...tabs, reader]) tab.dispose();
    }
  });

  /** The same with few different values: several tabs often enter one value. */
  it("never drops an unseen value that another tab also entered", async () => {
    let seed = 1724;
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * limit);
    };
    const pool = [110000, 120000, 130000];
    for (let run = 0; run < 300; run++) {
      const w: World = world();
      const tabs = [await w.open(), await w.open(), await w.open()];
      const log: string[] = [];
      // Each entry, the tab that made it and the tabs that have received it.
      let entries: { yen: number; by: number; seen: Set<number> }[] = [];
      const stored = new Set<object>();
      const receive = (index: number) => {
        for (const entry of entries)
          if (entry.by === index || stored.has(entry)) entry.seen.add(index);
      };
      // Reading the stored version also stores what this tab has entered.
      const sync = async (index: number, name: "flush" | "reload") => {
        log.push(`${String(index)} ${name}`);
        const tab = tabs[index];
        if (name === "flush") await tab?.flushNow();
        else await tab?.reloadFromLocalStore();
        for (const entry of entries) if (entry.by === index) stored.add(entry);
        receive(index);
      };
      for (let step = 0; step < 14; step++) {
        const index = random(tabs.length);
        const tab = tabs[index];
        const yen = pool[random(pool.length)];
        if (!tab || yen === undefined) continue;
        const action = random(5);
        if (action < 2) {
          const before = shownPlan(tab)?.baseMonthlyYen;
          type(tab, { baseMonthlyYen: yen });
          if (before === yen || shownPlan(tab)?.baseMonthlyYen !== yen)
            continue;
          entries = entries.filter(
            (entry) => entry.yen !== before || !entry.seen.has(index),
          );
          entries.push({ yen, by: index, seen: new Set([index]) });
          log.push(`${String(index)} ${String(before)}->${String(yen)}`);
        } else await sync(index, action < 4 ? "flush" : "reload");
      }
      for (const index of [0, 1, 2]) await sync(index, "flush");
      const reader = await w.open();
      const item = listed(reader)[0];
      const present = [
        shownPlan(reader)?.baseMonthlyYen,
        ...(item ? values(item) : []),
      ];
      for (const { yen, by } of entries)
        expect(
          present.includes(yen),
          `run ${String(run)}: ${String(yen)} of ${String(by)} lost, ${JSON.stringify(present)}\n${log.join("\n")}`,
        ).toBe(true);
      if (item) expect(new Set(values(item)).size).toBe(values(item).length);
      for (const tab of [...tabs, reader]) tab.dispose();
    }
  }, 60_000);
});

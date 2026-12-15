import { describe, expect, it, vi } from "vitest";
import { createCalculatedTakeHomePlan } from "../src/domain/take-home-plan";
import type { PayrollPlan } from "../src/domain/payroll";
import { Store } from "../src/app/store";
import {
  createInitialState,
  type AppState,
  validateAppState,
  type AppAction,
} from "../src/domain/state";
import { createFixtureState } from "./fixtures/state";

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function rejectedWithoutEffects(
  action: AppAction,
  message: string,
  initial = createFixtureState(),
): void {
  let persistedBytes = JSON.stringify(initial);
  const writer = {
    save: vi.fn((state) => {
      persistedBytes = JSON.stringify(state);
    }),
  };
  const listener = vi.fn();
  const store = new Store(initial, writer);
  store.subscribe(listener);
  const before = JSON.stringify(store.getState());
  expect(() => store.dispatch(action)).toThrow(message);
  expect(JSON.stringify(store.getState())).toBe(before);
  expect(persistedBytes).toBe(before);
  expect(writer.save).not.toHaveBeenCalled();
  expect(listener).not.toHaveBeenCalled();
}

describe("budget Store actions", () => {
  it("adds, edits, reorders, disables, and enables categories with stable IDs", () => {
    const store = new Store(createFixtureState());
    store.dispatch({
      type: "add-category",
      category: {
        id: "category-second",
        name: " 日用品 ",
        description: " 説明 ",
        shareMode: "custom",
        selfShareBasisPoints: 6000,
        sortOrder: 1,
        active: true,
      },
    });
    store.dispatch({
      type: "update-category",
      categoryId: "category-second",
      changes: {
        name: "日用品・消耗品",
        description: "更新",
        shareMode: "inherit",
      },
    });
    store.dispatch({
      type: "move-category",
      categoryId: "category-second",
      direction: "up",
    });
    store.dispatch({
      type: "set-category-active",
      categoryId: "category-second",
      active: false,
    });
    store.dispatch({
      type: "set-category-active",
      categoryId: "category-second",
      active: true,
    });
    const category = store
      .getState()
      .budget.categories.find(
        (candidate) => candidate.id === "category-second",
      );
    expect(category).toMatchObject({
      id: "category-second",
      name: "日用品・消耗品",
      description: "更新",
      shareMode: "inherit",
      active: true,
    });
    expect(category).not.toHaveProperty("selfShareBasisPoints");
    expect(
      store
        .getState()
        .budget.categories.filter((candidate) => candidate.active)
        .map((candidate) => candidate.sortOrder),
    ).toEqual([0, 1]);
  });

  it("deletes an empty category", () => {
    const state = createFixtureState();
    state.budget.categories.push({
      id: "empty",
      name: "空",
      description: "",
      shareMode: "inherit",
      sortOrder: 1,
      active: true,
    });
    const store = new Store(state);
    store.dispatch({ type: "delete-category", categoryId: "empty" });
    expect(store.getState().budget.categories).toHaveLength(1);
  });

  it("moves all items before deleting a populated category", () => {
    const state = createFixtureState();
    state.budget.categories.push({
      id: "move-target",
      name: "移動先",
      description: "",
      shareMode: "inherit",
      sortOrder: 1,
      active: true,
    });
    const store = new Store(state);
    store.dispatch({
      type: "delete-category",
      categoryId: "category-base",
      moveToCategoryId: "move-target",
    });
    expect(
      store
        .getState()
        .budget.items.every((item) => item.categoryId === "move-target"),
    ).toBe(true);
    expect(
      store
        .getState()
        .budget.categories.some((category) => category.id === "category-base"),
    ).toBe(false);
  });

  it("allows disabling the last active category without losing items", () => {
    const store = new Store(createFixtureState());
    store.dispatch({
      type: "set-category-active",
      categoryId: "category-base",
      active: false,
    });
    expect(store.getState().budget.categories[0]?.active).toBe(false);
    expect(store.getState().budget.items).toHaveLength(2);
  });

  it("adds, edits, duplicates, disables, enables, and deletes expenses", () => {
    const store = new Store(createFixtureState());
    store.dispatch({
      type: "add-expense",
      item: {
        id: "expense-new",
        categoryId: "category-base",
        purpose: " 光熱費 ",
        kind: "living-expense",
        scope: "shared",
        amountYen: 20_000,
        cycleValue: 1,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
        shareMode: "custom",
        selfShareBasisPoints: 6000,
        source: { type: "manual" },
        memo: " memo ",
        active: true,
      },
    });
    store.dispatch({
      type: "update-expense",
      itemId: "expense-new",
      changes: {
        categoryId: "category-base",
        purpose: "電気・ガス",
        scope: "self",
        amountYen: 22_000,
        cycleValue: 1,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
        shareMode: "inherit",
        memo: "更新",
        active: true,
      },
    });
    const sourceBeforeDuplicate = JSON.stringify(
      store.getState().budget.items.find((item) => item.id === "expense-new"),
    );
    store.dispatch({
      type: "duplicate-expense",
      itemId: "expense-new",
      newId: "expense-copy",
    });
    expect(
      JSON.stringify(
        store.getState().budget.items.find((item) => item.id === "expense-new"),
      ),
    ).toBe(sourceBeforeDuplicate);
    store.dispatch({
      type: "set-expense-active",
      itemId: "expense-new",
      active: false,
    });
    store.dispatch({
      type: "set-expense-active",
      itemId: "expense-new",
      active: true,
    });
    store.dispatch({ type: "delete-expense", itemId: "expense-new" });
    const copy = store
      .getState()
      .budget.items.find((item) => item.id === "expense-copy");
    expect(copy).toMatchObject({
      id: "expense-copy",
      purpose: "電気・ガス（コピー）",
      amountYen: 22_000,
    });
    expect(
      store.getState().budget.items.some((item) => item.id === "expense-new"),
    ).toBe(false);
  });

  it.each([
    ["inactive category", "living-self", "active category"],
    ["inactive partner", "living-partner", "active partner"],
  ] as const)(
    "rejects duplicate-expense for %s without state, bytes, writer, listener, or source changes",
    (condition, itemId, message) => {
      const initial = createFixtureState();
      if (condition === "inactive category") {
        required(initial.budget.categories[0], "category").active = false;
      } else {
        required(
          initial.members.find((member) => member.role === "partner"),
          "partner",
        ).active = false;
      }
      const sourceBefore = JSON.stringify(
        initial.budget.items.find((item) => item.id === itemId),
      );
      rejectedWithoutEffects(
        { type: "duplicate-expense", itemId, newId: `copy-${itemId}` },
        message,
        initial,
      );
      expect(
        JSON.stringify(initial.budget.items.find((item) => item.id === itemId)),
      ).toBe(sourceBefore);
    },
  );

  it("duplicates a partner expense under an active category and active partner", () => {
    const initial = createFixtureState();
    const store = new Store(initial);
    const sourceBefore = JSON.stringify(
      store
        .getState()
        .budget.items.find((item) => item.id === "living-partner"),
    );
    store.dispatch({
      type: "duplicate-expense",
      itemId: "living-partner",
      newId: "living-partner-copy",
    });
    expect(
      store
        .getState()
        .budget.items.find((item) => item.id === "living-partner-copy"),
    ).toMatchObject({
      id: "living-partner-copy",
      purpose: "相手生活費（コピー）",
      scope: "partner",
    });
    expect(
      JSON.stringify(
        store
          .getState()
          .budget.items.find((item) => item.id === "living-partner"),
      ),
    ).toBe(sourceBefore);
  });

  it("preserves detailed and simple data while switching modes", () => {
    const store = new Store(createFixtureState());
    const before = JSON.stringify(store.getState().budget.items);
    store.dispatch({ type: "set-simple-expense", amountYen: 88_000 });
    store.dispatch({ type: "set-budget-mode", mode: "simple" });
    store.dispatch({ type: "set-budget-mode", mode: "detailed" });
    expect(store.getState().budget.simpleMonthlyExpenseYen).toBe(88_000);
    expect(JSON.stringify(store.getState().budget.items)).toBe(before);
  });

  it("updates household settings without deleting inactive partner data", () => {
    const store = new Store(createFixtureState());
    store.dispatch({
      type: "update-household",
      selfName: "本人A",
      partnerName: "相手B",
      partnerActive: false,
      partnerManualYen: 123_000,
      globalSelfShareBasisPoints: 6000,
    });
    store.dispatch({
      type: "update-household",
      selfName: "本人A",
      partnerName: "相手B",
      partnerActive: true,
      globalSelfShareBasisPoints: 6000,
    });
    const state = store.getState();
    expect(
      state.members.find((member) => member.role === "partner"),
    ).toMatchObject({
      displayName: "相手B",
      active: true,
    });
    expect(
      state.incomeTargets.find((target) => target.memberId === "partner")
        ?.manualYen,
    ).toBe(123_000);
  });

  it.each([
    [
      "single expense monthly overflow on add",
      {
        type: "add-expense",
        item: {
          ...required(createFixtureState().budget.items[0], "fixture item"),
          id: "overflow-add",
          amountYen: Number.MAX_SAFE_INTEGER,
          occurrencesPerCycle: 2,
        },
      },
      createFixtureState(),
      "monthly expense",
    ],
    [
      "single expense monthly overflow on update",
      {
        type: "update-expense",
        itemId: "living-self",
        changes: {
          ...required(createFixtureState().budget.items[0], "fixture item"),
          amountYen: Number.MAX_SAFE_INTEGER,
          occurrencesPerCycle: 2,
        },
      },
      createFixtureState(),
      "monthly expense",
    ],
    [
      "active expense sum overflow",
      {
        type: "add-expense",
        item: {
          ...required(createFixtureState().budget.items[0], "fixture item"),
          id: "sum-overflow",
          amountYen: 2,
        },
      },
      (() => {
        const state = createFixtureState();
        state.budget.mode = "simple";
        state.budget.items = [
          {
            ...required(state.budget.items[0], "fixture item"),
            amountYen: Number.MAX_SAFE_INTEGER - 1,
          },
        ];
        return state;
      })(),
      "household expense",
    ],
    [
      "duplicate expense sum overflow",
      {
        type: "duplicate-expense",
        itemId: "living-self",
        newId: "overflow-copy",
      },
      (() => {
        const state = createFixtureState();
        state.budget.items = [
          {
            ...required(state.budget.items[0], "fixture item"),
            amountYen: Number.MAX_SAFE_INTEGER,
          },
        ];
        return state;
      })(),
      "household expense",
    ],
    [
      "re-enabled expense sum overflow",
      {
        type: "set-expense-active",
        itemId: "overflow-inactive",
        active: true,
      },
      (() => {
        const state = createFixtureState();
        state.budget.items = [
          {
            ...required(state.budget.items[0], "fixture item"),
            amountYen: Number.MAX_SAFE_INTEGER - 1,
          },
          {
            ...required(state.budget.items[0], "fixture item"),
            id: "overflow-inactive",
            amountYen: 2,
            active: false,
          },
        ];
        return state;
      })(),
      "household expense",
    ],
    [
      "household income sum overflow",
      {
        type: "update-manual-income",
        targetId: "budget-income-self",
        amountYen: Number.MAX_SAFE_INTEGER,
      },
      (() => {
        const state = createFixtureState();
        state.links = [];
        required(
          state.incomeTargets.find((target) => target.memberId === "partner"),
          "partner target",
        ).manualYen = Number.MAX_SAFE_INTEGER - 1;
        return state;
      })(),
      "household income",
    ],
  ] as const)(
    "rejects %s before persistence without effects",
    (_label, action, initial, message) => {
      rejectedWithoutEffects(action, message, initial);
    },
  );

  it("persists the exact MAX_SAFE_INTEGER active expense boundary", () => {
    const initial = createFixtureState();
    initial.budget.items = [
      {
        ...required(initial.budget.items[0], "fixture item"),
        amountYen: Number.MAX_SAFE_INTEGER - 1,
      },
    ];
    const writer = { save: vi.fn() };
    const store = new Store(initial, writer);
    store.dispatch({
      type: "add-expense",
      item: {
        ...required(initial.budget.items[0], "fixture item"),
        id: "boundary",
        amountYen: 1,
      },
    });
    expect(writer.save).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "missing category",
      {
        type: "add-expense",
        item: {
          ...required(createFixtureState().budget.items[0], "fixture item"),
          id: "bad-missing-category",
          categoryId: "missing",
        },
      },
      "active category",
    ],
    [
      "partner expense without active partner",
      {
        type: "add-expense",
        item: {
          ...required(createFixtureState().budget.items[0], "fixture item"),
          id: "bad-partner",
          scope: "partner",
        },
      },
      "active partner",
    ],
    [
      "missing expense",
      { type: "delete-expense", itemId: "missing" },
      "expense item is missing",
    ],
    [
      "missing category action",
      { type: "set-category-active", categoryId: "missing", active: false },
      "category is missing",
    ],
    [
      "populated category without move target",
      { type: "delete-category", categoryId: "category-base" },
      "active move target",
    ],
    [
      "manual overwrite of linked income",
      {
        type: "update-manual-income",
        targetId: "budget-income-self",
        amountYen: 1,
      },
      "linked income is read-only",
    ],
    [
      "unlink with a stale manual value",
      {
        type: "unlink-income",
        targetId: "budget-income-self",
        manualYen: 299_999,
      },
      "current linked value",
    ],
  ] as const)("rejects %s without effects", (_label, action, message) => {
    if (_label === "partner expense without active partner") {
      const initial = createFixtureState();
      required(
        initial.members.find((member) => member.role === "partner"),
        "partner",
      ).active = false;
      rejectedWithoutEffects(action, message, initial);
      return;
    }
    rejectedWithoutEffects(action, message);
  });

  it("rejects invalid category share before persistence", () => {
    rejectedWithoutEffects(
      {
        type: "update-category",
        categoryId: "category-base",
        changes: {
          name: "基本生活費",
          description: "fixture",
          shareMode: "custom",
          selfShareBasisPoints: 10_001,
        },
      },
      "0 to 10000",
    );
  });

  it("rejects re-enabling an item under an inactive category without effects", () => {
    const initial = createFixtureState();
    required(initial.budget.categories[0], "category").active = false;
    required(initial.budget.items[0], "item").active = false;
    const writer = { save: vi.fn() };
    const listener = vi.fn();
    const store = new Store(initial, writer);
    store.subscribe(listener);
    const before = JSON.stringify(store.getState());
    expect(() =>
      store.dispatch({
        type: "set-expense-active",
        itemId: "living-self",
        active: true,
      }),
    ).toThrow("active category");
    expect(JSON.stringify(store.getState())).toBe(before);
    expect(writer.save).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it("validates schema version 2 invariants", () => {
    const state = createFixtureState();
    required(state.budget.categories[0], "category").sortOrder = 4;
    expect(() => validateAppState(state)).toThrow(
      "sortOrder must be continuous",
    );
  });
});

function payroll(overrides: Partial<PayrollPlan> = {}): PayrollPlan {
  return {
    id: "payroll-self-2026",
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 320_000,
    taxableAllowanceMonthlyYen: 20_000,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 10_000,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: null,
      roundTripDistanceKmTenths: null,
      fuelEfficiencyKmPerLiterTenths: null,
      gasolinePriceYenPerLiter: null,
    },
    commutingAllowanceMode: "legacy-monthly",
    nonTaxableCommutingAllowanceYenPerWorkday: 800,
    bonuses: [],
    ...overrides,
  };
}

function completeTakeHomePlan() {
  const plan = createCalculatedTakeHomePlan({
    id: "take-home-self-2026",
    memberId: "member-self",
    targetYear: 2026,
  });
  plan.inputMode = "monthly";
  plan.compensation.monthlyTaxableSalaryYen = 1;
  plan.compensation.annualTaxableSalaryYen = 1;
  plan.socialInsurance.mode = "manual";
  plan.socialInsurance.standardRemunerationMode = "manual-total";
  plan.socialInsurance.manual = {
    annualHealthInsuranceYen: 0,
    annualCareInsuranceYen: 0,
    annualAdditionalInsuranceYen: 0,
    annualPensionYen: 0,
    annualEmploymentInsuranceYen: 0,
    annualOtherStatutoryDeductionYen: 0,
  };
  plan.residentTax.mode = "manual-annual";
  plan.residentTax.annualResidentTaxYen = 0;
  plan.residentTax.zeroYenConfirmed = true;
  return plan;
}

function workflowState(): AppState {
  const state = createInitialState();
  state.payrollPlans = [payroll()];
  state.takeHomePlans = [completeTakeHomePlan()];
  state.takeHomeCompensationBindings = [
    {
      takeHomePlanId: "take-home-self-2026",
      payrollPlanId: "payroll-self-2026",
      active: true,
    },
  ];
  return state;
}

describe("保存日の給与連携", () => {
  it.each(["simple", "detailed"] as const)("表示年で検証する %s", (mode) => {
    const s = workflowState();
    required(s.members[1], "partner").active = true;
    s.budget.mode = mode;
    s.budgetIncomePolicies = [
      { targetId: "budget-income-self", mode: "auto-take-home" },
    ];
    const writer = { save: vi.fn() },
      listener = vi.fn();
    let day = "2026-08-21";
    const store = new Store(
      s,
      writer,
      undefined,
      undefined,
      false,
      false,
      () => day,
    );
    store.subscribe(listener);
    const action = {
      type: "update-manual-income",
      targetId: "budget-income-partner",
      amountYen: Number.MAX_SAFE_INTEGER,
    } as const;
    const original = store.getState();
    expect(() => store.dispatch(action)).toThrow("household income");
    expect(store.getState()).toBe(original);
    expect(store.getSaveGeneration()).toBe(0);
    expect(writer.save).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    store.dispatch({ ...action, amountYen: 100 });
    day = "2027-08-21";
    store.dispatch(action);
    expect(writer.save).toHaveBeenCalledTimes(2);
  });
  it("年越し待機は同期確定前に止める", async () => {
    let day = "2026-12-31";
    const commit = vi.fn(),
      save = vi.fn(),
      listener = vi.fn();
    const store = new Store(
      createInitialState(),
      { save },
      undefined,
      async (write) => {
        await Promise.resolve();
        day = "2027-01-01";
        const result = write();
        commit();
        return result;
      },
      true,
      true,
      () => day,
    );
    store.subscribe(listener);
    const action = { type: "set-backup-reminder-interval", days: 7 } as const;
    await expect(store.dispatchFromUi(action, 0, false, day)).rejects.toThrow(
      "基準日",
    );
    expect(commit).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSaveGeneration()).toBe(0);
    await store.dispatchFromUi(action, 0, false, day);
    expect(commit).toHaveBeenCalledOnce();
  });
});
it("手取り画面の表示日とゲート通過日が異なる解除は保存しない", async () => {
  const save = vi.fn(),
    commit = vi.fn(),
    notify = vi.fn();
  let day = "2026-12-31";
  const store = new Store(
    createFixtureState(),
    { save },
    undefined,
    async (write) => {
      await Promise.resolve();
      day = "2027-01-01";
      const result = write();
      commit();
      return result;
    },
    true,
    false,
    () => day,
  );
  store.subscribe(notify);
  const before = store.getState();
  const unlink = {
    type: "unlink-income",
    targetId: "budget-income-self",
    manualYen: 300000,
    referenceDate: day,
  } as const;
  await expect(store.dispatchFromUi(unlink)).rejects.toThrow("基準日");
  expect(store.getState()).toBe(before);
  expect(store.getSaveGeneration()).toBe(0);
  expect(save).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  await store.dispatchFromUi({ ...unlink, referenceDate: day });
  expect(commit).toHaveBeenCalledOnce();
});

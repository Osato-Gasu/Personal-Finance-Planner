import { describe, expect, it } from "vitest";
import {
  calculateBudgetSummary,
  compareMonthlyExpense,
  effectiveSelfShareBasisPoints,
  monthlyExpenseRoundedYenOrNull,
  monthlyExpenseYen,
  tryCalculateBudgetSummary,
} from "../src/domain/budget";
import { validateAppState, type ExpenseItem } from "../src/domain/state";
import { createFixtureState } from "./fixtures/state";

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function expense(overrides: Partial<ExpenseItem> = {}): ExpenseItem {
  return {
    id: "expense",
    categoryId: "category-base",
    purpose: "費目",
    kind: "living-expense",
    scope: "shared",
    amountYen: 1_000,
    cycleValue: 1,
    cycleUnit: "month",
    occurrencesPerCycle: 1,
    shareMode: "inherit",
    source: { type: "manual" },
    memo: "",
    active: true,
    ...overrides,
  };
}

function stateWith(items: ExpenseItem[]) {
  const state = createFixtureState();
  state.budget.items = items;
  state.links = [];
  required(
    state.incomeTargets.find((target) => target.memberId === "self"),
    "self target",
  ).manualYen = 300_000;
  required(
    state.incomeTargets.find((target) => target.memberId === "partner"),
    "partner target",
  ).manualYen = 200_000;
  validateAppState(state);
  return state;
}

describe("expense normalization", () => {
  it.each([
    [4_500, 2, "month", 1, 2_250],
    [120_000, 3, "year", 1, 3_333],
    [500, 1, "week", 3, 6_522],
    [80_000, 1, "month", 1, 80_000],
  ] as const)(
    "normalizes %s yen every %s %s with %s occurrences",
    (amountYen, cycleValue, cycleUnit, occurrencesPerCycle, expected) => {
      expect(
        Math.round(
          monthlyExpenseYen(
            expense({
              amountYen,
              cycleValue,
              cycleUnit,
              occurrencesPerCycle,
            }),
          ),
        ),
      ).toBe(expected);
    },
  );

  it.each([
    ["day", 1],
    ["week", 1],
    ["month", 12],
    ["year", 1],
  ] as const)("supports the %s boundary", (cycleUnit, cycleValue) => {
    expect(
      monthlyExpenseYen(expense({ cycleUnit, cycleValue })),
    ).toBeGreaterThan(0);
  });

  it.each([
    ["cycleValue", { cycleValue: 0 }],
    ["occurrencesPerCycle", { occurrencesPerCycle: 0 }],
    ["cycleValue", { cycleValue: 1.5 }],
    ["occurrencesPerCycle", { occurrencesPerCycle: 1.5 }],
  ] as const)("rejects invalid %s", (_field, override) => {
    expect(() => monthlyExpenseYen(expense(override))).toThrow();
  });

  it("rejects overflow", () => {
    expect(() =>
      monthlyExpenseYen(
        expense({
          amountYen: Number.MAX_SAFE_INTEGER,
          occurrencesPerCycle: Number.MAX_SAFE_INTEGER,
          cycleUnit: "day",
        }),
      ),
    ).toThrow("supported monetary range");
  });
});

describe("share allocation and budget summary", () => {
  it.each([
    [5000, 50_000, 50_000],
    [6000, 60_000, 40_000],
    [0, 0, 100_000],
    [10_000, 100_000, 0],
    [3330, 33_300, 66_700],
  ])("allocates global %s basis points", (basisPoints, self, partner) => {
    const state = stateWith([expense({ amountYen: 100_000 })]);
    state.budget.globalSelfShareBasisPoints = basisPoints;
    const summary = calculateBudgetSummary(state);
    expect(summary.self.expenseYen).toBe(self);
    expect(summary.partner.expenseYen).toBe(partner);
    expect(summary.self.expenseYen + summary.partner.expenseYen).toBe(
      summary.householdExpenseYen,
    );
  });

  it("uses item custom before category custom before global", () => {
    const state = stateWith([
      expense({
        amountYen: 100_000,
        shareMode: "custom",
        selfShareBasisPoints: 7000,
      }),
    ]);
    state.budget.globalSelfShareBasisPoints = 4000;
    const category = required(state.budget.categories[0], "category");
    category.shareMode = "custom";
    category.selfShareBasisPoints = 6000;
    expect(
      effectiveSelfShareBasisPoints(
        state,
        required(state.budget.items[0], "item"),
        category,
      ),
    ).toBe(7000);
    expect(calculateBudgetSummary(state).self.expenseYen).toBe(70_000);
    const item = required(state.budget.items[0], "item");
    item.shareMode = "inherit";
    delete item.selfShareBasisPoints;
    expect(calculateBudgetSummary(state).self.expenseYen).toBe(60_000);
    category.shareMode = "inherit";
    delete category.selfShareBasisPoints;
    expect(calculateBudgetSummary(state).self.expenseYen).toBe(40_000);
  });

  it("keeps rounded member totals equal to the household total", () => {
    const state = stateWith([
      expense({ id: "a", amountYen: 1, cycleUnit: "week" }),
      expense({ id: "b", amountYen: 1, cycleUnit: "day" }),
    ]);
    state.budget.globalSelfShareBasisPoints = 3330;
    const summary = calculateBudgetSummary(state);
    expect(summary.self.expenseYen + summary.partner.expenseYen).toBe(
      summary.householdExpenseYen,
    );
  });

  it("separates self and partner expenses", () => {
    const state = stateWith([
      expense({ id: "self", scope: "self", amountYen: 10_000 }),
      expense({ id: "partner", scope: "partner", amountYen: 20_000 }),
    ]);
    const summary = calculateBudgetSummary(state);
    expect(summary.self.expenseYen).toBe(10_000);
    expect(summary.partner.expenseYen).toBe(20_000);
  });

  it("makes self responsible for shared costs and excludes partner costs when partner is inactive", () => {
    const state = stateWith([
      expense({ id: "shared", scope: "shared", amountYen: 10_000 }),
      expense({ id: "self", scope: "self", amountYen: 20_000 }),
      expense({ id: "partner", scope: "partner", amountYen: 30_000 }),
    ]);
    required(
      state.members.find((member) => member.role === "partner"),
      "partner",
    ).active = false;
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(30_000);
    expect(summary.self.expenseYen).toBe(30_000);
    expect(summary.partner.expenseYen).toBe(0);
    expect(summary.householdIncomeYen).toBe(300_000);
  });

  it("excludes inactive categories and items", () => {
    const state = stateWith([
      expense({ id: "active", amountYen: 10_000 }),
      expense({ id: "inactive", amountYen: 20_000, active: false }),
    ]);
    expect(calculateBudgetSummary(state).householdExpenseYen).toBe(10_000);
    required(state.budget.categories[0], "category").active = false;
    expect(calculateBudgetSummary(state).householdExpenseYen).toBe(0);
  });

  it("reports category totals", () => {
    const state = stateWith([expense({ amountYen: 100_000 })]);
    expect(calculateBudgetSummary(state).categories).toMatchObject([
      {
        categoryId: "category-base",
        householdExpenseYen: 100_000,
        selfExpenseYen: 50_000,
        partnerExpenseYen: 50_000,
        householdSharePercent: 100,
      },
    ]);
  });

  it("uses only simple input in simple mode and preserves detail data", () => {
    const state = stateWith([expense({ amountYen: 100_000 })]);
    state.budget.mode = "simple";
    state.budget.simpleMonthlyExpenseYen = 40_000;
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(40_000);
    expect(state.budget.items).toHaveLength(1);
  });

  it("allows negative remaining and labels division by zero as uncomputed", () => {
    const state = stateWith([expense({ amountYen: 600_000 })]);
    const summary = calculateBudgetSummary(state);
    expect(summary.householdRemainingYen).toBe(-100_000);
    expect(summary.overspent).toBe(true);
    state.incomeTargets.forEach((target) => (target.manualYen = 0));
    expect(calculateBudgetSummary(state).spendingRatePercent).toBeNull();
  });

  it("keeps unresolved linked income uncomputed instead of zero", () => {
    const state = stateWith([expense({ amountYen: 100_000 })]);
    state.links.push({
      id: "broken",
      targetId: "budget-income-self",
      sourceType: "take-home-result",
      sourceId: "missing",
      field: "averageMonthlyTakeHomeYen",
      active: true,
    });
    const summary = calculateBudgetSummary(state);
    expect(summary.self.incomeYen).toBeNull();
    expect(summary.self.remainingYen).toBeNull();
    expect(summary.householdRemainingYen).toBeNull();
  });

  it("does not include contribution sources in living expenses", () => {
    const state = stateWith([expense({ amountYen: 10_000 })]);
    required(state.contributionSources[0], "contribution").amountYen = 900_000;
    expect(calculateBudgetSummary(state).householdExpenseYen).toBe(10_000);
  });

  it("accepts the exact MAX_SAFE_INTEGER household expense boundary", () => {
    const state = stateWith([
      expense({ id: "near-max", amountYen: Number.MAX_SAFE_INTEGER - 1 }),
      expense({ id: "boundary", amountYen: 1 }),
    ]);
    expect(calculateBudgetSummary(state).householdExpenseYen).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it("rejects overflow in the sum of individually calculable expenses", () => {
    const state = stateWith([
      expense({ id: "max", amountYen: Number.MAX_SAFE_INTEGER }),
      expense({ id: "overflow", amountYen: 1 }),
    ]);
    expect(() => calculateBudgetSummary(state)).toThrow(
      "household expense exceeds the supported monetary range",
    );
    expect(tryCalculateBudgetSummary(state)).toMatchObject({
      status: "out-of-range",
    });
  });

  it("rejects overflow in the active household income sum", () => {
    const state = stateWith([]);
    required(
      state.incomeTargets.find((target) => target.memberId === "self"),
      "self target",
    ).manualYen = Number.MAX_SAFE_INTEGER;
    required(
      state.incomeTargets.find((target) => target.memberId === "partner"),
      "partner target",
    ).manualYen = Number.MAX_SAFE_INTEGER - 1;
    expect(() => calculateBudgetSummary(state)).toThrow(
      "household income exceeds the supported monetary range",
    );
  });
});

function exactRationalRoundedShare(
  amountYen: number,
  basisPoints: number,
): number {
  const numerator = BigInt(amountYen) * BigInt(basisPoints);
  const quotient = numerator / 10_000n;
  const remainder = numerator % 10_000n;
  return Number(remainder >= 5_000n ? quotient + 1n : quotient);
}

describe("exact integer-yen share allocation boundaries (TASK-069)", () => {
  it("matches exact rational rounding at MAX_SAFE_INTEGER x 227bp in detailed and simple modes", () => {
    const expectedSelf = exactRationalRoundedShare(
      Number.MAX_SAFE_INTEGER,
      227,
    );
    expect(expectedSelf).toBe(204_463_423_082_620);
    const expectedPartner = Number.MAX_SAFE_INTEGER - expectedSelf;

    const detailedState = stateWith([
      expense({ amountYen: Number.MAX_SAFE_INTEGER }),
    ]);
    detailedState.budget.globalSelfShareBasisPoints = 227;
    const detailed = calculateBudgetSummary(detailedState);
    expect(detailed.householdExpenseYen).toBe(Number.MAX_SAFE_INTEGER);
    expect(detailed.self.expenseYen).toBe(expectedSelf);
    expect(detailed.partner.expenseYen).toBe(expectedPartner);
    expect(detailed.self.expenseYen + detailed.partner.expenseYen).toBe(
      detailed.householdExpenseYen,
    );
    expect(detailed.categories[0]).toMatchObject({
      householdExpenseYen: Number.MAX_SAFE_INTEGER,
      selfExpenseYen: expectedSelf,
      partnerExpenseYen: expectedPartner,
    });

    const simpleState = stateWith([]);
    simpleState.budget.mode = "simple";
    simpleState.budget.simpleMonthlyExpenseYen = Number.MAX_SAFE_INTEGER;
    simpleState.budget.globalSelfShareBasisPoints = 227;
    const simple = calculateBudgetSummary(simpleState);
    expect(simple.householdExpenseYen).toBe(Number.MAX_SAFE_INTEGER);
    expect(simple.self.expenseYen).toBe(expectedSelf);
    expect(simple.partner.expenseYen).toBe(expectedPartner);
    expect(simple.self.expenseYen + simple.partner.expenseYen).toBe(
      simple.householdExpenseYen,
    );
  });

  it.each([
    [Number.MAX_SAFE_INTEGER, 0],
    [Number.MAX_SAFE_INTEGER, 1],
    [Number.MAX_SAFE_INTEGER, 227],
    [Number.MAX_SAFE_INTEGER, 5_000],
    [Number.MAX_SAFE_INTEGER, 9_999],
    [Number.MAX_SAFE_INTEGER, 10_000],
    [1, 4_999],
    [1, 5_000],
    [1, 5_001],
    [3, 5_000],
    [0, 5_000],
  ])(
    "matches independent rational expectation for %s yen x %s bp",
    (amountYen, basisPoints) => {
      const expectedSelf = exactRationalRoundedShare(amountYen, basisPoints);
      const expectedPartner = amountYen - expectedSelf;
      const state = stateWith([expense({ amountYen })]);
      state.budget.globalSelfShareBasisPoints = basisPoints;
      const summary = calculateBudgetSummary(state);
      expect(summary.self.expenseYen).toBe(expectedSelf);
      expect(summary.partner.expenseYen).toBe(expectedPartner);
      expect(summary.self.expenseYen + summary.partner.expenseYen).toBe(
        summary.householdExpenseYen,
      );
      expect(summary.categories[0]).toMatchObject({
        householdExpenseYen: amountYen,
        selfExpenseYen: expectedSelf,
        partnerExpenseYen: expectedPartner,
      });
    },
  );

  it("aggregates multiple integer items before rounding to yen", () => {
    const state = stateWith([
      expense({
        id: "a",
        amountYen: 1,
        shareMode: "custom",
        selfShareBasisPoints: 2_500,
      }),
      expense({
        id: "b",
        amountYen: 1,
        shareMode: "custom",
        selfShareBasisPoints: 2_500,
      }),
    ]);
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(2);
    expect(summary.self.expenseYen).toBe(1);
    expect(summary.partner.expenseYen).toBe(1);
    expect(summary.categories[0]).toMatchObject({
      householdExpenseYen: 2,
      selfExpenseYen: 1,
      partnerExpenseYen: 1,
    });
  });

  it("does not prematurely round fractional monthly conversions combined with integer items", () => {
    const state = stateWith([
      expense({ id: "int", amountYen: 1, cycleUnit: "month" }),
      expense({ id: "yr", amountYen: 6, cycleUnit: "year" }),
    ]);
    state.budget.globalSelfShareBasisPoints = 5_000;
    // monthly = 1 + 0.5 = 1.5 -> household rounds to 2
    // self = 0.5 + 0.25 = 0.75 -> self rounds to 1, partner = 1
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(2);
    expect(summary.self.expenseYen).toBe(1);
    expect(summary.partner.expenseYen).toBe(1);
    expect(summary.categories[0]).toMatchObject({
      householdExpenseYen: 2,
      selfExpenseYen: 1,
      partnerExpenseYen: 1,
    });
  });

  it("rejects out-of-range amounts and basis points without clamping or zeroing", () => {
    const negativeSimple = stateWith([]);
    negativeSimple.budget.mode = "simple";
    negativeSimple.budget.simpleMonthlyExpenseYen = -1;
    expect(tryCalculateBudgetSummary(negativeSimple)).toMatchObject({
      status: "out-of-range",
    });

    const overMaxSimple = stateWith([]);
    overMaxSimple.budget.mode = "simple";
    overMaxSimple.budget.simpleMonthlyExpenseYen = Number.MAX_SAFE_INTEGER + 1;
    expect(tryCalculateBudgetSummary(overMaxSimple)).toMatchObject({
      status: "out-of-range",
    });

    const overBp = stateWith([expense({ amountYen: 10_000 })]);
    overBp.budget.globalSelfShareBasisPoints = 10_001;
    expect(tryCalculateBudgetSummary(overBp)).toMatchObject({
      status: "out-of-range",
    });

    const negativeBp = stateWith([expense({ amountYen: 10_000 })]);
    negativeBp.budget.globalSelfShareBasisPoints = -1;
    expect(tryCalculateBudgetSummary(negativeBp)).toMatchObject({
      status: "out-of-range",
    });
  });

  it("rounds exact 0.5-yen boundary when combining integer and annual items at 6000bp", () => {
    const state = stateWith([
      expense({ id: "monthly-1", amountYen: 1, cycleUnit: "month" }),
      expense({ id: "annual-138", amountYen: 138, cycleUnit: "year" }),
    ]);
    state.budget.globalSelfShareBasisPoints = 6_000;
    // monthly = 1 + 138/12 = 12.5 -> household 13
    // self = 12.5 * 0.6 = 7.5 -> self 8, partner 5
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(13);
    expect(summary.self.expenseYen).toBe(8);
    expect(summary.partner.expenseYen).toBe(5);
    expect(summary.categories[0]).toMatchObject({
      householdExpenseYen: 13,
      selfExpenseYen: 8,
      partnerExpenseYen: 5,
    });
  });

  it("preserves fractional monthly remainders near MAX_SAFE_INTEGER and rejects overflow", () => {
    const nearMax = stateWith([
      expense({
        id: "base",
        amountYen: Number.MAX_SAFE_INTEGER - 1,
        cycleUnit: "month",
      }),
      expense({ id: "q1", amountYen: 3, cycleUnit: "year" }),
      expense({ id: "q2", amountYen: 3, cycleUnit: "year" }),
      expense({ id: "q3", amountYen: 3, cycleUnit: "year" }),
    ]);
    nearMax.budget.globalSelfShareBasisPoints = 10_000;
    const summary = calculateBudgetSummary(nearMax);
    expect(summary.householdExpenseYen).toBe(Number.MAX_SAFE_INTEGER);
    expect(summary.self.expenseYen).toBe(Number.MAX_SAFE_INTEGER);
    expect(summary.partner.expenseYen).toBe(0);
    expect(summary.categories[0]).toMatchObject({
      householdExpenseYen: Number.MAX_SAFE_INTEGER,
      selfExpenseYen: Number.MAX_SAFE_INTEGER,
      partnerExpenseYen: 0,
    });

    const overflow = stateWith([
      expense({
        id: "base",
        amountYen: Number.MAX_SAFE_INTEGER - 1,
        cycleUnit: "month",
      }),
      expense({ id: "q1", amountYen: 3, cycleUnit: "year" }),
      expense({ id: "q2", amountYen: 3, cycleUnit: "year" }),
      expense({ id: "q3", amountYen: 3, cycleUnit: "year" }),
      expense({ id: "q4", amountYen: 3, cycleUnit: "year" }),
      expense({ id: "q5", amountYen: 3, cycleUnit: "year" }),
    ]);
    overflow.budget.globalSelfShareBasisPoints = 0;
    expect(tryCalculateBudgetSummary(overflow)).toMatchObject({
      status: "out-of-range",
    });
  });

  it("computes finite category householdSharePercent even when rational denominators exceed Number.MAX_VALUE", () => {
    const primes: number[] = [];
    for (let candidate = 1_001; primes.length < 105; candidate += 2) {
      let isPrime = true;
      for (let divisor = 3; divisor * divisor <= candidate; divisor += 2) {
        if (candidate % divisor === 0) {
          isPrime = false;
          break;
        }
      }
      if (isPrime) primes.push(candidate);
    }

    const items: ExpenseItem[] = primes.map((prime, index) =>
      expense({
        id: `prime-${String(index)}`,
        categoryId: "category-base",
        amountYen: prime + 1,
        cycleValue: prime,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
      }),
    );
    items.push(
      expense({
        id: "cat-b-item",
        categoryId: "category-b",
        amountYen: 105,
        cycleValue: 1,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
      }),
    );

    const state = createFixtureState();
    state.budget.categories.push({
      id: "category-b",
      name: "費目B",
      description: "",
      shareMode: "inherit",
      sortOrder: 1,
      active: true,
    });
    state.budget.items = items;
    state.links = [];
    validateAppState(state);

    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(210);
    const catA = required(
      summary.categories.find((c) => c.categoryId === "category-base"),
      "category A",
    );
    const catB = required(
      summary.categories.find((c) => c.categoryId === "category-b"),
      "category B",
    );
    expect(Number.isFinite(catA.householdSharePercent)).toBe(true);
    expect(Number.isFinite(catB.householdSharePercent)).toBe(true);
    expect(catA.householdSharePercent).toBeCloseTo(50.019, 2);
    expect(catB.householdSharePercent).toBeCloseTo(49.981, 2);
  });

  it("matches single-item monthlyExpenseYen rounding with aggregate summary at 7.5 yen (18 yen x 5 / year)", () => {
    const item = expense({
      id: "annual-18x5",
      amountYen: 18,
      cycleValue: 1,
      cycleUnit: "year",
      occurrencesPerCycle: 5,
    });
    expect(monthlyExpenseYen(item)).toBe(7.5);
    expect(Math.round(monthlyExpenseYen(item))).toBe(8);
    const state = stateWith([item]);
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(8);
    expect(summary.categories[0]?.householdExpenseYen).toBe(8);
  });

  it("matches single-item rounded display with aggregate summary at MAX_SAFE_INTEGER / 3 months", () => {
    const item = expense({
      id: "max-div-3",
      amountYen: Number.MAX_SAFE_INTEGER,
      cycleValue: 3,
      cycleUnit: "month",
      occurrencesPerCycle: 1,
    });
    const expected = 3_002_399_751_580_330;
    expect(monthlyExpenseRoundedYenOrNull(item)).toBe(expected);
    const state = stateWith([item]);
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(expected);
    expect(summary.categories[0]?.householdExpenseYen).toBe(expected);
  });

  it("accepts in-range daily expense whose float approximation rounds to 2^53", () => {
    const item = expense({
      id: "in-range-near-max",
      amountYen: Number.MAX_SAFE_INTEGER,
      cycleValue: 9_007_199_254_690_366,
      cycleUnit: "day",
      occurrencesPerCycle: 295_930_487_433_101,
    });
    const state = stateWith([item]);
    expect(monthlyExpenseYen(item)).toBeLessThanOrEqual(
      Number.MAX_SAFE_INTEGER,
    );
    expect(monthlyExpenseRoundedYenOrNull(item)).toBe(Number.MAX_SAFE_INTEGER);
    const summary = calculateBudgetSummary(state);
    expect(summary.householdExpenseYen).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("sorts monthly expenses by exact unrounded rational values near MAX_SAFE_INTEGER", () => {
    const itemA = expense({
      id: "A",
      amountYen: 7_505_999_378_950_686,
      cycleValue: 5,
      cycleUnit: "month",
      occurrencesPerCycle: 3,
    });
    const itemB = expense({
      id: "B",
      amountYen: 4_503_599_627_370_411,
      cycleValue: 1,
      cycleUnit: "month",
      occurrencesPerCycle: 1,
    });
    expect(monthlyExpenseRoundedYenOrNull(itemA)).toBe(4_503_599_627_370_412);
    expect(monthlyExpenseRoundedYenOrNull(itemB)).toBe(4_503_599_627_370_411);
    const sorted = [itemA, itemB].sort(compareMonthlyExpense);
    expect(sorted.map((item) => item.id)).toEqual(["B", "A"]);
  });
});

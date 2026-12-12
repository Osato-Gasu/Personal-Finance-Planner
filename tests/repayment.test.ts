import { describe, expect, it } from "vitest";
import {
  normalizeLiving,
  simulateRepayment,
  type RepaymentPlan,
} from "../src/domain/repayment";
import {
  repaymentBudgetSource,
  repaymentNisaBalances,
} from "../src/domain/repayment-context";
import { createFixtureState } from "./fixtures/state";

function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Fixture is missing");
  return value;
}

function fixture(): RepaymentPlan {
  return {
    cutoff: "2026-02-28",
    cash: 100_000,
    defaults: {
      income: 250_000,
      living: 180_000,
      nisa: 30_000,
      ideco: 0,
      regularBudget: 40_000,
      extraBudget: 60_000,
    },
    overrides: {},
    loans: [
      {
        name: "合成ローン",
        principal: 300_000,
        rateBasisPoints: 0,
        confirmedInterest: 0,
        accruedInterest: 0,
        monthly: 40_000,
        firstDate: "2026-03-01",
        day: 31,
        overrides: {},
      },
    ],
    bonuses: [{ date: "2026-03-05", amount: 100_000 }],
    extras: [{ date: "2026-03-09", amount: 60_000, loan: 0 }],
  };
}

describe("TASK-051 月別の積立・返済", () => {
  it("14万円、賞与・追加なし10万円、別月の各日付に一度だけ計上", () => {
    const plan = fixture();
    expect(simulateRepayment(plan).months[0]).toMatchObject({
      cash: 140_000n,
      bonus: 100_000n,
      paid: 100_000n,
    });
    expect(
      simulateRepayment({ ...plan, bonuses: [], extras: [] }).months[0],
    ).toMatchObject({ cash: 100_000n, paid: 40_000n });
    const { months } = simulateRepayment({
      ...plan,
      extras: [{ date: "2026-04-01", amount: 60_000, loan: 0 }],
    });
    expect(months[0]).toMatchObject({
      cash: 200_000n,
      bonus: 100_000n,
      paid: 40_000n,
    });
    expect(months[1]).toMatchObject({
      cash: 140_000n,
      bonus: 0n,
      paid: 100_000n,
    });
    expect(months[2]).toMatchObject({
      cash: 140_000n,
      bonus: 0n,
      paid: 40_000n,
    });
  });

  it("生活費から既存返済・積立を一度だけ除き、明示0は翌月へ持ち越さない", () => {
    const plan = fixture();
    plan.defaults.living = normalizeLiving(200_000, 15_000, 0, 0);
    plan.overrides = { "2026-04": { living: 0, nisa: 0, ideco: 5_000 } };
    present(plan.loans[0]).overrides = { "2026-04": 0 };
    const { months } = simulateRepayment({ ...plan, bonuses: [], extras: [] });
    expect(months.slice(0, 3).map((m) => [m.cash, m.nisa, m.paid])).toEqual([
      [95_000n, 30_000, 40_000n],
      [340_000n, 0, 0n],
      [335_000n, 30_000, 40_000n],
    ]);
    expect(normalizeLiving(200_000, 15_000, 10_000, 5_000)).toBe(170_000);
    expect(() => normalizeLiving(1, 2, 0, 0)).toThrow();
    expect(() =>
      simulateRepayment({
        ...plan,
        defaults: { ...plan.defaults, income: NaN },
      }),
    ).toThrow();
  });

  it("過払いを止め、未充当は現預金に残す", () => {
    const plan = fixture();
    Object.assign(present(plan.loans[0]), {
      principal: 30_000,
      confirmedInterest: 200,
    });
    const result = simulateRepayment({ ...plan, bonuses: [], extras: [] });
    expect(result.months[0]).toMatchObject({
      paid: 30_200n,
      interest: 200n,
      unused: 9_800n,
      cash: 109_800n,
      balance: 0n,
    });
    expect(result).toMatchObject({
      payoff: "2026-03-01",
      totalPaid: 30_200n,
      totalInterest: 200n,
    });
  });

  it.each([
    [1_644, 12_739n],
    [0, 11_095n],
  ])("ACT/365と経過利息 %i", (accruedInterest, interest) => {
    const plan = fixture();
    Object.assign(present(plan.loans[0]), {
      firstDate: "2026-02-27",
      principal: 1_000_000,
      rateBasisPoints: 1_500,
      accruedInterest,
    });
    const { months } = simulateRepayment({
      ...plan,
      cutoff: "2026-01-31",
      bonuses: [],
      extras: [],
    });
    expect(months[0]).toMatchObject({
      paid: 40_000n,
      interest,
      principal: 40_000n - interest,
    });
  });

  it("円未満繰越と31日への復帰を厳密に確認し、完済時のみ端数を落とす", () => {
    const plan = fixture();
    Object.assign(present(plan.loans[0]), {
      firstDate: "2026-02-28",
      principal: 10_000,
      rateBasisPoints: 100,
      monthly: 7,
      overrides: { "2026-03": 11_000 },
    });
    const result = simulateRepayment({
      ...plan,
      cutoff: "2026-01-31",
      bonuses: [],
      extras: [],
    });
    expect(result.months[0]).toMatchObject({
      paid: 7n,
      interest: 7n,
      principal: 0n,
    });
    expect(result.months[1]).toMatchObject({
      paid: 10_009n,
      interest: 9n,
      principal: 10_000n,
      unpaidInterest: 0n,
    });
    expect(result).toMatchObject({ payoff: "2026-03-31", totalInterest: 16n });
  });

  it("閏年の月末補正、同日優先、利息不足、借入先の和、予算不足と赤字を区別", () => {
    const plan = fixture();
    Object.assign(present(plan.loans[0]), {
      firstDate: "2028-01-31",
      principal: 5_000,
      confirmedInterest: 300,
      rateBasisPoints: 0,
      monthly: 100,
    });
    plan.loans = [
      ...plan.loans,
      {
        ...present(plan.loans[0]),
        name: "別借入",
        principal: 10_000,
        confirmedInterest: 0,
      },
    ];
    plan.defaults.regularBudget = 150;
    plan.defaults.extraBudget = 0;
    const result = simulateRepayment({
      ...plan,
      cutoff: "2027-12-31",
      bonuses: [],
      extras: [{ date: "2028-02-29", amount: 6_000, loan: 0 }],
    });
    expect(result.months[0]).toMatchObject({
      interest: 100n,
      principal: 100n,
      regularShortfall: 50n,
    });
    expect(result.months[1]).toMatchObject({
      paid: 5_300n,
      interest: 200n,
      principal: 5_100n,
      unused: 900n,
      regularPaid: 200n,
      extraPaid: 5_100n,
      extraShortfall: 6_000n,
      cash: 174_500n,
    });
    expect(result.byLoan[0]?.payoff).toBe("2028-02-29");
    expect(result.byLoan[1]?.payoff).toBe("2036-04-30");
    expect(result.payoff).toBe("2036-04-30");
    for (const row of result.months) {
      expect(row.paid).toBe(row.principal + row.interest);
      for (const key of [
        "paid",
        "principal",
        "interest",
        "unused",
        "balance",
        "unpaidInterest",
      ] as const)
        expect(row[key]).toBe(
          row.byLoan.reduce((sum, loan) => sum + loan[key], 0n),
        );
    }
  });

  it("360か月以内で完済しない場合は完済総額を出さず、赤字はそのまま表示する", () => {
    const plan = fixture();
    plan.defaults.income = 0;
    Object.assign(present(plan.loans[0]), {
      monthly: 10,
      rateBasisPoints: 1_500,
    });
    const result = simulateRepayment({ ...plan, bonuses: [], extras: [] });
    expect(result.months).toHaveLength(360);
    expect(result.months[0]?.cash).toBe(-110_010n);
    expect(result).toMatchObject({
      payoff: null,
      totalPaid: null,
      totalInterest: null,
    });
  });

  it("家計の人物を厳密に選び、計画照合できないNISAを未計算にする", () => {
    const state = createFixtureState();
    expect(repaymentBudgetSource(state, "unknown", "2026-03")).toBeNull();
    expect(repaymentBudgetSource(state, "self", "2026-13")).toBeNull();
    expect(repaymentBudgetSource(state, "self", "2026-03")?.income).toBe(
      300_000,
    );
    const months = [
      { month: "2026-03", nisa: 10_000 },
      { month: "2026-04", nisa: 0 },
    ];
    expect(repaymentNisaBalances(state, "self", months).size).toBe(0);
    present(state.members[0]).birthDate = "1990-01-01";
    state.investmentScenarios.push({
      id: "scenario",
      memberId: "self",
      kind: "standard",
      annualReturnBasisPoints: 0,
      annualFeeBasisPoints: 0,
      annualInflationBasisPoints: 0,
    });
    state.nisaPlans.push({
      id: "plan",
      memberId: "self",
      active: true,
      japanResidentConfirmed: true,
      startMonth: "2026-03",
      targetMonth: "2026-04",
      currentBalanceYen: 10_000,
      currentBookValueYen: 10_000,
      usedLimitYen: 10_000,
      usedGrowthLimitYen: 0,
      monthlyTsumitateYen: 10_000,
      monthlyGrowthYen: 0,
      additionalPurchases: [],
      contributionTiming: "end",
      activeScenarioId: "scenario",
    });
    expect([...repaymentNisaBalances(state, "self", months)]).toEqual([
      ["2026-03", 20_000],
    ]);
  });

  it("試算がNISA計画の途中からでも対象月の拠出と残高を照合する", () => {
    const state = createFixtureState();
    present(state.members[0]).birthDate = "1990-01-01";
    state.investmentScenarios.push({
      id: "scenario",
      memberId: "self",
      kind: "standard",
      annualReturnBasisPoints: 0,
      annualFeeBasisPoints: 0,
      annualInflationBasisPoints: 0,
    });
    state.nisaPlans.push({
      id: "plan",
      memberId: "self",
      active: true,
      japanResidentConfirmed: true,
      startMonth: "2025-12",
      targetMonth: "2026-05",
      currentBalanceYen: 5_000,
      currentBookValueYen: 5_000,
      usedLimitYen: 5_000,
      usedGrowthLimitYen: 0,
      monthlyTsumitateYen: 10_000,
      monthlyGrowthYen: 0,
      contributionTiming: "end",
      additionalPurchases: [
        { id: "extra", bucket: "growth", month: "2026-02", amountYen: 2_000 },
      ],
      activeScenarioId: "scenario",
    });
    const months = [
      { month: "2026-02", nisa: 12_000 },
      { month: "2026-03", nisa: 10_000 },
      { month: "2026-04", nisa: 0 },
      { month: "2026-05", nisa: 10_000 },
    ];
    expect([...repaymentNisaBalances(state, "self", months)]).toEqual([
      ["2026-02", 37_000],
      ["2026-03", 47_000],
    ]);
    expect(
      repaymentNisaBalances(state, "self", [
        { month: "2026-02", nisa: 10_000 },
        ...months.slice(1),
      ]).size,
    ).toBe(0);
    expect(repaymentNisaBalances(state, "partner", months).size).toBe(0);
    expect([
      ...repaymentNisaBalances(state, "self", [
        { month: "2025-11", nisa: 0 },
        { month: "2025-12", nisa: 10_000 },
      ]),
    ]).toEqual([["2025-12", 15_000]]);
  });
});

describe("TASK-079 完済後の追加返済", () => {
  function plan(extras: RepaymentPlan["extras"]): RepaymentPlan {
    const base = fixture();
    const loan = present(base.loans[0]);
    return {
      ...base,
      defaults: { ...base.defaults, extraBudget: 0 },
      bonuses: [],
      loans: [
        { ...loan, principal: 100_000 },
        { ...loan, name: "合成ローン2" },
      ],
      extras,
    };
  }
  const observed = (value: ReturnType<typeof simulateRepayment>) =>
    value.months
      .slice(0, 3)
      .map((row) => [
        row.cash,
        row.paid,
        row.regularPaid,
        row.extraPaid,
        row.regularShortfall,
        row.extraShortfall,
      ]);

  it("同月と翌月の完済後の追加返済を計画額・不足額に入れない", () => {
    const payoff = { date: "2026-03-09", amount: 60_000, loan: 0 };
    const control = simulateRepayment(plan([payoff]));
    expect(present(control.byLoan[0]).payoff).toBe("2026-03-09");
    expect(present(control.months[0]).extraShortfall).toBe(60_000n);
    const result = simulateRepayment(
      plan([
        payoff,
        { date: "2026-03-20", amount: 30_000, loan: 0 },
        { date: "2026-04-10", amount: 30_000, loan: 0 },
      ]),
    );
    expect(observed(result)).toEqual(observed(control));
  });

  it("未完済の別借入の追加返済は計画に残る", () => {
    const result = simulateRepayment(
      plan([
        { date: "2026-03-09", amount: 60_000, loan: 0 },
        { date: "2026-04-10", amount: 30_000, loan: 0 },
        { date: "2026-04-10", amount: 10_000, loan: 1 },
      ]),
    );
    expect(present(result.months[1]).extraShortfall).toBe(10_000n);
  });

  it("定例返済で完済した同日の追加返済は計画に残る", () => {
    const result = simulateRepayment({
      ...plan([{ date: "2026-03-01", amount: 5_000, loan: 0 }]),
      loans: [{ ...present(fixture().loans[0]), principal: 40_000 }],
    });
    expect(present(result.byLoan[0]).payoff).toBe("2026-03-01");
    expect(present(result.months[0])).toMatchObject({
      extraPaid: 0n,
      extraShortfall: 5_000n,
    });
  });
});

describe("TASK-093 追加返済で完済した月の通常返済予算", () => {
  function plan(firstDate: string): RepaymentPlan {
    const base = fixture();
    return {
      ...base,
      defaults: { ...base.defaults, regularBudget: 0, extraBudget: 100_000 },
      loans: [
        {
          ...present(base.loans[0]),
          principal: 100_000,
          monthly: 20_000,
          firstDate,
          day: 25,
        },
      ],
      extras: [{ date: "2026-03-09", amount: 100_000, loan: 0 }],
    };
  }

  it("完済翌日以降の通常返済は同月でも翌月でも不足にならない", () => {
    const result = simulateRepayment(plan("2026-03-25"));
    const control = simulateRepayment(plan("2026-04-25"));
    expect(result.payoff).toBe("2026-03-09");
    expect(result.months[0]).toMatchObject({
      regularPaid: 0n,
      extraPaid: 100_000n,
      regularShortfall: 0n,
      balance: 0n,
      cash: present(control.months[0]).cash,
    });
    expect(present(result.months[1]).regularShortfall).toBe(0n);
  });

  it("完済当日は通常返済を先に計画・充当する", () => {
    expect(simulateRepayment(plan("2026-03-09")).months[0]).toMatchObject({
      regularPaid: 20_000n,
      extraPaid: 80_000n,
      regularShortfall: 20_000n,
    });
  });

  it("完済済みの上書きだけを除き、別の借入先の上書きを残す", () => {
    const base = plan("2026-03-10");
    const loan = present(base.loans[0]);
    const result = simulateRepayment({
      ...base,
      loans: [
        { ...loan, overrides: { "2026-03": 30_000 } },
        { ...loan, name: "合成ローン2", overrides: { "2026-03": 12_000 } },
      ],
    });
    expect(result.months[0]).toMatchObject({
      regularPaid: 12_000n,
      regularShortfall: 12_000n,
      balance: 88_000n,
    });
  });
});

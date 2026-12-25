import { forecastCash } from "../src/domain/savings-actuals";
import { savingsCsv, type Table } from "../src/app/web/savings-edit";
import { describe, expect, it } from "vitest";
import {
  emptyCashflow,
  storeNisaPlan,
  storeRepaymentPlan,
  type CashflowState,
  type RepaymentTerms,
} from "../src/domain/cashflow";
import {
  calculateNisaSavings,
  ordinaryProjection,
  validateNisaLink,
} from "../src/domain/cashflow-nisa-projection";
import {
  confirmRepaymentLink,
  confirmSourceLink,
} from "../src/domain/cashflow-projection";
import {
  deriveScheduledBudget,
  saveUpstreamSchedule,
} from "../src/domain/cashflow-sources";
import { evaluateNisaPlan } from "../src/domain/nisa";
import {
  nisaDisplayBuckets,
  projectNisaCash,
  sellNisaHolding,
  type NisaCashOrder,
  type NisaCashPlan,
} from "../src/domain/nisa-cashflow";
import { initialSavings } from "../src/domain/savings";
import {
  createInitialState,
  parseAppState,
  reduceState,
} from "../src/domain/state";
import { adultNisaRule2024 } from "../src/rules/jp/nisa/rules-2024";

const memberId = "member-self";
const opening = { date: "2026-12-31", yen: 1000 };
const zero = { marketYen: 0, bookYen: 0, boughtYen: 0, waitingYen: 0 };
const rates = {
  annualReturnBasisPoints: 0,
  annualFeeBasisPoints: 0,
  annualInflationBasisPoints: 0,
};
const buy = (
  date: string,
  yen: number,
  bucket: "growth" | "tsumitate" = "tsumitate",
): NisaCashOrder => ({
  id: "buy-" + date,
  kind: "buy",
  date,
  yen,
  bucket,
  timing: "end",
  cadence: "once",
});
const sell = (
  date: string,
  yen: number,
  bucket: "growth" | "tsumitate" = "tsumitate",
): NisaCashOrder => ({ id: "sell-" + date, kind: "sell", date, yen, bucket });

function plan(overrides: Partial<NisaCashPlan> = {}): NisaCashPlan {
  return {
    id: "synthetic-nisa",
    version: "one",
    name: "合成案",
    memberId,
    birthDate: "1990-01-02",
    resident: true,
    cutoff: opening.date,
    targetMonth: "2027-02",
    ruleId: adultNisaRule2024.metadata.id,
    rates,
    opening: {
      tsumitate: { ...zero, marketYen: 500, bookYen: 400 },
      growth: { ...zero },
    },
    orders: [buy("2027-01-31", 100), sell("2027-02-28", 50)],
    ...overrides,
  };
}

function scenario(basis = opening) {
  const [s] = initialSavings(memberId);
  s.opening = { mode: "manual", ...basis };
  return s;
}

function link(
  source = plan(),
  basis = opening,
  debtAbsent = true,
): CashflowState {
  return {
    ...storeNisaPlan(emptyCashflow, source),
    nisaLink: {
      memberId,
      opening: basis,
      planId: source.id,
      version: source.version,
      noDebtConfirmed: debtAbsent,
      offsets: [],
    },
  };
}

describe("TASK-155 linked NISA", () => {
  it("uses the same events for monthly cash, holdings and net assets, including debt and unknown liabilities", () => {
    const [start, january, february] = calculateNisaSavings(
      scenario(),
      "2027-02",
      opening,
      link(),
    ).netAssets;
    expect(start).toMatchObject({
      month: "2026-12",
      cashYen: 1000,
      nisa: { marketYen: 500 },
      netYen: 1500,
    });
    expect(january).toMatchObject({
      cashYen: 900,
      nisa: { marketYen: 600 },
      netYen: 1500,
    });
    expect(february).toMatchObject({
      cashYen: 950,
      nisa: { marketYen: 550 },
      netYen: 1500,
    });
    const debt: RepaymentTerms = {
      id: "loan-plan",
      version: "v1",
      name: "合成負債",
      memberId,
      cutoff: opening.date,
      extras: [],
      loans: [
        {
          id: "loan",
          name: "借入先",
          principal: 100,
          confirmedInterest: 10,
          accruedInterest: 0,
          monthly: 0,
          firstDate: "2027-01-10",
          day: 10,
          rateBasisPoints: 0,
          overrides: {},
        },
      ],
    };
    const linked = confirmRepaymentLink(
      storeRepaymentPlan(link(), debt),
      scenario(),
      opening,
      debt,
      { rules: [], singles: [] },
    );
    expect(
      calculateNisaSavings(scenario(), "2027-02", opening, linked).netAssets.at(
        -1,
      ),
    ).toMatchObject({ debtYen: 110, netYen: 1390 });
    expect(
      calculateNisaSavings(
        scenario(),
        "2027-02",
        opening,
        link(plan(), opening, false),
      ).netAssets.at(-1),
    ).toMatchObject({ debtYen: null, netYen: null });
    expect(
      calculateNisaSavings(scenario(), "2027-03", opening, link()).netAssets.at(
        -1,
      ),
    ).toMatchObject({ nisa: undefined, netYen: null });
  });

  it("keeps a trial transient and handles positive / zero amounts separately", () => {
    const data = link();
    const before = JSON.stringify(data);
    const change = {
      version: "one",
      orderId: "buy-2027-01-31",
      month: "2027-01",
      yen: 150,
      scope: "month" as const,
    };
    const trial = calculateNisaSavings(scenario(), "2027-01", opening, data, {
      nisa: change,
    });
    expect(trial.netAssets.at(-1)).toMatchObject({
      cashYen: 850,
      nisa: { marketYen: 650 },
      netYen: 1500,
    });
    expect(
      calculateNisaSavings(scenario(), "2027-01", opening, data, {
        nisa: { ...change, yen: 0 },
      }).netAssets.at(-1),
    ).toMatchObject({ cashYen: 1000 });
    expect(() =>
      calculateNisaSavings(scenario(), "2027-01", opening, data, {
        nisa: { ...change, version: "stale" },
      }),
    ).toThrow("入力版");
    expect(JSON.stringify(data)).toBe(before);
  });

  it("orders ordinary expenses and income, borrowing, repayments, NISA withdrawals and contributions", () => {
    const basis = { ...opening, yen: 30 };
    const s = scenario(basis);
    s.singles = [
      {
        id: "expense",
        label: "普通支出",
        yen: 5,
        date: "2027-01-31",
        direction: "expense",
      },
      {
        id: "income",
        label: "普通収入",
        yen: 10,
        date: "2027-01-31",
        direction: "income",
      },
    ];
    const source = plan({
      orders: [buy("2027-01-31", 60), sell("2027-01-31", 50)],
    });
    const debt: RepaymentTerms = {
      id: "loan-plan",
      version: "v1",
      name: "同日",
      memberId,
      cutoff: opening.date,
      extras: [{ id: "extra", loanId: "loan", date: "2027-01-31", amount: 10 }],
      loans: [
        {
          id: "loan",
          name: "借入先",
          principal: 0,
          confirmedInterest: 0,
          accruedInterest: 0,
          monthly: 90,
          firstDate: "2027-01-31",
          day: 31,
          rateBasisPoints: 0,
          overrides: {},
          draw: { date: "2027-01-31", amount: 100 },
        },
      ],
    };
    const data = confirmRepaymentLink(
      storeRepaymentPlan(link(source, basis), debt),
      s,
      basis,
      debt,
      { rules: [], singles: [] },
    );
    const output = calculateNisaSavings(s, "2027-01", basis, data);
    expect(
      output.cash.months.at(-1)?.rows.map(({ balance }) => balance),
    ).toEqual([25, 35, 135, 45, 35, 85, 25]);
    expect(output.cash.months.at(-1)?.minimum).toBe(25);
    expect(output.netAssets.at(-1)?.debtYen).toBe(0);
    const nisaOnly = calculateNisaSavings(
      scenario(basis),
      "2027-01",
      basis,
      link(source, basis),
    );
    expect(
      nisaOnly.cash.months.at(-1)?.rows.map(({ balance }) => balance),
    ).toEqual([80, 20]);
    expect(nisaOnly.cash.months.at(-1)?.minimum).toBe(20);
  });

  it("preserves the original payroll deduction or budget inclusion while adjusting only the NISA trial", () => {
    const source = plan({ orders: [buy("2027-01-31", 50)] });
    const event = projectNisaCash(source).events[0];
    if (!event) throw Error("missing synthetic event");
    const s = scenario();
    s.singles = [
      {
        id: "pay",
        label: "控除済み手取",
        yen: 200,
        date: "2027-01-20",
        direction: "income",
      },
    ];
    const data = link(source);
    if (!data.nisaLink) throw Error("missing synthetic link");
    data.nisaLink.offsets = [
      {
        eventId: event.id,
        rowId: "pay",
        source: "single",
        date: "2027-01-20",
        direction: "income",
        yen: 200,
      },
    ];
    expect(
      calculateNisaSavings(s, "2027-01", opening, data)
        .cash.months.at(-1)
        ?.rows.map((row) => row.yen),
    ).toEqual([250, 50]);
    const trial = {
      version: source.version,
      orderId: event.orderId,
      month: "2027-01",
      yen: 100,
      scope: "month" as const,
    };
    expect(
      calculateNisaSavings(s, "2027-01", opening, data, { nisa: trial })
        .cash.months.at(-1)
        ?.rows.map((row) => row.yen),
    ).toEqual([250, 100]);
    const changed = structuredClone(s);
    changed.singles[0] = {
      id: "pay",
      label: "新版",
      yen: 210,
      date: "2027-01-20",
      direction: "income",
    };
    expect(() =>
      calculateNisaSavings(changed, "2027-01", opening, data),
    ).toThrow("対応");
    s.singles = [
      {
        id: "budget",
        label: "積立込み生活費",
        yen: 100,
        date: "2027-01-20",
        direction: "expense",
      },
    ];
    data.nisaLink.offsets = [
      {
        eventId: event.id,
        rowId: "budget",
        source: "single",
        date: "2027-01-20",
        direction: "expense",
        yen: 100,
      },
    ];
    expect(
      calculateNisaSavings(s, "2027-01", opening, data)
        .cash.months.at(-1)
        ?.rows.map((row) => row.yen),
    ).toEqual([50, 50]);
  });

  it("releases only waiting book value at the year boundary and retains the independent annual cap", () => {
    const base = plan({
      cutoff: "2027-06-30",
      targetMonth: "2029-01",
      orders: [],
      opening: {
        tsumitate: { ...zero, marketYen: 6_000_000, bookYen: 6_000_000 },
        growth: {
          ...zero,
          marketYen: 11_999_960,
          bookYen: 11_999_960,
          waitingYen: 40,
        },
      },
    });
    expect(() =>
      projectNisaCash({ ...base, orders: [buy("2027-07-01", 1, "growth")] }),
    ).toThrow("1円超過");
    const next = projectNisaCash({
      ...base,
      orders: [buy("2028-01-01", 40, "growth")],
    });
    const january = next.points.find((p) => p.month === "2028-01");
    expect(january).toMatchObject({
      remainingYen: { total: 0, growth: 0 },
      buckets: {
        growth: { boughtYen: 40, bookYen: 12_000_000, waitingYen: 0 },
      },
    });
    expect(next.points.at(-1)?.remainingYen).toEqual({ total: 0, growth: 0 });
    expect(() =>
      projectNisaCash({ ...base, orders: [buy("2029-01-01", 41, "growth")] }),
    ).toThrow("1円超過");
    const annual = plan({
      cutoff: "2027-06-30",
      targetMonth: "2028-02",
      opening: { tsumitate: { ...zero, boughtYen: 1 }, growth: { ...zero } },
      orders: [],
    });
    expect(() =>
      projectNisaCash({ ...annual, orders: [buy("2027-07-01", 1_200_000)] }),
    ).toThrow("つみたて年間枠を1円超過");
    expect(
      projectNisaCash({
        ...annual,
        orders: [buy("2027-07-01", 1_199_999), buy("2028-01-01", 1_200_000)],
      }).points.at(-1)?.buckets.tsumitate.boughtYen,
    ).toBe(1_200_000);
  });

  it("accepts exact annual and total lifetime limits and rejects one yen above each threshold", () => {
    const exact = plan({
      orders: [
        buy("2027-01-01", 1_200_000),
        buy("2027-01-02", 2_400_000, "growth"),
      ],
    });
    expect(projectNisaCash(exact).points.at(-1)?.buckets.growth.boughtYen).toBe(
      2_400_000,
    );
    expect(() =>
      projectNisaCash({
        ...exact,
        orders: [buy("2027-01-02", 2_400_001, "growth")],
      }),
    ).toThrow("成長年間枠を1円超過");
    const limit = plan({
      opening: {
        tsumitate: { ...zero, bookYen: 17_999_999 },
        growth: { ...zero },
      },
      orders: [buy("2027-01-01", 1)],
    });
    expect(projectNisaCash(limit).points.at(-1)?.remainingYen.total).toBe(0);
    expect(() =>
      projectNisaCash({ ...limit, orders: [buy("2027-01-01", 2)] }),
    ).toThrow("非課税保有限度額を1円超過");
    const growth = plan({
      opening: {
        tsumitate: { ...zero },
        growth: { ...zero, bookYen: 11_999_999 },
      },
      orders: [buy("2027-01-01", 1, "growth")],
    });
    expect(projectNisaCash(growth).points.at(-1)?.remainingYen.growth).toBe(0);
    expect(() =>
      projectNisaCash({ ...growth, orders: [buy("2027-01-01", 2, "growth")] }),
    ).toThrow("成長枠の内数を1円超過");
  });

  it("does not release a projection sale in the selling year or inflate next year's annual budget", () => {
    const base = plan({
      targetMonth: "2028-01",
      opening: {
        growth: { ...zero, marketYen: 12_000_000, bookYen: 12_000_000 },
        tsumitate: { ...zero },
      },
      orders: [sell("2027-01-31", 40, "growth")],
    });
    expect(() =>
      projectNisaCash({
        ...base,
        orders: [...base.orders, buy("2027-02-01", 1, "growth")],
      }),
    ).toThrow("成長枠の内数を1円超過");
    const next = projectNisaCash({
      ...base,
      orders: [...base.orders, buy("2028-01-01", 40, "growth")],
    });
    expect(next.points.at(-1)).toMatchObject({
      buckets: { growth: { boughtYen: 40, waitingYen: 0 } },
      remainingYen: { growth: 0 },
    });
    expect(() =>
      projectNisaCash({
        ...base,
        orders: [...base.orders, buy("2028-01-01", 2_400_001, "growth")],
      }),
    ).toThrow("成長年間枠");
  });

  it("uses integer sellable cash, proportional book value, and largest-remainder display", () => {
    const holding = { ...zero, marketYen: 100.6, bookYen: 80 };
    expect(sellNisaHolding(holding, 50)).toMatchObject({
      book: 39,
      holding: { bookYen: 41, waitingYen: 39 },
    });
    expect(sellNisaHolding(holding, 50).holding.marketYen).toBeCloseTo(50.6);
    expect(sellNisaHolding(holding, 100)).toMatchObject({
      book: 80,
      holding: { marketYen: 0, bookYen: 0 },
    });
    expect(() => sellNisaHolding(holding, 101)).toThrow("100円");
    expect(
      sellNisaHolding({ ...holding, marketYen: 0.6 }, 0).holding.marketYen,
    ).toBe(0.6);
    expect(() => sellNisaHolding({ ...holding, marketYen: 0 }, 1)).toThrow(
      "0円",
    );
    expect(
      sellNisaHolding({ ...zero, marketYen: 500, bookYen: 400 }, 50),
    ).toMatchObject({ book: 40, holding: { marketYen: 450, bookYen: 360 } });
    const display = nisaDisplayBuckets(
      { tsumitate: holding, growth: { ...holding, marketYen: 200.6 } },
      301,
    );
    expect(display).toMatchObject({
      tsumitate: { marketYen: 101, sellableYen: 100 },
      growth: { marketYen: 200, sellableYen: 200 },
    });
    const near = nisaDisplayBuckets(
      {
        tsumitate: { ...holding, marketYen: 100.25 },
        growth: { ...holding, marketYen: 100.25000000001 },
      },
      201,
    );
    expect([near.tsumitate.marketYen, near.growth.marketYen]).toEqual([
      100, 101,
    ]);
  });

  it("publishes the remaining sale capacity before end-of-month purchases", () => {
    const source = plan({
      opening: { tsumitate: { ...zero }, growth: { ...zero } },
      orders: [buy("2027-01-31", 100), sell("2027-02-28", 30)],
    });
    const result = projectNisaCash(source);
    expect(result.points[1]?.buckets.tsumitate).toMatchObject({
      marketYen: 100,
      sellableYen: 0,
    });
    expect(result.points[2]?.buckets.tsumitate).toMatchObject({
      marketYen: 70,
      sellableYen: 70,
    });
    expect(result.events.at(-1)).toMatchObject({
      kind: "nisa-withdrawal",
      saleLimitYen: 100,
    });
    expect(() =>
      projectNisaCash({
        ...source,
        orders: [buy("2027-01-31", 100), sell("2027-01-31", 100)],
      }),
    ).toThrow("売却可能額0円");
  });

  it("replaces a legacy cash receipt once while keeping its source and adapting only the trial amount", () => {
    const source = plan({ orders: [sell("2027-01-31", 50)] });
    const s = scenario();
    s.singles = [
      {
        id: "legacy-sale",
        label: "旧取り崩し",
        yen: 50,
        date: "2027-01-31",
        direction: "income",
      },
    ];
    const event = projectNisaCash(source).events[0];
    const data = link(source);
    if (!event || !data.nisaLink)
      throw Error("missing synthetic event or link");
    data.nisaLink.offsets = [
      {
        eventId: event.id,
        rowId: "legacy-sale",
        source: "single",
        date: event.date,
        direction: "income",
        yen: 50,
      },
    ];
    const actual = calculateNisaSavings(s, "2027-01", opening, data);
    expect(actual.netAssets.at(-1)).toMatchObject({
      cashYen: 1050,
      nisa: { marketYen: 450 },
      netYen: 1500,
    });
    expect(
      actual.cash.months.at(-1)?.rows.map((row) => row.linked?.kind),
    ).toEqual(["nisa-withdrawal"]);
    const trial = calculateNisaSavings(s, "2027-01", opening, data, {
      nisa: {
        version: source.version,
        orderId: event.orderId,
        month: "2027-01",
        yen: 20,
        scope: "month",
      },
    });
    expect(trial.netAssets.at(-1)).toMatchObject({
      cashYen: 1020,
      nisa: { marketYen: 480 },
      netYen: 1500,
    });
    expect(s.singles[0]?.yen).toBe(50);
  });

  it("uses only unapplied trades, keeps explicit cash date and handles a leap month", () => {
    const source = plan({
      cutoff: "2027-12-31",
      targetMonth: "2028-02",
      orders: [
        buy("2027-12-31", 50),
        {
          ...buy("2028-01-31", 20),
          id: "monthly",
          kind: "buy",
          timing: "beginning",
          cadence: "monthly",
        },
        {
          ...buy("2028-02-06", 10),
          id: "dated",
          kind: "buy",
          timing: "end",
          cadence: "once",
        },
      ],
    });
    const output = projectNisaCash(source);
    expect(output.points[0]?.buckets.tsumitate.bookYen).toBe(400);
    expect(output.events.map(({ date, timing }) => [date, timing])).toEqual([
      ["2028-01-31", "beginning"],
      ["2028-02-29", "beginning"],
      ["2028-02-06", "end"],
    ]);
    expect(output.points[1]?.buckets.tsumitate).toMatchObject({
      bookYen: 420,
      boughtYen: 20,
    });
    expect(() =>
      projectNisaCash({ ...source, orders: [sell("2028-02-28", 1)] }),
    ).toThrow("月末評価");
  });

  it.each(["beginning", "end"] as const)(
    "preserves the legacy monthly formula for %s valuation with unrounded carry",
    (timing) => {
      const assumptions = {
        annualReturnBasisPoints: 432,
        annualFeeBasisPoints: 17,
        annualInflationBasisPoints: 225,
      };
      const source = plan({
        rates: assumptions,
        targetMonth: "2029-12",
        orders: [
          {
            ...buy("2027-01-03", 103),
            kind: "buy",
            timing,
            cadence: "monthly",
          },
          {
            ...buy("2027-02-16", 87, "growth"),
            kind: "buy",
            timing,
            cadence: "once",
          },
        ],
      });
      const old = evaluateNisaPlan(
        {
          id: "legacy",
          memberId,
          japanResidentConfirmed: true,
          startMonth: "2027-01",
          targetMonth: source.targetMonth,
          currentBalanceYen: 500,
          currentBookValueYen: 400,
          usedLimitYen: 400,
          usedGrowthLimitYen: 0,
          monthlyTsumitateYen: 103,
          monthlyGrowthYen: 0,
          activeScenarioId: "legacy",
          active: true,
          contributionTiming: timing,
          additionalPurchases: [
            {
              id: "additional",
              month: "2027-02",
              bucket: "growth",
              amountYen: 87,
            },
          ],
        },
        { id: "legacy", memberId, kind: "standard", ...assumptions },
        { active: true, birthDate: source.birthDate },
      );
      const next = projectNisaCash(source);
      expect(next.points.slice(1).map((point) => point.marketYen)).toEqual(
        old.points.map((point) => point.balanceYen),
      );
      expect(next.points.at(-1)?.realYen).toBe(old.result.realValueYen);
      expect(
        projectNisaCash({
          ...source,
          rates: { ...assumptions, annualInflationBasisPoints: 0 },
        }).points.map((p) => p.marketYen),
      ).toEqual(next.points.map((p) => p.marketYen));
    },
  );

  it("holds missing, invalid, stale or mismatched input without producing a one-legged projection", () => {
    const source = plan();
    expect(() =>
      projectNisaCash({ ...source, birthDate: "2020-01-01" }),
    ).toThrow("年齢条件");
    expect(() => projectNisaCash({ ...source, ruleId: "other" })).toThrow(
      "制度の版",
    );
    expect(() =>
      projectNisaCash({
        ...source,
        opening: {
          ...source.opening,
          growth: { ...zero, waitingYen: null as unknown as number },
        },
      }),
    ).toThrow("明示");
    expect(() =>
      projectNisaCash({ ...source, orders: [sell("2027-01-31", 501)] }),
    ).toThrow("500円");
    expect(() =>
      calculateNisaSavings(
        scenario(),
        "2027-01",
        { ...opening, yen: 999 },
        link(),
      ),
    ).toThrow("開始残高");
  });

  it("round-trips immutable input and keeps the approved version after repeated source updates", () => {
    const s = scenario();
    const state = reduceState(createInitialState(), {
      type: "update-member-profile",
      memberId,
      birthDate: "1990-01-02",
    });
    const first = link();
    let data = first;
    for (let i = 0; i < 35; i++)
      data = storeNisaPlan(
        data,
        plan({
          version: "new-" + String(i),
          orders: [buy("2027-01-31", 200 + i)],
        }),
      );
    expect(data.nisaPlans?.map((p) => p.version)).toContain("one");
    const parsed = parseAppState(
      JSON.parse(
        JSON.stringify({ ...state, savingsScenarios: [s], cashflow: data }),
      ),
    );
    expect(parsed.cashflow?.nisaLink).toEqual(first.nisaLink);
    expect(
      calculateNisaSavings(
        s,
        "2027-01",
        opening,
        parsed.cashflow ?? emptyCashflow,
      ).netAssets.at(-1)?.nisa?.marketYen,
    ).toBe(600);
    expect(() => validateNisaLink(parsed, s, opening, data, true)).toThrow(
      "新しい版",
    );
    const missing = {
      ...data,
      nisaPlans: data.nisaPlans?.filter((p) => p.version !== "one"),
    };
    expect(() =>
      parseAppState(
        JSON.parse(
          JSON.stringify({
            ...state,
            savingsScenarios: [s],
            cashflow: missing,
          }),
        ),
      ),
    ).toThrow();
  });
});

const projectCash = (months: Table) =>
  forecastCash(months, { month: "2026-12", yen: 0 }, 0);

it("TASK-201 calculates NISA trial cash, minima, CSV and net assets from the same actual", () => {
  const data = link();
  const saved = structuredClone(data);
  const before = calculateNisaSavings(scenario(), "2027-02", opening, data, {
    projectCash,
  });
  const after = calculateNisaSavings(scenario(), "2027-02", opening, data, {
    projectCash,
    nisa: {
      version: "one",
      orderId: "buy-2027-01-31",
      month: "2027-01",
      yen: 300,
      scope: "month",
    },
  });
  expect(after.cash.months[1]?.closing).toBe(-300);
  expect(before.cash.months[1]?.closing).toBe(-100);
  expect(after.cash.months[0]?.closing).toBe(1000);
  expect(after.cash.months[1]).toMatchObject({
    opening: 0,
    minimum: -300,
    minimumDate: "2027-01-31",
    warning: true,
  });
  expect(after.netAssets[1]).toMatchObject({
    cashYen: -300,
    nisa: { marketYen: 800 },
    netYen: 500,
  });
  expect(after.netAssets[2]).toMatchObject({ cashYen: -250, netYen: 500 });
  expect(savingsCsv(after.cash.months)).toContain(",-300,-300\r\n");
  expect(
    calculateNisaSavings(
      scenario(),
      "2027-01",
      opening,
      link(plan(), opening, false),
      { projectCash },
    ).netAssets[1],
  ).toMatchObject({ cashYen: -100, netYen: null });
  expect(data).toEqual(saved);
});

it("TASK-201 retains approved living costs on both sides of a first NISA comparison", () => {
  const state = createInitialState();
  const s = scenario();
  state.savingsScenarios = [s];
  state.budget.mode = "simple";
  state.budget.simpleMonthlyExpenseYen = 40;
  const budget = deriveScheduledBudget(
    state,
    memberId,
    "2027-01",
    new Map([["simple", "2027-01-20"]]),
    "living",
    "approved",
  );
  const data = confirmSourceLink(
    state,
    s,
    opening,
    saveUpstreamSchedule(emptyCashflow, budget),
    [budget],
    "2027-01-05",
  );
  const before = ordinaryProjection(s, "2027-01", opening, data);
  const after = calculateNisaSavings(
    s,
    "2027-01",
    opening,
    { ...link(), ...data },
    { projectCash },
  );
  expect(projectCash(before.cash.months).at(-1)?.closing).toBe(-40);
  expect(after.cash.months.at(-1)?.closing).toBe(-140);
  expect(after.netAssets.at(-1)?.netYen).toBe(460);
});

it("TASK-201 shifts linked cash without changing the approved projection", () => {
  const model = calculateNisaSavings(scenario(), "2027-02", opening, link());
  const saved = structuredClone(model);
  const shifted = forecastCash(
    model.cash.months,
    { month: "2027-01", yen: 0 },
    0,
  );
  expect(shifted[2]?.opening).toBe(0);
  // February sells 50 yen after the January purchase.
  expect(shifted[2]?.closing).toBe(50);
  expect(model).toEqual(saved);
  expect(forecastCash(model.cash.months, undefined, 0)).toEqual(
    saved.cash.months,
  );
});

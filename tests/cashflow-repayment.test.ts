import { forecastCash } from "../src/domain/savings-actuals";
import { describe, expect, it } from "vitest";
import { repaymentComparisonRows } from "../src/app/web/savings-edit";
import {
  emptyCashflow,
  projectRepayment,
  storeRepaymentPlan,
  type RepaymentTerms,
} from "../src/domain/cashflow";
import {
  calculateLinkedSavings,
  calculateSourceSavings,
  confirmRepaymentLink,
  confirmSourceLink,
  hasNewRepaymentVersion,
  prepareRepaymentLink,
  upstreamNeedsReview,
  validateSavingsLinkChange,
  validateSourceSwitch,
} from "../src/domain/cashflow-projection";
import { adopt } from "../src/domain/savings-import";
import {
  deriveScheduledBudget,
  refreshApprovedBudget,
  saveUpstreamSchedule,
} from "../src/domain/cashflow-sources";
import { initialSavings } from "../src/domain/savings";
import { createInitialState, parseAppState } from "../src/domain/state";

const opening = { date: "2026-12-31", yen: 1000 };
const memberId = "member-self";
const replaced = { rules: [], singles: [] };
const a = {
  id: "a",
  name: "合成A",
  principal: 300,
  rateBasisPoints: 0,
  confirmedInterest: 0,
  accruedInterest: 0,
  monthly: 150,
  firstDate: "2027-01-10",
  day: 10,
  overrides: {},
};
const b = {
  id: "b",
  name: "合成B",
  principal: 0,
  rateBasisPoints: 0,
  confirmedInterest: 0,
  accruedInterest: 0,
  monthly: 0,
  firstDate: "2027-01-05",
  day: 5,
  overrides: {},
  draw: { date: "2027-01-04", amount: 200 },
};
const original: RepaymentTerms = {
  id: "plan",
  memberId,
  version: "v1",
  name: "基準案",
  cutoff: opening.date,
  loans: [a, b],
  extras: [{ id: "b1", loanId: "b", date: "2027-01-05", amount: 50 }],
};

function scenario() {
  const [s] = initialSavings(memberId);
  s.opening = { mode: "manual", ...opening };
  s.singles = [
    {
      id: "pay",
      label: "臨時収入",
      yen: 100,
      date: "2027-01-02",
      direction: "income",
    },
    {
      id: "ex",
      label: "生活費",
      yen: 50,
      date: "2027-01-03",
      direction: "expense",
    },
  ];
  return s;
}

describe("TASK-154 cashflow and repayment", () => {
  it("projects the same disbursement and payments once and compares payoff with an isolated change", () => {
    const s = scenario();
    const data = confirmRepaymentLink(
      storeRepaymentPlan(emptyCashflow, original),
      s,
      opening,
      original,
      replaced,
    );
    const base = calculateLinkedSavings(s, "2027-02", opening, data);
    expect(base.cash.months.slice(1).map(({ closing }) => closing)).toEqual([
      1050, 900,
    ]);
    expect(base.debt.slice(1).map(({ principal }) => principal)).toEqual([
      300, 150,
    ]);
    expect(base.repayment.byLoan[0]?.payoff).toBe("2027-02-10");
    const saved = JSON.stringify(data);
    const trial = calculateLinkedSavings(s, "2027-02", opening, data, {
      loanId: "a",
      baseVersion: "v1",
      month: "2027-01",
      monthly: 300,
      scope: "month",
    });
    expect(trial.cash.months.slice(1).map(({ closing }) => closing)).toEqual([
      900, 900,
    ]);
    expect(trial.cash.months[2]?.rows).toEqual([]);
    expect(trial.repayment.byLoan[0]?.payoff).toBe("2027-01-10");
    expect(JSON.stringify(data)).toBe(saved);
    expect(
      calculateLinkedSavings(s, "2027-01", opening, data, {
        loanId: "a",
        baseVersion: "v1",
        month: "2027-01",
        monthly: 0,
        scope: "month",
      }).cash.months[1]?.closing,
    ).toBe(1200);
    expect(() =>
      calculateLinkedSavings(s, "2027-01", opening, data, {
        loanId: "a",
        baseVersion: "other",
        month: "2027-01",
        monthly: 300,
        scope: "month",
      }),
    ).toThrow("版");
  });

  it("uses the draw day as day zero, then retains fractional interest across months", () => {
    const loan = {
      ...b,
      rateBasisPoints: 1000,
      monthly: 36_510,
      firstDate: "2027-02-01",
      draw: { date: "2027-01-31", amount: 36_500 },
    };
    const plan = { ...original, loans: [loan], extras: [] };
    const sameDay = projectRepayment({
      ...plan,
      loans: [{ ...loan, firstDate: "2027-01-31" }],
    });
    expect(sameDay.byLoan[0]?.payoff).toBe("2027-01-31");
    expect(sameDay.months[0]).toMatchObject({
      interest: 0n,
      paid: 36_500n,
      unused: 10n,
    });
    const nextDay = projectRepayment(plan);
    expect(nextDay.byLoan[0]?.payoff).toBe("2027-02-01");
    expect(nextDay.months[1]).toMatchObject({ interest: 10n, paid: 36_510n });
    const fractional = projectRepayment({
      ...plan,
      loans: [
        {
          ...loan,
          draw: { date: "2027-01-30", amount: 365 },
          firstDate: "2027-02-09",
        },
      ],
    });
    expect(fractional.months[0]?.unpaidInterest).toBe(0n);
    expect(fractional.months[1]).toMatchObject({ interest: 1n, paid: 366n });
    expect(() =>
      projectRepayment({
        ...plan,
        extras: [
          { id: "too-early", loanId: "b", date: "2027-01-30", amount: 50 },
        ],
      }),
    ).toThrow("借入実行より前");
  });

  it("keeps the agreed same-day order and negative opening balances", () => {
    const s = scenario();
    s.singles = s.singles.map((row) => ({ ...row, date: "2027-01-04" }));
    const plan = {
      ...original,
      loans: [{ ...b, firstDate: "2027-01-04", monthly: 150 }],
      extras: [{ id: "b1", loanId: "b", date: "2027-01-04", amount: 20 }],
    };
    const data = storeRepaymentPlan(emptyCashflow, plan);
    const linked = confirmRepaymentLink(data, s, opening, plan, replaced);
    const cash = calculateLinkedSavings(s, "2027-01", opening, linked).cash
      .months[1];
    expect(cash?.rows.map(({ balance }) => balance)).toEqual([
      950, 1050, 1250, 1100, 1080,
    ]);
    expect(cash?.minimum).toBe(950);
    const negative = { ...opening, yen: -50 };
    const clean = {
      ...s,
      opening: { mode: "manual" as const, ...negative },
      singles: [],
    };
    const small = {
      ...plan,
      loans: [{ ...b, draw: { date: "2027-01-04", amount: 50 } }],
      extras: [],
    };
    const active = confirmRepaymentLink(
      storeRepaymentPlan(emptyCashflow, small),
      clean,
      negative,
      small,
      replaced,
    );
    const projected = calculateLinkedSavings(
      clean,
      "2027-01",
      negative,
      active,
    );
    expect(projected.cash.months[1]).toMatchObject({
      opening: -50,
      closing: 0,
      minimum: -50,
    });
    expect(projected.debt[1]?.principal).toBe(50);
  });

  it("refuses partial replacement and retains old rules and overrides on an exact confirmed switch", () => {
    const source = {
      kind: "repayment" as const,
      data: {
        memberId,
        plan: "基準案" as const,
        rows: [{ month: "2027-01", yen: 200 }],
      },
    };
    const { scenario: s } = adopt(scenario(), source, "2027-01", 31);
    const first = s.rules[0];
    if (!first?.revisions[0]?.isActive) throw Error("bad fixture");
    s.overrides = [
      {
        ruleId: first.id,
        month: "2027-01",
        schedule: {
          ...first.revisions[0].schedule,
          day: 19,
        },
      },
    ];
    const proof = { ...original, version: "legacy-v1" };
    const matches = [
      {
        month: "2027-01",
        ruleId: first.id,
        planId: proof.id,
        version: proof.version,
      },
    ];
    expect(() => prepareRepaymentLink(s, opening, original, replaced)).toThrow(
      "元返済案",
    );
    expect(() =>
      prepareRepaymentLink(
        s,
        opening,
        { ...original, loans: [{ ...a, monthly: 200 }], extras: [] },
        replaced,
        [],
        [],
        { plans: [proof], matches },
      ),
    ).toThrow("借入先全体");
    const data = confirmRepaymentLink(
      storeRepaymentPlan(storeRepaymentPlan(emptyCashflow, proof), original),
      s,
      opening,
      original,
      replaced,
      [],
      [],
      matches,
    );
    expect(data.link?.stops).toEqual([
      { month: "2027-01", ruleIds: [first.id], singleIds: [] },
    ]);
    expect(
      calculateLinkedSavings(s, "2027-01", opening, data).cash.months[1]
        ?.closing,
    ).toBe(1050);
    expect(() =>
      validateSavingsLinkChange(s, { ...s, overrides: [] }, data, opening),
    ).toThrow();
    expect(s.overrides).toHaveLength(1);
  });

  it("round trips the same canonical version after a newer plan is saved; keeps the old format optional", () => {
    const s = scenario();
    const active = confirmRepaymentLink(
      storeRepaymentPlan(emptyCashflow, original),
      s,
      opening,
      original,
      replaced,
    );
    const changed = storeRepaymentPlan(active, {
      ...original,
      version: "v2",
      loans: [{ ...a, monthly: 300 }, b],
    });
    const initial = createInitialState();
    const restored = parseAppState(
      JSON.parse(
        JSON.stringify({
          ...initial,
          savingsScenarios: [s],
          cashflow: changed,
        }),
      ),
    );
    expect(restored.cashflow).toEqual(changed);
    expect(hasNewRepaymentVersion(changed)).toBe(true);
    expect(restored.cashflow?.link?.version).toBe("v1");
    expect(
      parseAppState(JSON.parse(JSON.stringify(initial))).cashflow,
    ).toBeUndefined();
    expect(() =>
      prepareRepaymentLink(
        s,
        { ...opening, date: "2027-01-31" },
        original,
        replaced,
      ),
    ).toThrow("一致");
  });
});

it("does not copy a gross salary or a budget total alongside the confirmed upstream entries", () => {
  const s = scenario();
  s.singles = [];
  const salary = adopt(
    s,
    { kind: "salary", id: "salary", yen: 300 },
    "2027-01",
    1,
  ).scenario;
  const both = adopt(
    salary,
    { kind: "budget", id: memberId, yen: 100 },
    "2027-01",
    1,
  ).scenario;
  const plan = { ...original, loans: [], extras: [] };
  const schedules = [
    {
      kind: "salary" as const,
      id: "salary",
      version: "v1",
      memberId,
      sourceId: "net",
      inputBasis: "synthetic",
      entries: [{ id: "salary", label: "手取", date: "2027-01-05", yen: 250 }],
    },
    {
      kind: "budget" as const,
      id: "budget",
      version: "v1",
      memberId,
      sourceId: memberId,
      inputBasis: "synthetic",
      entries: [
        { id: "food", label: "食費", date: "2027-01-10", yen: 60 },
        { id: "other", label: "生活費", date: "2027-01-12", yen: 40 },
      ],
    },
  ];
  const data = {
    ...storeRepaymentPlan(emptyCashflow, plan),
    schedules,
  };
  const active = confirmRepaymentLink(
    data,
    both,
    opening,
    plan,
    replaced,
    schedules,
  );
  const january = calculateLinkedSavings(both, "2027-01", opening, active).cash
    .months[1];
  expect(january?.rows.map(({ yen }) => yen)).toEqual([250, 60, 40]);
  expect(january?.closing).toBe(1150);
  expect(active.link?.manualRepayments).toBeUndefined();
  expect(() =>
    validateSavingsLinkChange(both, structuredClone(both), active, opening),
  ).not.toThrow();
  expect(
    confirmRepaymentLink(active, both, opening, plan, replaced, schedules).link
      ?.stops,
  ).toEqual(active.link?.stops);
  const released = confirmRepaymentLink(active, both, opening, plan, replaced);
  const after = calculateLinkedSavings(both, "2027-01", opening, released).cash
    .months[1];
  expect(
    repaymentComparisonRows(
      after,
      active.link?.stops,
      released.link?.stops,
    ).map(({ date, label, yen }) => [date, label, yen]),
  ).toEqual([
    ["2027-01-01", "予算（月額支出）", 100],
    ["2027-01-01", "給与（月額総支給）", 300],
  ]);
});

it("shows a different minimum when the source repayment date changes without changing the monthly total", () => {
  const s = scenario();
  const start = { ...opening, yen: 100 };
  s.opening = { mode: "manual", ...start };
  s.singles = [
    {
      id: "salary",
      label: "給与",
      date: "2027-01-15",
      yen: 100,
      direction: "income",
    },
  ];
  const plan = {
    ...original,
    loans: [{ ...a, principal: 150, firstDate: "2027-01-29", day: 29 }],
    extras: [],
  };
  const baseline = confirmRepaymentLink(
    storeRepaymentPlan(emptyCashflow, plan),
    s,
    start,
    plan,
    replaced,
  );
  const updated = {
    ...plan,
    version: "v2",
    loans: [{ ...a, principal: 150, firstDate: "2027-01-05", day: 5 }],
  };
  const changed = confirmRepaymentLink(
    storeRepaymentPlan(baseline, updated),
    s,
    start,
    updated,
    replaced,
  );
  const project = (data: typeof baseline) =>
    calculateLinkedSavings(s, "2027-01", start, data).cash.months[1];
  expect(project(baseline)).toMatchObject({ closing: 50, minimum: 50 });
  expect(project(changed)).toMatchObject({ closing: 50, minimum: -50 });
});

it("keeps the approved upstream projection visible but marks a changed source as pending", () => {
  const s = scenario();
  const state = createInitialState();
  state.budget.mode = "simple";
  state.budget.simpleMonthlyExpenseYen = 100;
  const dates = new Map([["simple", "2027-01-20"]]);
  const budget = deriveScheduledBudget(
    state,
    memberId,
    "2027-01",
    dates,
    "budget",
    "v1",
  );
  const data = saveUpstreamSchedule(
    storeRepaymentPlan(emptyCashflow, original),
    budget,
  );
  const linked = confirmRepaymentLink(data, s, opening, original, replaced, [
    budget,
  ]);
  expect(upstreamNeedsReview(state, linked)).toBe(false);
  const approved = calculateLinkedSavings(s, "2027-01", opening, linked).cash
    .months[1]?.closing;
  state.budget.simpleMonthlyExpenseYen = 101;
  expect(upstreamNeedsReview(state, linked)).toBe(true);
  expect(
    calculateLinkedSavings(s, "2027-01", opening, linked).cash.months[1]
      ?.closing,
  ).toBe(approved);
  const newer = deriveScheduledBudget(
    state,
    memberId,
    "2027-01",
    dates,
    "budget",
    "v2",
  );
  const pending = saveUpstreamSchedule(linked, newer);
  expect(upstreamNeedsReview(state, pending)).toBe(true);
  const switched = confirmRepaymentLink(
    pending,
    s,
    opening,
    original,
    replaced,
    [newer],
  );
  expect(upstreamNeedsReview(state, switched)).toBe(false);
  expect(
    calculateLinkedSavings(s, "2027-01", opening, switched).cash.months[1]
      ?.closing,
  ).toBe((approved ?? 0) - 1);
});

it("retains the approved opening and switches only after comparing a matching month-end bridge", () => {
  const s = scenario();
  const before = confirmRepaymentLink(
    storeRepaymentPlan(emptyCashflow, original),
    s,
    opening,
    original,
    replaced,
  );
  const cutoff = { date: "2027-01-31", yen: 1050 };
  const updated: RepaymentTerms = {
    ...original,
    cutoff: cutoff.date,
    version: "v2",
    loans: [
      { ...a, principal: 150, firstDate: "2027-02-10" },
      {
        ...a,
        id: "b",
        name: "合成B",
        principal: 150,
        monthly: 0,
        firstDate: "2027-02-05",
      },
    ],
    extras: [],
  };
  const pending = storeRepaymentPlan(before, updated);
  expect(
    calculateLinkedSavings(s, "2027-02", opening, pending).cash.months[1]
      ?.closing,
  ).toBe(1050);
  expect(() =>
    confirmRepaymentLink(
      pending,
      s,
      { ...cutoff, yen: 1049 },
      updated,
      replaced,
    ),
  ).toThrow("月末現金");
  const inconsistent = {
    ...updated,
    version: "bad",
    loans: updated.loans.map((loan) =>
      loan.id === "a" ? { ...loan, principal: 149 } : loan,
    ),
  };
  expect(() =>
    confirmRepaymentLink(
      storeRepaymentPlan(pending, inconsistent),
      s,
      cutoff,
      inconsistent,
      replaced,
    ),
  ).toThrow("借入先別残高");
  const after = confirmRepaymentLink(pending, s, cutoff, updated, replaced);
  expect(after.link?.opening).toEqual(cutoff);
  expect(
    calculateLinkedSavings(s, "2027-02", cutoff, after).cash.months.at(-1)
      ?.closing,
  ).toBe(900);
});

it("keeps the prior link when moving the cutoff would lose fractional interest", () => {
  const s = scenario();
  s.singles = [];
  const originalPlan = {
    ...original,
    loans: [
      {
        ...a,
        principal: 0,
        rateBasisPoints: 1000,
        monthly: 366,
        firstDate: "2027-02-09",
        day: 9,
        draw: { date: "2027-01-30", amount: 365 },
      },
    ],
    extras: [],
  };
  const approved = confirmRepaymentLink(
    storeRepaymentPlan(emptyCashflow, originalPlan),
    s,
    opening,
    originalPlan,
    replaced,
  );
  const cutoff = { date: "2027-01-31", yen: 1365 };
  const newPlan = {
    ...originalPlan,
    cutoff: cutoff.date,
    version: "v2",
    loans: [
      {
        ...a,
        principal: 365,
        rateBasisPoints: 1000,
        monthly: 366,
        firstDate: "2027-02-09",
        day: 9,
      },
    ],
  };
  const pending = storeRepaymentPlan(approved, newPlan);
  const continuous = calculateLinkedSavings(s, "2027-02", opening, pending);
  expect(continuous.repayment.months[0]?.byLoan[0]).toMatchObject({
    balance: 365n,
    unpaidInterest: 0n,
    unpaidInterestRemainder: 365000n,
  });
  expect(continuous.repayment.months[1]).toMatchObject({ paid: 366n });
  expect(projectRepayment(newPlan).months[0]).toMatchObject({ paid: 365n });
  expect(() =>
    confirmRepaymentLink(pending, s, cutoff, newPlan, replaced),
  ).toThrow("円未満の未払利息");
  expect(pending.link?.opening).toEqual(opening);
});

it("advances amount-only living costs against the approved dates without creating a repayment plan", () => {
  const start = { date: "2026-12-31", yen: 1000 };
  const current = createInitialState();
  current.budget.mode = "simple";
  current.budget.simpleMonthlyExpenseYen = 100;
  const [s] = initialSavings(memberId);
  s.opening = { mode: "manual", ...start };
  current.savingsScenarios = [s];
  const original = deriveScheduledBudget(
    current,
    memberId,
    "2027-01",
    new Map([["simple", "2027-01-20"]]),
    "living",
    "approved",
  );
  const source = saveUpstreamSchedule(emptyCashflow, original);
  const approved = confirmSourceLink(
    current,
    s,
    start,
    source,
    [original],
    "2027-01-05",
  );
  current.cashflow = approved;
  expect(
    calculateSourceSavings(s, "2027-01", start, approved).cash.months.at(-1),
  ).toMatchObject({ minimum: 900, closing: 900 });

  const next = structuredClone(current);
  next.budget.simpleMonthlyExpenseYen = 135;
  const revised = refreshApprovedBudget(
    current,
    next,
    "2027-01-05",
    () => "next",
  );
  const revisedData = revised.cashflow;
  if (!revisedData) throw Error();
  expect(revisedData.repaymentPlans).toEqual([]);
  expect(
    revisedData.schedules?.find(({ version }) => version === "approved"),
  ).toEqual(original);
  expect(revisedData.link?.sources).toEqual([
    { id: "living", version: "next", after: "2027-01-05" },
  ]);
  expect(
    calculateSourceSavings(s, "2027-01", start, revisedData).cash.months.at(-1),
  ).toMatchObject({
    minimum: 865,
    closing: 865,
    rows: [{ date: "2027-01-20", yen: 135, balance: 865 }],
  });
  expect(parseAppState(revised).cashflow).toEqual(revised.cashflow);
  expect(refreshApprovedBudget(current, next, "2027-01-20", () => "past")).toBe(
    next,
  );
  expect(() =>
    validateSourceSwitch(next, approved, revisedData, "2027-01-20"),
  ).toThrow("基準日以前");
});

it("TASK-201 shifts linked cash without changing the approved projection", () => {
  const model = calculateLinkedSavings(
    scenario(),
    "2027-02",
    opening,
    confirmRepaymentLink(
      storeRepaymentPlan(emptyCashflow, original),
      scenario(),
      opening,
      original,
      replaced,
    ),
  );
  const saved = structuredClone(model);
  const shifted = forecastCash(
    model.cash.months,
    { month: "2027-01", yen: 0 },
    0,
  );
  expect(shifted[2]?.opening).toBe(0);
  expect(shifted[2]?.closing).toBe(-150);
  expect(model).toEqual(saved);
  expect(forecastCash(model.cash.months, undefined, 0)).toEqual(
    saved.cash.months,
  );
});

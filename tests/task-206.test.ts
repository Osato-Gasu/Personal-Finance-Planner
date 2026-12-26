import { expect, it } from "vitest";
import {
  isCycle,
  planMonth,
  putCycle,
  putLivingChange,
  putSingle,
} from "../src/app/web/savings-plans";
import { monthTotals, plannedMonths } from "../src/app/web/monthly-forecast";
import { emptyCashflow } from "../src/domain/cashflow";
import { monthEndDate } from "../src/domain/month-end";
import {
  forecastCash,
  latestActual,
  preservesPlanHistory,
} from "../src/domain/savings-actuals";
import { adopt } from "../src/domain/savings-import";
import {
  initialSavings,
  simulateSavings,
  validateSavings,
  type Schedule,
} from "../src/domain/savings";

const memberId = "member-self";
const february = "2028-02";
const april = "2028-04";
const may = "2028-05";
const bill = (yen: number, label = "生活費"): Schedule => ({
  label,
  day: 31,
  direction: "expense",
  amount: { mode: "direct", yen },
});
const seed = () => {
  const [scenario] = initialSavings(memberId);
  scenario.opening = { mode: "manual", date: "2027-12-31", yen: 1000 };
  return scenario;
};
const cycle = (start = april, interval = 24, end?: string) => ({
  schedule: bill(40, "車検"),
  cycle: { start, interval, ...(end ? { end } : {}) },
});
const event = (month: string, budgetExpenseId?: string) => ({
  id: "event",
  label: "車検",
  date: monthEndDate(month),
  direction: "expense" as const,
  yen: 40,
  monthSpecified: true as const,
  ...(budgetExpenseId ? { budgetExpenseId } : {}),
});
const actual = { memberId, months: { [february]: 0 }, cleared: {} };
function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error("missing fixture");
  return value;
}

it.each([
  [undefined, [april, "2030-04", "2032-04"]],
  ["2030-04", [april, "2030-04"]],
  ["2030-03", [april]],
])(
  "projects the original cycle and includes an aligned end month %s",
  (end, expected) => {
    const scenario = putCycle(seed(), "inspection", cycle(april, 24, end));
    const reopened: unknown = JSON.parse(JSON.stringify([scenario]));
    validateSavings(reopened);
    expect(reopened[0].singles).toEqual([]);
    expect(reopened[0].rules[0]?.revisions).toHaveLength(1);
    const rows = simulateSavings(reopened[0], "2032-04").months.flatMap(
      (m) => m.rows,
    );
    expect(rows.map((row) => row.date)).toEqual(expected.map(monthEndDate));
  },
);

it.each([0, -1, 1.5, NaN])("rejects invalid cycle interval %s", (interval) =>
  expect(() =>
    putCycle(seed(), "inspection", cycle(april, interval)),
  ).toThrow(),
);

it("posts a single once at leap-year month end and keeps an untouched legacy day", () => {
  const old = {
    id: "legacy",
    label: "旧",
    direction: "income" as const,
    date: "2028-02-12",
    yen: 5,
  };
  const initial = { ...seed(), singles: [old] };
  const both = putSingle(initial, event(february));
  const edited = putSingle(both, { ...old, label: "名称変更" }, old);
  expect(
    simulateSavings(edited, april).months.flatMap((m) =>
      m.rows.map((row) => row.date),
    ),
  ).toEqual(["2028-02-12", "2028-02-29"]);
  expect(putSingle(edited, null, event(february)).singles).toEqual([
    { ...old, label: "名称変更" },
  ]);
});

it("replaces imported living costs, preserves the day and applies an independent single once", () => {
  const base = adopt(
    seed(),
    { kind: "budget", id: memberId, yen: 20 },
    "2028-01",
    30,
  ).scenario;
  const rule = required(base.rules[0]);
  const withLiving = putLivingChange(base, rule, april, 30);
  const scenario = putSingle(withLiving, event(may));
  const before = simulateSavings(base, "2028-03").months;
  const months = simulateSavings(scenario, "2028-06").months;
  expect(months.filter((m) => m.month < april)).toEqual(before);
  expect(before.find((m) => m.month === february)?.rows[0]?.date).toBe(
    "2028-02-29",
  );
  expect(
    months
      .filter((m) => m.month >= april)
      .map((m) => [
        m.rows.map((r) => r.date),
        monthTotals(m).expense,
        m.closing,
      ]),
  ).toEqual([
    [["2028-04-30"], 30, 910],
    [["2028-05-30", "2028-05-31"], 70, 840],
    [["2028-06-30"], 30, 810],
  ]);
  expect(scenario.imports).toEqual(base.imports);
});

it("uses the zero actual as the boundary and disallows adding events in recorded months", () => {
  const base = adopt(
    seed(),
    { kind: "budget", id: memberId, yen: 20 },
    "2028-01",
    5,
  ).scenario;
  const anchor = latestActual(actual);
  expect(planMonth(february, anchor?.month)).toBe("2028-03");
  expect(() =>
    putSingle(base, event(february), undefined, anchor?.month),
  ).toThrow(/実績月/);
  expect(() =>
    putCycle(base, "cycle", cycle(february), undefined, anchor?.month),
  ).toThrow(/実績月/);
  const changed = putLivingChange(
    base,
    required(base.rules[0]),
    february,
    30,
    undefined,
    anchor?.month,
  );
  const original = simulateSavings(base, april).months;
  const forecast = forecastCash(
    simulateSavings(changed, april).months,
    anchor,
    0,
  );
  expect(forecast.filter((m) => m.month <= february)).toEqual(
    original.filter((m) => m.month <= february),
  );
  expect(
    forecast.filter((m) => m.month > february).map((m) => m.closing),
  ).toEqual([-30, -60]);
  expect(actual.months).toEqual({ [february]: 0 });
  expect(preservesPlanHistory(base, changed, actual)).toBe(true);
  expect(
    preservesPlanHistory(base, putSingle(base, event(february)), actual),
  ).toBe(false);
});

it("updates and stops a cycle from the following month while retaining its original phase", () => {
  const base = putCycle(seed(), "cycle", cycle("2028-01", 2));
  const original = base.rules[0]?.revisions[0];
  if (!isCycle(original)) throw Error();
  const changed = putCycle(
    base,
    "cycle",
    { ...cycle("2028-01", 2), schedule: bill(60) },
    original,
    february,
  );
  expect(changed.rules[0]?.revisions[0]).toEqual(original);
  expect(
    simulateSavings(changed, may).months.flatMap((m) =>
      m.rows.map((r) => [r.date, r.yen]),
    ),
  ).toEqual([
    ["2028-01-31", 40],
    ["2028-03-31", 60],
    ["2028-05-31", 60],
  ]);
  const stopped = putCycle(base, "cycle", null, original, february);
  expect(
    simulateSavings(stopped, may).months.flatMap((m) =>
      m.rows.map((r) => r.date),
    ),
  ).toEqual(["2028-01-31"]);
  expect(preservesPlanHistory(base, stopped, actual)).toBe(true);
});

it("preserves reservations and prefers approved exclusions, then month exceptions", () => {
  const base = adopt(
    seed(),
    { kind: "budget", id: memberId, yen: 20 },
    "2028-01",
    8,
  ).scenario;
  const booked = putLivingChange(base, required(base.rules[0]), "2028-06", 60);
  const bookedRule = required(booked.rules[0]);
  expect(() => putLivingChange(booked, bookedRule, "2028-06", 70)).toThrow(
    /予約/,
  );
  const reservation = bookedRule.revisions.find(
    (r) => r.effectiveFrom === "2028-06",
  );
  const edited = putLivingChange(
    booked,
    bookedRule,
    "2028-06",
    70,
    reservation,
  );
  const changed = putLivingChange(edited, required(edited.rules[0]), april, 30);
  const id = required(changed.rules[0]).id;
  changed.overrides = [april, may].map((month) => ({
    ruleId: id,
    month,
    schedule: bill(45),
  }));
  const months = simulateSavings(changed, "2028-06", undefined, {
    rows: [],
    stops: [{ month: may, ruleIds: [id], singleIds: [] }],
  }).months;
  expect(
    months.filter((m) => m.month >= april).map((m) => monthTotals(m).expense),
  ).toEqual([45, 0, 70]);
});

it.each([
  ["ledger only", false, false, 40, 0],
  ["event only", true, false, 40, 1],
  ["same origin", true, true, 40, 0],
  ["independent", true, false, 80, 1],
] as const)(
  "counts explicitly identified expenses once, %s",
  (name, hasEvent, linked, expense, rowCount) => {
    const scenario = hasEvent
      ? putSingle(seed(), event(april, linked ? "car" : undefined))
      : seed();
    const months = simulateSavings(scenario, may).months;
    const input =
      name === "event only"
        ? undefined
        : {
            memberId,
            scenario,
            expenseIds: new Set(["car"]),
            expenses: [
              {
                expenseId: "car",
                appliesFromMonth: april,
                monthlyYen: { num: 40n, den: 1n },
              },
            ],
          };
    const projected = plannedMonths(
      months,
      scenario,
      emptyCashflow,
      april,
      undefined,
      input,
    );
    const month = required(projected.find((m) => m.month === april));
    expect(month.rows).toHaveLength(rowCount);
    expect(monthTotals(month).expense).toBe(expense);
    expect(projected.at(-1)?.opening).toBe(1000 - expense);
  },
);

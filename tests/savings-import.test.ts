import { it, expect } from "vitest";
import {
  createInitialState,
  savingsFor,
  parseAppState,
} from "../src/domain/state";
import {
  initialSavings,
  simulateSavings,
  validatePayments,
  validateSavings,
  type Payments,
  type Source,
} from "../src/domain/savings";
import { emptyMonthEnd, monthEndDate } from "../src/domain/month-end";
import {
  hasDifference,
  adopt,
  matches,
  resolveStart,
  sources,
} from "../src/domain/savings-import";
import { EMPTY_COMMUTING_FUEL_ESTIMATE } from "../src/domain/payroll";
import { changeRule } from "../src/app/web/savings-edit";
const id = "member-self";
const months = [
  "2023-12",
  "2024-01",
  "2024-02",
  "2024-03",
  "2024-04",
  "2024-05",
];
function setup() {
  const state = createInitialState();
  const [s] = initialSavings(id);
  s.opening = { mode: "manual", date: "2023-12-01", yen: 100 };
  state.budget.mode = "simple";
  state.budget.simpleMonthlyExpenseYen = 10;
  state.payrollPlans.push({
    id: "monthly",
    memberId: id,
    targetYear: 2024,
    active: true,
    baseMonthlyYen: 50,
    taxableAllowanceMonthlyYen: 0,
    averageMonthlyOvertimeMinutes: 0,
    scheduledMonthlyMinutes: 9600,
    overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: { ...EMPTY_COMMUTING_FUEL_ESTIMATE },
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
  });
  s.comparison = {
    memberId: id,
    plan: "基準案",
    rows: months.map((month) => ({ month, yen: 5 })),
  };
  return { state, s };
}
function monthEnd(month: string, memberId = id) {
  const revisions = [100, 200].map((yen, i) => ({
    id: String(i),
    number: i + 1,
    parentId: i ? "0" : null,
    reason: "訂正",
    finalizedAt: "2025-01-01T00:00:00.000Z",
    values: {
      ...emptyMonthEnd(),
      cash: { confirmed: true, yen, source: "合成" },
    },
  }));
  return {
    memberId,
    month,
    closingDate: monthEndDate(month),
    activeId: "1" as string | null,
    draft: null,
    revisions,
  };
}
it("有効な訂正のみを使い、別人・下書きは除外。手動優先", () => {
  const state = createInitialState();
  const [s] = savingsFor(state);
  expect(resolveStart(state, s)).toEqual({ mode: "auto" });
  const a = monthEnd("2024-02");
  state.monthEnds = [
    monthEnd("2024-05", "other"),
    {
      ...monthEnd("2024-03"),
      activeId: null,
      revisions: [],
      draft: emptyMonthEnd(),
    },
    a,
    monthEnd("2024-01"),
  ];
  a.activeId = "0";
  expect(resolveStart(state, s)).toMatchObject({ yen: 100 });
  a.activeId = "1";
  expect(resolveStart(state, s)).toMatchObject({
    date: "2024-02-29",
    yen: 200,
  });
  const rev = a.revisions[1];
  if (!rev) throw Error();
  rev.values.cash.confirmed = false;
  expect(resolveStart(state, s)).toEqual({ mode: "auto" });
  s.opening = { mode: "manual", date: "2024-01-01", yen: 0 };
  expect(resolveStart(state, s)).toEqual(s.opening);
});
it("12月から5月まで全行を照合、元データは不変", () => {
  const { state, s } = setup();
  const before = structuredClone(state);
  const available = sources(state, s);
  expect(available.map((v) => v.kind)).toEqual([
    "budget",
    "salary",
    "repayment",
  ]);
  let next = s;
  for (const v of available)
    next = adopt(
      next,
      v,
      months[0] ?? "",
      v.kind === "salary" ? 31 : v.kind === "budget" ? 10 : 20,
    ).scenario;
  const restored = savingsFor(
    parseAppState(
      JSON.parse(JSON.stringify({ ...state, savingsScenarios: [next] })),
    ),
  )[0];
  expect(restored).toEqual(next);
  const rows = simulateSavings(restored, "2024-05").months;
  expect(rows.map((m) => m.rows.map((r) => [r.date, r.balance]))).toEqual(
    months.map((m, i) => [
      [m + "-10", 90 + 35 * i],
      [m + "-20", 85 + 35 * i],
      [m + "-" + String([31, 31, 29, 31, 30, 31][i]), 135 + 35 * i],
    ]),
  );
  expect(state).toEqual(before);
  expect(s.rules).toEqual([]);
});
it("変更後も採用までは不変、指定月以降だけ変更", () => {
  const { state, s } = setup();
  const v = sources(state, s)[0];
  if (!v) throw Error();
  const a = adopt(s, v, "2023-12", 15).scenario;
  state.budget.simpleMonthlyExpenseYen = 20;
  const fresh = sources(state, a)[0];
  if (!fresh) throw Error();
  expect(matches(v, fresh)).toBe(false);
  expect(simulateSavings(a, "2024-01").months.map((m) => m.closing)).toEqual([
    90, 80,
  ]);
  expect(
    simulateSavings(
      adopt(a, fresh, "2024-01", 15).scenario,
      "2024-01",
    ).months.map((m) => m.closing),
  ).toEqual([90, 70]);
});
it("返済再生成は冪等、月別設定・単発・手入力を保護し短縮後は停止", () => {
  const { s } = setup();
  const data = s.comparison;
  if (!data) throw Error();
  const source: Source = { kind: "repayment", data };
  const schedule = {
    label: "手動",
    direction: "expense" as const,
    day: 4,
    amount: { mode: "direct" as const, yen: 1 },
  };
  s.rules.push({
    id: "hand",
    revisions: [{ effectiveFrom: "2023-12", isActive: true, schedule }],
  });
  s.singles.push({
    id: "one",
    label: "単発",
    direction: "income",
    date: "2023-12-02",
    yen: 1,
  });
  const apply = (v: typeof s) => adopt(v, source, "2023-12", 20).scenario;
  const a = apply(s);
  expect(apply(a)).toEqual(a);
  const rule = a.imports?.[0]?.ruleId;
  if (!rule) throw Error();
  const b = changeRule(a, rule, "2024-02", "month", schedule).scenario;
  const replacement: Payments = {
    ...data,
    rows: [{ month: "2024-01", yen: 7 }],
  };
  const c = adopt(
    b,
    { kind: "repayment", data: replacement },
    "2024-01",
    20,
  ).scenario;
  expect(c.overrides).toEqual(b.overrides);
  expect(c.singles).toEqual(s.singles);
  expect(c.rules[0]).toEqual(s.rules[0]);
  expect(simulateSavings(c, "2024-03").months.map((m) => m.closing)).toEqual([
    95, 87, 85, 84,
  ]);
  expect(matches(source, { kind: "repayment", data: replacement })).toBe(false);
});
it("別人・不正月・重複月・不正額・不明な取込行を拒否", () => {
  const { s } = setup();
  const data = s.comparison;
  if (!data) throw Error();
  for (const rows of [
    [],
    [...data.rows, ...data.rows],
    [{ month: "2024-13", yen: 1 }],
    [{ month: "2024-02", yen: -1 }],
  ]) {
    expect(() => validatePayments({ ...data, rows }, id)).toThrow();
  }
  expect(() => validatePayments(data, "other")).toThrow();
  expect(() =>
    validateSavings([
      {
        ...s,
        imports: [
          {
            ruleId: "none",
            source: { kind: "repayment", data },
            day: 1,
            from: "2024-01",
            at: new Date().toISOString(),
          },
        ],
      },
    ]),
  ).toThrow();
});

it("先に予約した給与と後から前倒しした給与の採用値をそれぞれ照合", () => {
  const { s, state } = setup();
  const b: Source = { kind: "salary", id: "B", yen: 300000 };
  const a: Source = { kind: "salary", id: "A", yen: 250000 };
  const future = adopt(s, b, "2024-04", 25).scenario;
  const both = adopt(future, a, "2024-01", 25).scenario;
  const reloaded = savingsFor(
    parseAppState(
      JSON.parse(JSON.stringify({ ...state, savingsScenarios: [both] })),
    ),
  )[0];
  expect(reloaded.imports?.[1]).toEqual(future.imports?.[0]);
  expect(
    reloaded.imports?.map((i) =>
      hasDifference(reloaded, i, [a, { ...b, yen: 320000 }]),
    ),
  ).toEqual([false, true]);
  expect(
    simulateSavings(reloaded, "2024-04").months.map((m) => m.closing),
  ).toEqual([100, 250100, 500100, 750100, 1050100]);
  expect(() =>
    validateSavings([
      { ...both, imports: [...(both.imports ?? []), future.imports?.[0]] },
    ]),
  ).toThrow();
});
it("取込行の手動改定は月別に限定し、返済の変更は担当期間だけで照合", () => {
  const { s } = setup();
  const data = s.comparison;
  if (!data) throw Error();
  const a = adopt(s, { kind: "repayment", data }, "2023-12", 20).scenario;
  const id = a.rules[0]?.id;
  if (!id) throw Error();
  for (const scope of ["original", "forward"] as const)
    expect(() => changeRule(a, id, "2024-02", scope, null)).toThrow(/月別設定/);
  const changed = structuredClone(data);
  const row = changed.rows[2];
  if (!row) throw Error();
  row.yen = 9;
  const source: Source = { kind: "repayment", data: changed };
  const next = adopt(a, source, "2024-01", 20).scenario;
  expect(next.imports?.map((i) => hasDifference(next, i, [source]))).toEqual([
    false,
    false,
  ]);
  expect(adopt(next, source, "2024-01", 20).scenario).toEqual(next);
});

it("採用した給与案がなければ別案の金額にかかわらず照合不可", () => {
  const { s } = setup();
  const salary: Source = { kind: "salary", id: "adopted", yen: 300000 };
  const next = adopt(s, salary, "2024-01", 25).scenario;
  const entry = next.imports?.[0];
  if (!entry) throw Error();
  expect(hasDifference(next, entry, [])).toBeNull();
  expect(hasDifference(next, entry, [{ ...salary, id: "other" }])).toBeNull();
  expect(hasDifference(next, entry, [salary])).toBe(false);
  expect(hasDifference(next, entry, [{ ...salary, yen: 310000 }])).toBe(true);
});
it("予算と返済の参照元欠落は差分と区別する", () => {
  const { s, state } = setup();
  for (const source of sources(state, s).filter((v) => v.kind !== "salary")) {
    const next = adopt(s, source, "2023-12", 20).scenario;
    const entry = next.imports?.[0];
    if (!entry) throw Error();
    expect(hasDifference(next, entry, [])).toBeNull();
    expect(hasDifference(next, entry, [source])).toBe(false);
  }
});

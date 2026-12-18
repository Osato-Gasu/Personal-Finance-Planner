import { expect, it } from "vitest";
import {
  changeRule,
  initialEnd,
  validateSavingsForSave,
  repaymentComparisonRows,
  savingsCsv,
  shiftMonth,
} from "../src/app/web/savings-edit";
import {
  initialSavings,
  simulateSavings,
  type Schedule,
} from "../src/domain/savings";
function bill(yen: number): Schedule {
  return {
    label: "費目",
    day: 31,
    direction: "expense",
    amount: { mode: "direct", yen },
  };
}
function seed() {
  const [s] = initialSavings("member-self");
  s.opening = { mode: "manual", date: "2023-12-01", yen: 100 };
  s.rules = [
    {
      id: "a",
      revisions: [
        { effectiveFrom: "2024-03", isActive: true, schedule: bill(40) },
        { effectiveFrom: "2023-12", isActive: true, schedule: bill(10) },
        { effectiveFrom: "2024-04", isActive: false },
      ],
    },
  ];
  s.overrides = [{ ruleId: "a", month: "2024-02", schedule: bill(15) }];
  return s;
}
it.each([
  ["month", [10, 20, 15, 40], "2024-01 のみ"],
  [
    "forward",
    [10, 20, 15, 40],
    "2024-01 から 2024-02 まで。月別設定を維持し除外：2024-02",
  ],
  [
    "original",
    [20, 20, 15, 40],
    "2023-12 から 2024-02 まで。月別設定を維持し除外：2024-02",
  ],
] as const)("範囲 %s の実際の影響と予約を照合", (scope, expected, impact) => {
  const s = seed(),
    result = changeRule(s, "a", "2024-01", scope, bill(20));
  expect(result.impact).toContain(impact);
  expect(
    simulateSavings(result.scenario, "2024-04").months.flatMap((m) =>
      m.rows.map((r) => r.yen),
    ),
  ).toEqual(expected);
  expect(s).toEqual(seed());
});
it("compares released rules and singles only in their affected months", () => {
  const s = seed();
  s.singles = [
    {
      id: "a",
      label: "比較対象外",
      date: "2024-01-04",
      direction: "income",
      yen: 8,
    },
    {
      id: "b",
      label: "復活した単発返済",
      date: "2024-01-05",
      direction: "expense",
      yen: 20,
    },
  ];
  const priorStops = [{ month: "2024-01", ruleIds: ["a"], singleIds: ["b"] }];
  const nextStops = [{ month: "2024-02", ruleIds: ["a"], singleIds: [] }];
  const prior = simulateSavings(s, "2024-02", undefined, {
    stops: priorStops,
    rows: [],
  }).months;
  const next = simulateSavings(s, "2024-02", undefined, {
    stops: nextStops,
    rows: [],
  }).months;
  expect(repaymentComparisonRows(prior[1], priorStops, nextStops)).toEqual([]);
  expect(
    repaymentComparisonRows(next[1], priorStops, nextStops).map(
      ({ source, date, yen }) => [source, date, yen],
    ),
  ).toEqual([
    ["single", "2024-01-05", 20],
    ["rule", "2024-01-31", 10],
  ]);
  expect(
    repaymentComparisonRows(prior[2], priorStops, nextStops).map(
      ({ id, yen }) => [id, yen],
    ),
  ).toEqual([["a", 15]]);
  expect(repaymentComparisonRows(next[2], priorStops, nextStops)).toEqual([]);
});
it("月別設定を解除して同月の元の額を再表示", () => {
  const { scenario } = changeRule(seed(), "a", "2024-02", "month", null);
  expect(simulateSavings(scenario, "2024-02").months[2]?.closing).toBe(70);
});
it("停止後も確定月を維持し予約月に再開", () => {
  const { scenario } = changeRule(seed(), "a", "2024-01", "forward", null);
  expect(
    simulateSavings(scenario, "2024-03").months.map((m) => m.closing),
  ).toEqual([90, 90, 75, 35]);
});
it("年越しと前月", () => {
  expect(shiftMonth("2024-01", -1)).toBe("2023-12");
  expect(shiftMonth("2023-12", 5)).toBe("2024-05");
});
it.each([
  "=1+2",
  " +1",
  "-1",
  "@SUM(A1)",
  "\t数値",
  "\r=1",
  "\n+1",
  "\uFEFF=1",
  "\u200B=1",
  "＝1",
  "＠1",
  "－1",
  "＋1",
])("式相当の先頭を保護 %#", (label) => {
  const s = seed();
  s.singles = [
    { id: "a", label, date: "2023-12-02", direction: "expense", yen: 110 },
  ];
  const csv = savingsCsv(simulateSavings(s, "2023-12").months);
  expect(csv).toContain('"2023-12-02","\'' + label + '",-110,-10\r\n');
});
it("表示行のみ、引用・改行を維持し内訳や他月を出力しない", () => {
  const s = seed();
  s.singles = [
    {
      id: "a",
      label: '甲,"乙"\r\n丙',
      date: "2023-12-10",
      direction: "income",
      yen: 9,
    },
  ];
  const months = simulateSavings(s, "2024-05").months;
  expect(savingsCsv(months.slice(0, 1))).toBe(
    '\uFEFF日付,費目,収支（円）,残高（円）\r\n"2023-12-10","甲,""乙""\r\n丙",9,109\r\n"2023-12-31","費目",-10,99\r\n',
  );
});
it.each(["2024-01-10", "2024-09-10"])(
  "表示を基準月に短縮しても単発収入 %s の残高超過を保存前に拒否",
  (date) => {
    const [s] = initialSavings("member-self");
    s.opening = { mode: "manual", date: "2023-12-01", yen: 1 };
    s.singles.push({
      id: "a",
      label: "収入",
      date,
      direction: "income",
      yen: Number.MAX_SAFE_INTEGER,
    });
    expect(() => validateSavingsForSave(s, "2023-12")).toThrow();
    s.opening.yen = 0;
    expect(() => validateSavingsForSave(s, "2023-12")).not.toThrow();
  },
);
it.each([
  ["2023-12", 6],
  ["2024-06", 7],
] as const)("表示終了月 %s でも必要な最終月まで残高を検査", (end, n) => {
  const s = seed();
  s.opening = {
    mode: "manual",
    date: "2023-12-01",
    yen: Number.MIN_SAFE_INTEGER + n - 1,
  };
  s.rules = [
    {
      id: "a",
      revisions: [
        { effectiveFrom: "2023-12", isActive: true, schedule: bill(1) },
      ],
    },
  ];
  s.overrides = [];
  expect(() => validateSavingsForSave(s, end)).toThrow();
  s.opening.yen++;
  expect(() => validateSavingsForSave(s, end)).not.toThrow();
});
it.each(["改定", "月別設定"])("初期表示後の予約済み%sも検査", (kind) => {
  const s = seed();
  const schedule = bill(Number.MAX_SAFE_INTEGER);
  s.opening = { mode: "manual", date: "2023-12-01", yen: 0 };
  const [rule] = s.rules;
  if (!rule) throw Error();
  if (kind === "改定")
    rule.revisions.push({
      effectiveFrom: "2024-09",
      isActive: true,
      schedule,
    });
  else s.overrides.push({ ruleId: "a", month: "2024-09", schedule });
  expect(() => validateSavingsForSave(s, "2023-12")).toThrow();
});
it("初期表示を最大年月で止め、不正な年月は検査前に拒否", () => {
  const [s] = initialSavings("member-self");
  s.opening = { mode: "manual", date: "9999-11-01", yen: 0 };
  expect(initialEnd(s.opening.date)).toBe("9999-12");
  expect(() => validateSavingsForSave(s, "")).not.toThrow();
  s.opening.date = "9999-13-01";
  expect(() => validateSavingsForSave(s, "")).toThrow();
});

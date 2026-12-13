import { expect, it } from "vitest";
import {
  changeRule,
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

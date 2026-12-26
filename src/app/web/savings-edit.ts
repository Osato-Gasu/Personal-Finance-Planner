import type { ProjectionLink } from "../../domain/cashflow";
import {
  revise,
  simulateSavings,
  validateSavings,
  type Rule,
  type Schedule,
  type SavingsScenario,
  type SavingsRow,
} from "../../domain/savings";

export type Scope = "month" | "forward" | "original";
export type Table = (ReturnType<typeof simulateSavings>["months"][number] & {
  previewIncome?: number;
  unknownIncome?: boolean;
  unknownBalance?: boolean;
})[];

export function repaymentComparisonRows(
  period: Table[number] | undefined,
  priorStops: ProjectionLink["stops"] = [],
  nextStops: ProjectionLink["stops"] = [],
) {
  if (!period) return [];
  const prior = priorStops.find(({ month }) => month === period.month);
  const next = nextStops.find(({ month }) => month === period.month);
  return period.rows.filter((row) => {
    if (row.source === "linked") return true;
    const key = row.source === "rule" ? "ruleIds" : "singleIds";
    return prior?.[key].includes(row.id) || next?.[key].includes(row.id);
  });
}

export function origin(rule: Rule, month: string) {
  return rule.revisions
    .filter((r) => r.effectiveFrom <= month)
    .sort((a, b) => (a.effectiveFrom > b.effectiveFrom ? -1 : 1))[0];
}
export function changeRule(
  s: SavingsScenario,
  id: string,
  month: string,
  scope: Scope,
  schedule: Schedule | null,
) {
  const rule = s.rules.find((r) => r.id === id);
  if (!rule) throw Error("元ルールが見つかりません。");
  const base = origin(rule, month);
  if (!base) throw Error("ルールの開始前です。");
  if (scope === "month") {
    const next = structuredClone(s);
    next.overrides = next.overrides.filter(
      (o) => o.ruleId !== id || o.month !== month,
    );
    if (schedule)
      next.overrides.push({
        month,
        ruleId: id,
        schedule: structuredClone(schedule),
      });
    validateSavings([next]);
    return {
      scenario: next,
      impact:
        month + " のみ" + (schedule ? "（月別設定）" : "（月別設定を解除）"),
    };
  }
  if (s.imports?.some((a) => a.ruleId === id))
    throw Error("取込ルールは月別設定または再取込で変更してください。");
  const effectiveFrom = scope === "original" ? base.effectiveFrom : month;
  const { scenario, from, until } = revise(
    s,
    id,
    schedule
      ? { effectiveFrom, isActive: true, schedule }
      : { effectiveFrom, isActive: false },
  );
  const exceptions = s.overrides
    .filter(
      (o) => o.ruleId === id && o.month >= from && (!until || o.month < until),
    )
    .map((o) => o.month)
    .sort();
  const period =
    from +
    " から" +
    (until ? " " + shiftMonth(until, -1) + " まで" : "（終了なし）");
  return {
    scenario,
    impact:
      period +
      (exceptions.length
        ? "。月別設定を維持し除外：" + exceptions.join("、")
        : ""),
  };
}
export function shiftMonth(month: string, offset: number) {
  const index =
    Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + offset;
  if (index < 12 || index >= 120000)
    throw Error("対象年月を確認してください。");
  return (
    String(Math.floor(index / 12)).padStart(4, "0") +
    "-" +
    String((index % 12) + 1).padStart(2, "0")
  );
}
export function initialEnd(date: string) {
  const first = date.slice(0, 7);
  return first > "9999-07" ? "9999-12" : shiftMonth(first, 5);
}
export function validateSavingsForSave(
  s: SavingsScenario,
  displayedEnd: string,
  resolved = s.opening,
) {
  validateSavings([s]);
  s = { ...s, opening: resolved };
  if (s.opening.mode !== "manual") return;
  let through = initialEnd(s.opening.date);
  function include(month: string) {
    if (month > through) through = month;
  }
  include(displayedEnd);
  for (const rule of s.rules)
    for (const revision of rule.revisions) include(revision.effectiveFrom);
  for (const override of s.overrides) include(override.month);
  for (const single of s.singles) include(single.date.slice(0, 7));
  simulateSavings(s, through);
}
export function signed(row: Pick<SavingsRow, "direction" | "yen">) {
  return row.direction === "expense" ? -row.yen : row.yen;
}

function literal(value: string) {
  // Quoting alone does not prevent spreadsheets from evaluating formulas.
  const safe =
    /^[\s\p{C}]*[=+@\-＝＋＠－]/u.test(value) || /^[\t\r\n]/.test(value)
      ? "'" + value
      : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function savingsCsv(months: Table) {
  const lines = ["日付,費目,収支（円）,残高（円）"];
  for (const m of months)
    for (const row of m.rows)
      lines.push(
        [
          literal(row.date),
          literal(row.label),
          signed(row),
          m.unknownBalance ? "" : row.balance,
        ].join(","),
      );
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

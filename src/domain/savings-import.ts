import type { RationalAmount } from "./checked-arithmetic";
import { calculateBudgetSummary } from "./budget";
import { calculatePayroll } from "./payroll";
import type { AppState } from "./state";
import {
  validateSavings,
  type SavingsScenario,
  type Source,
  type Rule,
  type Payments,
} from "./savings";

export function resolveStart(state: AppState, s: SavingsScenario) {
  if (s.opening.mode === "manual") return s.opening;
  const latest = state.monthEnds
    ?.filter((m) => m.memberId === s.memberId && m.activeId !== null)
    .sort((a, b) => b.month.localeCompare(a.month))[0];
  const cash = latest?.revisions.find((r) => r.id === latest.activeId)?.values
    .cash;
  if (!latest || !cash?.confirmed || cash.yen === null) return s.opening;
  return { mode: "manual" as const, date: latest.closingDate, yen: cash.yen };
}
export const labels = {
  budget: "予算（月額支出）",
  salary: "給与（月額総支給）",
  repayment: "返済（月別支払）",
};
// Same-read evidence only. Never reconstruct an imported sum from today's budget.
const portions = new WeakMap<Source, ReadonlyMap<string, RationalAmount>>();
export function importedExpenses(source: Source) {
  return portions.get(source);
}
export function sources(state: AppState, s: SavingsScenario) {
  const result: Source[] = [];
  try {
    const parts = new Map<string, RationalAmount>();
    const b = calculateBudgetSummary(state, null, (item, value) =>
      parts.set(item.id, value),
    );
    const m = [b.self, b.partner].find(
      (x) => x.memberId === s.memberId && x.active,
    );
    if (m) {
      const source: Source = {
        kind: "budget",
        id: m.memberId,
        yen: m.expenseYen,
      };
      if (m === b.self && b.mode === "detailed") portions.set(source, parts);
      result.push(source);
    }
  } catch {
    /* 計算不能な予算は採用しない */
  }
  for (const p of state.payrollPlans) {
    if (p.memberId !== s.memberId || !p.active) continue;
    try {
      result.push({
        kind: "salary",
        id: p.id,
        yen: calculatePayroll(p).monthlyGrossYen,
      });
    } catch {
      /* 計算不能な給与は採用しない */
    }
  }
  if (s.comparison) result.push({ kind: "repayment", data: s.comparison });
  return result;
}
function samePayments(a: Payments, b: Payments) {
  return (
    a.memberId === b.memberId &&
    a.plan === b.plan &&
    a.rows.length === b.rows.length &&
    a.rows.every(
      (r, i) => r.month === b.rows[i]?.month && r.yen === b.rows[i].yen,
    )
  );
}
export function matches(a: Source, b: Source) {
  if (a.kind === "repayment")
    return b.kind === "repayment" && samePayments(a.data, b.data);
  return a.kind === b.kind && a.id === b.id && a.yen === b.yen;
}
export function hasDifference(
  s: SavingsScenario,
  a: NonNullable<SavingsScenario["imports"]>[number],
  available: Source[],
) {
  const source = a.source;
  // Missing sources cannot establish whether the adopted value changed.
  if (source.kind !== "repayment") {
    const current = available.find(
      (v) => v.kind === source.kind && v.id === source.id,
    );
    return current ? !matches(source, current) : null;
  }
  const current = available.find((v) => v.kind === "repayment");
  if (!current) return null;
  const end = s.imports
    ?.filter((x) => x.ruleId === a.ruleId && x.from > a.from)
    .map((x) => x.from)
    .sort()[0];
  function period(data: Payments) {
    return {
      ...data,
      rows: data.rows.filter(
        (r) => r.month >= a.from && (!end || r.month < end),
      ),
    };
  }
  return !samePayments(period(source.data), period(current.data));
}
export function adopt(
  s: SavingsScenario,
  source: Source,
  from: string,
  day: number,
) {
  const next = structuredClone(s);
  const existing = next.imports?.find((a) => a.source.kind === source.kind);
  const previous = next.imports?.find(
    (a) => a.source.kind === source.kind && a.from === from,
  );
  const rule: Rule = next.rules.find((r) => r.id === existing?.ruleId) ?? {
    id: crypto.randomUUID(),
    revisions: [],
  };
  if (
    source.kind === "budget" &&
    rule.revisions.some(
      (r) => r.effectiveFrom === from && r.isActive && r.livingChange,
    )
  )
    throw Error(
      "同じ月に生活費の変更予定があります。将来の変動・イベント予定から編集してください。",
    );
  if (!existing) next.rules.push(rule);
  const label = labels[source.kind];
  const schedule = (yen: number) => ({
    label,
    direction:
      source.kind === "salary" ? ("income" as const) : ("expense" as const),
    day,
    amount: { mode: "direct" as const, yen },
  });
  const dates: string[] = [];
  if (source.kind === "repayment") {
    const rows = source.data.rows.filter((r) => r.month >= from);
    if (rows[0]?.month !== from)
      throw Error("返済計画に含まれる適用月を選んでください。");
    rule.revisions = rule.revisions.filter((r) => r.effectiveFrom < from);
    for (const row of rows) {
      if (row.yen) dates.push(row.month + " " + String(row.yen) + "円");
      rule.revisions.push(
        row.yen
          ? {
              effectiveFrom: row.month,
              isActive: true,
              schedule: schedule(row.yen),
            }
          : { effectiveFrom: row.month, isActive: false },
      );
    }
    const last = rows.at(-1)?.month;
    if (!last) throw Error("返済月がありません。");
    if (last !== "9999-12") {
      const end = last.endsWith("-12")
        ? String(Number(last.slice(0, 4)) + 1).padStart(4, "0") + "-01"
        : last.slice(0, 5) + String(Number(last.slice(5)) + 1).padStart(2, "0");
      rule.revisions.push({ effectiveFrom: end, isActive: false });
    }
  } else {
    rule.revisions = rule.revisions.filter((r) => r.effectiveFrom !== from);
    rule.revisions.push({
      effectiveFrom: from,
      isActive: true,
      schedule: schedule(source.yen),
    });
  }
  const until =
    source.kind === "repayment"
      ? undefined
      : rule.revisions
          .map((r) => r.effectiveFrom)
          .filter((m) => m > from)
          .sort()[0];
  const exceptions = next.overrides
    .filter(
      (o) =>
        o.ruleId === rule.id && o.month >= from && (!until || o.month < until),
    )
    .map((o) => o.month);
  const snapshot = structuredClone(source);
  const parts = portions.get(source);
  if (parts) portions.set(snapshot, parts);
  next.imports = [
    ...(next.imports ?? []).filter(
      (a) =>
        a.ruleId !== rule.id ||
        (source.kind === "repayment" ? a.from < from : a.from !== from),
    ),
    {
      ruleId: rule.id,
      source: snapshot,
      from,
      day,
      at:
        previous &&
        matches(previous.source, source) &&
        previous.from === from &&
        previous.day === day
          ? previous.at
          : new Date().toISOString(),
    },
  ];
  next.imports.sort(
    (a, b) => a.from.localeCompare(b.from) || a.ruleId.localeCompare(b.ruleId),
  );
  validateSavings([next]);
  return {
    scenario: next,
    impact:
      label +
      " " +
      from +
      " から毎月" +
      String(day) +
      "日（月末調整）" +
      (source.kind === "repayment"
        ? "。この返済ルールの以後の予定を置換し、最終月後は停止。" +
          (dates.join("、") || "支払なし")
        : String(source.yen) +
          "円" +
          (until ? "（" + until + " の直前まで）" : "（終了なし）")) +
      (exceptions.length ? "。月別設定を維持：" + exceptions.join("、") : ""),
  };
}

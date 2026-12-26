import {
  checkedRationalSum,
  checkedRoundRational,
  createRationalAmount,
  ZERO_RATIONAL,
  type RationalAmount,
} from "../../domain/checked-arithmetic";
import { scheduledExpenses } from "../../domain/cashflow-sources";
import { importedExpenses } from "../../domain/savings-import";
import type { SavingsScenario } from "../../domain/savings";
import type { CashflowState } from "../../domain/cashflow";
import type { Table } from "./savings-edit";

export interface MonthlyExpense {
  expenseId: string;
  appliesFromMonth?: string;
  monthlyYen: RationalAmount;
}

type Breakdown = ReadonlyMap<string, RationalAmount>;
// A proof belongs to the exact object in the adopted snapshot, never to a
// category, label, amount or the current version of the household budget.
export interface MonthlyProjection {
  memberId: string;
  scenario: SavingsScenario | undefined;
  expenseIds: ReadonlySet<string>;
  expenses: readonly MonthlyExpense[];
}
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[012])$/;
function check(amount: RationalAmount) {
  if (typeof amount.num !== "bigint" || typeof amount.den !== "bigint")
    throw Error("月額が不正です");
  return createRationalAmount(amount.num, amount.den, "月額");
}
function sum(parts: Breakdown) {
  let total = ZERO_RATIONAL;
  for (const [id, amount] of parts) {
    if (!id.trim()) throw Error("費目が不明です");
    total = checkedRationalSum(total, check(amount), "月額");
  }
  return checkedRoundRational(total, "月額");
}
function updates(input: MonthlyProjection, current: string) {
  const groups = new Map<string, Map<string, RationalAmount>>();
  const rejected = new Set<string>();
  for (const item of input.expenses) {
    if (typeof item !== "object" || Object.is(item, null)) continue;
    const id = item.expenseId;
    if (typeof id !== "string" || !id.trim() || !input.expenseIds.has(id))
      continue;
    try {
      const month =
        item.appliesFromMonth === undefined ? current : item.appliesFromMonth;
      if (typeof month !== "string" || !monthPattern.test(month)) throw Error();
      const amount = check(item.monthlyYen);
      const versions = groups.get(id) ?? new Map<string, RationalAmount>();
      const prior = versions.get(month);
      if (prior && (prior.num !== amount.num || prior.den !== amount.den))
        throw Error();
      versions.set(month, amount);
      groups.set(id, versions);
    } catch {
      rejected.add(id);
    }
  }
  for (const id of rejected) groups.delete(id);
  return groups;
}

export function hasLivingExpenseReplacement(
  month: Table[number],
  scenario: SavingsScenario,
) {
  return month.rows.some(
    (row) =>
      row.direction === "expense" &&
      row.source === "rule" &&
      scenario.rules.some((rule) => rule.id === row.id && rule.householdLiving),
  );
}

export function plannedMonths(
  months: Table,
  scenario: SavingsScenario,
  data: CashflowState,
  current: string,
  anchor: string | undefined,
  input?: MonthlyProjection,
  live?: {
    expenseYen: number;
    portions: Breakdown | null;
    household?: boolean;
  },
) {
  const groups =
    input?.scenario === scenario &&
    input.memberId === scenario.memberId &&
    monthPattern.test(current)
      ? updates(input, current)
      : new Map<string, Map<string, RationalAmount>>();
  if (
    !groups.size &&
    !months.some((m) => m.rows.some((row) => row.budgetExpenseId))
  )
    return months;
  let carry = 0;
  let restored = 0;
  return months.map((m) => {
    if (m.month < current || (anchor && m.month <= anchor)) return m;
    const duplicateRows = new Set<Table[number]["rows"][number]>();
    const delta = () => {
      if (live && hasLivingExpenseReplacement(m, scenario)) {
        if (live.household) {
          for (const row of m.rows) {
            if (
              row.direction === "expense" &&
              row.budgetExpenseId &&
              live.portions?.has(row.budgetExpenseId)
            )
              duplicateRows.add(row);
          }
        }
        return 0;
      }
      if (live && (!live.portions || sum(live.portions) !== live.expenseYen))
        return 0;
      let base: Breakdown = live?.portions ?? new Map();
      let previous = live?.expenseYen ?? 0;
      const blocked = new Set<string>();
      let aggregate = false;
      for (const row of m.rows) {
        if (row.direction !== "expense") continue;
        if (row.source === "linked" && row.linked?.kind === "expense") {
          const event = row.linked;
          const ref = data.link?.sources?.find(
            (r) => r.id === event.sourceId && r.version === event.sourceVersion,
          );
          const source = data.schedules?.find(
            (s) =>
              s.id === ref?.id &&
              s.version === ref.version &&
              s.kind === "budget" &&
              s.memberId === scenario.memberId,
          );
          const entry = source?.entries.find(
            (e) =>
              e.id === event.id && e.date === row.date && e.yen === row.yen,
          );
          const parts = entry && scheduledExpenses(entry);
          if (!parts || sum(parts) !== row.yen) return 0;
          for (const id of parts.keys()) blocked.add(id);
        }
        if (row.source !== "rule") continue;
        const adopted = scenario.imports
          ?.filter(
            (a) =>
              a.ruleId === row.id &&
              a.from <= m.month &&
              a.source.kind === "budget",
          )
          .sort((a, b) => b.from.localeCompare(a.from))[0];
        if (!adopted) continue;
        const parts = importedExpenses(adopted.source);
        const revision = scenario.rules
          .find((r) => r.id === row.id)
          ?.revisions.filter((r) => r.effectiveFrom <= m.month)
          .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
        if (
          aggregate ||
          !parts ||
          adopted.source.kind !== "budget" ||
          adopted.source.id !== scenario.memberId ||
          adopted.source.yen !== row.yen ||
          !revision?.isActive ||
          revision.effectiveFrom !== adopted.from ||
          scenario.overrides.some(
            (o) => o.month === m.month && o.ruleId === row.id,
          ) ||
          sum(parts) !== row.yen
        )
          return 0;
        aggregate = true;
        previous = row.yen;
        base = parts;
      }
      const next = new Map(base);
      for (const [id, versions] of groups) {
        if (blocked.has(id)) continue;
        const from = [...versions.keys()]
          .filter((key) => key <= m.month)
          .sort()
          .at(-1);
        const value = from && versions.get(from);
        if (value) next.set(id, value);
      }
      const difference = sum(next) - previous;
      for (const row of m.rows) {
        const id = row.budgetExpenseId;
        if (id && (next.has(id) || blocked.has(id))) duplicateRows.add(row);
      }
      return difference;
    };
    let amount = 0;
    try {
      amount = delta();
    } catch {
      /* Unverifiable provenance or arithmetic. Retain the original sources. */
    }
    const opening = m.opening - carry + restored;
    let { minimum, minimumDate, rows } = m;
    if (restored || duplicateRows.size) {
      minimum = opening;
      minimumDate = m.month + "-01";
      rows = m.rows.flatMap((row) => {
        if (duplicateRows.has(row)) {
          restored += row.yen;
          return [];
        }
        const balance = row.balance + restored - carry;
        if (!Number.isSafeInteger(balance))
          throw Error("予測金額が範囲外です。");
        if (balance < minimum) {
          minimum = balance;
          minimumDate = row.date;
        }
        return [{ ...row, balance }];
      });
    }
    carry += amount;
    const closing = m.closing - carry + restored;
    if (![carry, restored, opening, closing].every(Number.isSafeInteger))
      throw Error("予測金額が範囲外です。");
    return {
      ...m,
      opening,
      closing,
      minimum,
      minimumDate,
      rows,
      warning:
        rows === m.rows
          ? m.warning
          : Math.min(minimum, closing) < scenario.warningYen,
    };
  });
}
export function monthTotals(m: Table[number]) {
  const income =
    m.previewIncome ??
    m.rows.reduce((a, r) => (r.direction === "income" ? a + r.yen : a), 0);
  const expense = Number(
    BigInt(income) + BigInt(m.opening) - BigInt(m.closing),
  );
  if (!Number.isSafeInteger(expense) || !Number.isSafeInteger(income))
    throw Error("月別集計が範囲外です。");
  return { income, expense };
}

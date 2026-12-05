import { tryCalculateBudgetSummary } from "./budget";
import { nisaContributionForMonth } from "./investment-contributions";
import { evaluateNisaPlan } from "./nisa";
import type { AppState } from "./state";

export function repaymentBudgetSource(
  state: Readonly<AppState>,
  memberId: string,
  month: string,
) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const result = tryCalculateBudgetSummary(state, month + "-01");
  if (result.status !== "calculated") return null;
  const member = [result.summary.self, result.summary.partner].find(
    (row) => row.memberId === memberId && row.active,
  );
  if (!member || member.unresolvedIncome || member.incomeYen === null)
    return null;
  return { income: member.incomeYen, living: member.expenseYen };
}

export function repaymentNisaBalances(
  state: Readonly<AppState>,
  memberId: string,
  months: readonly { month: string; nisa: number }[],
): ReadonlyMap<string, number> {
  const balances = new Map<string, number>();
  const member = state.members.find(
    (item) => item.id === memberId && item.active,
  );
  const plans = state.nisaPlans.filter(
    (plan) => plan.active && plan.memberId === memberId,
  );
  const plan = plans.length === 1 ? plans[0] : undefined;
  if (!member || !plan || months.length === 0) return balances;
  const scenario = state.investmentScenarios.find(
    (item) => item.id === plan.activeScenarioId && item.memberId === memberId,
  );
  const evaluation = evaluateNisaPlan(plan, scenario, member);
  if (
    evaluation.result.status !== "complete" ||
    evaluation.result.issues.length
  )
    return balances;
  const points = new Map(
    evaluation.points.map((point) => [point.month, point.balanceYen]),
  );
  for (const { month, nisa } of months) {
    const contribution = nisaContributionForMonth(plan, month);
    // A mismatch also invalidates every later balance on this projection path.
    if (contribution.amountYen !== nisa) break;
    if (contribution.period === "before-start") continue;
    const balance = points.get(month);
    if (balance === undefined) break;
    balances.set(month, balance);
  }
  return balances;
}

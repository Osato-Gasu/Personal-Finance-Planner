import { actualKey } from "../domain/savings-actuals";
import type { AppState } from "../domain/state";
import type { LocalFirstDocument } from "../app/web/local-first/types";

/**
 * Pure projection from canonical AppState -> LocalFirstDocument respecting
 * the Actuals / Assumptions / UI boundary:
 * - Actuals: payroll plans, budget items, confirmed month-ends
 * - Assumptions: take-home params, NISA/repayment/savings simulation settings
 * - UI: non-financial display preferences (LWW allowed)
 */
export function appStateToLocalFirstDocument(
  state: AppState,
): LocalFirstDocument {
  const payroll: Record<string, unknown> = {};
  for (const plan of state.payrollPlans) {
    payroll[plan.id] = structuredClone(plan);
  }
  const takeHomeParams: Record<string, unknown> = {};
  for (const plan of state.takeHomePlans) {
    takeHomeParams[plan.id] = structuredClone(plan);
  }
  const budgetItems = state.budget.items.map((item) => ({
    ...structuredClone(item),
    id: item.id,
  }));
  const monthEnds = (state.monthEnds ?? []).map((entry) => ({
    ...structuredClone(entry),
    id: `${entry.memberId}:${entry.month}`,
  }));
  const nisaSim: Record<string, unknown> = {
    nisaPlans: structuredClone(state.cashflow?.nisaPlans ?? []),
    ...(state.cashflow?.nisaLink
      ? { nisaLink: structuredClone(state.cashflow.nisaLink) }
      : {}),
  };
  const repaymentSim: Record<string, unknown> = {
    repaymentPlans: structuredClone(state.cashflow?.repaymentPlans ?? []),
    ...(state.cashflow?.link
      ? { link: structuredClone(state.cashflow.link) }
      : {}),
  };
  const savingsSim: Record<string, unknown> = {
    scenarios: structuredClone(state.savingsScenarios ?? []),
  };
  for (const actual of state.savingsActuals ?? []) {
    for (const [month, value] of Object.entries(actual.months))
      savingsSim[actualKey(actual.memberId, month)] = value;
    for (const month of Object.keys(actual.cleared))
      savingsSim[actualKey(actual.memberId, month)] = null;
  }
  return {
    actuals: {
      payroll,
      budgetItems,
      accounts: [],
      monthEnds,
    },
    assumptions: {
      budget: {
        burdenRatio: {
          burdenRatioBps: state.budget.burdenRatioBps,
          burdenRatioAdopted: state.budget.burdenRatioAdopted,
        },
      },
      takeHomeParams,
      nisaSim,
      repaymentSim,
      savingsSim,
    },
    ui: structuredClone(state.ui ?? {}),
  };
}

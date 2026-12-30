import {
  budgetRepresentativeOrigins,
  initialBudgetCategoryIds,
  initialBudgetSlots,
  representativeNames,
} from "../domain/budget-ui";
import type { BudgetSummary } from "../domain/budget";
import { resolveIncomeTarget } from "../domain/linked-value";
import type { AppState, BudgetCategory, ExpenseItem } from "../domain/state";
import {
  actualPayrollForTakeHome,
  resolveCurrentTakeHomeContext,
  type CurrentTakeHomeOptions,
} from "../domain/take-home-current-context";
import { DEFAULT_TAKE_HOME_SUPPORTED_YEAR } from "../domain/take-home-support";
import { samplePayrollPlan } from "./payroll/payroll-compact";

/** A missing salary gets the model only before any financial data has been entered. */
function hasLedgerEntries(state: Readonly<AppState>): boolean {
  const { budget, cashflow, lifePlan } = state;
  return Boolean(
    budget.simpleMonthlyExpenseEdited ||
    budget.simpleMonthlyExpenseYen !== 0 ||
    budget.burdenRatioAdopted ||
    budget.burdenRatioBps !== 10_000 ||
    budget.categories.length ||
    budget.items.length ||
    state.members.some(
      (member) => member.role === "partner" && member.active,
    ) ||
    state.incomeTargets.some((target) => target.manualYen !== 0) ||
    state.budgetIncomePolicies.some((policy) => policy.mode === "legacy") ||
    state.links.length ||
    state.monthEnds?.length ||
    state.savingsScenarios?.length ||
    state.savingsActuals?.length ||
    cashflow?.repaymentPlans.length ||
    cashflow?.schedules?.length ||
    cashflow?.link ||
    cashflow?.nisaPlans?.length ||
    cashflow?.nisaLink ||
    cashflow?.operation ||
    state.nisaPlans.length ||
    state.investmentScenarios.length ||
    state.idecoPlans.length ||
    state.contributionSources.length ||
    lifePlan.startingLiquidAssetsYen !== 0 ||
    lifePlan.events.length,
  );
}

// Read-only default shared by take-home and downstream displays.
export function initialTakeHome(
  state: Readonly<AppState>,
  date: string | null,
) {
  const self = state.members.find((m) => m.role === "self" && m.active);
  if (
    !self ||
    !date ||
    state.takeHomePlans.length ||
    state.takeHomeCompensationBindings.length
  )
    return null;
  const year = DEFAULT_TAKE_HOME_SUPPORTED_YEAR;
  if (!date.startsWith(String(year) + "-")) return null;
  const payroll = state.payrollPlans;
  if (actualPayrollForTakeHome(state, self.id, year).length) return null;
  if (payroll.length === 0 && hasLedgerEntries(state)) return null;
  if (
    payroll.length &&
    !payroll.some(
      (p) =>
        p.origin &&
        p.targetYear === year &&
        p.memberId === self.id &&
        p.active &&
        !p.archived,
    )
  )
    return null;
  const preview = resolveCurrentTakeHomeContext(
    {
      ...state,
      members: state.members.map((m) =>
        m === self
          ? {
              ...self,
              birthDate: self.birthDate ?? String(year - 40) + "-01-15",
            }
          : m,
      ),
      payrollPlans: payroll.length
        ? payroll
        : [samplePayrollPlan(self.id, year)],
    },
    date,
    {},
    true,
  );
  return preview.status === "transient-preview" &&
    preview.result.status === "complete"
    ? preview.result
    : null;
}

// The budget projection may add example categories and expenses. Eligibility
// for example income uses the actual ledger before those rows are added.
export function resolveProjectedBudgetIncome(
  ledger: Readonly<AppState>,
  options?: CurrentTakeHomeOptions,
): typeof resolveIncomeTarget {
  return (_projection, targetId, date) =>
    resolveIncomeTarget(ledger, targetId, date, initialTakeHome, options);
}

const monthly = [
  ["住居", 60000],
  ["食費", 30000],
  ["水道光熱", 20000],
  ["その他", 20000],
] as const;
// The provisional 130,000 yen applies only while simpleMonthlyExpenseEdited is false
// and the saved simple amount is 0, independent of detailed items or save timestamps.
export const initialSimpleExpenseYen = 130000;
export function canPreviewSimple(state: Readonly<AppState>) {
  return (
    !state.budget.simpleMonthlyExpenseEdited &&
    state.budget.simpleMonthlyExpenseYen === 0
  );
}

export function emptyRepresentativeSlots(state: Readonly<AppState>) {
  if (!initialBudgetSlots(state)) return [];
  const used = new Set(
    budgetRepresentativeOrigins(state).map(({ slot }) => slot),
  );
  return (
    Object.keys(representativeNames) as (keyof typeof representativeNames)[]
  ).filter((slot) => !used.has(slot));
}

export function modelRows(state: Readonly<AppState>) {
  const { categories, items } = state.budget;
  if (!initialBudgetSlots(state)) return [];
  return monthly.flatMap(([name, amountYen], sortOrder) => {
    const id = initialBudgetCategoryIds[sortOrder];
    if (id === undefined) return [];
    if (categories.some((c) => c.id === id)) return [];
    const category: BudgetCategory = {
      id,
      name,
      description: "",
      active: true,
      sortOrder,
      shareMode: "inherit",
    };
    let itemId = "initial-expense-" + String(sortOrder);
    if (items.some((item) => item.id === itemId)) {
      itemId = "initial-expense-preview-" + String(sortOrder);
      while (items.some((item) => item.id === itemId)) itemId += "-";
    }
    const item: ExpenseItem = {
      id: itemId,
      categoryId: id,
      purpose: name,
      kind: "living-expense",
      scope: "shared",
      amountYen,
      origin: "provisional",
      cycleValue: 1,
      cycleUnit: "month",
      occurrencesPerCycle: 1,
      shareMode: "inherit",
      source: { type: "manual" },
      memo: "",
      active: true,
    };
    return [{ category, item }];
  });
}

export function initialBudget(state: Readonly<AppState>): Readonly<AppState> {
  const rows = modelRows(state);
  return {
    ...state,
    budget: {
      ...state.budget,
      categories: [...state.budget.categories, ...rows.map((r) => r.category)],
      items: [...state.budget.items, ...rows.map((r) => r.item)],
    },
  };
}

/** Budget projections are used by the screen and its navigation summary. */
export function budgetDisplayState(
  state: Readonly<AppState>,
  previewSimple = false,
): Readonly<AppState> {
  if (
    (previewSimple || state.budget.mode === "simple") &&
    canPreviewSimple(state)
  )
    return {
      ...state,
      budget: {
        ...state.budget,
        mode: "simple",
        simpleMonthlyExpenseYen: initialSimpleExpenseYen,
      },
    };
  return state;
}

export function budgetDisplayRemaining(
  summary: BudgetSummary | null,
): number | null {
  if (!summary) return null;
  return summary.partner.active
    ? summary.householdRemainingYen
    : summary.self.remainingYen;
}

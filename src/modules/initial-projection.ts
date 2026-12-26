import type { AppState, BudgetCategory, ExpenseItem } from "../domain/state";
import { resolveCurrentTakeHomeContext } from "../domain/take-home-current-context";
import { DEFAULT_TAKE_HOME_SUPPORTED_YEAR } from "../domain/take-home-support";
import { samplePayrollPlan } from "./payroll/payroll-compact";

// Display-only. Never hand the synthetic member or salary to a writer.
export function initialTakeHome(
  state: Readonly<AppState>,
  date: string | null,
) {
  const self = state.members.find((m) => m.role === "self");
  if (
    !self ||
    !date ||
    state.takeHomePlans.length ||
    state.takeHomeCompensationBindings.length ||
    self.birthDate ||
    self.residencePrefecture
  )
    return null;
  const year = DEFAULT_TAKE_HOME_SUPPORTED_YEAR;
  const payroll = state.payrollPlans;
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
              birthDate: String(year - 40) + "-01-15",
              residencePrefecture: "JP-13",
            }
          : m,
      ),
      payrollPlans: payroll.length
        ? payroll
        : [samplePayrollPlan(self.id, year)],
    },
    String(year) + "-01-01",
    { transientEmployerPrefecture: "JP-13" },
  );
  return preview.status === "transient-preview" &&
    preview.result.status === "complete"
    ? preview.result
    : null;
}

const monthly = [
  ["住居", 60000],
  ["食費", 30000],
  ["水道光熱", 20000],
  ["その他", 20000],
] as const;
const initialCategoryIds = new Set(
  monthly.map((_, i) => "initial-category-" + String(i)),
);

// The save timestamp belongs to the whole document. Editing a model category
// advances it without confirming the independent simple expense.
export function canPreviewSimple(state: Readonly<AppState>) {
  const { budget } = state;
  if (budget.mode !== "detailed" || budget.simpleMonthlyExpenseYen !== 0)
    return false;
  if (budget.categories.some((c) => initialCategoryIds.has(c.id))) return true;
  return (
    !state.backup.lastSuccessfulSaveAt &&
    budget.categories.every((c) => initialCategoryIds.has(c.id))
  );
}

export function modelRows(state: Readonly<AppState>) {
  const { categories, items } = state.budget;
  if (
    categories.some((c) => !initialCategoryIds.has(c.id)) ||
    items.some((i) => i.archived)
  )
    return [];
  return monthly.flatMap(([name, amountYen], sortOrder) => {
    const id = "initial-category-" + String(sortOrder);
    if (categories.some((c) => c.id === id)) return [];
    const category: BudgetCategory = {
      id,
      name,
      description: "",
      active: true,
      sortOrder,
      shareMode: "inherit",
    };
    const item: ExpenseItem = {
      id: "initial-expense-" + String(sortOrder),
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

export function initialBudget(
  state: Readonly<AppState>,
  date: string | null,
): Readonly<AppState> {
  const rows = modelRows(state);
  const result = initialTakeHome(state, date);
  const target = state.incomeTargets.find(
    (t) => t.memberId === state.members.find((m) => m.role === "self")?.id,
  );
  const income =
    result &&
    target &&
    state.budgetIncomePolicies.some(
      (p) => p.targetId === target.id && p.mode === "auto-take-home",
    ) &&
    !state.links.some((l) => l.targetId === target.id && l.active)
      ? result.averageMonthlyTakeHomeYen
      : null;
  return {
    ...state,
    ...(income !== null && target
      ? {
          budgetIncomePolicies: state.budgetIncomePolicies.filter(
            (p) => p.targetId !== target.id,
          ),
          incomeTargets: state.incomeTargets.map((t) =>
            t === target ? { ...t, manualYen: income } : t,
          ),
        }
      : {}),
    budget: {
      ...state.budget,
      categories: [...state.budget.categories, ...rows.map((r) => r.category)],
      items: [...state.budget.items, ...rows.map((r) => r.item)],
    },
  };
}

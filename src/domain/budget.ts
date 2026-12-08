import { resolveIncomeTarget } from "./linked-value";
import {
  CalculationRangeError,
  type ShareAccumulator,
  checkedAmountSum,
  checkedIntegerDifference,
  checkedIntegerSum,
  checkedNonNegativeAmount,
  checkedRound,
  checkedRoundShare,
  checkedShareAccumulatorAdd,
  createShareAccumulator,
  monthlyExpenseYen,
} from "./checked-arithmetic";
import {
  type AppState,
  type BudgetCategory,
  type CycleUnit,
  type ExpenseItem,
  type HouseholdMember,
} from "./state";

export {
  AVERAGE_YEAR_DAYS,
  monthlyExpenseYen,
  monthlyExpenseYenOrNull,
} from "./checked-arithmetic";

export interface CategoryBudgetSummary {
  categoryId: string;
  name: string;
  householdExpenseYen: number;
  selfExpenseYen: number;
  partnerExpenseYen: number;
  householdSharePercent: number;
}

export interface MemberBudgetSummary {
  memberId: string;
  displayName: string;
  active: boolean;
  incomeYen: number | null;
  expenseYen: number;
  remainingYen: number | null;
  unresolvedIncome: boolean;
}

export interface BudgetSummary {
  mode: "detailed" | "simple";
  householdIncomeYen: number | null;
  householdExpenseYen: number;
  householdRemainingYen: number | null;
  spendingRatePercent: number | null;
  overspent: boolean | null;
  self: MemberBudgetSummary;
  partner: MemberBudgetSummary;
  categories: CategoryBudgetSummary[];
}

export function formatFrequency(item: Readonly<ExpenseItem>): string {
  const units: Record<CycleUnit, string> = {
    day: "日",
    week: "週間",
    month: "か月",
    year: "年",
  };
  return `${String(item.cycleValue)}${units[item.cycleUnit]}あたり${String(item.occurrencesPerCycle)}回`;
}

export function effectiveSelfShareBasisPoints(
  state: Readonly<AppState>,
  item: Readonly<ExpenseItem>,
  category: Readonly<BudgetCategory>,
): number {
  if (item.scope === "self") return 10_000;
  if (item.scope === "partner") return 0;
  if (item.shareMode === "custom") {
    if (item.selfShareBasisPoints === undefined)
      throw new Error("item custom share is missing");
    return item.selfShareBasisPoints;
  }
  if (category.shareMode === "custom") {
    if (category.selfShareBasisPoints === undefined)
      throw new Error("category custom share is missing");
    return category.selfShareBasisPoints;
  }
  return state.budget.globalSelfShareBasisPoints;
}

function incomeForMember(
  state: Readonly<AppState>,
  member: Readonly<HouseholdMember>,
  referenceDate: string | null,
): { value: number | null; unresolved: boolean } {
  const target = state.incomeTargets.find(
    (candidate) => candidate.memberId === member.id,
  );
  if (!target) return { value: null, unresolved: true };
  const resolved = resolveIncomeTarget(state, target.id, referenceDate);
  if (resolved.status === "broken-link") {
    return { value: null, unresolved: true };
  }
  return { value: resolved.valueYen, unresolved: false };
}

interface UnroundedAllocation {
  total: number;
  selfBasisPoints: number;
}

function allocate(
  total: number,
  scope: ExpenseItem["scope"],
  selfShareBasisPoints: number,
  partnerActive: boolean,
): UnroundedAllocation | null {
  if (!partnerActive && scope === "partner") return null;
  if (!partnerActive || scope === "self") {
    return { total, selfBasisPoints: 10_000 };
  }
  if (scope === "partner") {
    return { total, selfBasisPoints: 0 };
  }
  return {
    total,
    selfBasisPoints: selfShareBasisPoints,
  };
}

export function calculateBudgetSummary(
  state: Readonly<AppState>,
  referenceDate: string | null = null,
): BudgetSummary {
  const selfMember = state.members.find((member) => member.role === "self");
  const partnerMember = state.members.find(
    (member) => member.role === "partner",
  );
  if (!selfMember || !partnerMember)
    throw new Error("household members are incomplete");
  const partnerActive = partnerMember.active;
  const categoryAllocations = new Map<
    string,
    {
      category: Readonly<BudgetCategory>;
      total: number;
      self: ShareAccumulator;
    }
  >();
  let householdUnrounded = 0;
  let selfUnrounded = createShareAccumulator();

  if (state.budget.mode === "simple") {
    const total = state.budget.simpleMonthlyExpenseYen;
    const allocation = allocate(
      total,
      "shared",
      state.budget.globalSelfShareBasisPoints,
      partnerActive,
    );
    if (!allocation) throw new Error("simple shared allocation is unavailable");
    householdUnrounded = checkedNonNegativeAmount(
      allocation.total,
      "household expense",
    );
    selfUnrounded = checkedShareAccumulatorAdd(
      selfUnrounded,
      allocation.total,
      allocation.selfBasisPoints,
      "self expense",
    );
  } else {
    const categories = new Map(
      state.budget.categories.map((category) => [category.id, category]),
    );
    for (const item of state.budget.items) {
      const category = categories.get(item.categoryId);
      if (!item.active || !category?.active) continue;
      const monthly = monthlyExpenseYen(item);
      const allocation = allocate(
        monthly,
        item.scope,
        effectiveSelfShareBasisPoints(state, item, category),
        partnerActive,
      );
      if (!allocation) continue;
      householdUnrounded = checkedAmountSum(
        householdUnrounded,
        allocation.total,
        "household expense",
      );
      selfUnrounded = checkedShareAccumulatorAdd(
        selfUnrounded,
        allocation.total,
        allocation.selfBasisPoints,
        "self expense",
      );
      const current = categoryAllocations.get(category.id) ?? {
        category,
        total: 0,
        self: createShareAccumulator(),
      };
      current.total = checkedAmountSum(
        current.total,
        allocation.total,
        "category expense",
      );
      current.self = checkedShareAccumulatorAdd(
        current.self,
        allocation.total,
        allocation.selfBasisPoints,
        "category self expense",
      );
      categoryAllocations.set(category.id, current);
    }
  }

  checkedNonNegativeAmount(householdUnrounded, "household expense");
  const householdExpenseYen = checkedRound(
    householdUnrounded,
    "household expense",
  );
  const selfExpenseYen = partnerActive
    ? checkedRoundShare(selfUnrounded, "self expense")
    : householdExpenseYen;
  const partnerExpenseYen = checkedIntegerDifference(
    householdExpenseYen,
    selfExpenseYen,
    "partner expense",
  );

  const selfIncome = incomeForMember(state, selfMember, referenceDate);
  const partnerIncome = partnerActive
    ? incomeForMember(state, partnerMember, referenceDate)
    : { value: 0, unresolved: false };
  const incomeUnresolved = selfIncome.unresolved || partnerIncome.unresolved;
  const householdIncomeYen =
    incomeUnresolved ||
    selfIncome.value === null ||
    partnerIncome.value === null
      ? null
      : checkedIntegerSum(
          selfIncome.value,
          partnerIncome.value,
          "household income",
        );
  const householdRemainingYen =
    householdIncomeYen === null
      ? null
      : checkedIntegerDifference(
          householdIncomeYen,
          householdExpenseYen,
          "household remaining",
        );

  const categories = [...categoryAllocations.values()]
    .sort((left, right) => left.category.sortOrder - right.category.sortOrder)
    .map((entry) => {
      const total = checkedRound(entry.total, "category expense");
      const self = partnerActive
        ? checkedRoundShare(entry.self, "category self expense")
        : total;
      return {
        categoryId: entry.category.id,
        name: entry.category.name,
        householdExpenseYen: total,
        selfExpenseYen: self,
        partnerExpenseYen: checkedIntegerDifference(
          total,
          self,
          "category partner expense",
        ),
        householdSharePercent:
          householdUnrounded === 0
            ? 0
            : (entry.total / householdUnrounded) * 100,
      };
    });

  const selfRemaining =
    selfIncome.value === null
      ? null
      : checkedIntegerDifference(
          selfIncome.value,
          selfExpenseYen,
          "self remaining",
        );
  const partnerRemaining =
    partnerIncome.value === null
      ? null
      : checkedIntegerDifference(
          partnerIncome.value,
          partnerExpenseYen,
          "partner remaining",
        );
  return {
    mode: state.budget.mode,
    householdIncomeYen,
    householdExpenseYen,
    householdRemainingYen,
    spendingRatePercent:
      householdIncomeYen === null || householdIncomeYen === 0
        ? null
        : (householdExpenseYen / householdIncomeYen) * 100,
    overspent:
      householdRemainingYen === null ? null : householdRemainingYen < 0,
    self: {
      memberId: selfMember.id,
      displayName: selfMember.displayName,
      active: true,
      incomeYen: selfIncome.value,
      expenseYen: selfExpenseYen,
      remainingYen: selfRemaining,
      unresolvedIncome: selfIncome.unresolved,
    },
    partner: {
      memberId: partnerMember.id,
      displayName: partnerMember.displayName,
      active: partnerActive,
      incomeYen: partnerIncome.value,
      expenseYen: partnerExpenseYen,
      remainingYen: partnerRemaining,
      unresolvedIncome: partnerIncome.unresolved,
    },
    categories,
  };
}

export type BudgetCalculationResult =
  | { status: "calculated"; summary: BudgetSummary }
  | { status: "out-of-range"; message: string };

export function tryCalculateBudgetSummary(
  state: Readonly<AppState>,
  referenceDate: string | null = null,
): BudgetCalculationResult {
  try {
    return {
      status: "calculated",
      summary: calculateBudgetSummary(state, referenceDate),
    };
  } catch (error) {
    if (error instanceof CalculationRangeError) {
      return { status: "out-of-range", message: error.message };
    }
    throw error;
  }
}

export function assertBudgetCalculable(state: Readonly<AppState>): void {
  calculateBudgetSummary({
    ...state,
    budget: { ...state.budget, mode: "detailed" },
  });
  calculateBudgetSummary({
    ...state,
    budget: { ...state.budget, mode: "simple" },
  });
}

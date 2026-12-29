import type { RationalAmount } from "./checked-arithmetic";
import { calculateBudgetSummary } from "./budget";
import {
  validateUpstreamSchedule,
  type CashflowState,
  type UpstreamSchedule,
} from "./cashflow";
import { calculatePlanWithResidentTaxEstimate } from "./take-home-current-context";
import type { AppState } from "./state";
import {
  calculateTakeHomeFromState,
  resolveEffectiveTakeHomePlan,
} from "./take-home-linked-calculator";

export function takeHomeDepositsBasis(
  state: AppState,
  memberId: string,
  sourceId: string,
) {
  const source = state.takeHomePlans.find(
    (plan) => plan.active && plan.id === sourceId && plan.memberId === memberId,
  );
  const member = state.members.find(
    ({ id, active }) => id === memberId && active,
  );
  if (
    !member ||
    !source ||
    source.targetYear === null ||
    source.mode === "legacy-manual"
  )
    throw Error("支給内訳を照合できる手取り計画を選んでください。");
  if (
    member.role === "self" &&
    state.takeHomePlans.filter(
      (plan) =>
        plan.active &&
        plan.mode === "calculated" &&
        plan.memberId === memberId &&
        plan.targetYear === source.targetYear,
    ).length !== 1
  ) {
    throw Error("本人・対象年の手取り計画を一意に確認できません。");
  }
  const year = String(source.targetYear);
  const date = year + "-12-31";
  // A date-specific schedule corroborates the saved inputs and the user's
  // actual dates. Projected annual bonuses and premiums cannot substantiate it.
  const result =
    member.role === "self"
      ? calculatePlanWithResidentTaxEstimate(
          state,
          source,
          member,
          date,
          source.targetYear,
          { datedReceipt: true },
        ).result
      : calculateTakeHomeFromState(state, source, member, date);
  if (result.status !== "complete" || result.annualTakeHomeYen === null)
    throw Error("手取り額を確定できません。");
  const effective = resolveEffectiveTakeHomePlan(state, source);
  if (
    effective.status === "unavailable" ||
    effective.plan.mode !== "calculated"
  )
    throw Error("支給別の給与条件を確認できません。");
  return {
    year,
    annual: result.annualTakeHomeYen,
    token: JSON.stringify([
      source.id,
      source.targetYear,
      result.annualTakeHomeYen,
      result.annualGrossYen,
      result.appliedRules,
      effective.plan.compensation,
      effective.plan.socialInsurance,
      effective.plan.deductions,
      effective.plan.residentTax,
    ]),
  };
}

export function sourceCutoff(
  state: AppState,
  memberId: string,
  basis: string,
  today: string,
) {
  return (state.monthEnds ?? []).reduce(
    (after, row) =>
      row.memberId === memberId &&
      row.activeId !== null &&
      row.closingDate > after
        ? row.closingDate
        : after,
    today > basis ? today : basis,
  );
}

export function refreshApprovedBudget(
  previous: AppState,
  next: AppState,
  today: string,
  version: () => string,
): AppState {
  let data = next.cashflow;
  const link = data?.link;
  if (!data || !link?.sources) return next;
  const after = sourceCutoff(next, link.memberId, link.opening.date, today);
  const sources = link.sources.map((ref) => {
    if (!data) return ref;
    const old = latestSchedules(data, link.memberId).find(
      ({ id }) => id === ref.id,
    );
    if (
      old?.kind !== "budget" ||
      old.version !== ref.version ||
      old.entries.some(({ date }) => date <= after) ||
      data.link?.includedPayments?.some(
        ({ sourceId }) => sourceId === ref.id,
      ) ||
      data.nisaLink?.offsets.some(
        ({ rowId, source }) =>
          source === "linked" &&
          old.entries.some(
            ({ id }) => rowId === JSON.stringify([old.memberId, old.id, id]),
          ),
      )
    )
      return ref;
    try {
      verifySourceBasis(previous, old);
      const month = old.entries[0]?.date.slice(0, 7);
      if (!month) return ref;
      const replacement = deriveScheduledBudget(
        next,
        link.memberId,
        month,
        new Map(old.entries.map(({ id, date }) => [id, date])),
        old.id,
        version(),
      );
      if (
        replacement.inputBasis === old.inputBasis ||
        replacement.entries.length !== old.entries.length ||
        replacement.entries.some(
          ({ id, label }) =>
            !old.entries.some((row) => row.id === id && row.label === label),
        )
      )
        return ref;
      data = saveUpstreamSchedule(data, replacement);
      return { ...ref, version: replacement.version };
    } catch {
      return ref;
    }
  });
  return data === next.cashflow
    ? next
    : { ...next, cashflow: { ...data, link: { ...link, sources } } };
}

export function budgetPaymentsBasis(
  state: AppState,
  memberId: string,
  onExpense?: Parameters<typeof calculateBudgetSummary>[2],
) {
  const budget = calculateBudgetSummary(state, null, onExpense);
  const member = [budget.self, budget.partner].find(
    ({ memberId: id, active }) => id === memberId && active,
  );
  if (!member) throw Error("対象の予算を確認できません。");
  const self = budget.self.memberId === memberId;
  if (
    budget.mode === "detailed" &&
    state.budget.items.some(
      (item) =>
        !item.archived &&
        item.amountYen !== null &&
        item.active &&
        (item.cycleUnit !== "month" ||
          item.cycleValue !== 1 ||
          item.occurrencesPerCycle !== 1),
    )
  )
    throw Error("月平均から支払日・支払額を推定できない費目があります。");
  const categories =
    budget.mode === "simple"
      ? [{ id: "simple", label: "生活費", yen: member.expenseYen }]
      : budget.categories
          .map((item) => ({
            id: item.categoryId,
            label: item.name,
            yen: self ? item.selfExpenseYen : item.partnerExpenseYen,
          }))
          .filter(({ yen }) => yen > 0);
  if (
    categories.reduce((sum, row) => sum + BigInt(row.yen), 0n) !==
    BigInt(member.expenseYen)
  )
    throw Error("予算の費目別内訳と合計を照合できません。");
  return { categories, token: JSON.stringify(categories) };
}

export function deriveScheduledReceipts(
  state: AppState,
  memberId: string,
  sourceId: string,
  rows: UpstreamSchedule["entries"],
  id: string,
  version: string,
): UpstreamSchedule {
  const basis = takeHomeDepositsBasis(state, memberId, sourceId);
  const event: UpstreamSchedule = {
    id,
    version,
    memberId,
    kind: "salary",
    sourceId,
    inputBasis: basis.token,
    entries: rows,
  };
  validateUpstreamSchedule(event);
  if (
    rows.some(({ date }) => !date.startsWith(basis.year + "-")) ||
    rows.reduce((sum, row) => sum + BigInt(row.yen), 0n) !==
      BigInt(basis.annual)
  ) {
    throw Error(
      "JSTの支給日と手取り内訳を、同じ年の手取り合計と照合してください。",
    );
  }
  return event;
}

// Keep the expense IDs only while the original approved objects are in memory.
// Serialized schedules contain category IDs and cannot prove non-overlap.
type ScheduledEntry = UpstreamSchedule["entries"][number];
const scheduledParts = new WeakMap<
  ScheduledEntry,
  ReadonlyMap<string, RationalAmount>
>();
export function scheduledExpenses(entry: ScheduledEntry) {
  return scheduledParts.get(entry);
}
export function deriveScheduledBudget(
  state: AppState,
  memberId: string,
  month: string,
  dates: ReadonlyMap<string, string>,
  id: string,
  version: string,
): UpstreamSchedule {
  const portions = new Map<string, Map<string, RationalAmount>>();
  const basis = budgetPaymentsBasis(state, memberId, (item, amount) => {
    const items =
      portions.get(item.categoryId) ?? new Map<string, RationalAmount>();
    items.set(item.id, amount);
    portions.set(item.categoryId, items);
  });
  const entries = basis.categories.map((category) => {
    const date = dates.get(category.id);
    if (!date || date.slice(0, 7) !== month)
      throw Error("各費目の支払日を同じ適用月で指定してください。");
    const entry = { ...category, date };
    const parts = portions.get(category.id);
    if (
      parts &&
      state.members.some((m) => m.id === memberId && m.role === "self")
    )
      scheduledParts.set(entry, parts);
    return entry;
  });
  const plan: UpstreamSchedule = {
    id,
    version,
    memberId,
    kind: "budget",
    sourceId: memberId,
    inputBasis: basis.token,
    entries,
  };
  validateUpstreamSchedule(plan);
  return plan;
}

export function saveUpstreamSchedule(
  data: CashflowState,
  next: UpstreamSchedule,
): CashflowState {
  const pinned = data.link?.sources ?? [];
  return {
    ...data,
    schedules: [
      ...(data.schedules ?? []).filter(
        (row) =>
          row.id !== next.id ||
          pinned.some(
            (ref) => ref.id === row.id && ref.version === row.version,
          ),
      ),
      next,
    ],
  };
}

export function latestSchedules(data: CashflowState, memberId: string) {
  const latest = new Map<string, UpstreamSchedule>();
  for (const plan of data.schedules ?? [])
    if (plan.memberId === memberId) latest.set(plan.id, plan);
  return [...latest.values()];
}

export function verifySourceBasis(state: AppState, source: UpstreamSchedule) {
  const basis =
    source.kind === "salary"
      ? takeHomeDepositsBasis(state, source.memberId, source.sourceId)
      : budgetPaymentsBasis(state, source.memberId);
  if (source.inputBasis !== basis.token)
    throw Error(
      "給与・手取りまたは予算が更新されました。上流の計上予定を確認してください。",
    );
  if (source.kind === "salary") {
    deriveScheduledReceipts(
      state,
      source.memberId,
      source.sourceId,
      source.entries,
      source.id,
      source.version,
    );
    return;
  }
  const date = source.entries[0]?.date;
  if (!date || source.sourceId !== source.memberId)
    throw Error("予算の計上予定を確認してください。");
  const expected = deriveScheduledBudget(
    state,
    source.memberId,
    date.slice(0, 7),
    new Map(source.entries.map(({ id, date }) => [id, date])),
    source.id,
    source.version,
  );
  if (JSON.stringify(expected.entries) !== JSON.stringify(source.entries))
    throw Error("予算の費目・日付・金額と元入力が一致していません。");
}

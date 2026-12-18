import { calculateBudgetSummary } from "./budget";
import {
  validateUpstreamSchedule,
  type CashflowState,
  type UpstreamSchedule,
} from "./cashflow";
import { resolveTakeHomeForIncomeLink } from "./linked-value";
import type { AppState } from "./state";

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
  const year = String(source.targetYear);
  const result = resolveTakeHomeForIncomeLink(
    state,
    source,
    member,
    year + "-12-31",
  );
  if (result?.status !== "complete" || result.annualTakeHomeYen === null)
    throw Error("手取り額を確定できません。");
  return {
    year,
    annual: result.annualTakeHomeYen,
    token: JSON.stringify([
      source.id,
      source.targetYear,
      result.annualTakeHomeYen,
      result.annualGrossYen,
      result.appliedRules,
    ]),
  };
}

export function budgetPaymentsBasis(state: AppState, memberId: string) {
  const budget = calculateBudgetSummary(state);
  const member = [budget.self, budget.partner].find(
    ({ memberId: id, active }) => id === memberId && active,
  );
  if (!member) throw Error("対象の予算を確認できません。");
  const self = budget.self.memberId === memberId;
  if (
    budget.mode === "detailed" &&
    state.budget.items.some(
      (item) =>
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

export function deriveScheduledBudget(
  state: AppState,
  memberId: string,
  month: string,
  dates: ReadonlyMap<string, string>,
  id: string,
  version: string,
): UpstreamSchedule {
  const basis = budgetPaymentsBasis(state, memberId);
  const entries = basis.categories.map((category) => {
    const date = dates.get(category.id);
    if (!date || date.slice(0, 7) !== month)
      throw Error("各費目の支払日を同じ適用月で指定してください。");
    return { ...category, date };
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

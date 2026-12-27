import {
  finiteYen,
  latestNisaPlans,
  linkedNisaPlan,
  type CashflowState,
  type NisaLink,
  type NisaOffset,
  type RepaymentChange,
} from "./cashflow";
import {
  calculateLinkedSavings,
  calculateSourceSavings,
} from "./cashflow-projection";
import {
  nisaBucketLabels,
  projectNisaCash,
  type NisaCashChange,
  type NisaCashEvent,
  type NisaCashPlan,
} from "./nisa-cashflow";
import {
  simulateSavings,
  type Opening,
  type SavingsRow,
  type SavingsScenario,
} from "./savings";
import type { AppState } from "./state";

type Cash = ReturnType<typeof simulateSavings>;
type Debt = ReturnType<typeof calculateLinkedSavings>;

export function verifyNisaMember(state: AppState, plan: NisaCashPlan) {
  const member = state.members.find(({ id }) => id === plan.memberId);
  if (!member?.active || member.birthDate !== plan.birthDate)
    throw Error("NISA計画の対象メンバーと生年月日を確認してください。");
}

export function nisaNeedsReview(state: AppState, data: CashflowState) {
  const plan = linkedNisaPlan(data);
  return (
    !!plan &&
    (!state.members.some(
      (member) =>
        member.id === plan.memberId &&
        member.active &&
        member.birthDate === plan.birthDate,
    ) ||
      latestNisaPlans(data, plan.memberId).some(
        ({ id, version }) => id === plan.id && version !== plan.version,
      ))
  );
}

function monthOf(date: string) {
  return date.slice(0, 7);
}

function assertBasis(
  scenario: SavingsScenario,
  opening: Opening,
  plan: NisaCashPlan,
  link: NisaLink,
) {
  if (
    plan.memberId !== scenario.memberId ||
    plan.cutoff !== opening.date ||
    link.opening.date !== opening.date ||
    link.opening.yen !== opening.yen
  )
    throw Error(
      "収支表とNISA計画のメンバー・基準月末・開始残高を照合してください。",
    );
}

export function ordinaryProjection(
  scenario: SavingsScenario,
  through: string,
  opening: Opening,
  data: CashflowState,
) {
  const manual = {
    ...scenario,
    opening: { mode: "manual" as const, ...opening },
  };
  const repayment = data.link?.planId
    ? calculateLinkedSavings(manual, through, opening, data)
    : undefined;
  const sources =
    data.link && !data.link.planId
      ? calculateSourceSavings(manual, through, opening, data)
      : undefined;
  return {
    manual,
    repayment,
    cash: repayment?.cash ?? sources?.cash ?? simulateSavings(manual, through),
    sources,
  };
}

export function nisaOffsetKey(row: Pick<SavingsRow, "date" | "source" | "id">) {
  return JSON.stringify([monthOf(row.date), row.source, row.id]);
}

function canOffset(row: SavingsRow) {
  return (
    row.source !== "linked" ||
    row.linked?.kind === "income" ||
    row.linked?.kind === "expense"
  );
}

export function nisaOffsetChoices(
  scenario: SavingsScenario,
  opening: Opening,
  data: CashflowState,
  through: string,
) {
  return ordinaryProjection(
    scenario,
    through,
    opening,
    data,
  ).cash.months.flatMap((month) => month.rows.filter(canOffset));
}

// The row contains the original trade, even if the single active plan now
// uses a different order ID, a shorter period, or no contribution at all.
export function nisaOffsetEvents(
  data: CashflowState,
  current?: readonly NisaCashEvent[],
) {
  const events = new Map<string, NisaCashEvent>();
  const link = data.nisaLink;
  if (!link) return events;
  const versions = new Map<string, Map<string, NisaCashEvent>>();
  for (const offset of link.offsets) {
    const version = offset.sourceVersion ?? link.version;
    let trades = versions.get(version);
    if (!trades) {
      const basis = linkedNisaPlan(data, version);
      if (!basis) throw Error("計上済みのNISA計画が見つかりません。");
      const source =
        version === link.version && current
          ? current
          : projectNisaCash(basis).events;
      trades = new Map(source.map((event) => [event.id, event]));
      versions.set(version, trades);
    }
    const event = trades.get(offset.eventId);
    if (event) events.set(event.id, event);
  }
  return events;
}

function createAdjustments(
  cash: Cash,
  pending: Map<string, NisaCashEvent>,
  offsets: readonly NisaOffset[],
) {
  const rows = new Map(
    cash.months.flatMap((month) =>
      month.rows
        .filter(canOffset)
        .map((row) => [nisaOffsetKey(row), row] as const),
    ),
  );
  const adjustments = new Map<string, number>();
  for (const offset of offsets) {
    const event = pending.get(offset.eventId);
    const key = JSON.stringify([
      monthOf(offset.date),
      offset.source,
      offset.rowId,
    ]);
    const row = rows.get(key);
    if (
      !event ||
      !row ||
      row.direction !== offset.direction ||
      row.date !== offset.date ||
      row.yen !== offset.yen ||
      monthOf(event.date) !== monthOf(row.date) ||
      (event.kind === "nisa-withdrawal" && row.direction !== "income")
    )
      throw Error("NISAの売買予定と計上済みの収支行の対応を確認してください。");
    pending.delete(event.id);
    const subtract =
      row.direction === "expense" || event.kind === "nisa-withdrawal";
    const delta =
      (adjustments.get(key) ?? 0) + (subtract ? -event.yen : event.yen);
    const amount = row.yen + delta;
    if (!Number.isSafeInteger(amount) || amount < 0)
      throw Error("NISA売買の内訳と元の収支金額が一致しません。");
    adjustments.set(key, delta);
  }
  return adjustments;
}

export function validateNisaLink(
  state: AppState,
  scenario: SavingsScenario,
  opening: Opening,
  data: CashflowState,
  selecting: boolean,
) {
  const link = data.nisaLink;
  const plan = linkedNisaPlan(data);
  if (!link || !plan) return;
  assertBasis(scenario, opening, plan, link);
  if (data.link?.planId && link.noDebtConfirmed)
    throw Error("返済連携中の負債は返済計画で確認してください。");
  if (selecting) {
    verifyNisaMember(state, plan);
    if (!latestNisaPlans(data, link.memberId).includes(plan))
      throw Error("NISA計画の新しい版を選択してください。");
  }
  // Check all covered months even when the user is viewing a shorter interval.
  calculateNisaSavings(scenario, plan.targetMonth, opening, data);
}

function cashRow(event: NisaCashEvent): SavingsRow {
  const sale = event.kind === "nisa-withdrawal";
  return {
    id: event.id,
    date: event.date,
    direction: sale ? "income" : "expense",
    yen: event.yen,
    label:
      (sale ? "NISA取り崩し" : "NISA積立") +
      " ・ " +
      nisaBucketLabels[event.bucket] +
      (event.simulatedDate ? "（試算日）" : ""),
    source: "linked",
    balance: 0,
    linked: { ...event, sequence: sale ? 40 : 50 },
  };
}

export function calculateNisaSavings(
  scenario: SavingsScenario,
  through: string,
  opening: Opening,
  data: CashflowState,
  options?: {
    nisa?: NisaCashChange;
    repayment?: RepaymentChange;
    projectCash?: (months: Cash["months"]) => Cash["months"];
  },
) {
  const link = data.nisaLink;
  const plan = linkedNisaPlan(data);
  if (!link || !plan) throw Error("連携したNISA計画が見つかりません。");
  assertBasis(scenario, opening, plan, link);
  const model = projectNisaCash(plan, options?.nisa);
  const latestOffset = link.offsets.reduce(
    (last, offset) =>
      monthOf(offset.date) > last ? monthOf(offset.date) : last,
    through,
  );
  const ordinary = ordinaryProjection(scenario, latestOffset, opening, data);
  const adjustments = createAdjustments(
    ordinary.cash,
    nisaOffsetEvents(data, options?.nisa ? undefined : model.events),
    link.offsets,
  );
  const repayment: Debt | undefined =
    options?.repayment && data.link?.planId
      ? calculateLinkedSavings(
          ordinary.manual,
          through,
          opening,
          data,
          options.repayment,
        )
      : ordinary.repayment;
  const projection = repayment?.projection ?? ordinary.sources?.projection;
  const cash = simulateSavings(ordinary.manual, through, undefined, {
    stops: projection?.stops ?? [],
    rows: [...(projection?.rows ?? []), ...model.events.map(cashRow)],
    adjustments,
  });
  // Only the final cash ledger moves. Offsets, holdings and debt keep the
  // approved dates and amounts. Net assets must use the displayed closing.
  if (options?.projectCash) cash.months = options.projectCash(cash.months);
  const monthlyNisa = new Map(
    model.points.map((point) => [point.month, point]),
  );
  const monthlyDebt = new Map(
    repayment?.debt.map((value) => [value.month, value]),
  );
  const netAssets = cash.months.map(({ month, closing }) => {
    const nisa = monthlyNisa.get(month);
    const debt = monthlyDebt.get(month);
    const liability =
      !data.link?.planId && link.noDebtConfirmed
        ? 0
        : typeof debt?.principal === "number" &&
            typeof debt.interest === "number"
          ? finiteYen(BigInt(debt.principal) + BigInt(debt.interest))
          : null;
    return {
      month,
      cashYen: closing,
      nisa,
      debtYen: liability,
      netYen:
        nisa && liability !== null
          ? finiteYen(
              BigInt(closing) + BigInt(nisa.marketYen) - BigInt(liability),
            )
          : null,
    };
  });
  return { cash, repayment, netAssets, events: model.events };
}

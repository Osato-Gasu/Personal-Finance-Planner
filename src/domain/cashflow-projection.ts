import {
  finiteYen,
  latestRepaymentPlans,
  projectRepayment,
  repaymentCashEvent,
  type CashflowState,
  type ProjectionLink,
  type PaymentInclusion,
  type RepaymentChange,
  type RepaymentTerms,
  type UpstreamSchedule,
} from "./cashflow";
import {
  simulateSavings,
  type Opening,
  type SavingsRow,
  type SavingsScenario,
} from "./savings";

type Repayment = ReturnType<typeof projectRepayment>;

export function linkedPlan(data: CashflowState): RepaymentTerms | undefined {
  const link = data.link;
  return data.repaymentPlans.find(
    ({ id, version }) => id === link?.planId && version === link.version,
  );
}

export function hasNewRepaymentVersion(data: CashflowState) {
  const link = data.link;
  return (
    !!link &&
    latestRepaymentPlans(data, link.memberId).some(
      ({ id, version }) => id === link.planId && version !== link.version,
    )
  );
}

function projectedRows(
  plan: RepaymentTerms,
  repayment: Repayment,
): SavingsRow[] {
  const names = new Map(plan.loans.map(({ id, name }) => [id, name]));
  return repayment.events
    .filter(
      ({ kind, configured, paid }) =>
        kind === "draw" || configured > 0n || paid > 0n,
    )
    .map((row) => {
      const event = repaymentCashEvent(plan, row);
      const draw = row.kind === "draw";
      const operation = draw
        ? "借入実行"
        : row.kind === "regular"
          ? "定例返済"
          : "臨時返済";
      return {
        id: event.id,
        date: event.date,
        yen: event.yen,
        direction: draw ? "income" : "expense",
        label: operation + " ・ " + (names.get(row.loanId) ?? ""),
        source: "linked",
        balance: 0,
        linked: {
          ...event,
          sequence: draw ? 10 : row.kind === "regular" ? 20 : 30,
        },
      };
    });
}

function assertOpening(
  scenario: SavingsScenario,
  plan: RepaymentTerms,
  opening: Opening,
) {
  if (scenario.memberId !== plan.memberId || plan.cutoff !== opening.date)
    throw Error("収支表と返済計画のメンバー・基準月末が一致していません。");
}

type Replacements = { rules: readonly string[]; singles: readonly string[] };

function projectedSchedules(
  data: CashflowState,
  link: ProjectionLink,
): UpstreamSchedule[] {
  return (link.sources ?? []).map(({ id, version }) => {
    const schedule = data.schedules?.find(
      (row) => row.id === id && row.version === version,
    );
    if (!schedule || schedule.memberId !== link.memberId)
      throw Error("給与・手取りまたは予算の元版が見つかりません。");
    return schedule;
  });
}

function includedAmounts(
  schedules: readonly UpstreamSchedule[],
  links: readonly PaymentInclusion[],
  base: Repayment,
) {
  const amounts = new Map<string, bigint>();
  const used = new Set<string>();
  for (const link of links) {
    const schedule = schedules.find(({ id }) => id === link.sourceId);
    const entry = schedule?.entries.find(({ id }) => id === link.entryId);
    const repayment = base.events.find(({ id }) => id === link.repaymentId);
    if (
      !schedule ||
      !entry ||
      !repayment ||
      repayment.kind === "draw" ||
      repayment.paid <= 0n ||
      used.has(link.repaymentId) ||
      entry.date.slice(0, 7) !== repayment.date.slice(0, 7)
    ) {
      throw Error("収入・生活費に含まれる返済の対応を確認してください。");
    }
    used.add(link.repaymentId);
    const key = JSON.stringify([link.sourceId, link.entryId]);
    const amount = (amounts.get(key) ?? 0n) + repayment.paid;
    if (schedule.kind === "budget" && amount > BigInt(entry.yen))
      throw Error("生活費に含まれる返済が費目の金額を超えています。");
    amounts.set(key, amount);
  }
  return amounts;
}

function upstreamRows(
  schedules: readonly UpstreamSchedule[],
  amounts: ReadonlyMap<string, bigint>,
): SavingsRow[] {
  return schedules.flatMap((source) =>
    source.entries.map(({ id, label, date, yen: original }) => {
      const included = amounts.get(JSON.stringify([source.id, id])) ?? 0n;
      const yen = finiteYen(
        BigInt(original) + (source.kind === "salary" ? included : -included),
      );
      return {
        id: JSON.stringify([source.memberId, source.id, id]),
        date,
        yen,
        label,
        direction: source.kind === "salary" ? "income" : "expense",
        source: "linked",
        balance: 0,
        linked: {
          kind: source.kind === "salary" ? "income" : "expense",
          id,
          memberId: source.memberId,
          sourceId: source.id,
          sourceVersion: source.version,
          date,
          yen,
          sequence: 0,
        },
      };
    }),
  );
}

export function prepareRepaymentLink(
  scenario: SavingsScenario,
  opening: Opening,
  plan: RepaymentTerms,
  replacements: Replacements,
  schedules: readonly UpstreamSchedule[] = [],
  includedPayments: readonly PaymentInclusion[] = [],
): ProjectionLink {
  assertOpening(scenario, plan, opening);
  const repayment = projectRepayment(plan);
  includedAmounts(schedules, includedPayments, repayment);
  const last = repayment.months.at(-1)?.month;
  if (!last) throw Error("返済試算の期間を確認してください。");
  const ruleIds = new Set(replacements.rules);
  const oldKinds = new Map(
    scenario.imports?.map(({ ruleId, source }) => [ruleId, source.kind]),
  );
  const sourceMonths = new Map<UpstreamSchedule["kind"], Set<string>>();
  for (const schedule of schedules) {
    if (schedule.memberId !== scenario.memberId)
      throw Error("給与・手取りまたは予算のメンバーを確認してください。");
    const date = schedule.entries[0]?.date;
    if (!date) throw Error("計上予定に日付がありません。");
    const months =
      schedule.kind === "salary"
        ? Array.from(
            { length: 12 },
            (_, index) =>
              date.slice(0, 4) + "-" + String(index + 1).padStart(2, "0"),
          )
        : [date.slice(0, 7)];
    const previousMonths = sourceMonths.get(schedule.kind) ?? new Set<string>();
    if (months.some((month) => previousMonths.has(month)))
      throw Error("同じ種類と月の計上予定が重複しています。");
    for (const month of months) previousMonths.add(month);
    sourceMonths.set(schedule.kind, previousMonths);
  }
  const singleIds = new Set(replacements.singles);
  for (const adoption of scenario.imports ?? [])
    if (adoption.source.kind === "repayment") ruleIds.add(adoption.ruleId);
  const previous = simulateSavings(
    { ...scenario, opening: { mode: "manual", ...opening } },
    last,
  );
  const paid = new Map(
    repayment.months.map((month) => [month.month, month.paid]),
  );
  const stops: ProjectionLink["stops"][number][] = [];
  for (const month of previous.months) {
    const replacing = month.rows.filter(({ id, source }) =>
      source === "rule" ? ruleIds.has(id) : singleIds.has(id),
    );
    const sourceRows = month.rows.filter(({ id, source }) => {
      const kind = oldKinds.get(id);
      return (
        source === "rule" &&
        (kind === "salary" || kind === "budget") &&
        sourceMonths.get(kind)?.has(month.month)
      );
    });
    if (!replacing.length && !sourceRows.length) continue;
    let total = 0n;
    for (const row of replacing) {
      if (row.direction !== "expense")
        throw Error("対応を指定した行に収入が含まれています。");
      total += BigInt(row.yen);
    }
    if (replacing.length && total !== paid.get(month.month))
      throw Error(month.month + " は既存の返済額の全体と対応しません。");
    stops.push({
      month: month.month,
      ruleIds: [...sourceRows, ...replacing].flatMap((row) =>
        row.source === "rule" ? [row.id] : [],
      ),
      singleIds: replacing.flatMap((row) =>
        row.source === "single" ? [row.id] : [],
      ),
    });
  }
  return {
    memberId: scenario.memberId,
    planId: plan.id,
    version: plan.version,
    opening: { ...opening },
    ...(schedules.length
      ? { sources: schedules.map(({ id, version }) => ({ id, version })) }
      : {}),
    ...(includedPayments.length ? { includedPayments } : {}),
    stops,
  };
}

export function confirmRepaymentLink(
  data: CashflowState,
  scenario: SavingsScenario,
  opening: Opening,
  plan: RepaymentTerms,
  replace: Replacements,
  schedules: readonly UpstreamSchedule[] = [],
  includedPayments: readonly PaymentInclusion[] = [],
): CashflowState {
  const selected = latestRepaymentPlans(data, scenario.memberId).find(
    ({ id }) => id === plan.id,
  );
  if (selected?.version !== plan.version)
    throw Error("返済計画が更新されました。比較をやり直してください。");
  for (const source of schedules)
    if (
      [...(data.schedules ?? [])].reverse().find(({ id }) => id === source.id)
        ?.version !== source.version
    )
      throw Error("上流の計上予定が更新されました。版を確認してください。");
  const link = prepareRepaymentLink(
    scenario,
    opening,
    selected,
    replace,
    schedules,
    includedPayments,
  );
  const latest = new Set(latestRepaymentPlans(data, scenario.memberId));
  return {
    ...data,
    link,
    repaymentPlans: data.repaymentPlans.filter(
      (row) => row.memberId !== scenario.memberId || latest.has(row),
    ),
  };
}

export function calculateLinkedSavings(
  scenario: SavingsScenario,
  through: string,
  opening: Opening,
  data: CashflowState,
  change?: RepaymentChange,
) {
  const plan = linkedPlan(data);
  const link = data.link;
  if (!plan || !link) throw Error("連携した返済計画が見つかりません。");
  assertOpening(scenario, plan, opening);
  if (opening.yen !== link.opening.yen)
    throw Error("収支表の基準残高が更新されました。連携を確認してください。");
  const repayment = projectRepayment(plan, change);
  const schedules = projectedSchedules(data, link);
  const base =
    change && link.includedPayments?.length
      ? projectRepayment(plan)
      : repayment;
  const projection = {
    stops: link.stops,
    rows: [
      ...projectedRows(plan, repayment),
      ...upstreamRows(
        schedules,
        includedAmounts(schedules, link.includedPayments ?? [], base),
      ),
    ],
  };
  const cash = simulateSavings(
    { ...scenario, opening: { mode: "manual", ...opening } },
    through,
    undefined,
    projection,
  );
  const byMonth = new Map(repayment.months.map((row) => [row.month, row]));
  return {
    cash,
    repayment,
    debt: cash.months.map(({ month }) => {
      const row = byMonth.get(month);
      if (row)
        return {
          month,
          principal: finiteYen(row.balance),
          interest: finiteYen(row.unpaidInterest),
        };
      if (month !== plan.cutoff.slice(0, 7))
        return { month, principal: null, interest: null };
      return {
        month,
        principal: finiteYen(
          plan.loans.reduce((sum, loan) => sum + BigInt(loan.principal), 0n),
        ),
        interest: finiteYen(
          plan.loans.reduce(
            (sum, loan) =>
              sum +
              BigInt(loan.confirmedInterest) +
              BigInt(loan.accruedInterest),
            0n,
          ),
        ),
      };
    }),
  };
}

export function validateSavingsLinkChange(
  previous: SavingsScenario | undefined,
  next: SavingsScenario,
  data: CashflowState,
  opening: Opening,
) {
  const link = data.link;
  const plan = linkedPlan(data);
  if (!link || !plan) return;
  if (opening.date !== link.opening.date || opening.yen !== link.opening.yen)
    throw Error("連携を見直してから基準日または開始残高を変更してください。");
  const ruleIds = [...new Set(link.stops.flatMap((month) => month.ruleIds))];
  const singleIds = [
    ...new Set(link.stops.flatMap((month) => month.singleIds)),
  ];
  const sourceRules = new Set(
    next.imports
      ?.filter(
        ({ source }) => source.kind === "salary" || source.kind === "budget",
      )
      .map(({ ruleId }) => ruleId),
  );
  const proposed = prepareRepaymentLink(
    next,
    opening,
    plan,
    {
      rules: ruleIds.filter((id) => !sourceRules.has(id)),
      singles: singleIds,
    },
    projectedSchedules(data, link),
    link.includedPayments,
  );
  if (JSON.stringify(proposed.stops) !== JSON.stringify(link.stops))
    throw Error("連携済みの返済行・月別設定を確認してください。");
  if (!previous || !link.stops.length) return;
  const last = link.stops.at(-1)?.month;
  if (!last) return;
  const manual = { mode: "manual" as const, ...opening };
  const captured = (scenario: SavingsScenario) =>
    simulateSavings({ ...scenario, opening: manual }, last).months.flatMap(
      (month) => {
        const stop = link.stops.find((row) => row.month === month.month);
        if (!stop) return [];
        return month.rows
          .filter((row) =>
            row.source === "rule"
              ? stop.ruleIds.includes(row.id)
              : stop.singleIds.includes(row.id),
          )
          .map(({ id, date, yen, label, direction, source }) => ({
            id,
            date,
            yen,
            label,
            direction,
            source,
          }));
      },
    );
  if (JSON.stringify(captured(previous)) !== JSON.stringify(captured(next)))
    throw Error("連携済みの返済行・月別設定を確認してください。");
}

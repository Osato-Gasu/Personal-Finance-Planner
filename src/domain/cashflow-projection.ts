import {
  finiteYen,
  latestRepaymentPlans,
  projectRepayment,
  repaymentCashEvent,
  type CashflowState,
  type LegacyRepaymentMatch,
  type ProjectionLink,
  type PaymentInclusion,
  type RepaymentChange,
  type RepaymentTerms,
  type UpstreamSchedule,
} from "./cashflow";
import {
  latestSchedules,
  sourceCutoff,
  verifySourceBasis,
} from "./cashflow-sources";
import type { AppState } from "./state";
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

type LegacyEvidence = {
  plans: readonly RepaymentTerms[];
  matches: readonly LegacyRepaymentMatch[];
};

export function legacyRepaymentRows(
  scenario: SavingsScenario,
  opening: Opening,
  through: string,
) {
  const rules = new Set(
    scenario.imports
      ?.filter(({ source }) => source.kind === "repayment")
      .map(({ ruleId }) => ruleId),
  );
  return simulateSavings(
    { ...scenario, opening: { mode: "manual", ...opening } },
    through,
  ).months.flatMap(({ rows }) =>
    rows.filter((row) => row.source === "rule" && rules.has(row.id)),
  );
}

export function legacyRepaymentMonths(
  scenario: SavingsScenario,
  opening: Opening,
  plan: RepaymentTerms,
) {
  const through = projectRepayment(plan).months.at(-1)?.month;
  return through ? legacyRepaymentRows(scenario, opening, through) : [];
}

function coveredLoans(result: Repayment, month: string) {
  return [
    ...new Set(
      result.events
        .filter(({ paid, date }) => paid > 0n && date.slice(0, 7) === month)
        .map(({ loanId }) => loanId),
    ),
  ].sort();
}

function matchLegacyPayments(
  month: string,
  legacy: readonly SavingsRow[],
  proof: LegacyEvidence,
  plan: RepaymentTerms,
  repayment: Repayment,
  used: Set<LegacyRepaymentMatch>,
  calculated: Map<RepaymentTerms, Repayment>,
) {
  if (legacy.length !== 1)
    throw Error(month + " の旧月額と借入先全体の対応を確認してください。");
  const [row] = legacy;
  const match = proof.matches.find(
    ({ month: target, ruleId }) => target === month && ruleId === row?.id,
  );
  const source = proof.plans.find(
    ({ id, version }) => id === match?.planId && version === match.version,
  );
  if (
    !match ||
    !row ||
    !source ||
    source.memberId !== plan.memberId ||
    (source.id === plan.id && source.version === plan.version)
  )
    throw Error(month + " の旧月額に対応する元返済案の版を指定してください。");
  const previous = calculated.get(source) ?? projectRepayment(source);
  calculated.set(source, previous);
  const oldLoans = coveredLoans(previous, month);
  const newLoans = coveredLoans(repayment, month);
  if (
    row.direction !== "expense" ||
    previous.months.find((period) => period.month === month)?.paid !==
      BigInt(row.yen) ||
    JSON.stringify(oldLoans) !== JSON.stringify(newLoans)
  )
    throw Error(month + " は旧月額の内訳と新しい借入先全体が対応しません。");
  used.add(match);
}

export function projectedSchedules(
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

export function upstreamNeedsReview(state: AppState, data: CashflowState) {
  return upstreamReviewKinds(state, data).size > 0;
}

export function upstreamReviewKinds(state: AppState, data: CashflowState) {
  const kinds = new Set<UpstreamSchedule["kind"]>();
  const link = data.link;
  if (!link) return kinds;
  const latest = latestSchedules(data, link.memberId);
  for (const source of projectedSchedules(data, link)) {
    try {
      assertCurrentSchedule(state, latest, source);
    } catch {
      kinds.add(source.kind);
    }
  }
  return kinds;
}

function assertCurrentSchedule(
  state: AppState,
  latest: readonly UpstreamSchedule[],
  source: UpstreamSchedule,
) {
  if (
    !latest.some(
      ({ id, version }) => id === source.id && version === source.version,
    )
  )
    throw Error("上流の計上予定が更新されました。版を確認してください。");
  verifySourceBasis(state, source);
}

export function validateCurrentSchedules(
  state: AppState,
  data: CashflowState,
  link: ProjectionLink,
  previous?: ProjectionLink,
) {
  const latest = latestSchedules(data, link.memberId);
  for (const source of projectedSchedules(data, link)) {
    if (
      previous?.sources?.some(
        ({ id, version }) => id === source.id && version === source.version,
      )
    )
      continue;
    assertCurrentSchedule(state, latest, source);
  }
}

function projectedSourceSchedules(data: CashflowState, link: ProjectionLink) {
  return projectedSchedules(data, link).map((schedule) => {
    const after = link.sources?.find(({ id }) => id === schedule.id)?.after;
    return after
      ? {
          ...schedule,
          entries: schedule.entries.filter(({ date }) => date > after),
        }
      : schedule;
  });
}

function coveredMonths(schedule: UpstreamSchedule, after?: string) {
  const date = schedule.entries[0]?.date;
  if (!date) throw Error("基準日より後の計上予定を確認してください。");
  if (schedule.kind === "budget") return [date.slice(0, 7)];
  const year = date.slice(0, 4);
  return Array.from(
    { length: 12 },
    (_, index) => year + "-" + String(index + 1).padStart(2, "0"),
  ).filter((month) => !after || month >= after.slice(0, 7));
}

function sourceStops(
  scenario: SavingsScenario,
  data: CashflowState,
  link: ProjectionLink,
) {
  const schedules = projectedSourceSchedules(data, link);
  const months = new Map<
    string,
    { salary?: UpstreamSchedule; budget?: UpstreamSchedule }
  >();
  for (const schedule of schedules) {
    const after = link.sources?.find(({ id }) => id === schedule.id)?.after;
    for (const month of coveredMonths(schedule, after)) {
      const entry = months.get(month) ?? {};
      if (entry[schedule.kind])
        throw Error("同じ種類と月の計上予定が重複しています。");
      entry[schedule.kind] = schedule;
      months.set(month, entry);
    }
  }
  const last = [...months.keys()].sort().at(-1);
  if (!last) return [];
  const imported = new Map(
    scenario.imports?.map(({ ruleId, source }) => [ruleId, source.kind]),
  );
  return simulateSavings(
    { ...scenario, opening: { mode: "manual", ...link.opening } },
    last,
  ).months.flatMap(({ month, rows }) => {
    const scope = months.get(month);
    const ruleIds = rows.flatMap((row) => {
      const kind = imported.get(row.id);
      const source =
        kind === "salary" || kind === "budget" ? scope?.[kind] : undefined;
      if (!source || row.source !== "rule") return [];
      const after = link.sources?.find(({ id }) => id === source.id)?.after;
      if (after && row.date <= after)
        throw Error(
          "停止する既存行が基準日以前です。計上予定の適用月を確認してください。",
        );
      return [row.id];
    });
    return ruleIds.length ? [{ month, ruleIds, singleIds: [] }] : [];
  });
}

export function sourceApproval(
  state: AppState,
  memberId: string,
  opening: Opening,
  data: CashflowState,
  schedules: readonly UpstreamSchedule[],
  today: string,
) {
  const after = sourceCutoff(state, memberId, opening.date, today);
  return schedules.map(({ id, version }) => {
    const previous = data.link?.sources?.find((ref) => ref.id === id);
    return previous ? { ...previous, version } : { id, version, after };
  });
}

export function validateSourceSwitch(
  state: AppState,
  previous: CashflowState | undefined,
  next: CashflowState,
  today: string,
) {
  const link = next.link;
  const old = previous?.link;
  if (!old?.sources?.length && !link?.sources?.length) return;
  const basis = link ?? old;
  if (!basis) return;
  const after = sourceCutoff(state, basis.memberId, basis.opening.date, today);
  const historical = (
    data: CashflowState | undefined,
    value: ProjectionLink | undefined,
  ) =>
    !data || !value
      ? []
      : projectedSourceSchedules(data, value)
          .flatMap((schedule) =>
            schedule.entries
              .filter(({ date }) => date <= after)
              .map((entry) => [schedule.memberId, schedule.id, entry]),
          )
          .map((entry) => JSON.stringify(entry))
          .sort();
  if (
    JSON.stringify(historical(previous, old)) !==
    JSON.stringify(historical(next, link))
  )
    throw Error("基準日以前の承認済み計上行を変更できません。");
  if (
    old &&
    link &&
    old.planId === link.planId &&
    old.version === link.version
  ) {
    const pastStops = (value: ProjectionLink) =>
      value.stops.filter(({ month }) => month < after.slice(0, 7));
    if (JSON.stringify(pastStops(old)) !== JSON.stringify(pastStops(link)))
      throw Error("過去の月の停止範囲を変更できません。");
  }
}

export function confirmSourceLink(
  state: AppState,
  scenario: SavingsScenario,
  opening: Opening,
  data: CashflowState,
  schedules: readonly UpstreamSchedule[],
  today: string,
): CashflowState {
  if (linkedPlan(data) || !schedules.length)
    throw Error("連携する上流の計上予定を選択してください。");
  const link: ProjectionLink = {
    memberId: scenario.memberId,
    opening,
    sources: sourceApproval(
      state,
      scenario.memberId,
      opening,
      data,
      schedules,
      today,
    ),
    stops: [],
  };
  validateCurrentSchedules(state, data, link, data.link);
  link.stops = sourceStops(scenario, data, link);
  const next = { ...data, link };
  validateSourceSwitch(state, data, next, today);
  return next;
}

export function calculateSourceSavings(
  scenario: SavingsScenario,
  through: string,
  opening: Opening,
  data: CashflowState,
) {
  const link = data.link;
  if (
    !link ||
    link.planId ||
    link.memberId !== scenario.memberId ||
    link.opening.date !== opening.date ||
    link.opening.yen !== opening.yen
  )
    throw Error("上流の計上予定と収支表の基準を確認してください。");
  const projection = {
    stops: link.stops,
    rows: upstreamRows(projectedSourceSchedules(data, link), new Map()),
  };
  return {
    cash: simulateSavings(
      { ...scenario, opening: { mode: "manual", ...opening } },
      through,
      undefined,
      projection,
    ),
    projection,
  };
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
  legacy: LegacyEvidence = { plans: [], matches: [] },
  approvedSources?: ProjectionLink["sources"],
): ProjectionLink {
  assertOpening(scenario, plan, opening);
  const repayment = projectRepayment(plan);
  const effective = schedules.map((schedule) => {
    const after = approvedSources?.find(({ id }) => id === schedule.id)?.after;
    return after
      ? {
          ...schedule,
          entries: schedule.entries.filter(({ date }) => date > after),
        }
      : schedule;
  });
  includedAmounts(effective, includedPayments, repayment);
  const lastRepayment = repayment.months.at(-1)?.month;
  if (!lastRepayment) throw Error("返済試算の期間を確認してください。");
  let last = lastRepayment;
  const ruleIds = new Set(replacements.rules);
  const oldKinds = new Map(
    scenario.imports?.map(({ ruleId, source }) => [ruleId, source.kind]),
  );
  const sourceMonths = new Map<UpstreamSchedule["kind"], Set<string>>();
  for (const schedule of effective) {
    if (schedule.memberId !== scenario.memberId)
      throw Error("給与・手取りまたは予算のメンバーを確認してください。");
    const after = approvedSources?.find(({ id }) => id === schedule.id)?.after;
    const applicableMonths = coveredMonths(schedule, after);
    const previousMonths = sourceMonths.get(schedule.kind) ?? new Set<string>();
    if (applicableMonths.some((month) => previousMonths.has(month)))
      throw Error("同じ種類と月の計上予定が重複しています。");
    for (const month of applicableMonths) {
      previousMonths.add(month);
      if (month > last) last = month;
    }
    sourceMonths.set(schedule.kind, previousMonths);
  }
  for (const id of ruleIds)
    if (oldKinds.has(id))
      throw Error("取込済みの行は手動返済との対応に含められません。");
  const singleIds = new Set(replacements.singles);
  const usedLegacy = new Set<LegacyRepaymentMatch>();
  const sourceResults = new Map<RepaymentTerms, Repayment>();
  const previous = simulateSavings(
    { ...scenario, opening: { mode: "manual", ...opening } },
    last,
  );
  const paid = new Map(
    repayment.months.map((month) => [month.month, month.paid]),
  );
  const stops: ProjectionLink["stops"][number][] = [];
  for (const month of previous.months) {
    const replacing =
      month.month > lastRepayment
        ? []
        : month.rows.filter(({ id, source }) =>
            source === "rule" ? ruleIds.has(id) : singleIds.has(id),
          );
    const sourceRows = month.rows.filter(({ id, source, date }) => {
      const kind = oldKinds.get(id);
      const stops =
        source === "rule" &&
        (kind === "salary" || kind === "budget") &&
        sourceMonths.get(kind)?.has(month.month);
      if (
        stops &&
        effective.some(
          (schedule) =>
            schedule.kind === kind &&
            schedule.entries[0]?.date.slice(
              0,
              schedule.kind === "salary" ? 4 : 7,
            ) === month.month.slice(0, schedule.kind === "salary" ? 4 : 7) &&
            (approvedSources?.find((ref) => ref.id === schedule.id)?.after ??
              "") >= date,
        )
      )
        throw Error(
          "停止する既存行が基準日以前です。計上予定の適用月を確認してください。",
        );
      return stops;
    });
    const oldPayments =
      month.month > lastRepayment
        ? []
        : month.rows.filter(
            ({ id, source }) =>
              source === "rule" && oldKinds.get(id) === "repayment",
          );
    if (oldPayments.length) {
      matchLegacyPayments(
        month.month,
        oldPayments,
        legacy,
        plan,
        repayment,
        usedLegacy,
        sourceResults,
      );
      if (replacing.length)
        throw Error(month.month + " は旧月額と手動の返済行が重複しています。");
    }
    if (!replacing.length && !sourceRows.length && !oldPayments.length)
      continue;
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
      ruleIds: [...sourceRows, ...oldPayments, ...replacing].flatMap((row) =>
        row.source === "rule" ? [row.id] : [],
      ),
      singleIds: replacing.flatMap((row) =>
        row.source === "single" ? [row.id] : [],
      ),
    });
  }
  if (usedLegacy.size !== legacy.matches.length)
    throw Error("対象期間外または重複した旧月額の確認があります。");
  return {
    memberId: scenario.memberId,
    planId: plan.id,
    version: plan.version,
    opening: { ...opening },
    ...(schedules.length
      ? {
          sources:
            approvedSources ??
            schedules.map(({ id, version }) => ({ id, version })),
        }
      : {}),
    ...(includedPayments.length ? { includedPayments } : {}),
    ...(legacy.matches.length ? { legacyRepayments: [...usedLegacy] } : {}),
    ...(ruleIds.size || singleIds.size
      ? { manualRepayments: { rules: [...ruleIds], singles: [...singleIds] } }
      : {}),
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
  legacyRepayments: readonly LegacyRepaymentMatch[] = [],
  approvedSources?: ProjectionLink["sources"],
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
  assertRepaymentBridge(scenario, data, opening, selected);
  const link = prepareRepaymentLink(
    scenario,
    opening,
    selected,
    replace,
    schedules,
    includedPayments,
    { plans: data.repaymentPlans, matches: legacyRepayments },
    approvedSources,
  );
  return {
    ...data,
    link,
    ...(data.nisaLink
      ? { nisaLink: { ...data.nisaLink, noDebtConfirmed: false } }
      : {}),
  };
}

export function assertRepaymentBridge(
  scenario: SavingsScenario,
  data: CashflowState,
  opening: Opening,
  nextPlan: RepaymentTerms,
) {
  const previous = data.link;
  if (
    !previous ||
    (previous.opening.date === opening.date &&
      previous.opening.yen === opening.yen)
  )
    return;
  if (opening.date <= previous.opening.date)
    throw Error("基準日の切替には、旧承認版より後の確定月末が必要です。");
  const month = opening.date.slice(0, 7);
  const linked = calculateLinkedSavings(
    scenario,
    month,
    previous.opening,
    data,
  );
  const cash = linked.cash.months.at(-1);
  const liabilities = linked.repayment.months.find(
    (period) => period.month === month,
  );
  if (!liabilities || !cash || cash.closing !== opening.yen)
    throw Error(
      month + " の旧承認版の月末現金と、新基準の確定残高が一致しません。",
    );
  const remainder = new Map(nextPlan.loans.map((loan) => [loan.id, loan]));
  for (const [index, loan] of linked.repayment.byLoan.entries()) {
    const balance = liabilities.byLoan[index];
    if (!balance) throw Error("旧承認版の借入残高を確認できません。");
    const next = remainder.get(loan.loanId);
    if (
      balance.balance !== BigInt(next?.principal ?? 0) ||
      balance.unpaidInterest !==
        BigInt(next?.confirmedInterest ?? 0) +
          BigInt(next?.accruedInterest ?? 0)
    )
      throw Error(month + " の借入先別残高が新基準と一致しません。");
    if (balance.unpaidInterestRemainder !== 0n)
      throw Error(
        month +
          " の円未満の未払利息を新基準に引き継げないため、切替を保留しました。",
      );
    remainder.delete(loan.loanId);
  }
  if (
    [...remainder.values()].some(
      (loan) =>
        loan.principal !== 0 ||
        loan.confirmedInterest !== 0 ||
        loan.accruedInterest !== 0,
    )
  )
    throw Error(month + " の新基準に対応不明の開始債務があります。");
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
  const schedules = projectedSourceSchedules(data, link);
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
    projection,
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
  if (!link) return;
  if (opening.date !== link.opening.date || opening.yen !== link.opening.yen)
    throw Error("連携を見直してから基準日または開始残高を変更してください。");
  const manual = link.manualRepayments ?? { rules: [], singles: [] };
  const proposed = plan
    ? prepareRepaymentLink(
        next,
        opening,
        plan,
        manual,
        projectedSchedules(data, link),
        link.includedPayments,
        { plans: data.repaymentPlans, matches: link.legacyRepayments ?? [] },
        link.sources,
      ).stops
    : sourceStops(next, data, link);
  if (JSON.stringify(proposed) !== JSON.stringify(link.stops))
    throw Error("連携済みの返済行・月別設定を確認してください。");
  if (!previous || !link.stops.length) return;
  const last = link.stops.at(-1)?.month;
  if (!last) return;
  const budgetMonths = new Set(
    projectedSourceSchedules(data, link)
      .filter((schedule) => schedule.kind === "budget")
      .flatMap((schedule) => coveredMonths(schedule)),
  );
  const manualOpening = { mode: "manual" as const, ...opening };
  const captured = (scenario: SavingsScenario) => {
    const budgetIds = new Set(
      scenario.imports
        ?.filter((item) => item.source.kind === "budget")
        .map((item) => item.ruleId),
    );
    // An approved dated budget masks later monthly living-cost revisions.
    // Check the stopped rows against the underlying imported budget.
    const approvedBudgetBasis =
      budgetMonths.size && budgetIds.size
        ? simulateSavings(
            {
              ...scenario,
              opening: manualOpening,
              rules: scenario.rules.map((rule) =>
                budgetIds.has(rule.id)
                  ? {
                      ...rule,
                      revisions: rule.revisions.filter(
                        (r) => !r.isActive || !r.livingChange,
                      ),
                    }
                  : rule,
              ),
            },
            last,
          )
        : undefined;
    return simulateSavings(
      { ...scenario, opening: manualOpening },
      last,
    ).months.flatMap((month) => {
      const stop = link.stops.find((row) => row.month === month.month);
      if (!stop) return [];
      const approvedRows =
        approvedBudgetBasis && budgetMonths.has(month.month)
          ? (approvedBudgetBasis.months.find(
              (period) => period.month === month.month,
            )?.rows ?? [])
          : month.rows;
      return [
        ...month.rows.filter(
          (row) => row.source !== "rule" || !budgetIds.has(row.id),
        ),
        ...approvedRows.filter(
          (row) => row.source === "rule" && budgetIds.has(row.id),
        ),
      ]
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
    });
  };
  if (JSON.stringify(captured(previous)) !== JSON.stringify(captured(next)))
    throw Error("連携済みの返済行・月別設定を確認してください。");
}

import {
  simulateRepayment,
  type MonthlyCash,
  type RepaymentEvent,
  type RepaymentLoan,
} from "./repayment";
import { assertIsoDate } from "./take-home-plan";
import { validateNisaCashPlan, type NisaCashPlan } from "./nisa-cashflow";

export type CashflowEventKind =
  | "income"
  | "expense"
  | "borrowing"
  | "repayment"
  | "nisa-contribution"
  | "nisa-withdrawal";

export interface CashflowEvent {
  kind: CashflowEventKind;
  id: string;
  memberId: string;
  sourceId: string;
  sourceVersion: string;
  date: string;
  yen: number;
}

export interface PlannedLoan extends RepaymentLoan {
  id: string;
}

export interface RepaymentTerms {
  id: string;
  memberId: string;
  version: string;
  name: string;
  cutoff: string;
  loans: readonly PlannedLoan[];
  extras: readonly {
    id: string;
    loanId: string;
    date: string;
    amount: number;
  }[];
}

export interface UpstreamSchedule {
  id: string;
  version: string;
  memberId: string;
  kind: "salary" | "budget";
  sourceId: string;
  inputBasis: string;
  entries: readonly { id: string; label: string; date: string; yen: number }[];
}

export interface PaymentInclusion {
  sourceId: string;
  entryId: string;
  repaymentId: string;
}

export interface LegacyRepaymentMatch {
  month: string;
  ruleId: string;
  planId: string;
  version: string;
}

export interface ProjectionLink {
  memberId: string;
  planId?: string;
  version?: string;
  opening: { date: string; yen: number };
  sources?: readonly { id: string; version: string; after?: string }[];
  includedPayments?: readonly PaymentInclusion[];
  legacyRepayments?: readonly LegacyRepaymentMatch[];
  manualRepayments?: { rules: readonly string[]; singles: readonly string[] };
  stops: readonly {
    month: string;
    ruleIds: readonly string[];
    singleIds: readonly string[];
  }[];
}

export interface NisaOffset {
  eventId: string;
  /** Version of the trade already included in this row, before later edits. */
  sourceVersion?: string;
  rowId: string;
  source: "rule" | "single" | "linked";
  date: string;
  direction: "income" | "expense";
  yen: number;
}

export interface NisaLink {
  memberId: string;
  planId: string;
  version: string;
  opening: { date: string; yen: number };
  noDebtConfirmed: boolean;
  offsets: readonly NisaOffset[];
}

export interface CashflowState {
  contractVersion: 1;
  repaymentPlans: readonly RepaymentTerms[];
  schedules?: readonly UpstreamSchedule[];
  link?: ProjectionLink;
  nisaPlans?: readonly NisaCashPlan[];
  nisaLink?: NisaLink | null;
  operation?: { id: string; revision: number };
}

export const emptyCashflow: CashflowState = {
  contractVersion: 1,
  repaymentPlans: [],
};

export interface RepaymentChange {
  loanId: string;
  baseVersion: string;
  month: string;
  monthly: number;
  scope: "month" | "following";
}

const zeroCash: MonthlyCash = {
  income: 0,
  living: 0,
  nisa: 0,
  ideco: 0,
  regularBudget: 0,
  extraBudget: 0,
};

export function projectRepayment(
  saved: RepaymentTerms,
  change?: RepaymentChange,
) {
  if (change) {
    if (
      change.baseVersion !== saved.version ||
      !saved.loans.some(({ id }) => id === change.loanId) ||
      !isMonth(change.month) ||
      change.month <= saved.cutoff.slice(0, 7)
    ) {
      throw Error("返済計画の版または対象月を確認してください。");
    }
    integer(change.monthly);
  }
  const loans = saved.loans.map((loan) => {
    if (!change || loan.id !== change.loanId) return loan;
    const overrides: Record<string, number> = { ...loan.overrides };
    if (change.scope === "following") {
      const start =
        Number(saved.cutoff.slice(0, 4)) * 12 +
        Number(saved.cutoff.slice(5, 7));
      for (let index = start; index < start + 360; index++) {
        const month =
          String(Math.floor(index / 12)).padStart(4, "0") +
          "-" +
          String((index % 12) + 1).padStart(2, "0");
        if (month >= change.month) overrides[month] = change.monthly;
      }
    } else {
      overrides[change.month] = change.monthly;
    }
    return { ...loan, overrides };
  });
  const extras = saved.extras.map((event) => ({
    ...event,
    loan: loans.findIndex(({ id }) => id === event.loanId),
  }));
  return simulateRepayment({
    cutoff: saved.cutoff,
    cash: 0,
    defaults: zeroCash,
    overrides: {},
    loans,
    bonuses: [],
    extras,
  });
}

export function latestRepaymentPlans(
  data: CashflowState,
  memberId: string,
): RepaymentTerms[] {
  const latest = new Map<string, RepaymentTerms>();
  for (const plan of data.repaymentPlans)
    if (plan.memberId === memberId) latest.set(plan.id, plan);
  return [...latest.values()];
}

export function storeRepaymentPlan(
  data: CashflowState,
  plan: RepaymentTerms,
): CashflowState {
  validateRepaymentTerms(plan);
  if (
    data.repaymentPlans.some(
      ({ id, version }) => id === plan.id && version === plan.version,
    )
  ) {
    throw Error("同じ版の返済計画が既にあります。");
  }
  const mostRecent = latestRepaymentPlans(data, plan.memberId).find(
    ({ id }) => id === plan.id,
  );
  return {
    ...data,
    repaymentPlans: [
      ...data.repaymentPlans.filter(
        (old) =>
          old === mostRecent ||
          data.link?.legacyRepayments?.some(
            ({ planId, version }) =>
              planId === old.id && version === old.version,
          ) ||
          old.id !== plan.id ||
          (old.id === data.link?.planId && old.version === data.link.version),
      ),
      plan,
    ],
  };
}

export function latestNisaPlans(data: CashflowState, memberId: string) {
  const latest = new Map<string, NisaCashPlan>();
  for (const plan of data.nisaPlans ?? [])
    if (plan.memberId === memberId) latest.set(plan.id, plan);
  return [...latest.values()];
}

export function linkedNisaPlan(data: CashflowState, sourceVersion?: string) {
  const link = data.nisaLink;
  return data.nisaPlans?.find(
    ({ id, version }) =>
      id === link?.planId && version === (sourceVersion ?? link.version),
  );
}

export function storeNisaPlan(
  data: CashflowState,
  plan: NisaCashPlan,
): CashflowState {
  validateNisaCashPlan(plan);
  if (
    data.nisaPlans?.some(
      ({ id, version }) => id === plan.id && version === plan.version,
    )
  )
    throw Error("同じ版のNISA計画が既にあります。");
  const newest = latestNisaPlans(data, plan.memberId).find(
    ({ id }) => id === plan.id,
  );
  const approved = linkedNisaPlan(data);
  const sources = new Set(
    data.nisaLink?.offsets.map((offset) => offset.sourceVersion),
  );
  return {
    ...data,
    nisaPlans: [
      ...(data.nisaPlans ?? []).filter(
        (old) =>
          old.id !== plan.id ||
          old === newest ||
          old === approved ||
          (old.id === data.nisaLink?.planId && sources.has(old.version)),
      ),
      plan,
    ],
  };
}

export function repaymentCashEvent(
  plan: RepaymentTerms,
  event: RepaymentEvent,
): CashflowEvent {
  return {
    kind: event.kind === "draw" ? "borrowing" : "repayment",
    id: JSON.stringify([plan.memberId, plan.id, event.id]),
    memberId: plan.memberId,
    sourceId: plan.id,
    sourceVersion: plan.version,
    date: event.date,
    yen: finiteYen(event.kind === "draw" ? event.principal : event.paid),
  };
}

export function finiteYen(value: bigint) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw Error("金額が試算範囲を超えています。");
  return n;
}

function ensure(value: unknown): asserts value {
  if (!value) throw Error("収支連携の保存形式を確認してください。");
}

function object(value: unknown): asserts value is Record<string, unknown> {
  ensure(value && typeof value === "object" && !Array.isArray(value));
}

function integer(value: unknown, minimum = 0): asserts value is number {
  ensure(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= minimum,
  );
}

function text(value: unknown): asserts value is string {
  ensure(typeof value === "string" && value.trim().length > 0);
}

function isMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function date(value: unknown): asserts value is string {
  text(value);
  assertIsoDate(value, "date");
}

function unique(ids: readonly string[]) {
  ensure(new Set(ids).size === ids.length);
}

function rows(value: unknown): unknown[] {
  ensure(Array.isArray(value));
  return value;
}

function validateLoan(value: unknown): asserts value is PlannedLoan {
  object(value);
  text(value.id);
  text(value.name);
  date(value.firstDate);
  integer(value.principal);
  integer(value.rateBasisPoints);
  integer(value.confirmedInterest);
  integer(value.accruedInterest);
  integer(value.monthly);
  integer(value.day, 1);
  ensure(value.day <= 31);
  object(value.overrides);
  for (const [month, amount] of Object.entries(value.overrides)) {
    ensure(isMonth(month));
    integer(amount);
  }
  if (value.draw !== undefined) {
    object(value.draw);
    date(value.draw.date);
    integer(value.draw.amount, 1);
  }
}

export function validateRepaymentTerms(
  value: unknown,
): asserts value is RepaymentTerms {
  object(value);
  text(value.id);
  text(value.memberId);
  text(value.version);
  text(value.name);
  date(value.cutoff);
  const ids = new Set<string>();
  for (const loan of rows(value.loans)) {
    validateLoan(loan);
    ensure(!ids.has(loan.id));
    ids.add(loan.id);
  }
  const extras = new Set<string>();
  for (const extra of rows(value.extras)) {
    object(extra);
    text(extra.id);
    text(extra.loanId);
    date(extra.date);
    integer(extra.amount);
    ensure(ids.has(extra.loanId) && !extras.has(extra.id));
    extras.add(extra.id);
  }
}

export function validateUpstreamSchedule(
  value: unknown,
): asserts value is UpstreamSchedule {
  object(value);
  text(value.id);
  text(value.version);
  text(value.memberId);
  ensure(value.kind === "salary" || value.kind === "budget");
  text(value.sourceId);
  text(value.inputBasis);
  const ids: string[] = [];
  for (const entry of rows(value.entries)) {
    object(entry);
    text(entry.id);
    text(entry.label);
    date(entry.date);
    integer(entry.yen);
    ids.push(entry.id);
  }
  ensure(ids.length > 0);
  unique(ids);
}

export function validateCashflow(
  value: unknown,
  members: readonly { id: string }[],
  scenarioMemberId?: string,
): asserts value is CashflowState {
  object(value);
  ensure(value.contractVersion === 1);
  const plans = new Map<string, RepaymentTerms>();
  const owners = new Map<string, string>();
  const memberIds = new Set(members.map(({ id }) => id));
  for (const plan of rows(value.repaymentPlans)) {
    validateRepaymentTerms(plan);
    const key = JSON.stringify([plan.id, plan.version]);
    ensure(!plans.has(key) && memberIds.has(plan.memberId));
    const owner = owners.get(plan.id);
    ensure(owner === undefined || owner === plan.memberId);
    owners.set(plan.id, plan.memberId);
    plans.set(key, plan);
  }
  const schedules = new Map<string, UpstreamSchedule>();
  if (value.schedules !== undefined) {
    for (const schedule of rows(value.schedules)) {
      validateUpstreamSchedule(schedule);
      const key = JSON.stringify([schedule.id, schedule.version]);
      ensure(!schedules.has(key) && memberIds.has(schedule.memberId));
      schedules.set(key, schedule);
    }
  }
  if (value.link !== undefined) {
    const link = value.link;
    object(link);
    text(link.memberId);
    ensure(link.memberId === scenarioMemberId);
    const plan = plans.get(JSON.stringify([link.planId, link.version]));
    if (link.planId !== undefined || link.version !== undefined) {
      text(link.planId);
      text(link.version);
      ensure(plan?.memberId === link.memberId);
    } else
      ensure(
        !link.includedPayments &&
          !link.legacyRepayments &&
          !link.manualRepayments,
      );
    object(link.opening);
    date(link.opening.date);
    integer(link.opening.yen, Number.MIN_SAFE_INTEGER);
    if (plan) ensure(plan.cutoff === link.opening.date);
    const sourceIds: string[] = [];
    if (link.sources !== undefined) {
      for (const ref of rows(link.sources)) {
        object(ref);
        text(ref.id);
        text(ref.version);
        if (ref.after !== undefined) {
          date(ref.after);
          ensure(ref.after >= link.opening.date);
        }
        const schedule = schedules.get(JSON.stringify([ref.id, ref.version]));
        ensure(schedule?.memberId === link.memberId);
        sourceIds.push(schedule.id);
      }
    }
    unique(sourceIds);
    ensure(plan || sourceIds.length > 0);
    if (link.includedPayments !== undefined) {
      const repayments: string[] = [];
      for (const entry of rows(link.includedPayments)) {
        object(entry);
        text(entry.sourceId);
        text(entry.entryId);
        text(entry.repaymentId);
        ensure(sourceIds.includes(entry.sourceId));
        repayments.push(entry.repaymentId);
      }
      unique(repayments);
    }
    if (link.legacyRepayments !== undefined) {
      const slots: string[] = [];
      for (const legacy of rows(link.legacyRepayments)) {
        object(legacy);
        ensure(
          isMonth(legacy.month) && legacy.month > link.opening.date.slice(0, 7),
        );
        text(legacy.ruleId);
        text(legacy.planId);
        text(legacy.version);
        const proof = plans.get(
          JSON.stringify([legacy.planId, legacy.version]),
        );
        ensure(proof?.memberId === link.memberId && proof !== plan);
        slots.push(JSON.stringify([legacy.month, legacy.ruleId]));
      }
      unique(slots);
    }
    if (link.manualRepayments !== undefined) {
      object(link.manualRepayments);
      for (const list of [
        link.manualRepayments.rules,
        link.manualRepayments.singles,
      ]) {
        unique(
          rows(list).map((id) => {
            text(id);
            return id;
          }),
        );
      }
    }
    const months: string[] = [];
    for (const stop of rows(link.stops)) {
      object(stop);
      ensure(
        isMonth(stop.month) && stop.month >= link.opening.date.slice(0, 7),
      );
      months.push(stop.month);
      for (const list of [stop.ruleIds, stop.singleIds]) {
        const ids = rows(list).map((id) => {
          text(id);
          return id;
        });
        unique(ids);
      }
    }
    unique(months);
  }
  const nisaPlans = new Map<string, NisaCashPlan>();
  const nisaOwners = new Map<string, string>();
  if (value.nisaPlans !== undefined) {
    for (const plan of rows(value.nisaPlans)) {
      validateNisaCashPlan(plan);
      const key = JSON.stringify([plan.id, plan.version]);
      const owner = nisaOwners.get(plan.id);
      ensure(!nisaPlans.has(key) && memberIds.has(plan.memberId));
      ensure(owner === undefined || owner === plan.memberId);
      nisaOwners.set(plan.id, plan.memberId);
      nisaPlans.set(key, plan);
    }
  }
  if (value.nisaLink !== undefined && value.nisaLink !== null) {
    const link = value.nisaLink;
    object(link);
    text(link.memberId);
    text(link.planId);
    text(link.version);
    const plan = nisaPlans.get(JSON.stringify([link.planId, link.version]));
    ensure(
      plan?.memberId === link.memberId && link.memberId === scenarioMemberId,
    );
    object(link.opening);
    date(link.opening.date);
    integer(link.opening.yen, Number.MIN_SAFE_INTEGER);
    ensure(plan.cutoff === link.opening.date);
    ensure(typeof link.noDebtConfirmed === "boolean");
    const events: string[] = [];
    for (const offset of rows(link.offsets)) {
      object(offset);
      text(offset.eventId);
      if (offset.sourceVersion !== undefined) {
        text(offset.sourceVersion);
        const basis = nisaPlans.get(
          JSON.stringify([link.planId, offset.sourceVersion]),
        );
        ensure(
          basis?.cutoff === plan.cutoff && basis.memberId === link.memberId,
        );
      }
      text(offset.rowId);
      ensure(
        offset.source === "rule" ||
          offset.source === "single" ||
          offset.source === "linked",
      );
      ensure(offset.direction === "income" || offset.direction === "expense");
      date(offset.date);
      integer(offset.yen);
      ensure(offset.date > plan.cutoff);
      events.push(offset.eventId);
    }
    unique(events);
  }
  if (value.operation !== undefined) {
    object(value.operation);
    text(value.operation.id);
    integer(value.operation.revision, 1);
  }
}

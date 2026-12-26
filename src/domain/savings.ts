import type { CashflowEvent, ProjectionLink } from "./cashflow";

export type Opening = { date: string; yen: number };
type Direction = "expense" | "income";
type Item = { label: string; yen: number };
type Amount =
  { mode: "direct"; yen: number } | { mode: "breakdown"; items: Item[] };
export type Schedule = {
  label: string;
  direction: Direction;
  day: number;
  amount: Amount;
};
export type SavingsCycle = {
  start: string;
  interval: number;
  end?: string;
};
export type Revision = { effectiveFrom: string } & (
  | { isActive: false }
  | {
      isActive: true;
      schedule: Schedule;
      cycle?: SavingsCycle;
      livingChange?: true;
      budgetExpenseId?: string;
    }
);
export type Rule = {
  id: string;
  revisions: Revision[];
  householdLiving?: true;
};
type Override = { ruleId: string; month: string; schedule: Schedule };
type Single = Item & {
  id: string;
  date: string;
  direction: Direction;
  monthSpecified?: true;
  budgetExpenseId?: string;
};
export type Payments = {
  memberId: string;
  plan: "基準案" | "比較案";
  rows: { month: string; yen: number }[];
};
export type Source =
  | { kind: "budget" | "salary"; id: string; yen: number }
  | { kind: "repayment"; data: Payments };
export type Adoption = {
  ruleId: string;
  source: Source;
  from: string;
  day: number;
  at: string;
};
export type SavingsScenario = {
  imports?: Adoption[];
  comparison?: Payments;
  memberId: string;
  opening: { mode: "auto" } | ({ mode: "manual" } & Opening);
  warningYen: number;
  rules: Rule[];
  overrides: Override[];
  singles: Single[];
};

export function initialSavings(memberId: string): [SavingsScenario] {
  return [
    {
      memberId,
      opening: { mode: "auto" },
      warningYen: 0,
      rules: [],
      overrides: [],
      singles: [],
    },
  ];
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("貯金シミュレーションの入力を確認してください。");
}
function record(value: unknown): asserts value is Record<string, unknown> {
  check(typeof value === "object" && value !== null && !Array.isArray(value));
}
function shape(
  value: unknown,
  keys: string,
): asserts value is Record<string, unknown> {
  const names = keys.split(" ");
  check(
    typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value).length === names.length &&
      names.every((k) => Object.hasOwn(value, k)),
  );
}
function list(value: unknown): unknown[] {
  check(Array.isArray(value));
  return value;
}
function text(value: unknown): asserts value is string {
  check(typeof value === "string" && value.trim().length > 0);
}
function integer(value: unknown): asserts value is number {
  check(Number.isSafeInteger(value));
}
function yen(value: unknown): asserts value is number {
  integer(value);
  check(value >= 0);
}
function direction(value: unknown) {
  check(value === "income" || value === "expense");
}
function month(value: unknown): asserts value is string {
  check(
    typeof value === "string" && /^(?!0000)\d{4}-(0[1-9]|1[012])$/.test(value),
  );
}
function lastDay(ym: string) {
  const y = Number(ym.slice(0, 4)),
    m = Number(ym.slice(5));
  if (m === 2) return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}
function date(value: unknown): asserts value is string {
  check(typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value));
  const ym = value.slice(0, 7);
  month(ym);
  check(Number(value.slice(8)) >= 1 && Number(value.slice(8)) <= lastDay(ym));
}
function opening(value: unknown) {
  shape(value, "date yen");
  date(value.date);
  integer(value.yen);
}
function schedule(value: unknown): asserts value is Schedule {
  shape(value, "label direction day amount");
  text(value.label);
  direction(value.direction);
  integer(value.day);
  check(value.day >= 1 && value.day <= 31);
  const a = value.amount;
  record(a);
  if (a.mode === "direct") {
    shape(a, "mode yen");
    yen(a.yen);
  } else {
    shape(a, "mode items");
    const items = list(a.items);
    check(a.mode === "breakdown" && items.length);
    let sum = 0;
    for (const item of items) {
      shape(item, "label yen");
      text(item.label);
      yen(item.yen);
      sum += item.yen;
      integer(sum);
    }
  }
}
function unique(set: Set<string>, key: unknown): asserts key is string {
  text(key);
  check(!set.has(key));
  set.add(key);
}
export function validateSavings(
  value: unknown,
): asserts value is [SavingsScenario] {
  const scenarios = list(value);
  check(scenarios.length === 1);
  const s = scenarios[0];
  record(s);
  shape(
    s,
    "memberId opening warningYen rules overrides singles" +
      (Object.hasOwn(s, "imports") ? " imports" : "") +
      (Object.hasOwn(s, "comparison") ? " comparison" : ""),
  );
  text(s.memberId);
  integer(s.warningYen);
  const start = s.opening;
  record(start);
  if (start.mode === "manual") {
    shape(start, "mode date yen");
    opening({ date: start.date, yen: start.yen });
  } else {
    shape(start, "mode");
    check(start.mode === "auto");
  }
  const ids = new Set<string>();
  const first = new Map<string, string>();
  const periods = new Map<string, Set<string>>();
  let householdLiving = false;
  for (const r of list(s.rules)) {
    record(r);
    shape(
      r,
      "id revisions" +
        (Object.hasOwn(r, "householdLiving") ? " householdLiving" : ""),
    );
    if (Object.hasOwn(r, "householdLiving")) {
      check(r.householdLiving === true && !householdLiving);
      householdLiving = true;
    }
    unique(ids, r.id);
    const dates = new Set<string>();
    for (const rev of list(r.revisions)) {
      record(rev);
      check(typeof rev.isActive === "boolean");
      shape(
        rev,
        rev.isActive
          ? "effectiveFrom isActive schedule" +
              (Object.hasOwn(rev, "cycle") ? " cycle" : "") +
              (Object.hasOwn(rev, "livingChange") ? " livingChange" : "") +
              (Object.hasOwn(rev, "budgetExpenseId") ? " budgetExpenseId" : "")
          : "effectiveFrom isActive",
      );
      month(rev.effectiveFrom);
      unique(dates, rev.effectiveFrom);
      if (rev.isActive) {
        schedule(rev.schedule);
        if (Object.hasOwn(rev, "cycle")) {
          record(rev.cycle);
          shape(
            rev.cycle,
            "start interval" + (Object.hasOwn(rev.cycle, "end") ? " end" : ""),
          );
          month(rev.cycle.start);
          integer(rev.cycle.interval);
          check(rev.cycle.interval >= 1);
          if (Object.hasOwn(rev.cycle, "end")) {
            month(rev.cycle.end);
            check(rev.cycle.end >= rev.cycle.start);
          }
        }
        if (Object.hasOwn(rev, "livingChange"))
          check(
            rev.livingChange === true &&
              !rev.cycle &&
              rev.schedule.direction === "expense",
          );
        if (Object.hasOwn(rev, "budgetExpenseId")) {
          text(rev.budgetExpenseId);
          check(rev.cycle && rev.schedule.direction === "expense");
        }
        if (r.householdLiving) check(rev.livingChange);
      }
    }
    const earliest = [...dates].sort()[0];
    check(earliest);
    first.set(r.id, earliest);
    periods.set(r.id, dates);
  }
  if (Object.hasOwn(s, "comparison"))
    validatePayments(s.comparison, s.memberId);
  if (Object.hasOwn(s, "imports")) {
    const byKind = new Map<string, string>();
    const byRule = new Map<string, string>();
    const seen = new Set<string>();
    for (const a of list(s.imports)) {
      shape(a, "ruleId source from day at");
      text(a.ruleId);
      check(ids.has(a.ruleId));
      month(a.from);
      integer(a.day);
      check(a.day >= 1 && a.day <= 31);
      text(a.at);
      check(Number.isFinite(Date.parse(a.at)));
      const v = a.source;
      record(v);
      if (v.kind === "repayment") {
        shape(v, "kind data");
        validatePayments(v.data, s.memberId);
      } else {
        shape(v, "kind id yen");
        check(v.kind === "salary" || v.kind === "budget");
        text(v.id);
        yen(v.yen);
      }
      unique(seen, a.from + a.ruleId);
      check(!byKind.has(v.kind) || byKind.get(v.kind) === a.ruleId);
      check(!byRule.has(a.ruleId) || byRule.get(a.ruleId) === v.kind);
      byKind.set(v.kind, a.ruleId);
      byRule.set(a.ruleId, v.kind);
      check(periods.get(a.ruleId)?.has(a.from));
    }
  }
  const keys = new Set<string>();
  for (const o of list(s.overrides)) {
    shape(o, "ruleId month schedule");
    text(o.ruleId);
    month(o.month);
    const from = first.get(o.ruleId);
    check(from !== undefined && from <= o.month);
    unique(keys, o.month + o.ruleId);
    schedule(o.schedule);
  }
  const singleIds = new Set<string>();
  for (const e of list(s.singles)) {
    record(e);
    shape(
      e,
      "id label direction date yen" +
        (Object.hasOwn(e, "monthSpecified") ? " monthSpecified" : "") +
        (Object.hasOwn(e, "budgetExpenseId") ? " budgetExpenseId" : ""),
    );
    unique(singleIds, e.id);
    text(e.label);
    direction(e.direction);
    date(e.date);
    yen(e.yen);
    if (Object.hasOwn(e, "monthSpecified"))
      check(
        e.monthSpecified === true &&
          Number(e.date.slice(8)) === lastDay(e.date.slice(0, 7)),
      );
    if (Object.hasOwn(e, "budgetExpenseId")) {
      text(e.budgetExpenseId);
      check(e.direction === "expense");
    }
  }
}

export function validatePayments(
  v: unknown,
  memberId: string,
): asserts v is Payments {
  shape(v, "memberId plan rows");
  check(
    v.memberId === memberId && (v.plan === "基準案" || v.plan === "比較案"),
  );
  const rows = list(v.rows);
  check(rows.length > 0 && rows.length <= 360);
  let last = "";
  for (const r of rows) {
    shape(r, "month yen");
    month(r.month);
    yen(r.yen);
    check(!last || r.month === nextMonth(last));
    last = r.month;
  }
}

export function ruleRevision(rule: Rule, ym: string) {
  let selected: Revision | undefined;
  for (const rev of rule.revisions)
    if (
      rev.effectiveFrom <= ym &&
      (!selected || rev.effectiveFrom > selected.effectiveFrom)
    )
      selected = rev;
  return selected;
}

function occurs(cycle: SavingsCycle, ym: string) {
  if (ym < cycle.start || (cycle.end && ym > cycle.end)) return false;
  const index = (value: string) =>
    Number(value.slice(0, 4)) * 12 + Number(value.slice(5));
  return (index(ym) - index(cycle.start)) % cycle.interval === 0;
}

// The following scheduled change is an exclusive boundary. Snapshots survive edits.
export function revise(s: SavingsScenario, id: string, revision: Revision) {
  validateSavings([s]);
  const next = structuredClone(s);
  const rule = next.rules.find((r) => r.id === id);
  check(rule);
  rule.revisions = rule.revisions.filter(
    (r) => r.effectiveFrom !== revision.effectiveFrom,
  );
  rule.revisions.push(structuredClone(revision));
  validateSavings([next]);
  const until = rule.revisions
    .map((r) => r.effectiveFrom)
    .filter((m) => m > revision.effectiveFrom)
    .sort()[0];
  return { scenario: next, from: revision.effectiveFrom, until };
}

function nextMonth(ym: string) {
  const year = Number(ym.slice(0, 4)),
    m = Number(ym.slice(5));
  return m === 12
    ? String(year + 1).padStart(4, "0") + "-01"
    : ym.slice(0, 5) + String(m + 1).padStart(2, "0");
}
export type SavingsRow = Single & {
  source: "rule" | "single" | "linked";
  balance: number;
  linked?: CashflowEvent & { sequence: number };
};
type MonthResult = {
  month: string;
  opening: number;
  rows: SavingsRow[];
  minimum: number;
  minimumDate: string;
  closing: number;
  warning: boolean;
};
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function simulateSavings(
  s: SavingsScenario,
  through: string,
  automatic?: Opening & { memberId: string },
  projection?: {
    stops: ProjectionLink["stops"];
    rows: readonly SavingsRow[];
    adjustments?: ReadonlyMap<string, number>;
  },
) {
  validateSavings([s]);
  month(through);
  let start: Opening;
  if (s.opening.mode === "manual")
    start = { date: s.opening.date, yen: s.opening.yen };
  else {
    if (!automatic || automatic.memberId !== s.memberId)
      throw new Error("対象の開始残高と基準日を手動で設定してください。");
    start = { date: automatic.date, yen: automatic.yen };
    opening(start);
  }
  check(start.date.slice(0, 7) <= through);
  const months: MonthResult[] = [];
  let balance = start.yen;
  const overrides = new Map(
    s.overrides.map((o) => [o.month + o.ruleId, o.schedule]),
  );
  const singles = new Map<string, Single[]>();
  for (const e of s.singles) {
    const ym = e.date.slice(0, 7);
    const bucket = singles.get(ym) ?? [];
    bucket.push(e);
    singles.set(ym, bucket);
  }
  const stops = new Map(projection?.stops.map((row) => [row.month, row]));
  const projectedByMonth = new Map<string, SavingsRow[]>();
  for (const row of projection?.rows ?? []) {
    const month = row.date.slice(0, 7);
    const bucket = projectedByMonth.get(month) ?? [];
    bucket.push(row);
    projectedByMonth.set(month, bucket);
  }
  for (let ym = start.date.slice(0, 7); ; ym = nextMonth(ym)) {
    const stop = stops.get(ym);
    const rows = (projectedByMonth.get(ym) ?? [])
      .filter(({ date }) => date > start.date)
      .map((row) => ({ ...row }));
    for (const event of singles.get(ym) ?? [])
      if (event.date > start.date && !stop?.singleIds.includes(event.id))
        rows.push({ ...event, source: "single", balance: 0 });
    for (const rule of s.rules) {
      if (stop?.ruleIds.includes(rule.id)) continue;
      if (
        rule.householdLiving &&
        (rows.some((row) => row.linked?.kind === "expense") ||
          s.imports?.some((a) => a.source.kind === "budget" && a.from <= ym))
      )
        continue;
      const revision = ruleRevision(rule, ym);
      const override = overrides.get(ym + rule.id);
      const cycle =
        !override && revision?.isActive ? revision.cycle : undefined;
      if (cycle && !occurs(cycle, ym)) continue;
      const entry =
        override ?? (revision?.isActive ? revision.schedule : undefined);
      if (!entry) continue;
      const when =
        ym +
        "-" +
        String(cycle ? lastDay(ym) : Math.min(lastDay(ym), entry.day)).padStart(
          2,
          "0",
        );
      if (when <= start.date) continue;
      const a = entry.amount;
      rows.push({
        id: rule.id,
        source: "rule",
        label: entry.label,
        date: when,
        direction: entry.direction,
        yen:
          a.mode === "direct" ? a.yen : a.items.reduce((n, i) => n + i.yen, 0),
        ...(cycle && revision?.isActive && revision.budgetExpenseId
          ? { budgetExpenseId: revision.budgetExpenseId }
          : {}),
        balance: 0,
      });
    }
    for (let index = rows.length - 1; index >= 0; index--) {
      const row = rows[index];
      if (!row) continue;
      const adjustment = projection?.adjustments?.get(
        JSON.stringify([ym, row.source, row.id]),
      );
      if (adjustment === undefined) continue;
      const adjusted = row.yen + adjustment;
      yen(adjusted);
      if (adjusted === 0) rows.splice(index, 1);
      else
        rows[index] = {
          ...row,
          yen: adjusted,
          ...(row.linked ? { linked: { ...row.linked, yen: adjusted } } : {}),
        };
    }
    rows.sort(
      (a, b) =>
        compare(a.date, b.date) ||
        (a.linked?.sequence ?? 0) - (b.linked?.sequence ?? 0) ||
        compare(a.direction, b.direction) ||
        compare(a.source, b.source) ||
        compare(a.id, b.id),
    );
    const initial = balance;
    let minimum = initial,
      minimumDate = months.length === 0 ? start.date : ym + "-01";
    for (const row of rows) {
      balance += row.direction === "expense" ? -row.yen : row.yen;
      integer(balance);
      row.balance = balance;
      if (balance < minimum) {
        minimum = balance;
        minimumDate = row.date;
      }
    }
    months.push({
      month: ym,
      opening: initial,
      rows,
      minimum,
      minimumDate,
      closing: balance,
      warning: minimum < s.warningYen,
    });
    if (ym === through) break;
  }
  return { memberId: s.memberId, start, months };
}

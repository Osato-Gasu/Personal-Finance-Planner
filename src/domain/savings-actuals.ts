import type { AppState } from "./state";
import { monthEndDate } from "./month-end";
import type { simulateSavings } from "./savings";

export interface SavingsActuals {
  memberId: string;
  months: Record<string, number>;
  cleared: Record<string, true>;
}
export function validAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function validateActuals(a: SavingsActuals, memberId: string) {
  if (
    typeof a !== "object" ||
    Object.is(a, null) ||
    a.memberId !== memberId ||
    !memberId ||
    Object.keys(a).length !== 3
  )
    throw Error("実績の対象者を確認してください。");
  for (const values of [a.months, a.cleared]) {
    if (
      Object.is(values, null) ||
      typeof values !== "object" ||
      Array.isArray(values)
    )
      throw Error("実績の形式が不正です。");
    for (const month of Object.keys(values)) monthEndDate(month);
  }
  if (
    !Object.values(a.months).every(validAmount) ||
    Object.entries(a.cleared).some(
      ([m, v]) => !Object.is(v, true) || Object.hasOwn(a.months, m),
    )
  )
    throw Error("実績が不正です。");
}
export function changeActual(
  state: AppState,
  memberId: string,
  month: string,
  value: number | null,
): AppState {
  const records = structuredClone(state.savingsActuals ?? []);
  let a = records.find((r) => r.memberId === memberId);
  if (!a) {
    a = { memberId, months: {}, cleared: {} };
    records.push(a);
  }
  if (value === null) {
    Reflect.deleteProperty(a.months, month);
    a.cleared[month] = true;
  } else {
    a.months[month] = value;
    Reflect.deleteProperty(a.cleared, month);
  }
  validateActuals(a, memberId);
  return { ...state, savingsActuals: records };
}
// A historical payload cannot express deletions made after it was saved.
// An explicitly restored actual wins. Missing keys must not invite re-import.
export function preserveClearedMonths(restored: AppState, current: AppState) {
  const records = structuredClone(restored.savingsActuals ?? []);
  let changed = false;
  for (const { memberId, cleared } of current.savingsActuals ?? []) {
    // A restore replaces the member list. Never recreate or remap an absent owner.
    if (!restored.members.some((member) => member.id === memberId)) continue;
    let target = records.find((r) => r.memberId === memberId);
    for (const month of Object.keys(cleared)) {
      if (target?.months[month] !== undefined || target?.cleared[month])
        continue;
      if (!target) {
        target = { memberId, months: {}, cleared: {} };
        records.push(target);
      }
      target.cleared[month] = true;
      changed = true;
    }
  }
  return changed ? { ...restored, savingsActuals: records } : restored;
}
// Offline conversion only. The caller must approve the inventory before applying it.
export function readLegacyActuals(state: AppState, memberId: string) {
  const existing = state.savingsActuals?.find((r) => r.memberId === memberId);
  if (
    !state.members.some((m) => m.id === memberId) ||
    (state.savingsScenarios?.[0].memberId ??
      state.members.find((m) => m.role === "self")?.id) !== memberId
  )
    throw Error("対象者を確認してください。");
  let next = state;
  const seen = new Set<string>();
  let eligible = 0,
    held = 0;
  for (const row of state.monthEnds ?? []) {
    if (row.memberId !== memberId || seen.has(row.month))
      throw Error("月末履歴の対応を確認してください。");
    seen.add(row.month);
    const active = row.revisions.filter((r) => r.id === row.activeId);
    if (row.activeId !== null && active.length !== 1)
      throw Error("確定版を確認してください。");
    const cash = active[0]?.values.cash;
    if (!cash?.confirmed || !validAmount(cash.yen)) {
      held++;
      continue;
    }
    if (
      existing?.months[row.month] !== undefined ||
      existing?.cleared[row.month]
    )
      continue;
    next = changeActual(next, memberId, row.month, cash.yen);
    eligible++;
  }
  return { next, eligible, held, total: seen.size };
}
export function actualKey(memberId: string, month: string) {
  return (
    "actual:" +
    encodeURIComponent(memberId).replaceAll(".", "%2E") +
    ":" +
    month
  );
}
export function isActualPath(path: string) {
  return /^assumptions[.]savingsSim[.]actual:[^.:]+:[1-9][0-9]{3}-(0[1-9]|1[012])$/.test(
    path,
  );
}
export function latestActual(actual?: SavingsActuals) {
  if (actual) {
    const latest = Object.entries(actual.months)
      .sort(([a], [b]) => a.localeCompare(b))
      .at(-1);
    if (latest) return { month: latest[0], yen: latest[1] };
  }
}
// Shift only cash after the anchor. Keep all original event dates and amounts.
export function forecastCash(
  months: ReturnType<typeof simulateSavings>["months"],
  anchor: ReturnType<typeof latestActual>,
  warning: number,
) {
  if (!anchor) return months;
  let balance = anchor.yen;
  return months.map((m) => {
    if (m.month <= anchor.month) return m;
    const opening = balance;
    let minimum = opening,
      minimumDate = m.month + "-01";
    const rows = m.rows.map((row) => {
      balance += row.direction === "expense" ? -row.yen : row.yen;
      if (!Number.isSafeInteger(balance)) throw Error("予測金額が範囲外です。");
      if (balance < minimum) {
        minimum = balance;
        minimumDate = row.date;
      }
      return { ...row, balance };
    });
    return {
      ...m,
      opening,
      rows,
      minimum,
      minimumDate,
      closing: balance,
      warning: minimum < warning,
    };
  });
}

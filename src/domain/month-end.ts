export interface ActualValue {
  yen: number | null;
  source: string;
  confirmed: boolean;
}

export const actualFields = [
  ["takeHome", "手取り"],
  ["livingCosts", "生活費"],
  ["repayments", "確認済み返済"],
  ["cash", "現預金"],
  ["nisa", "NISA"],
  ["ideco", "iDeCo"],
] as const;

export const debtFields = [
  ["principal", "元本"],
  ["unpaidInterest", "未払利息"],
  ["accruedInterest", "経過利息（任意）"],
] as const;

type ActualKey = (typeof actualFields)[number][0];
type DebtKey = (typeof debtFields)[number][0];
export type MonthEndDebt = { id: string; name: string } & Record<
  DebtKey,
  ActualValue
>;
export type MonthEndValues = Record<ActualKey, ActualValue> & {
  debts: MonthEndDebt[];
};
export interface MonthEndRevision {
  id: string;
  parentId: string | null;
  number: number;
  reason: string;
  finalizedAt: string;
  values: MonthEndValues;
}
export interface MonthEnd {
  memberId: string;
  month: string;
  closingDate: string;
  draft: MonthEndValues | null;
  revisions: MonthEndRevision[];
  activeId: string | null;
}

export function emptyActual(): ActualValue {
  return { yen: null, source: "", confirmed: false };
}

export function emptyMonthEnd(): MonthEndValues {
  return {
    takeHome: emptyActual(),
    livingCosts: emptyActual(),
    repayments: emptyActual(),
    cash: emptyActual(),
    nisa: emptyActual(),
    ideco: emptyActual(),
    debts: [],
  };
}

function requireValid(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(`月末実績: ${detail}`);
}

function record(value: unknown): Record<string, unknown> {
  requireValid(
    !!value && typeof value === "object" && !Array.isArray(value),
    "形式が不正です。",
  );
  return value as Record<string, unknown>;
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function monthEndDate(month: string): string {
  requireValid(
    typeof month === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month),
    "対象年月が不正です。",
  );
  const day = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
  ).getUTCDate();
  return `${month}-${String(day)}`;
}

export function jstDate(instant: string): string {
  return new Date(Date.parse(instant) + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

function validateActual(value: unknown, finalized: boolean): void {
  const { yen, source, confirmed } = record(value);
  requireValid(
    yen === null ||
      (typeof yen === "number" && Number.isSafeInteger(yen) && yen >= 0),
    "金額が不正です。",
  );
  requireValid(
    typeof source === "string" && typeof confirmed === "boolean",
    "出所または確認状態が不正です。",
  );
  requireValid(
    !confirmed || (yen !== null && nonempty(source)),
    "確認済みには金額と出所が必要です。",
  );
  requireValid(
    !finalized || yen === null || nonempty(source),
    "確定する入力値には出所が必要です。",
  );
}

function validateValues(value: unknown, finalized: boolean): void {
  const data = record(value);
  for (const [key] of actualFields) validateActual(data[key], finalized);
  requireValid(Array.isArray(data.debts), "借入の形式が不正です。");
  const debtIds = new Set<string>();
  for (const input of data.debts as unknown[]) {
    const debt = record(input);
    requireValid(
      nonempty(debt.id) &&
        !debtIds.has(debt.id) &&
        typeof debt.name === "string" &&
        (!finalized || nonempty(debt.name)),
      "借入IDまたは名称が不正です。",
    );
    debtIds.add(debt.id);
    for (const [key] of debtFields) validateActual(debt[key], finalized);
  }
}

export function validateMonthEnds(
  input: unknown,
  ownerId: string,
): asserts input is MonthEnd[] {
  requireValid(Array.isArray(input), "履歴の形式が不正です。");
  const months = new Set<string>();
  const ids = new Set<string>();
  for (const item of input as unknown[]) {
    const entry = record(item);
    const { memberId, month, closingDate, draft, revisions, activeId } = entry;
    requireValid(
      memberId === ownerId &&
        typeof month === "string" &&
        !months.has(month) &&
        closingDate === monthEndDate(month),
      "本人・対象年月・JST締日が不正です。",
    );
    months.add(month);
    if (draft !== null) validateValues(draft, false);
    requireValid(
      Array.isArray(revisions) && (draft !== null || revisions.length > 0),
      "空の履歴は登録できません。",
    );
    let parent: string | null = null;
    let previousTime = "";
    for (const [i, inputRevision] of (revisions as unknown[]).entries()) {
      const revision = record(inputRevision);
      const { id, parentId, number, reason, finalizedAt, values } = revision;
      requireValid(
        nonempty(id) && !ids.has(id) && parentId === parent && number === i + 1,
        "確定履歴が単一チェーンではありません。",
      );
      requireValid(
        typeof reason === "string" && (i === 0 || nonempty(reason)),
        "訂正理由が必要です。",
      );
      requireValid(
        typeof finalizedAt === "string" &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(finalizedAt) &&
          Number.isFinite(Date.parse(finalizedAt)) &&
          new Date(finalizedAt).toISOString() === finalizedAt &&
          finalizedAt >= previousTime &&
          jstDate(finalizedAt) >= closingDate,
        "確定日時が不正です。",
      );
      validateValues(values, true);
      ids.add(id);
      parent = id;
      previousTime = finalizedAt;
    }
    requireValid(activeId === parent, "最新確定版だけを有効にしてください。");
  }
}

export interface MonthEndChange {
  memberId: string;
  month: string;
  expectedActiveId: string | null;
  values: MonthEndValues;
  finalization?: { id: string; reason: string; at: string };
}

export function changeMonthEnd(
  history: MonthEnd[],
  ownerId: string,
  change: MonthEndChange,
): MonthEnd[] {
  const previous = history.find(
    (entry) =>
      entry.memberId === change.memberId && entry.month === change.month,
  );
  const activeId = previous?.activeId ?? null;
  requireValid(
    activeId === change.expectedActiveId,
    "有効版が変更されました。再読込してください。",
  );
  const values = structuredClone(change.values);
  const revisions = previous?.revisions.slice() ?? [];
  if (change.finalization) {
    const { id, reason, at } = change.finalization;
    revisions.push({
      id,
      reason,
      finalizedAt: at,
      parentId: activeId,
      number: revisions.length + 1,
      values,
    });
  }
  const next = [
    ...history.filter((entry) => entry !== previous),
    {
      memberId: change.memberId,
      month: change.month,
      closingDate: monthEndDate(change.month),
      draft: change.finalization ? null : values,
      revisions,
      activeId: change.finalization?.id ?? activeId,
    },
  ];
  validateMonthEnds(next, ownerId);
  return next;
}

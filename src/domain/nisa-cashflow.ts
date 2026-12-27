import {
  resolveAdultNisaRule,
  type AdultNisaRule,
} from "../rules/jp/nisa/rules-2024";
import type { CashflowEvent } from "./cashflow";
import {
  legalAgeOnJanuaryFirst,
  nisaMonthlyFactor,
  nisaMonthValue,
  validateInvestmentScenario,
  type ContributionTiming,
  type InvestmentScenario,
  type NisaBucket,
} from "./nisa";
import { assertIsoDate } from "./take-home-plan";

export const nisaBuckets = ["tsumitate", "growth"] as const;
export const nisaBucketLabels = { tsumitate: "つみたて枠", growth: "成長枠" };

type Buckets<T> = Record<NisaBucket, T>;
type NisaRates = {
  annualReturnBasisPoints: number;
  annualFeeBasisPoints: number;
  annualInflationBasisPoints: number;
};

export interface NisaOpeningBucket {
  marketYen: number;
  bookYen: number;
  boughtYen: number;
  waitingYen: number;
}

type Order = {
  id: string;
  bucket: NisaBucket;
  date: string;
  yen: number;
};

export type NisaCashOrder =
  | (Order & {
      kind: "buy";
      cadence: "once" | "monthly";
      timing: ContributionTiming;
      trialDate?: ContributionTiming;
    })
  | (Order & { kind: "sell" });

export interface NisaCashPlan {
  id: string;
  version: string;
  memberId: string;
  birthDate: string;
  resident: boolean;
  name: string;
  cutoff: string;
  targetMonth: string;
  ruleId: string;
  rates: NisaRates;
  opening: Buckets<NisaOpeningBucket>;
  orders: readonly NisaCashOrder[];
}

export interface NisaCashChange {
  version: string;
  orderId: string;
  month: string;
  yen: number;
  scope: "month" | "following";
}

export interface NisaCashEvent extends CashflowEvent {
  kind: "nisa-contribution" | "nisa-withdrawal";
  orderId: string;
  bucket: NisaBucket;
  timing: ContributionTiming;
  simulatedDate: boolean;
  bookYen: number;
  saleLimitYen?: number;
}

export interface NisaMonth {
  month: string;
  marketYen: number;
  realYen: number;
  buckets: Buckets<NisaOpeningBucket & { sellableYen: number | null }>;
  remainingYen: { total: number; growth: number };
  annualRemainingYen: Buckets<number> & { combined: number };
}

function record(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("NISA保存形式を確認してください。");
}

function required(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim())
    throw Error("NISA計画の情報が不足しています。");
}

function money(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw Error("NISAの金額は0円以上の整数を明示してください。");
}

export function nisaMonthEnd(month: string): string {
  const days = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
  ).getUTCDate();
  return month + "-" + String(days).padStart(2, "0");
}

function monthIndex(month: string): number {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw Error("NISAの対象月を確認してください。");
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}

function monthAt(index: number): string {
  return (
    String(Math.floor(index / 12)).padStart(4, "0") +
    "-" +
    String((index % 12) + 1).padStart(2, "0")
  );
}

function ratesFor(plan: NisaCashPlan): InvestmentScenario {
  return {
    ...plan.rates,
    id: plan.id,
    memberId: plan.memberId,
    kind: "standard",
  };
}

export function validateNisaCashPlan(
  value: unknown,
): asserts value is NisaCashPlan {
  record(value);
  for (const key of [
    "id",
    "version",
    "memberId",
    "name",
    "ruleId",
    "birthDate",
    "cutoff",
    "targetMonth",
  ] as const)
    required(value[key]);
  if (typeof value.resident !== "boolean")
    throw Error("NISA計画の保存形式を確認してください。");
  const cutoff = value.cutoff as string;
  assertIsoDate(cutoff, "cutoff");
  assertIsoDate(value.birthDate as string, "birthDate");
  const start = monthIndex(cutoff.slice(0, 7));
  const target = monthIndex(value.targetMonth as string);
  if (
    cutoff !== nisaMonthEnd(cutoff.slice(0, 7)) ||
    target <= start ||
    target - start > 1200
  )
    throw Error("NISAの基準月末と試算終了月を確認してください。");
  record(value.rates);
  for (const key of [
    "annualReturnBasisPoints",
    "annualFeeBasisPoints",
    "annualInflationBasisPoints",
  ] as const)
    if (!Number.isSafeInteger(value.rates[key]))
      throw Error("NISAの利回り・費用・インフレ率を明示してください。");
  validateInvestmentScenario(ratesFor(value as unknown as NisaCashPlan));
  record(value.opening);
  for (const bucket of nisaBuckets) {
    const opening = value.opening[bucket];
    record(opening);
    for (const key of [
      "marketYen",
      "bookYen",
      "boughtYen",
      "waitingYen",
    ] as const)
      money(opening[key]);
  }
  if (!Array.isArray(value.orders))
    throw Error("NISAの売買予定を確認してください。");
  const ids = new Set<string>();
  for (const row of value.orders) {
    record(row);
    required(row.id);
    if (ids.has(row.id)) throw Error("NISAの予定IDが重複しています。");
    ids.add(row.id);
    if (row.bucket !== "tsumitate" && row.bucket !== "growth")
      throw Error("NISAの対象枠を選択してください。");
    money(row.yen);
    required(row.date);
    assertIsoDate(row.date, "NISA date");
    if (row.date.slice(0, 7) > monthAt(target))
      throw Error("NISAの売買予定が試算終了月を超えています。");
    if (row.kind === "buy") {
      if (
        (row.cadence !== "once" && row.cadence !== "monthly") ||
        (row.timing !== "beginning" && row.timing !== "end") ||
        (row.trialDate !== undefined && row.trialDate !== row.timing)
      )
        throw Error(
          "NISA積立の繰返しと月初・月末の運用区分を確認してください。",
        );
      if (
        row.trialDate &&
        row.date !==
          (row.trialDate === "beginning"
            ? row.date.slice(0, 7) + "-01"
            : nisaMonthEnd(row.date.slice(0, 7)))
      )
        throw Error("旧NISAの積立試算日を確認してください。");
    } else if (
      row.kind !== "sell" ||
      row.date !== nisaMonthEnd(row.date.slice(0, 7))
    ) {
      throw Error("NISA取り崩しは月末評価・同日受取で入力してください。");
    }
  }
}

function checkLimits(
  rule: AdultNisaRule,
  year: string,
  holdings: Buckets<NisaOpeningBucket>,
) {
  const t = holdings.tsumitate;
  const g = holdings.growth;
  const growth = g.bookYen + g.waitingYen;
  const total = growth + t.bookYen + t.waitingYen;
  const limits = [
    ["つみたて年間枠", t.boughtYen, rule.annualTsumitateLimitYen],
    ["成長年間枠", g.boughtYen, rule.annualGrowthLimitYen],
    ["年間合計枠", t.boughtYen + g.boughtYen, rule.annualCombinedLimitYen],
    ["非課税保有限度額", total, rule.lifetimeTotalLimitYen],
    ["成長枠の内数", growth, rule.lifetimeGrowthLimitYen],
  ] as const;
  for (const [label, used, limit] of limits) {
    if (!Number.isSafeInteger(used))
      throw Error("NISAの使用枠が試算範囲を超えています。");
    if (used > limit)
      throw Error(
        year +
          "年 " +
          label +
          "を" +
          String(used - limit) +
          "円超過しています。",
      );
  }
}

function eventDate(order: NisaCashOrder, month: string): string | undefined {
  const sourceMonth = order.date.slice(0, 7);
  if (order.kind === "sell" || order.cadence === "once")
    return sourceMonth === month ? order.date : undefined;
  if (sourceMonth > month) return undefined;
  const monthEnd = nisaMonthEnd(month);
  if (order.trialDate === "end") return monthEnd;
  return (
    month +
    "-" +
    (order.date.slice(8) < monthEnd.slice(8)
      ? order.date.slice(8)
      : monthEnd.slice(8))
  );
}

export function nisaDisplayBuckets(
  holdings: Buckets<NisaOpeningBucket>,
  displayed: number,
  available?: Buckets<number | null>,
): NisaMonth["buckets"] {
  const t = holdings.tsumitate;
  const g = holdings.growth;
  const tFloor = Math.floor(t.marketYen);
  const gFloor = Math.floor(g.marketYen);
  const difference = displayed - tFloor - gFloor;
  const tFirst = t.marketYen - tFloor >= g.marketYen - gFloor;
  const tDisplay =
    tFloor + (difference >= 2 || (difference === 1 && tFirst) ? 1 : 0);
  if (difference < 0 || difference > 2)
    throw Error("NISA評価の内訳を確認してください。");
  return {
    tsumitate: {
      ...t,
      marketYen: tDisplay,
      sellableYen: available ? available.tsumitate : tFloor,
    },
    growth: {
      ...g,
      marketYen: displayed - tDisplay,
      sellableYen: available ? available.growth : gFloor,
    },
  };
}

export function sellNisaHolding(holding: NisaOpeningBucket, yen: number) {
  money(yen);
  const before = holding.marketYen;
  const possible = Math.floor(before);
  if (yen === 0) return { holding, book: 0, decrease: 0 };
  if (yen > possible)
    throw Error("売却可能額" + String(possible) + "円を超えています。");
  const full = yen === possible;
  let book = holding.bookYen;
  if (!full) {
    // Use the exact binary value of the unrounded appraisal as denominator.
    // Rounding the integer numerator as a Number can move the floor by one yen.
    const bits = new DataView(new ArrayBuffer(8));
    bits.setFloat64(0, before);
    const raw = bits.getBigUint64(0);
    const exponent = Number(raw >> 52n) - 1023;
    const mantissa = (1n << 52n) | (raw & ((1n << 52n) - 1n));
    const numerator =
      (BigInt(holding.bookYen) * BigInt(yen)) << BigInt(52 - exponent);
    book = Number(numerator / mantissa);
  }
  const remaining = full ? 0 : before - yen;
  return {
    book,
    decrease: before - remaining,
    holding: {
      ...holding,
      marketYen: remaining,
      bookYen: holding.bookYen - book,
      waitingYen: holding.waitingYen + book,
    },
  };
}

export function projectNisaCash(plan: NisaCashPlan, change?: NisaCashChange) {
  validateNisaCashPlan(plan);
  const cutoffMonth = plan.cutoff.slice(0, 7);
  const start = monthIndex(cutoffMonth);
  const end = monthIndex(plan.targetMonth);
  if (change) {
    money(change.yen);
    const order = plan.orders.find(({ id }) => id === change.orderId);
    if (
      change.version !== plan.version ||
      change.month <= cutoffMonth ||
      change.month > plan.targetMonth ||
      !order ||
      !eventDate(order, change.month) ||
      (change.scope === "following" &&
        (order.kind !== "buy" || order.cadence !== "monthly"))
    )
      throw Error("NISA試算の入力版と対象の売買予定を確認してください。");
  }
  const ruleFor = (year: string) => {
    const rule = resolveAdultNisaRule(year + "-01-01");
    if (!rule || rule.metadata.id !== plan.ruleId)
      throw Error(year + "年に対応するNISA制度の版を確認してください。");
    const age = legalAgeOnJanuaryFirst(plan.birthDate, Number(year));
    if (age === null || age < rule.minimumAgeOnJanuaryFirst)
      throw Error(
        year + "年1月1日時点で成人NISAの年齢条件を満たしていません。",
      );
    return rule;
  };
  const factor = nisaMonthlyFactor(
    plan.rates.annualReturnBasisPoints,
    plan.rates.annualFeeBasisPoints,
  );
  const holdings = {
    tsumitate: { ...plan.opening.tsumitate },
    growth: { ...plan.opening.growth },
  };
  let value = holdings.tsumitate.marketYen + holdings.growth.marketYen;
  let year = cutoffMonth.slice(0, 4);
  let rule = ruleFor(monthAt(start + 1).slice(0, 4));
  checkLimits(rule, year, holdings);
  const points: NisaMonth[] = [];
  const events: NisaCashEvent[] = [];
  function point(
    month: string,
    elapsed: number,
    available: Buckets<number | null>,
  ) {
    const marketYen = Math.round(value);
    money(marketYen);
    const inflation = Math.pow(
      1 + plan.rates.annualInflationBasisPoints / 10_000,
      elapsed / 12,
    );
    const realYen = Math.round(marketYen / inflation);
    money(realYen);
    if (!Number.isFinite(inflation) || inflation <= 0)
      throw Error("NISAの実質評価額が試算範囲を超えています。");
    const buckets = nisaDisplayBuckets(holdings, marketYen, available);
    const growth = holdings.growth.bookYen + holdings.growth.waitingYen;
    const total =
      growth + holdings.tsumitate.bookYen + holdings.tsumitate.waitingYen;
    points.push({
      month,
      marketYen,
      realYen,
      buckets,
      remainingYen: {
        total: rule.lifetimeTotalLimitYen - total,
        growth: rule.lifetimeGrowthLimitYen - growth,
      },
      annualRemainingYen: {
        tsumitate: rule.annualTsumitateLimitYen - holdings.tsumitate.boughtYen,
        growth: rule.annualGrowthLimitYen - holdings.growth.boughtYen,
        combined:
          rule.annualCombinedLimitYen -
          holdings.tsumitate.boughtYen -
          holdings.growth.boughtYen,
      },
    });
  }
  point(cutoffMonth, 0, { tsumitate: null, growth: null });

  const ordered = [...plan.orders].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (let cursor = start + 1; cursor <= end; cursor++) {
    const month = monthAt(cursor);
    const thisYear = month.slice(0, 4);
    if (thisYear !== year) {
      rule = ruleFor(thisYear);
      year = thisYear;
      for (const bucket of nisaBuckets) {
        holdings[bucket].waitingYen = 0;
        holdings[bucket].boughtYen = 0;
      }
    }
    const orders = ordered.flatMap((order) => {
      const date = eventDate(order, month);
      if (!date || date <= plan.cutoff) return [];
      const yen =
        change?.orderId === order.id &&
        (month === change.month ||
          (change.scope === "following" && month > change.month))
          ? change.yen
          : order.yen;
      return [{ order, date, yen }];
    });
    function push(
      item: (typeof orders)[number],
      bookYen: number,
      saleLimitYen?: number,
    ) {
      const { order, date, yen } = item;
      if (!yen) return;
      events.push({
        kind: order.kind === "buy" ? "nisa-contribution" : "nisa-withdrawal",
        id: JSON.stringify([plan.memberId, plan.id, order.id, month]),
        orderId: order.id,
        memberId: plan.memberId,
        sourceId: plan.id,
        sourceVersion: plan.version,
        bucket: order.bucket,
        date,
        yen,
        bookYen,
        timing: order.kind === "buy" ? order.timing : "end",
        simulatedDate: order.kind === "buy" && !!order.trialDate,
        ...(saleLimitYen === undefined ? {} : { saleLimitYen }),
      });
    }
    function buys(timing: ContributionTiming) {
      const sums = { tsumitate: 0, growth: 0 };
      for (const item of orders) {
        const { order, yen } = item;
        if (order.kind !== "buy" || order.timing !== timing) continue;
        const h = holdings[order.bucket];
        sums[order.bucket] += yen;
        h.bookYen += yen;
        h.boughtYen += yen;
        checkLimits(rule, year, holdings);
        push(item, yen);
      }
      return sums;
    }
    const first = buys("beginning");
    for (const bucket of nisaBuckets)
      holdings[bucket].marketYen = nisaMonthValue(
        holdings[bucket].marketYen,
        first[bucket],
        factor,
        0,
      );
    value = nisaMonthValue(value, first.tsumitate + first.growth, factor, 0);
    for (const item of orders) {
      const { order, yen } = item;
      if (order.kind !== "sell" || yen === 0) continue;
      try {
        const before = holdings[order.bucket];
        const sold = sellNisaHolding(before, yen);
        holdings[order.bucket] = sold.holding;
        value = Math.max(0, value - sold.decrease);
        push(item, sold.book, Math.floor(before.marketYen));
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        throw Error(
          month + " " + nisaBucketLabels[order.bucket] + "の" + error.message,
          { cause: error },
        );
      }
    }
    // These are the balances a further sale could use in this month.
    const available = {
      tsumitate: Math.floor(holdings.tsumitate.marketYen),
      growth: Math.floor(holdings.growth.marketYen),
    };
    const last = buys("end");
    for (const bucket of nisaBuckets)
      holdings[bucket].marketYen += last[bucket];
    value += last.tsumitate + last.growth;
    point(month, cursor - start, available);
  }
  return { points, events };
}

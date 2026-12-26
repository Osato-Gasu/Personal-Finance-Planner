import type { InvestmentScenario, NisaPlan } from "./nisa";
import type { NisaCashOrder, NisaCashPlan } from "./nisa-cashflow";
import { nisaBuckets, nisaMonthEnd } from "./nisa-cashflow";

/**
 * The only 4 inputs the NISA screen exposes (TASK-210 ruling 2). Everything
 * else the formal statutory engine needs (per-bucket opening, individual
 * orders, fee/inflation rates) is derived from these when building a plan,
 * and is never shown or edited directly.
 */
export interface SimpleNisaInput {
  monthlyContributionYen: number;
  openingValueYen: number;
  assumedAnnualReturnBasisPoints: number;
  periodYears: number;
}

export const defaultSimpleNisaInput: SimpleNisaInput = {
  monthlyContributionYen: 0,
  openingValueYen: 0,
  assumedAnnualReturnBasisPoints: 0,
  periodYears: 1,
};

function monthIndexOf(month: string): number {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

function monthAtIndex(index: number): string {
  return (
    String(Math.floor(index / 12)).padStart(4, "0") +
    "-" +
    String((index % 12) + 1).padStart(2, "0")
  );
}

/** Build the single monthly tsumitate-bucket order the simple model needs. */
function buildOrder(cutoffMonth: string, yen: number): NisaCashOrder[] {
  if (yen <= 0) return [];
  return [
    {
      id: "simple-monthly-tsumitate",
      kind: "buy",
      bucket: "tsumitate",
      cadence: "monthly",
      timing: "end",
      date: nisaMonthEnd(cutoffMonth),
      yen,
    },
  ];
}

export function buildNisaCashPlanFromSimpleInput(
  input: SimpleNisaInput,
  base: {
    id: string;
    version: string;
    memberId: string;
    birthDate: string;
    resident: boolean;
    cutoff: string;
    ruleId: string;
    name?: string | undefined;
  },
): NisaCashPlan {
  const cutoffMonth = base.cutoff.slice(0, 7);
  const targetMonth = monthAtIndex(
    monthIndexOf(cutoffMonth) + Math.max(1, input.periodYears) * 12,
  );
  return {
    id: base.id,
    version: base.version,
    memberId: base.memberId,
    birthDate: base.birthDate,
    resident: base.resident,
    name: base.name ?? "NISA計画",
    cutoff: base.cutoff,
    targetMonth,
    ruleId: base.ruleId,
    rates: {
      annualReturnBasisPoints: input.assumedAnnualReturnBasisPoints,
      annualFeeBasisPoints: 0,
      annualInflationBasisPoints: 0,
    },
    opening: {
      tsumitate: {
        marketYen: input.openingValueYen,
        bookYen: input.openingValueYen,
        boughtYen: 0,
        waitingYen: 0,
      },
      growth: { marketYen: 0, bookYen: 0, boughtYen: 0, waitingYen: 0 },
    },
    orders: buildOrder(cutoffMonth, input.monthlyContributionYen),
  };
}

/**
 * TASK-210 判断A: map each of the 4 fields independently from an old
 * NisaCashPlan. A field that cannot be read back without guessing (multiple
 * orders, mixed buckets, a part-used opening balance, a non-whole-year
 * period, a non-zero fee/inflation rate) falls back to the new-plan default
 * for that field alone; the others still carry over when they are unique.
 */
export function simpleInputFromNisaCashPlan(
  plan: NisaCashPlan,
): SimpleNisaInput {
  const result = { ...defaultSimpleNisaInput };

  const buys = plan.orders.filter((order) => order.kind === "buy");
  const sells = plan.orders.filter((order) => order.kind === "sell");
  if (sells.length === 0 && buys.length <= 1) {
    const only = buys[0];
    result.monthlyContributionYen =
      only && only.cadence === "monthly" ? only.yen : 0;
    if (only && only.cadence !== "monthly") result.monthlyContributionYen = 0;
  }

  const growth = plan.opening.growth;
  const tsumitate = plan.opening.tsumitate;
  const growthEmpty =
    growth.marketYen === 0 &&
    growth.bookYen === 0 &&
    growth.boughtYen === 0 &&
    growth.waitingYen === 0;
  const tsumitateUnused =
    tsumitate.boughtYen === 0 && tsumitate.waitingYen === 0;
  if (growthEmpty && tsumitateUnused)
    result.openingValueYen = tsumitate.marketYen;

  if (
    plan.rates.annualFeeBasisPoints === 0 &&
    plan.rates.annualInflationBasisPoints === 0
  )
    result.assumedAnnualReturnBasisPoints = plan.rates.annualReturnBasisPoints;

  const start = monthIndexOf(plan.cutoff.slice(0, 7));
  const target = monthIndexOf(plan.targetMonth);
  const months = target - start;
  if (months > 0 && months % 12 === 0) result.periodYears = months / 12;

  return result;
}

/** TASK-210 判断A for the pre-cashflow legacy NisaPlan model. */
export function simpleInputFromLegacyNisaPlan(
  legacy: NisaPlan,
  scenario: InvestmentScenario | undefined,
): SimpleNisaInput {
  const result = { ...defaultSimpleNisaInput };

  if (legacy.additionalPurchases.length === 0) {
    const monthly = nisaBuckets.map(
      (bucket) =>
        (bucket === "tsumitate"
          ? legacy.monthlyTsumitateYen
          : legacy.monthlyGrowthYen) ?? 0,
    );
    if (monthly.filter((yen) => yen > 0).length <= 1)
      result.monthlyContributionYen = Math.max(0, ...monthly);
  }

  if (
    (legacy.usedLimitYen ?? 0) === 0 &&
    (legacy.usedGrowthLimitYen ?? 0) === 0 &&
    legacy.currentBalanceYen !== null
  )
    result.openingValueYen = legacy.currentBalanceYen;

  if (
    scenario &&
    (scenario.annualFeeBasisPoints ?? 0) === 0 &&
    (scenario.annualInflationBasisPoints ?? 0) === 0 &&
    scenario.annualReturnBasisPoints !== null
  )
    result.assumedAnnualReturnBasisPoints = scenario.annualReturnBasisPoints;

  const start = monthIndexOf(legacy.startMonth);
  const target = monthIndexOf(legacy.targetMonth);
  const months = target - start;
  if (months > 0 && months % 12 === 0) result.periodYears = months / 12;

  return result;
}

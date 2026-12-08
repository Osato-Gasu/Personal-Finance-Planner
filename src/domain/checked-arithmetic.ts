import type { CycleUnit, ExpenseItem } from "./state";

export const AVERAGE_YEAR_DAYS = 365.2425;

export class CalculationRangeError extends Error {
  constructor(field: string) {
    super(`${field} exceeds the supported monetary range`);
    this.name = "CalculationRangeError";
  }
}

export function checkedNonNegativeAmount(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new CalculationRangeError(field);
  }
  return value;
}

export function checkedAmountSum(
  left: number,
  right: number,
  field: string,
): number {
  checkedNonNegativeAmount(left, field);
  checkedNonNegativeAmount(right, field);
  if (right > Number.MAX_SAFE_INTEGER - left) {
    throw new CalculationRangeError(field);
  }
  return checkedNonNegativeAmount(left + right, field);
}

export function checkedIntegerSum(
  left: number,
  right: number,
  field: string,
): number {
  const result = left + right;
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new CalculationRangeError(field);
  }
  return result;
}

export function checkedIntegerDifference(
  left: number,
  right: number,
  field: string,
): number {
  const result = left - right;
  if (!Number.isSafeInteger(result)) throw new CalculationRangeError(field);
  return result;
}

export function checkedRound(value: number, field: string): number {
  const rounded = Math.round(value);
  if (!Number.isSafeInteger(rounded) || rounded < 0) {
    throw new CalculationRangeError(field);
  }
  return rounded;
}

const SHARE_BASIS_POINTS_DENOMINATOR = 10_000n;
const SHARE_HALF_REMAINDER = 5_000n;
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_SAFE_EXACT_TEN_THOUSANDTHS =
  MAX_SAFE_INTEGER_BIGINT * SHARE_BASIS_POINTS_DENOMINATOR;

export interface ShareAccumulator {
  readonly exactTenThousandths: bigint;
  readonly fractionalYen: number;
}

export function createShareAccumulator(): ShareAccumulator {
  return { exactTenThousandths: 0n, fractionalYen: 0 };
}

export function checkedBasisPoints(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new CalculationRangeError(field);
  }
  return value;
}

export function checkedShare(
  total: number,
  basisPoints: number,
  field: string,
): number {
  checkedNonNegativeAmount(total, field);
  checkedBasisPoints(basisPoints, field);
  return checkedNonNegativeAmount(total * (basisPoints / 10_000), field);
}

export function checkedShareAccumulatorAdd(
  accumulator: Readonly<ShareAccumulator>,
  total: number,
  basisPoints: number,
  field: string,
): ShareAccumulator {
  checkedNonNegativeAmount(total, field);
  checkedBasisPoints(basisPoints, field);

  if (Number.isSafeInteger(total)) {
    const exactTenThousandths =
      accumulator.exactTenThousandths + BigInt(total) * BigInt(basisPoints);
    if (
      exactTenThousandths < 0n ||
      exactTenThousandths > MAX_SAFE_EXACT_TEN_THOUSANDTHS
    ) {
      throw new CalculationRangeError(field);
    }
    if (accumulator.fractionalYen > 0) {
      const exactWhole = Number(
        exactTenThousandths / SHARE_BASIS_POINTS_DENOMINATOR,
      );
      checkedAmountSum(exactWhole, accumulator.fractionalYen, field);
    }
    return {
      exactTenThousandths,
      fractionalYen: accumulator.fractionalYen,
    };
  }

  const share = checkedShare(total, basisPoints, field);
  const fractionalYen = checkedAmountSum(
    accumulator.fractionalYen,
    share,
    field,
  );
  if (accumulator.exactTenThousandths > 0n) {
    const exactWhole = Number(
      accumulator.exactTenThousandths / SHARE_BASIS_POINTS_DENOMINATOR,
    );
    checkedAmountSum(exactWhole, fractionalYen, field);
  }
  return {
    exactTenThousandths: accumulator.exactTenThousandths,
    fractionalYen,
  };
}

export function checkedRoundShare(
  accumulator: Readonly<ShareAccumulator>,
  field: string,
): number {
  if (
    accumulator.exactTenThousandths < 0n ||
    accumulator.exactTenThousandths > MAX_SAFE_EXACT_TEN_THOUSANDTHS
  ) {
    throw new CalculationRangeError(field);
  }
  checkedNonNegativeAmount(accumulator.fractionalYen, field);

  const exactWhole =
    accumulator.exactTenThousandths / SHARE_BASIS_POINTS_DENOMINATOR;
  const exactRemainder =
    accumulator.exactTenThousandths % SHARE_BASIS_POINTS_DENOMINATOR;

  if (accumulator.fractionalYen === 0) {
    const rounded =
      exactRemainder >= SHARE_HALF_REMAINDER ? exactWhole + 1n : exactWhole;
    if (rounded < 0n || rounded > MAX_SAFE_INTEGER_BIGINT) {
      throw new CalculationRangeError(field);
    }
    return Number(rounded);
  }

  const fractionalWhole = Math.floor(accumulator.fractionalYen);
  const fractionalPart = accumulator.fractionalYen - fractionalWhole;
  const combinedFraction = Number(exactRemainder) / 10_000 + fractionalPart;
  const carry = BigInt(Math.round(combinedFraction));
  const rounded = exactWhole + BigInt(fractionalWhole) + carry;
  if (rounded < 0n || rounded > MAX_SAFE_INTEGER_BIGINT) {
    throw new CalculationRangeError(field);
  }
  return Number(rounded);
}

export function monthlyExpenseYen(item: Readonly<ExpenseItem>): number {
  if (
    !Number.isSafeInteger(item.amountYen) ||
    item.amountYen < 0 ||
    !Number.isSafeInteger(item.cycleValue) ||
    item.cycleValue < 1 ||
    !Number.isSafeInteger(item.occurrencesPerCycle) ||
    item.occurrencesPerCycle < 1 ||
    !["day", "week", "month", "year"].includes(item.cycleUnit)
  ) {
    throw new CalculationRangeError("monthly expense input");
  }
  const monthlyPeriods: Record<CycleUnit, number> = {
    day: AVERAGE_YEAR_DAYS / 12 / item.cycleValue,
    week: AVERAGE_YEAR_DAYS / 84 / item.cycleValue,
    month: 1 / item.cycleValue,
    year: 1 / 12 / item.cycleValue,
  };
  const multiplier = item.occurrencesPerCycle * monthlyPeriods[item.cycleUnit];
  if (
    !Number.isFinite(multiplier) ||
    (item.amountYen !== 0 &&
      multiplier > Number.MAX_SAFE_INTEGER / item.amountYen)
  ) {
    throw new CalculationRangeError("monthly expense");
  }
  return checkedNonNegativeAmount(
    item.amountYen * multiplier,
    "monthly expense",
  );
}

export function monthlyExpenseYenOrNull(
  item: Readonly<ExpenseItem>,
): number | null {
  try {
    return monthlyExpenseYen(item);
  } catch (error) {
    if (error instanceof CalculationRangeError) return null;
    throw error;
  }
}

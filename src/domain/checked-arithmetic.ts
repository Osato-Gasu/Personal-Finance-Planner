import type { ExpenseItem } from "./state";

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
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const AVERAGE_YEAR_DAYS_NUM = 48_699n; // 365.2425 / 12 = 48699 / 1600
const DAY_MONTHLY_DEN = 1_600n;
const WEEK_MONTHLY_DEN = 11_200n;

export interface RationalAmount {
  readonly num: bigint;
  readonly den: bigint;
}

function gcdBigInt(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a === 0n ? 1n : a;
}

export function createRationalAmount(
  num: bigint,
  den: bigint,
  field: string,
): RationalAmount {
  if (den <= 0n || num < 0n || num > MAX_SAFE_INTEGER_BIGINT * den) {
    throw new CalculationRangeError(field);
  }
  if (num === 0n) return { num: 0n, den: 1n };
  const divisor = gcdBigInt(num, den);
  return { num: num / divisor, den: den / divisor };
}

export const ZERO_RATIONAL: RationalAmount = { num: 0n, den: 1n };

export function rationalFromSafeInteger(
  value: number,
  field: string,
): RationalAmount {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CalculationRangeError(field);
  }
  return { num: BigInt(value), den: 1n };
}

export function checkedBasisPoints(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new CalculationRangeError(field);
  }
  return value;
}

export function checkedRationalSum(
  left: Readonly<RationalAmount>,
  right: Readonly<RationalAmount>,
  field: string,
): RationalAmount {
  if (left.num === 0n) {
    return createRationalAmount(right.num, right.den, field);
  }
  if (right.num === 0n) {
    return createRationalAmount(left.num, left.den, field);
  }
  const common = gcdBigInt(left.den, right.den);
  const leftScale = right.den / common;
  const rightScale = left.den / common;
  return createRationalAmount(
    left.num * leftScale + right.num * rightScale,
    left.den * leftScale,
    field,
  );
}

export function checkedRationalShare(
  total: Readonly<RationalAmount>,
  basisPoints: number,
  field: string,
): RationalAmount {
  checkedBasisPoints(basisPoints, field);
  if (total.num === 0n || basisPoints === 0) return ZERO_RATIONAL;
  return createRationalAmount(
    total.num * BigInt(basisPoints),
    total.den * SHARE_BASIS_POINTS_DENOMINATOR,
    field,
  );
}

export function checkedRoundRational(
  value: Readonly<RationalAmount>,
  field: string,
): number {
  if (
    value.den <= 0n ||
    value.num < 0n ||
    value.num > MAX_SAFE_INTEGER_BIGINT * value.den
  ) {
    throw new CalculationRangeError(field);
  }
  const quotient = value.num / value.den;
  const remainder = value.num % value.den;
  const rounded = remainder * 2n >= value.den ? quotient + 1n : quotient;
  if (rounded < 0n || rounded > MAX_SAFE_INTEGER_BIGINT) {
    throw new CalculationRangeError(field);
  }
  return Number(rounded);
}

const SHARE_PERCENT_SCALE = 1_000_000_000_000_000n;

export function rationalSharePercent(
  part: Readonly<RationalAmount>,
  whole: Readonly<RationalAmount>,
): number {
  if (whole.num === 0n || part.num === 0n) return 0;
  const numerator = part.num * whole.den * 100n;
  const denominator = part.den * whole.num;
  const scaled =
    (numerator * SHARE_PERCENT_SCALE + denominator / 2n) / denominator;
  return Number(scaled) / Number(SHARE_PERCENT_SCALE);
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

export function monthlyExpenseRational(
  item: Readonly<ExpenseItem>,
): RationalAmount {
  if (
    item.amountYen === null ||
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
  const base = BigInt(item.amountYen) * BigInt(item.occurrencesPerCycle);
  const cycle = BigInt(item.cycleValue);
  switch (item.cycleUnit) {
    case "day":
      return createRationalAmount(
        base * AVERAGE_YEAR_DAYS_NUM,
        DAY_MONTHLY_DEN * cycle,
        "monthly expense",
      );
    case "week":
      return createRationalAmount(
        base * AVERAGE_YEAR_DAYS_NUM,
        WEEK_MONTHLY_DEN * cycle,
        "monthly expense",
      );
    case "month":
      return createRationalAmount(base, cycle, "monthly expense");
    case "year":
      return createRationalAmount(base, 12n * cycle, "monthly expense");
  }
}

export function monthlyExpenseYen(item: Readonly<ExpenseItem>): number {
  const rational = monthlyExpenseRational(item);
  const approx = Number(rational.num) / Number(rational.den);
  if (!Number.isFinite(approx) || approx < 0) {
    throw new CalculationRangeError("monthly expense");
  }
  return approx > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : approx;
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

export function monthlyExpenseRationalOrNull(
  item: Readonly<ExpenseItem>,
): RationalAmount | null {
  try {
    return monthlyExpenseRational(item);
  } catch (error) {
    if (error instanceof CalculationRangeError) return null;
    throw error;
  }
}

export function compareMonthlyExpense(
  left: Readonly<ExpenseItem>,
  right: Readonly<ExpenseItem>,
): number {
  const leftMonthly = monthlyExpenseRationalOrNull(left);
  const rightMonthly = monthlyExpenseRationalOrNull(right);
  if (leftMonthly === null) return rightMonthly === null ? 0 : 1;
  if (rightMonthly === null) return -1;
  const lhs = leftMonthly.num * rightMonthly.den;
  const rhs = rightMonthly.num * leftMonthly.den;
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function monthlyExpenseRoundedYenOrNull(
  item: Readonly<ExpenseItem>,
): number | null {
  try {
    return checkedRoundRational(
      monthlyExpenseRational(item),
      "monthly expense",
    );
  } catch (error) {
    if (error instanceof CalculationRangeError) return null;
    throw error;
  }
}

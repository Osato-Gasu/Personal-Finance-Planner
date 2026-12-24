/**
 * The throw-away NISA scenario: a monthly approximation that knows nothing
 * about plans, members, annual limits, tax or fees, and is never stored.
 */
export interface NisaScenarioInput {
  readonly openingYen: number;
  readonly monthlyYen: number;
  /** Assumed yearly return in tenths of a percent: 5% is 50. */
  readonly annualRateTenths: number;
  readonly years: number;
}

export interface NisaScenarioPoint {
  readonly month: number;
  /** Not rounded. Only the displayed end amount is. */
  readonly valueYen: number;
  readonly principalYen: number;
}

export interface NisaScenarioResult {
  readonly principalYen: number;
  readonly gainYen: number;
  readonly valueYen: number;
  /** From month 0 to the last month. The last point is `valueYen`. */
  readonly points: readonly NisaScenarioPoint[];
}

export const nisaScenarioExample: NisaScenarioInput = {
  openingYen: 0,
  monthlyYen: 30_000,
  annualRateTenths: 50,
  years: 20,
};

export const nisaScenarioLimits = {
  years: { min: 1, max: 50 },
  annualRateTenths: { min: -300, max: 300 },
} as const;

function within(value: number, { min, max }: { min: number; max: number }) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

const scale = 10n ** 50n;

/**
 * The twelfth root of one year's growth in units of 1/scale, rounded down.
 * Only 600 rates are possible, and Newton's steps from above settle quickly.
 */
function monthlyGrowth(perMille: bigint) {
  const target = (perMille * scale ** 12n) / 1000n;
  let root = 2n * scale;
  for (;;) {
    const next = (11n * root + target / root ** 11n) / 12n;
    if (next >= root) return root;
    root = next;
  }
}

/**
 * The end amount, rounded half up to whole yen just once. Doubles would land
 * on the wrong side of half a yen (1,000,500 yen at -0.1%), and on either
 * side of the largest exact amount.
 *
 * The opening amount grows by whole years, which is an exact fraction, so an
 * exact half can only come from there. The contributions add a multiple of
 * an irrational number; its 50 decimals cannot change the rounding.
 */
function endYen({
  openingYen,
  monthlyYen,
  annualRateTenths,
  years,
}: NisaScenarioInput): bigint {
  const opening = BigInt(openingYen);
  const monthly = BigInt(monthlyYen);
  if (annualRateTenths === 0) return opening + monthly * BigInt(years * 12);
  const perMille = BigInt(1000 + annualRateTenths);
  const grown = perMille ** BigInt(years);
  const unit = 1000n ** BigInt(years);
  // opening * q + monthly * (q - 1) / (g - 1), q for all years, g monthly.
  const step = monthlyGrowth(perMille) - scale;
  let numerator = opening * grown * step + monthly * (grown - unit) * scale;
  let denominator = unit * step;
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  return (2n * numerator + denominator) / (2n * denominator);
}

/** Returns null when an input or the result is outside the supported range. */
export function projectNisaScenario(
  input: NisaScenarioInput,
): NisaScenarioResult | null {
  const { openingYen, monthlyYen, annualRateTenths, years } = input;
  const yen = { min: 0, max: Number.MAX_SAFE_INTEGER };
  if (
    !within(openingYen, yen) ||
    !within(monthlyYen, yen) ||
    !within(annualRateTenths, nisaScenarioLimits.annualRateTenths) ||
    !within(years, nisaScenarioLimits.years)
  )
    return null;
  const months = years * 12;
  const principalYen = openingYen + monthlyYen * months;
  if (!Number.isSafeInteger(principalYen)) return null;

  const exactYen = endYen(input);
  if (exactYen > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const valueYen = Number(exactYen);

  // The months in between are only drawn, so doubles are enough for them.
  const growth = (1 + annualRateTenths / 1000) ** (1 / 12);
  const points: NisaScenarioPoint[] = [
    { month: 0, valueYen: openingYen, principalYen: openingYen },
  ];
  let value = openingYen;
  for (let month = 1; month < months; month += 1) {
    value = value * growth + monthlyYen;
    points.push({
      month,
      valueYen: value,
      principalYen: openingYen + monthlyYen * month,
    });
  }
  points.push({ month: months, valueYen, principalYen });
  return { principalYen, gainYen: valueYen - principalYen, valueYen, points };
}

/** Half- or full-width digits, with optional thousands separators. */
export function parseNisaScenarioInteger(text: string): number | null {
  const plain = text.normalize("NFKC").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(plain)) return null;
  const value = Number(plain.replaceAll(",", ""));
  return Number.isSafeInteger(value) ? value : null;
}

/** A percentage with at most one decimal, as tenths of a percent. */
export function parseNisaScenarioRate(text: string): number | null {
  const match = /^([+-]?)(\d{1,3})(?:\.(\d))?$/.exec(
    text.normalize("NFKC").replace("−", "-").trim(),
  );
  if (!match) return null;
  const tenths = Number(match[2]) * 10 + Number(match[3] ?? 0);
  // Adding 0 turns -0 into 0.
  return (match[1] === "-" ? -tenths : tenths) + 0;
}

import { describe, expect, it } from "vitest";
import {
  nisaScenarioExample,
  parseNisaScenarioInteger,
  parseNisaScenarioRate,
  projectNisaScenario,
  type NisaScenarioInput,
} from "../src/domain/nisa-scenario";

/*
 * Expected amounts were worked out outside the product, with the annuity sum
 * opening * (1+r)^y + monthly * ((1+r)^y - 1) / ((1+r)^(1/12) - 1)
 * in 50-digit decimal arithmetic (Python's decimal module).
 */
const project = (change: Partial<NisaScenarioInput> = {}) =>
  projectNisaScenario({ ...nisaScenarioExample, ...change });

describe("TASK-193 NISA scenario", () => {
  it.each([
    [{}, 7_200_000, 4_974_135, 12_174_135],
    [
      { openingYen: 0, monthlyYen: 30000, annualRateTenths: 0, years: 20 },
      7200000,
      0,
      7200000,
    ],
    [
      { openingYen: 0, monthlyYen: 30000, annualRateTenths: -50, years: 20 },
      7200000,
      -2687929,
      4512071,
    ],
    [
      {
        openingYen: 1000000,
        monthlyYen: 30000,
        annualRateTenths: 50,
        years: 20,
      },
      8200000,
      6627432,
      14827432,
    ],
    [
      { openingYen: 1000000, monthlyYen: 0, annualRateTenths: 70, years: 10 },
      1000000,
      967151,
      1967151,
    ],
    [
      { openingYen: 0, monthlyYen: 100000, annualRateTenths: 50, years: 20 },
      24000000,
      16580449,
      40580449,
    ],
    [
      { openingYen: 0, monthlyYen: 30000, annualRateTenths: 50, years: 1 },
      360000,
      8177,
      368177,
    ],
    [
      { openingYen: 0, monthlyYen: 30000, annualRateTenths: 300, years: 50 },
      18000000,
      675766572257,
      675784572257,
    ],
    [
      {
        openingYen: 500000,
        monthlyYen: 33333,
        annualRateTenths: -300,
        years: 50,
      },
      20499800,
      -19361593,
      1138207,
    ],
    [
      { openingYen: 0, monthlyYen: 30000, annualRateTenths: 1, years: 20 },
      7200000,
      72143,
      7272143,
    ],
    [
      { openingYen: 0, monthlyYen: 0, annualRateTenths: 50, years: 20 },
      0,
      0,
      0,
    ],
  ] as const)("%o", (change, principalYen, gainYen, valueYen) => {
    expect(project(change)).toMatchObject({ principalYen, gainYen, valueYen });
  });

  // Exact halves of a yen, amounts where doubles are some yen off, and the
  // last amounts below the largest exact one. Worked out with exact fractions
  // and 90-digit decimals.
  it.each([
    [1_000_500, 0, -1, 1, 999_500],
    [2_321_955_229_495, 0, 140, 49, 1_426_236_534_576_922],
    [444_519_509_447_804, 978_886_602_862, 53, 43, 5_959_718_626_238_520],
    [1_603_110_961_463_693, 1_136_146_849_586, -72, 14, 681_893_557_698_569],
    [105_831_912_186_303, 0, 172, 28, 9_007_199_254_740_927],
    [3_490_585_600_977_424, 0, 90, 11, 9_007_199_254_740_991],
    [0, 693_508_423_377, 150, 36, 9_007_199_254_740_854],
    [0, 79_684_650_560_620, 41, 8, 9_007_199_254_740_964],
  ])(
    "rounds %d yen + %d monthly at %d/1000 for %d years to %d",
    (openingYen, monthlyYen, annualRateTenths, years, valueYen) => {
      const result = project({
        openingYen,
        monthlyYen,
        annualRateTenths,
        years,
      });
      const principalYen = openingYen + monthlyYen * years * 12;
      expect(result).toMatchObject({
        valueYen,
        principalYen,
        gainYen: valueYen - principalYen,
      });
      expect(result?.points).toHaveLength(years * 12 + 1);
      expect(result?.points.at(-1)).toEqual({
        month: years * 12,
        valueYen,
        principalYen,
      });
    },
  );

  // A yen more and the exact result no longer fits.
  it.each([
    [1_602_126_914_846_520, 0, 122, 15],
    [80_298_077_779_254, 0, 99, 50],
    [0, 21_682_872_178_360, 238, 10],
    [0, 5_500_671_831_829, 168, 20],
  ])(
    "rejects %d yen + %d monthly at %d/1000 for %d years",
    (openingYen, monthlyYen, annualRateTenths, years) => {
      expect(
        project({ openingYen, monthlyYen, annualRateTenths, years }),
      ).toBeNull();
    },
  );

  it("starts at the opening amount and ends at the displayed result", () => {
    const result = project({ openingYen: 1_000_000, years: 3 });
    expect(result?.points).toHaveLength(37);
    expect(result?.points[0]).toEqual({
      month: 0,
      valueYen: 1_000_000,
      principalYen: 1_000_000,
    });
    expect(result?.points.at(-1)).toEqual({
      month: 36,
      valueYen: result?.valueYen,
      principalYen: 2_080_000,
    });
  });

  it("keeps both lines equal at 0%", () => {
    const points = project({ annualRateTenths: 0, openingYen: 7 })?.points;
    expect(points).toHaveLength(241);
    expect(points?.every((p) => p.valueYen === p.principalYen)).toBe(true);
  });

  it.each([
    { openingYen: -1 },
    { openingYen: 0.5 },
    { monthlyYen: -1 },
    { monthlyYen: Number.NaN },
    { annualRateTenths: 301 },
    { annualRateTenths: -301 },
    { annualRateTenths: 0.5 },
    { years: 0 },
    { years: 51 },
    { years: 1.5 },
    // The principal, then only the value, leaves the exact range of yen.
    { monthlyYen: Number.MAX_SAFE_INTEGER, annualRateTenths: 0 },
    { openingYen: 9_000_000_000_000_000, monthlyYen: 0, years: 1 },
  ])("rejects %o", (change) => {
    expect(project(change)).toBeNull();
  });

  it("accepts the largest exact amount", () => {
    expect(
      project({
        openingYen: Number.MAX_SAFE_INTEGER,
        monthlyYen: 0,
        annualRateTenths: 0,
      })?.valueYen,
    ).toBe(9_007_199_254_740_991);
  });

  it.each([
    ["0", 0],
    ["30000", 30_000],
    ["30,000", 30_000],
    [" ３００００ ", 30_000],
    ["", null],
    ["-1", null],
    ["1.5", null],
    ["1e3", null],
    ["3,00", null],
    ["9007199254740992", null],
    ["9".repeat(400), null],
  ])("reads the integer %o", (text, expected) => {
    expect(parseNisaScenarioInteger(text)).toBe(expected);
  });

  it.each([
    ["5", 50],
    ["0.1", 1],
    ["-3.5", -35],
    ["－３", -30],
    ["−3", -30],
    ["-0", 0],
    ["", null],
    ["5.", null],
    ["5.55", null],
    ["1e1", null],
  ])("reads the rate %o", (text, expected) => {
    expect(parseNisaScenarioRate(text)).toBe(expected);
  });
});

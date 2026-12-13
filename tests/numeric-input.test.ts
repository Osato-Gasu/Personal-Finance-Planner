import { describe, expect, it } from "vitest";
import {
  exactStorageInteger,
  formatBasisPoints,
  formatStepValue,
  numericFields,
  readNumericStep,
} from "../src/app/numeric-input";
import { formatHourlyStep } from "../src/app/numeric-step-view";

describe("TASK-115 repayment rate", () => {
  it.each([
    [0, "0"],
    [1, "0.01"],
    [10, "0.1"],
    [100, "1"],
    [245, "2.45"],
    [8_000_000_000_000_013, "80000000000000.13"],
    [Number.MAX_SAFE_INTEGER, "90071992547409.91"],
  ])("round-trips %i hundredths", (stored, text) => {
    expect(formatStepValue(stored, 100)).toBe(text);
    expect(exactStorageInteger(text, 100)).toBe(stored);
  });
});

describe("TASK-114 commuting tenths", () => {
  it.each([
    [0, "0"],
    [1, "0.1"],
    [200, "20"],
    [6_000_000_000_000_003, "600000000000000.3"],
    [6_000_000_000_000_007, "600000000000000.7"],
    [Number.MAX_SAFE_INTEGER, "900719925474099.1"],
  ])("displays %i tenths without losing a step", (stored, text) => {
    expect(formatStepValue(stored, 10)).toBe(text);
    expect(exactStorageInteger(text, 10)).toBe(stored);
  });
});

describe("TASK-106 payroll rate", () => {
  it.each([
    [0, "0"],
    [1, "0.0001"],
    [10_000, "1"],
    [12_500, "1.25"],
    [6_000_000_000_000_003, "600000000000.0003"],
    [Number.MAX_SAFE_INTEGER, "900719925474.0991"],
  ])("round-trips %i basis points", (stored, text) => {
    expect(formatBasisPoints(stored)).toBe(text);
    expect(exactStorageInteger(text, 10_000)).toBe(stored);
  });
});

describe("TASK-062 overtime step display", () => {
  it.each([
    [1, "約0.0167 時間（1分）"],
    [3, "0.05 時間"],
    [15, "0.25 時間"],
    [30, "0.5 時間"],
    [31, "約0.5167 時間（31分）"],
    [60, "1 時間"],
    [61, "約1.0167 時間（61分）"],
    [Number.MAX_SAFE_INTEGER - 1, "150119987579016.5 時間"],
  ])("formats %i stored minutes", (minutes, label) => {
    expect(formatHourlyStep(minutes)).toBe(label);
  });
});

describe("TASK-054 numeric storage units", () => {
  it.each([
    ["0.51", 60, null],
    ["0.5", 60, 30],
    [".05", 60, 3],
    ["5e-1", 60, 30],
    ["0.500000000000000001", 60, null],
    ["000.50", 60, 30],
    ["Infinity", 60, null],
    ["1e308", 60, null],
    ["9007199254740991", 1, Number.MAX_SAFE_INTEGER],
    ["9007199254740992", 1, null],
    ["900719925474099.1", 10, Number.MAX_SAFE_INTEGER],
    ["1.25", 10_000, 12_500],
  ] as const)("converts %s at scale %d exactly", (text, scale, stored) => {
    expect(exactStorageInteger(text, scale)).toBe(stored);
  });

  it("steps using the authoritative minute instead of its rounded hours", () => {
    const overtime = numericFields["payroll-overtime"];
    const scheduled = numericFields["payroll-scheduled"];
    expect(readNumericStep(overtime, String(31 / 60), 31, 1)).toBe(32);
    expect(readNumericStep(scheduled, String(61 / 60), 61, -1)).toBe(60);
    expect(readNumericStep(overtime, "0.51", undefined, 1)).toMatch(/整数分/u);
    expect(readNumericStep(overtime, "0", undefined, -1)).toMatch(/範囲外/u);
    expect(readNumericStep(scheduled, String(1 / 60), 1, -1)).toMatch(
      /範囲外/u,
    );
  });

  it("distinguishes empty, zero, and upper bound without clamping", () => {
    const base = numericFields["payroll-base"];
    expect(readNumericStep(base, "", undefined, 1)).toMatch(/空欄/u);
    expect(readNumericStep(base, "0", undefined, 1)).toBe(1);
    expect(
      readNumericStep(base, String(Number.MAX_SAFE_INTEGER), undefined, 1),
    ).toMatch(/範囲外/u);
    expect(readNumericStep(base, "9007199254740993", undefined, -1)).toMatch(
      /換算/u,
    );
  });

  it("assigns every item a storage contract, condition, unit and valid step", () => {
    for (const [key, spec] of Object.entries(numericFields)) {
      expect(spec.save).toBe(
        /^(payroll|budget|life|settings)-/u.test(key)
          ? "submit"
          : key.startsWith("month-end-")
            ? "draft"
            : key.startsWith("repayment-")
              ? "simulation"
              : "immediate",
      );
      expect(spec.unit.length).toBeGreaterThan(0);
      expect(spec.condition.length).toBeGreaterThan(0);
      expect(spec.step).toBeGreaterThan(0);
      expect(Number.isSafeInteger(spec.step)).toBe(true);
    }
  });

  it("does not let payroll steppers repair inputs the submit parser rejects", () => {
    expect(
      readNumericStep(numericFields["payroll-base"], "1e2", undefined, 1),
    ).toMatch(/数値形式/u);
    expect(
      readNumericStep(numericFields["payroll-workdays"], "1.00", undefined, 1),
    ).toMatch(/数値形式/u);
    expect(
      readNumericStep(numericFields["payroll-rate"], ".5", undefined, 1),
    ).toMatch(/数値形式/u);
    expect(
      readNumericStep(numericFields["payroll-rate"], "0.5", undefined, 1),
    ).toBe(5001);
  });

  it("distinguishes submitted blanks from already stored nulls", () => {
    expect(numericFields["take-home-annualHealthInsuranceYen"]).toMatchObject({
      empty: "zero",
      storedNull: "inherit",
    });
    expect(numericFields["take-home-employment-wage"]).toMatchObject({
      empty: "null",
      storedNull: "blank",
    });
  });
});

describe("TASK-055 expanded numeric storage units", () => {
  it.each([
    ["budget-expense-amount", "123457", 1, 123458],
    ["repayment-rate", "2.35", 1, 245],
    ["repayment-rate", "2.45", -1, 235],
    ["budget-expense-cycle", "24", 1, 25],
    ["month-end-cash", "0", 1, 1],
    ["repayment-regular-amount", "0", 1, 1],
    ["investment-return", "-235", -1, -236],
  ] as const)(
    "%s steps %s in its existing unit",
    (key, value, direction, expected) => {
      expect(
        readNumericStep(numericFields[key], value, undefined, direction),
      ).toBe(expected);
    },
  );

  it.each([
    ["repayment-rate", "2.350", 1, /数値形式/u],
    ["repayment-regular-amount", "", 1, /空欄/u],
    ["repayment-day", "31", 1, /範囲外/u],
    ["repayment-day", "1", -1, /範囲外/u],
    ["settings-backup-reminder", "365", 1, /範囲外/u],
    ["life-years", "60", 1, /範囲外/u],
    ["investment-return", "-10000", -1, /範囲外/u],
  ] as const)(
    "%s rejects invalid activation on %s",
    (key, value, direction, expected) => {
      expect(
        readNumericStep(numericFields[key], value, undefined, direction),
      ).toMatch(expected);
    },
  );
});

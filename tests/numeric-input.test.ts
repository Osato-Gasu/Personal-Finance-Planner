import { describe, expect, it } from "vitest";
import {
  exactStorageInteger,
  numericFields,
  readNumericStep,
} from "../src/app/numeric-input";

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
        key.startsWith("payroll-") ? "submit" : "immediate",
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

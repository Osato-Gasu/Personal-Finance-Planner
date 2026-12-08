import { describe, expect, it, vi } from "vitest";
import {
  adaptAnnualBonuses,
  calculatePayroll,
  calculatePayrollPracticalResult,
  commutingFuelMissingFields,
  parsePayrollPlan,
  validatePayrollPlan,
  type CommutingFuelEstimateInput,
  type CommutingFuelMissingField,
  type PayrollPlan,
} from "../src/domain/payroll";
import type { BonusPayment } from "../src/domain/take-home-plan";
import { fuelMissingGuidance } from "../src/modules/payroll/fuel-guidance";

const INVALID_DATE_MESSAGE =
  "賞与の支給日は YYYY-MM-DD 形式の実在する日付を指定してください。";

const blank: CommutingFuelEstimateInput = {
  averageWorkdaysPerMonthTenths: null,
  roundTripDistanceKmTenths: null,
  fuelEfficiencyKmPerLiterTenths: null,
  gasolinePriceYenPerLiter: null,
};

const complete: CommutingFuelEstimateInput = {
  averageWorkdaysPerMonthTenths: 200,
  roundTripDistanceKmTenths: 186,
  fuelEfficiencyKmPerLiterTenths: 150,
  gasolinePriceYenPerLiter: 170,
};

const ALL_FUEL_FIELDS: CommutingFuelMissingField[] = [
  "averageWorkdaysPerMonthTenths",
  "roundTripDistanceKmTenths",
  "fuelEfficiencyKmPerLiterTenths",
  "gasolinePriceYenPerLiter",
];

function fuel(
  overrides: Partial<CommutingFuelEstimateInput> = {},
): CommutingFuelEstimateInput {
  return { ...blank, ...overrides };
}

function payroll(overrides: Partial<PayrollPlan> = {}): PayrollPlan {
  return {
    id: "payroll-synthetic-2026",
    memberId: "member-synthetic",
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 320_000,
    taxableAllowanceMonthlyYen: 20_000,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 10_000,
    commutingFuelEstimate: blank,
    commutingAllowanceMode: "legacy-monthly",
    nonTaxableCommutingAllowanceYenPerWorkday: 800,
    bonuses: [],
    ...overrides,
  };
}

const summer: BonusPayment = {
  id: "bonus-summer",
  paymentDate: "2026-07-10",
  grossYen: 500_000,
  socialInsuranceEligible: false,
  employmentInsuranceEligible: true,
};

const winter: BonusPayment = {
  id: "bonus-winter",
  paymentDate: "2026-12-10",
  grossYen: 300_000,
  socialInsuranceEligible: false,
  employmentInsuranceEligible: true,
};

function adapt(
  overrides: Partial<Parameters<typeof adaptAnnualBonuses>[0]> = {},
) {
  return adaptAnnualBonuses({
    bonuses: [],
    annualBonusYen: 100_000,
    referenceDate: "2026-08-24",
    createId: () => "new-bonus",
    allowMultipleReplacement: false,
    ...overrides,
  });
}

describe("賞与の基準日は新しい行で使うときだけ検証する", () => {
  it("accepts a real leap day for a new row", () => {
    expect(adapt({ referenceDate: "2028-02-29" })).toEqual([
      {
        id: "new-bonus",
        paymentDate: "2028-02-29",
        grossYen: 100_000,
        socialInsuranceEligible: true,
        employmentInsuranceEligible: true,
      },
    ]);
  });

  it("rejects unreal, empty and non-canonical dates before any ID is issued", () => {
    const createId = vi.fn(() => "new-bonus");
    const invalidDates = [
      "2027-02-29",
      "2100-02-29",
      "2027-04-31",
      "2027-13-01",
      "2027-01-00",
      "0000-01-01",
      "",
      "2027/01/01",
      "2027-1-1",
      "2027-01-01T00:00",
    ];
    for (const referenceDate of invalidDates) {
      expect(() => adapt({ referenceDate, createId })).toThrow(
        INVALID_DATE_MESSAGE,
      );
      expect(() =>
        adapt({
          bonuses: [summer, winter],
          annualBonusYen: 600_000,
          allowMultipleReplacement: true,
          referenceDate,
          createId,
        }),
      ).toThrow(INVALID_DATE_MESSAGE);
    }
    expect(createId).not.toHaveBeenCalled();
  });

  it("keeps a zero amount empty without reading the date", () => {
    const createId = vi.fn(() => "new-bonus");
    expect(
      adapt({ annualBonusYen: 0, referenceDate: "2027-02-29", createId }),
    ).toEqual([]);
    expect(
      adapt({
        bonuses: [summer, winter],
        annualBonusYen: 0,
        allowMultipleReplacement: true,
        referenceDate: "not-a-date",
        createId,
      }),
    ).toEqual([]);
    expect(createId).not.toHaveBeenCalled();
  });

  it("does not reject an unused date when a single existing record is kept or changed", () => {
    const createId = vi.fn(() => "unused");
    expect(
      adapt({
        bonuses: [summer],
        annualBonusYen: 500_000,
        referenceDate: "2027-02-29",
        createId,
      }),
    ).toEqual([summer]);
    expect(
      adapt({
        bonuses: [summer],
        annualBonusYen: 123_456,
        referenceDate: "",
        createId,
      }),
    ).toEqual([{ ...summer, grossYen: 123_456 }]);
    expect(
      adapt({
        bonuses: [summer],
        annualBonusYen: 0,
        referenceDate: "bad",
        createId,
      }),
    ).toEqual([{ ...summer, grossYen: 0 }]);
    expect(createId).not.toHaveBeenCalled();
  });

  it("keeps every record when the total is unchanged", () => {
    expect(
      adapt({
        bonuses: [summer, winter],
        annualBonusYen: 800_000,
        referenceDate: "2027-02-29",
      }),
    ).toEqual([summer, winter]);
  });

  it("requires confirmation for multiple records and replaces them only after approval", () => {
    expect(() =>
      adapt({ bonuses: [summer, winter], annualBonusYen: 600_000 }),
    ).toThrow("requires confirmation");
    expect(
      adapt({
        bonuses: [summer, winter],
        annualBonusYen: 600_000,
        allowMultipleReplacement: true,
        referenceDate: "2028-02-29",
        createId: () => "synthetic",
      }),
    ).toEqual([
      {
        id: "synthetic",
        paymentDate: "2028-02-29",
        grossYen: 600_000,
        socialInsuranceEligible: true,
        employmentInsuranceEligible: true,
      },
    ]);
  });
});

describe("給与の燃料欄の未入力項目（任意の診断）", () => {
  it("reports every blank field and keeps the existing null output unchanged", () => {
    const plan = payroll({ commutingFuelEstimate: blank });
    const result = calculatePayrollPracticalResult(plan);
    expect(result.fuelEstimateMissingFields).toEqual(ALL_FUEL_FIELDS);
    expect(result).toMatchObject({
      monthlyIncomeYen: calculatePayroll(plan).monthlyGrossYen,
      estimatedGasolineYen: null,
      commutingBalanceYen: null,
      practicalMonthlyIncomeYen: null,
      annualBonusYen: 0,
      practicalAnnualIncomeYen: null,
    });
  });

  it("reports only the blank fields for a partial entry", () => {
    const result = calculatePayrollPracticalResult(
      payroll({
        commutingFuelEstimate: fuel({
          averageWorkdaysPerMonthTenths: 200,
          fuelEfficiencyKmPerLiterTenths: 150,
        }),
      }),
    );
    expect(result.estimatedGasolineYen).toBeNull();
    expect(result.fuelEstimateMissingFields).toEqual([
      "roundTripDistanceKmTenths",
      "gasolinePriceYenPerLiter",
    ]);
  });

  it("omits the diagnosis once the estimate is calculated", () => {
    const result = calculatePayrollPracticalResult(
      payroll({ commutingFuelEstimate: complete }),
    );
    // 186 × 200 × 170 ÷ (10 × 150) = 4216
    expect(result.estimatedGasolineYen).toBe(4216);
    expect(result.fuelEstimateMissingFields).toBeUndefined();
  });

  it("treats an explicit zero as entered, not as blank", () => {
    const zeroDistance = calculatePayrollPracticalResult(
      payroll({
        commutingFuelEstimate: fuel({
          ...complete,
          roundTripDistanceKmTenths: 0,
        }),
      }),
    );
    expect(zeroDistance.estimatedGasolineYen).toBe(0);
    expect(zeroDistance.fuelEstimateMissingFields).toBeUndefined();
    const zeroPrice = calculatePayrollPracticalResult(
      payroll({
        commutingFuelEstimate: fuel({
          ...complete,
          gasolinePriceYenPerLiter: 0,
        }),
      }),
    );
    expect(zeroPrice.estimatedGasolineYen).toBe(0);
    expect(zeroPrice.fuelEstimateMissingFields).toBeUndefined();
  });

  it("keeps rejecting a zero fuel efficiency as before", () => {
    expect(() =>
      calculatePayrollPracticalResult(
        payroll({
          commutingFuelEstimate: fuel({
            ...complete,
            fuelEfficiencyKmPerLiterTenths: 0,
          }),
        }),
      ),
    ).toThrow("fuelEfficiencyKmPerLiterTenths must be positive when set");
  });

  it("shows no fuel diagnosis when commuting is off", () => {
    const result = calculatePayrollPracticalResult(
      payroll({ commutingAllowanceMode: "none", commutingFuelEstimate: blank }),
    );
    expect(result.estimatedGasolineYen).toBe(0);
    expect(result.fuelEstimateMissingFields).toBeUndefined();
  });

  it("reports the remaining fields for car-daily after its required workdays", () => {
    const result = calculatePayrollPracticalResult(
      payroll({
        commutingAllowanceMode: "car-daily",
        commutingFuelEstimate: fuel({ averageWorkdaysPerMonthTenths: 200 }),
      }),
    );
    expect(result.fuelEstimateMissingFields).toEqual([
      "roundTripDistanceKmTenths",
      "fuelEfficiencyKmPerLiterTenths",
      "gasolinePriceYenPerLiter",
    ]);
  });

  it("keeps the same blank fields after a saved reload", () => {
    const saved = payroll({
      commutingFuelEstimate: fuel({ gasolinePriceYenPerLiter: 170 }),
    });
    const reloaded = parsePayrollPlan(JSON.parse(JSON.stringify(saved)));
    expect(commutingFuelMissingFields(reloaded.commutingFuelEstimate)).toEqual([
      "averageWorkdaysPerMonthTenths",
      "roundTripDistanceKmTenths",
      "fuelEfficiencyKmPerLiterTenths",
    ]);
    expect(
      calculatePayrollPracticalResult(reloaded).fuelEstimateMissingFields,
    ).toEqual([
      "averageWorkdaysPerMonthTenths",
      "roundTripDistanceKmTenths",
      "fuelEfficiencyKmPerLiterTenths",
    ]);
  });
});

describe("不足項目の案内文（画面のラベル）", () => {
  it("asks for input when every field is blank", () => {
    expect(fuelMissingGuidance(ALL_FUEL_FIELDS)).toBe(
      "推定ガソリン代を計算するには、次の入力が必要です：出勤日数（月平均）、往復距離（日）、燃費、ガソリン単価（1L）。",
    );
  });

  it("names only the missing fields when some are entered", () => {
    const text = fuelMissingGuidance([
      "roundTripDistanceKmTenths",
      "fuelEfficiencyKmPerLiterTenths",
    ]);
    expect(text).toBe(
      "推定ガソリン代は未計算です。未入力の項目：往復距離（日）、燃費。入力して保存すると計算します。",
    );
    expect(text).not.toContain("出勤日数");
    expect(text).not.toContain("ガソリン単価");
  });

  it("is empty when nothing is missing", () => {
    expect(fuelMissingGuidance([])).toBe("");
  });
});

describe("既存の賞与日付検証との一致", () => {
  it("accepts exactly the real calendar dates for the new-row branch", () => {
    const real = (y: number, m: number, d: number) => {
      const t = new Date(Date.UTC(y, m - 1, d));
      return (
        t.getUTCFullYear() === y &&
        t.getUTCMonth() === m - 1 &&
        t.getUTCDate() === d
      );
    };
    const pad = (value: number, width: number) =>
      String(value).padStart(width, "0");
    for (let y = 1990; y <= 2110; y += 1) {
      for (let m = 0; m <= 13; m += 1) {
        for (let d = 0; d <= 32; d += 1) {
          const referenceDate = `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
          const expected = m >= 1 && m <= 12 && d >= 1 && real(y, m, d);
          let accepted = true;
          try {
            adapt({ referenceDate });
          } catch {
            accepted = false;
          }
          if (accepted !== expected)
            throw new Error(`mismatch for ${referenceDate}`);
        }
      }
    }
  });

  it("keeps the existing plan-level date and year checks", () => {
    expect(() =>
      validatePayrollPlan(
        payroll({ bonuses: [{ ...summer, paymentDate: "2026-02-29" }] }),
      ),
    ).toThrow(INVALID_DATE_MESSAGE);
    expect(() =>
      validatePayrollPlan(
        payroll({ bonuses: [{ ...summer, paymentDate: "2027-07-10" }] }),
      ),
    ).toThrow("賞与の支給年は給与の対象年と一致させてください。");
    expect(() =>
      validatePayrollPlan(
        payroll({ bonuses: [{ ...summer, paymentDate: "2028-02-29" }] }),
      ),
    ).toThrow("賞与の支給年は給与の対象年と一致させてください。");
  });
});

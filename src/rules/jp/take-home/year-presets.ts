import {
  basicDeduction2026,
  incomeDeductionRules2026,
  incomeTaxBrackets2026,
  incomeTaxRules2026,
  reconstructionIncomeTax2026,
  salaryIncomeDeduction2026,
  taxableIncomeRounding2026,
  type BasicDeductionBand,
  type IncomeTaxBracket,
  type SalaryIncomeDeductionRuleValue,
} from "./income-tax/rules-2026";
import { salaryIncomeYen2025ForResidentTax } from "./resident-tax-salary-income-2025";
import {
  additionalInsuranceRules2026,
  careInsuranceEligibility2026,
  careInsuranceRules2026,
  employmentInsuranceRules2026,
  healthInsuranceEligibility2026,
  healthInsuranceRules2026,
  healthStandardRemunerationTable,
  pensionInsuranceEligibility2026,
  pensionRule2026,
  pensionStandardRemunerationTable,
  prefectures,
  socialInsuranceRules2026,
  standardBonusRule2026,
  type EmploymentInsuranceCategory,
  type KyokaiHealthRateValue,
  type StandardRemunerationTable,
} from "./social-insurance/rules-2026";
import type { RuleRecord } from "./metadata";

export interface TakeHomeYearPresetDefaults {
  readonly planCreation: {
    readonly inputMode: "annual" | "monthly";
    readonly employment: {
      readonly employmentType: "employee";
      readonly oneEmployerFullYearConfirmed: boolean;
      readonly salaryIncomeOnlyConfirmed: boolean;
      readonly employmentInsuranceCategory: EmploymentInsuranceCategory;
    };
    readonly socialInsurance: {
      readonly mode: "kyokai-auto" | "manual" | "unsupported-uncomputed";
      readonly standardRemunerationMode:
        | "estimate-from-remuneration"
        | "exact-standard-remuneration"
        | "manual-total"
        | "unsupported-uncomputed";
      readonly healthBonusPriorFiscalYearCumulativeYen: number;
      readonly annualOtherStatutoryDeductionYen: number;
    };
    readonly residentTax: {
      readonly mode: "manual-annual" | "unsupported-uncomputed";
      readonly assessmentYearOffset: number;
      readonly zeroYenConfirmed: boolean;
    };
    readonly deductions: {
      readonly idecoContributionMode: "manual" | "linked";
      readonly annualIdecoContributionYen: number;
      readonly annualOtherIncomeDeductionsYen: number;
    };
  };
  readonly payrollPreview: {
    readonly inputMode: "monthly";
    readonly employment: {
      readonly oneEmployerFullYearConfirmed: boolean;
      readonly salaryIncomeOnlyConfirmed: boolean;
      readonly employmentInsuranceCategory: EmploymentInsuranceCategory;
    };
    readonly residentTaxAssessmentYearOffset: number;
  };
  readonly bonusDraft: {
    readonly defaultPaymentDate: string;
    readonly grossYen: number;
    readonly paymentDetails: "unverified";
    readonly socialInsuranceEligible: boolean;
    readonly employmentInsuranceEligible: boolean;
  };
}

export interface TakeHomeYearPreset {
  readonly id: string;
  readonly targetYear: number;
  readonly incomeTax: {
    readonly salaryIncomeDeduction: RuleRecord<SalaryIncomeDeductionRuleValue>;
    readonly basicDeduction: RuleRecord<readonly BasicDeductionBand[]>;
    readonly taxableIncomeRounding: RuleRecord<{
      readonly unitYen: number;
      readonly mode: "floor";
    }>;
    readonly brackets: RuleRecord<readonly IncomeTaxBracket[]>;
    readonly reconstructionTax: RuleRecord<{
      readonly rateNumerator: number;
      readonly rateDenominator: number;
      readonly finalPaymentRoundingUnitYen: number;
    }>;
    readonly incomeDeductions: readonly RuleRecord<{
      readonly mode: string;
    }>[];
    readonly rules: readonly RuleRecord<unknown>[];
  };
  readonly socialInsurance: {
    readonly healthRules: readonly RuleRecord<KyokaiHealthRateValue>[];
    readonly healthEligibility: typeof healthInsuranceEligibility2026;
    readonly careRules: readonly RuleRecord<{
      readonly fullRateNumerator: number;
      readonly fullRateDenominator: number;
    }>[];
    readonly careEligibility: typeof careInsuranceEligibility2026;
    readonly additionalRules: readonly RuleRecord<{
      readonly fullRateNumerator: number;
      readonly fullRateDenominator: number;
    }>[];
    readonly pensionRule: typeof pensionRule2026;
    readonly pensionEligibility: typeof pensionInsuranceEligibility2026;
    readonly employmentRules: readonly RuleRecord<{
      readonly denominator: number;
      readonly workerNumeratorByCategory: Record<
        EmploymentInsuranceCategory,
        number
      >;
    }>[];
    readonly healthStandardRemunerationTable: RuleRecord<StandardRemunerationTable>;
    readonly pensionStandardRemunerationTable: RuleRecord<StandardRemunerationTable>;
    readonly standardBonusRule: typeof standardBonusRule2026;
    readonly prefectures: typeof prefectures;
    readonly rules: readonly RuleRecord<unknown>[];
  };
  readonly residentTaxEstimate: {
    readonly salaryIncomeForPriorYear: (
      annualTaxableSalaryYen: number,
    ) => number;
    readonly basicDeductionYen: number;
    readonly taxableRoundingUnitYen: number;
    readonly rateNumerator: number;
    readonly rateDenominator: number;
  };
  readonly defaults: TakeHomeYearPresetDefaults;
  readonly allRules: readonly RuleRecord<unknown>[];
}

export const JAPAN_PREFECTURES = prefectures;

export const takeHomeYearPreset2026: TakeHomeYearPreset = {
  id: "jp-take-home-2026-v1",
  targetYear: 2026,
  incomeTax: {
    salaryIncomeDeduction: salaryIncomeDeduction2026,
    basicDeduction: basicDeduction2026,
    taxableIncomeRounding: taxableIncomeRounding2026,
    brackets: incomeTaxBrackets2026,
    reconstructionTax: reconstructionIncomeTax2026,
    incomeDeductions: incomeDeductionRules2026,
    rules: incomeTaxRules2026,
  },
  socialInsurance: {
    healthRules: healthInsuranceRules2026,
    healthEligibility: healthInsuranceEligibility2026,
    careRules: careInsuranceRules2026,
    careEligibility: careInsuranceEligibility2026,
    additionalRules: additionalInsuranceRules2026,
    pensionRule: pensionRule2026,
    pensionEligibility: pensionInsuranceEligibility2026,
    employmentRules: employmentInsuranceRules2026,
    healthStandardRemunerationTable,
    pensionStandardRemunerationTable,
    standardBonusRule: standardBonusRule2026,
    prefectures,
    rules: socialInsuranceRules2026,
  },
  residentTaxEstimate: {
    salaryIncomeForPriorYear: salaryIncomeYen2025ForResidentTax,
    basicDeductionYen: 430_000,
    taxableRoundingUnitYen: 1_000,
    rateNumerator: 10,
    rateDenominator: 100,
  },
  defaults: {
    planCreation: {
      inputMode: "annual",
      employment: {
        employmentType: "employee",
        oneEmployerFullYearConfirmed: true,
        salaryIncomeOnlyConfirmed: true,
        employmentInsuranceCategory: "general",
      },
      socialInsurance: {
        mode: "kyokai-auto",
        standardRemunerationMode: "estimate-from-remuneration",
        healthBonusPriorFiscalYearCumulativeYen: 0,
        annualOtherStatutoryDeductionYen: 0,
      },
      residentTax: {
        mode: "unsupported-uncomputed",
        assessmentYearOffset: 1,
        zeroYenConfirmed: false,
      },
      deductions: {
        idecoContributionMode: "manual",
        annualIdecoContributionYen: 0,
        annualOtherIncomeDeductionsYen: 0,
      },
    },
    payrollPreview: {
      inputMode: "monthly",
      employment: {
        oneEmployerFullYearConfirmed: true,
        salaryIncomeOnlyConfirmed: true,
        employmentInsuranceCategory: "general",
      },
      residentTaxAssessmentYearOffset: 0,
    },
    bonusDraft: {
      defaultPaymentDate: "2026-06-30",
      grossYen: 0,
      paymentDetails: "unverified",
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    },
  },
  allRules: [...incomeTaxRules2026, ...socialInsuranceRules2026],
};

/**
 * Registry of supported take-home year presets.
 * Never fall back to another year's preset for an unregistered target year.
 */
export const TAKE_HOME_YEAR_PRESETS: Readonly<
  Record<number, TakeHomeYearPreset>
> = Object.freeze({
  2026: takeHomeYearPreset2026,
});

export const SUPPORTED_TAKE_HOME_YEARS = Object.freeze([2026] as const);

export function getTakeHomeYearPreset(
  targetYear: number,
): TakeHomeYearPreset | null {
  if (!Number.isSafeInteger(targetYear)) return null;
  return Object.prototype.hasOwnProperty.call(
    TAKE_HOME_YEAR_PRESETS,
    targetYear,
  )
    ? (TAKE_HOME_YEAR_PRESETS[targetYear] ?? null)
    : null;
}

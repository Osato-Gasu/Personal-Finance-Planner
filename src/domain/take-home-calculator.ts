import {
  insurancePremiumFields,
  needsSocialInsuranceRepair,
  SOCIAL_INSURANCE_PAIR_ERROR,
} from "./take-home-plan";
import type { HouseholdMember } from "./state";
import {
  bonusInsuranceBlockReason,
  bonusInsuranceInput,
  type BonusInsuranceInput,
} from "./take-home-bonus-insurance";
import {
  TAKE_HOME_WARNING,
  type TakeHomeWarningKind,
} from "./take-home-warnings";
import {
  SOCIAL_INSURANCE_REASON,
  type SocialInsuranceReason,
} from "./take-home-social-reasons";
import type {
  AppliedBonusBasis,
  AppliedRule,
  CalculatedTakeHomePlan,
  InsurancePremium,
  InsurancePremiumOrigin,
  TakeHomePlan,
  TakeHomeResult,
} from "./take-home-plan";
import type { StandardRemunerationTable } from "../rules/jp/take-home/social-insurance/rules-2026";
import type { RuleRecord } from "../rules/jp/take-home/metadata";
import {
  getTakeHomeYearPreset,
  takeHomeYearPreset2026,
  type TakeHomeYearPreset,
} from "../rules/jp/take-home/year-presets";

function checked(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${field} is out of range`);
  return value;
}

function checkedSigned(value: number, field: string): number {
  if (!Number.isSafeInteger(value))
    throw new RangeError(`${field} is out of range`);
  return value;
}

function add(values: readonly number[], field: string): number {
  return checked(
    values.reduce((total, value) => {
      if (value > Number.MAX_SAFE_INTEGER - total)
        throw new RangeError(`${field} is out of range`);
      return total + value;
    }, 0),
    field,
  );
}

function employeeRounded(
  base: number,
  numerator: number,
  denominator: number,
): number {
  const scaled = BigInt(base) * BigInt(numerator);
  const divisor = BigInt(denominator) * 2n;
  const quotient = scaled / divisor;
  const remainder = scaled % divisor;
  return Number(remainder * 2n <= divisor ? quotient : quotient + 1n);
}

function payrollRounded(
  base: number,
  numerator: number,
  denominator: number,
): number {
  const scaled = BigInt(base) * BigInt(Math.round(numerator * 2));
  const divisor = BigInt(denominator) * 2n;
  const quotient = scaled / divisor;
  const remainder = scaled % divisor;
  return Number(remainder * 2n <= divisor ? quotient : quotient + 1n);
}

// Each payment (salary, each bonus) is rounded to yen on its own and the yen
// amounts are summed; payments are never combined before rounding.
export function employmentInsuranceForPaymentsYen(
  paymentsYen: readonly number[],
  numerator: number,
  denominator: number,
): number {
  return add(
    paymentsYen.map((payment) =>
      payrollRounded(
        checked(payment, "employment wage"),
        numerator,
        denominator,
      ),
    ),
    "employment insurance",
  );
}

function ruleOn<T>(
  rules: readonly RuleRecord<T>[],
  date: string,
): RuleRecord<T> {
  const found = rules.find(
    (rule) =>
      rule.metadata.effectiveFrom <= date && rule.metadata.effectiveTo >= date,
  );
  if (!found) throw new Error(`missing rule for ${date}`);
  return found;
}

function applied(rule: RuleRecord<unknown>): AppliedRule {
  return {
    id: rule.metadata.id,
    domain: rule.metadata.domain,
    contextKey: rule.metadata.contextKey,
    effectiveFrom: rule.metadata.effectiveFrom,
    effectiveTo: rule.metadata.effectiveTo,
    effectiveBasis: rule.metadata.effectiveBasis,
    status: rule.metadata.status,
    publishedAt: rule.metadata.publishedAt,
    verifiedAt: rule.metadata.verifiedAt,
    verifiedBy: rule.metadata.verifiedBy,
    sourceTitle: rule.metadata.sourceTitle,
    sourceUrls: rule.metadata.sourceUrls,
    sourcePublisher: rule.metadata.sourcePublisher,
    sourceRetrievedAt: rule.metadata.sourceRetrievedAt,
    notes: rule.metadata.notes,
  };
}

function salaryIncomeYenForPreset(
  salaryYen: number,
  preset: TakeHomeYearPreset,
): number {
  const rule = preset.incomeTax.salaryIncomeDeduction;
  checked(salaryYen, "salary");
  if (salaryYen > rule.value.supportedSalaryMaximumYen) {
    throw new RangeError("salary is outside the supported range");
  }
  const band = rule.value.bands.find(
    (candidate) => salaryYen <= candidate.maximumYen,
  );
  if (!band) throw new Error("missing salary income band");
  if (band.formula === "zero") return 0;
  if (band.formula === "subtract") return salaryYen - band.amountYen;
  if (band.formula === "fixed") return band.amountYen;
  const base =
    band.formula === "quarter-step"
      ? Math.floor(salaryYen / 4_000) * 1_000
      : salaryYen;
  return (
    Number((BigInt(base) * BigInt(band.numerator)) / BigInt(band.denominator)) +
    band.adjustmentYen
  );
}

export function salaryIncomeYen2026(salaryYen: number): number {
  return salaryIncomeYenForPreset(salaryYen, takeHomeYearPreset2026);
}

function basicDeductionYenForPreset(
  totalIncomeYen: number,
  preset: TakeHomeYearPreset,
): number {
  return (
    preset.incomeTax.basicDeduction.value.find(
      (band) =>
        band.incomeMaximumYen === null ||
        totalIncomeYen <= band.incomeMaximumYen,
    )?.deductionYen ?? 0
  );
}

export function basicDeductionYen2026(totalIncomeYen: number): number {
  return basicDeductionYenForPreset(totalIncomeYen, takeHomeYearPreset2026);
}

function nationalIncomeTaxYenForPreset(
  taxableIncomeYen: number,
  preset: TakeHomeYearPreset,
): number {
  const bracket = preset.incomeTax.brackets.value.find(
    (candidate) =>
      taxableIncomeYen >= candidate.taxableIncomeMinimumYen &&
      (candidate.taxableIncomeMaximumYen === null ||
        taxableIncomeYen <= candidate.taxableIncomeMaximumYen),
  );
  if (!bracket) return 0;
  return checked(
    Number(
      (BigInt(taxableIncomeYen) * BigInt(bracket.rateNumerator)) /
        BigInt(bracket.rateDenominator),
    ) - bracket.deductionYen,
    "income tax",
  );
}

export function nationalIncomeTaxYen2026(taxableIncomeYen: number): number {
  return nationalIncomeTaxYenForPreset(
    taxableIncomeYen,
    takeHomeYearPreset2026,
  );
}

function standardFrom(
  table: StandardRemunerationTable,
  remunerationYen: number,
): number {
  let index = 0;
  for (
    let candidate = 0;
    candidate < table.lowerBoundsYen.length;
    candidate += 1
  ) {
    if ((table.lowerBoundsYen[candidate] ?? 0) <= remunerationYen)
      index = candidate;
  }
  return (
    table.standardMonthlyValuesYen[index] ??
    table.standardMonthlyValuesYen[0] ??
    0
  );
}

export function ageBoundaryDate(
  birthDate: string,
  age: number,
  reachedOn: "birthday" | "day-before-birthday",
): Date {
  const [year, month, day] = birthDate.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(
    Date.UTC(
      year + age,
      month - 1,
      day - (reachedOn === "day-before-birthday" ? 1 : 0),
    ),
  );
}

function monthsFromInclusiveUntilExclusive(
  targetYear: number,
  from: Date,
  until: Date,
): Set<number> {
  const result = new Set<number>();
  const fromKey = from.getUTCFullYear() * 12 + from.getUTCMonth();
  const untilKey = until.getUTCFullYear() * 12 + until.getUTCMonth();
  for (let month = 1; month <= 12; month += 1) {
    const key = targetYear * 12 + month - 1;
    if (key >= fromKey && key < untilKey) result.add(month);
  }
  return result;
}

function careEligibilityMonths(
  birthDate: string,
  preset: TakeHomeYearPreset,
): Set<number> {
  const careEligibility = preset.socialInsurance.careEligibility;
  return monthsFromInclusiveUntilExclusive(
    preset.targetYear,
    ageBoundaryDate(
      birthDate,
      careEligibility.value.minimumAge,
      careEligibility.value.ageReachedOn,
    ),
    ageBoundaryDate(
      birthDate,
      careEligibility.value.maximumAgeExclusive,
      careEligibility.value.ageReachedOn,
    ),
  );
}

function insurancePremiumMonths(
  targetYear: number,
  birthDate: string,
  age: number,
  lostOn: "birthday" | "day-before-birthday",
): Set<number> {
  return monthsFromInclusiveUntilExclusive(
    targetYear,
    new Date(Date.UTC(1900, 0, 1)),
    ageBoundaryDate(birthDate, age, lostOn),
  );
}

function socialInsuranceEligibilityMonthsForPreset(
  birthDate: string,
  preset: TakeHomeYearPreset,
): {
  health: readonly number[];
  care: readonly number[];
  pension: readonly number[];
} {
  const healthEligibility = preset.socialInsurance.healthEligibility;
  const pensionEligibility = preset.socialInsurance.pensionEligibility;
  return {
    health: [
      ...insurancePremiumMonths(
        preset.targetYear,
        birthDate,
        healthEligibility.value.maximumAgeExclusive,
        healthEligibility.value.qualificationLostOn,
      ),
    ],
    care: [...careEligibilityMonths(birthDate, preset)],
    pension: [
      ...insurancePremiumMonths(
        preset.targetYear,
        birthDate,
        pensionEligibility.value.maximumAgeExclusive,
        pensionEligibility.value.qualificationLostOn,
      ),
    ],
  };
}

export function socialInsuranceEligibilityMonths2026(birthDate: string): {
  health: readonly number[];
  care: readonly number[];
  pension: readonly number[];
} {
  return socialInsuranceEligibilityMonthsForPreset(
    birthDate,
    takeHomeYearPreset2026,
  );
}

function reachesAgeDuringSupportYear(
  targetYear: number,
  birthDate: string,
  age: number,
  reachedOn: "birthday" | "day-before-birthday",
): boolean {
  return (
    ageBoundaryDate(birthDate, age, reachedOn).getUTCFullYear() === targetYear
  );
}

interface SocialResult {
  health: number;
  care: number;
  additional: number;
  pension: number;
  employment: number;
  appliedRules: AppliedRule[];
  basis: TakeHomeResult["socialInsuranceBasis"];
}

export interface TakeHomeCalculationOptions extends BonusInsuranceInput {
  useNationalHealthRate?: boolean;
  confirmedCoverageWithoutBirthDate?: boolean;
  fillBlankPremiums?: boolean;
}

function automaticSocial(
  plan: CalculatedTakeHomePlan,
  preset: TakeHomeYearPreset,
  useNationalHealthRate: boolean,
  confirmedCoverageWithoutBirthDate: boolean,
  manual: CalculatedTakeHomePlan["socialInsurance"]["manual"] | undefined,
): SocialResult | SocialInsuranceReason {
  const targetYear = preset.targetYear;
  const {
    healthRules,
    healthEligibility,
    careRules,
    careEligibility,
    additionalRules,
    pensionRule,
    pensionEligibility,
    employmentRules,
    healthStandardRemunerationTable,
    pensionStandardRemunerationTable,
    standardBonusRule,
  } = preset.socialInsurance;
  const estimateHealth = manual?.annualHealthInsuranceYen == null;
  const estimateCare = manual?.annualCareInsuranceYen == null;
  const estimateAdditional = manual?.annualAdditionalInsuranceYen == null;
  const estimatePension = manual?.annualPensionYen == null;
  const estimateEmployment = manual?.annualEmploymentInsuranceYen == null;
  const prefecture = plan.socialInsurance.employerPrefecture;
  if (!prefecture && !useNationalHealthRate && estimateHealth)
    return SOCIAL_INSURANCE_REASON.prefectureMissing;
  const healthNumerator = (rate: (typeof healthRules)[number]["value"]) =>
    prefecture
      ? rate.fullRateNumeratorByPrefecture[prefecture]
      : rate.nationalAverageRateNumerator;
  const birthDate = plan.birthDate;
  if (!birthDate && !confirmedCoverageWithoutBirthDate)
    return SOCIAL_INSURANCE_REASON.birthDateMissing;
  const eligibleYearMonths = Array.from(
    { length: 12 },
    (_, index) => index + 1,
  );
  const eligibility = birthDate
    ? socialInsuranceEligibilityMonthsForPreset(birthDate, preset)
    : { health: eligibleYearMonths, pension: eligibleYearMonths, care: [] };
  const careMonths = new Set(eligibility.care);
  const healthMonths = new Set(eligibility.health);
  const pensionMonths = new Set(eligibility.pension);
  if (birthDate) {
    if (
      reachesAgeDuringSupportYear(
        targetYear,
        birthDate,
        healthEligibility.value.maximumAgeExclusive,
        healthEligibility.value.qualificationLostOn,
      )
    ) {
      const reason = SOCIAL_INSURANCE_REASON.age75ReachedInTargetYear;
      return { ...reason, message: `${String(targetYear)}${reason.message}` };
    }
    if (healthMonths.size === 0) return SOCIAL_INSURANCE_REASON.age75OrOver;
    const careFirstCategoryStart = ageBoundaryDate(
      birthDate,
      careEligibility.value.maximumAgeExclusive,
      careEligibility.value.ageReachedOn,
    );
    if (careFirstCategoryStart <= new Date(Date.UTC(targetYear, 11, 31)))
      return SOCIAL_INSURANCE_REASON.careFirstCategory;
  }
  const remuneration =
    plan.socialInsurance.standardRemunerationMode ===
    "exact-standard-remuneration"
      ? plan.socialInsurance.standardMonthlyRemunerationYen
      : (plan.socialInsurance.monthlyRemunerationYen ??
        (plan.inputMode === "monthly"
          ? plan.compensation.monthlyTaxableSalaryYen +
            plan.compensation.monthlyNonTaxableCommutingYen
          : null));
  const needsHealthStandard =
    estimateHealth ||
    estimateAdditional ||
    (careMonths.size > 0 && estimateCare);
  const needsRemuneration = needsHealthStandard || estimatePension;
  if (needsRemuneration && remuneration === null)
    return SOCIAL_INSURANCE_REASON.remunerationMissing;
  if (needsRemuneration && (remuneration ?? 0) <= 0)
    return SOCIAL_INSURANCE_REASON.remunerationNotPositive;
  if (
    needsRemuneration &&
    plan.socialInsurance.standardRemunerationMode ===
      "exact-standard-remuneration" &&
    !healthStandardRemunerationTable.value.standardMonthlyValuesYen.some(
      (value) => value === remuneration,
    )
  )
    return SOCIAL_INSURANCE_REASON.standardRemunerationOffGrade;
  const pensionValues =
    pensionStandardRemunerationTable.value.standardMonthlyValuesYen;
  const pensionMinimum = pensionValues[0] ?? 88_000;
  const pensionMaximum = pensionValues[pensionValues.length - 1] ?? 650_000;
  const healthStandard = !needsRemuneration
    ? 0
    : plan.socialInsurance.standardRemunerationMode ===
        "exact-standard-remuneration"
      ? (remuneration ?? 0)
      : standardFrom(healthStandardRemunerationTable.value, remuneration ?? 0);
  const pensionStandard = !needsRemuneration
    ? 0
    : plan.socialInsurance.standardRemunerationMode ===
        "exact-standard-remuneration"
      ? Math.min(pensionMaximum, Math.max(pensionMinimum, remuneration ?? 0))
      : standardFrom(pensionStandardRemunerationTable.value, remuneration ?? 0);
  let health = 0;
  let care = 0;
  let additional = 0;
  let pension = 0;
  const selected = new Map<string, RuleRecord<unknown>>();
  for (let month = 1; month <= 12; month += 1) {
    const date = `${String(targetYear)}-${String(month).padStart(2, "0")}-15`;
    const healthRule = ruleOn(healthRules, date);
    const careRule = ruleOn(careRules, date);
    const additionalRule = ruleOn(additionalRules, date);
    if (estimateHealth && healthMonths.has(month)) {
      health += employeeRounded(
        healthStandard,
        healthNumerator(healthRule.value),
        healthRule.value.fullRateDenominator,
      );
    }
    if (estimateCare && careMonths.has(month)) {
      care += employeeRounded(
        healthStandard,
        careRule.value.fullRateNumerator,
        careRule.value.fullRateDenominator,
      );
    }
    if (estimateAdditional && healthMonths.has(month)) {
      additional += employeeRounded(
        healthStandard,
        additionalRule.value.fullRateNumerator,
        additionalRule.value.fullRateDenominator,
      );
    }
    if (estimatePension && pensionMonths.has(month)) {
      pension += employeeRounded(
        pensionStandard,
        pensionRule.value.fullRateNumerator,
        pensionRule.value.fullRateDenominator,
      );
    }
    if (estimateHealth) selected.set(healthRule.metadata.id, healthRule);
    if (estimateCare) selected.set(careRule.metadata.id, careRule);
    if (estimateAdditional)
      selected.set(additionalRule.metadata.id, additionalRule);
  }
  let healthFiscalYear = targetYear - 1;
  let healthFiscalUsed =
    plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen;
  const pensionUsedByMonth = new Map<number, number>();
  const bonusBasis: AppliedBonusBasis[] = [];
  const socialBonuses = plan.compensation.bonuses
    .filter(
      (item) =>
        (needsHealthStandard || estimatePension) &&
        item.socialInsuranceEligible,
    )
    .slice()
    .sort((left, right) => left.paymentDate.localeCompare(right.paymentDate));
  for (const bonus of socialBonuses) {
    const month = Number(bonus.paymentDate.slice(5, 7));
    const bonusFiscalYear = month <= 3 ? targetYear - 1 : targetYear;
    if (bonusFiscalYear !== healthFiscalYear) {
      healthFiscalYear = bonusFiscalYear;
      healthFiscalUsed = 0;
    }
    const bonusRoundingUnit = standardBonusRule.value.roundingUnitYen;
    const standardBonus =
      Math.floor(bonus.grossYen / bonusRoundingUnit) * bonusRoundingUnit;
    const healthRemaining = Math.max(
      0,
      standardBonusRule.value.healthFiscalYearMaximumYen - healthFiscalUsed,
    );
    const healthBase = Math.min(standardBonus, healthRemaining);
    healthFiscalUsed += healthBase;
    const healthRule = ruleOn(healthRules, bonus.paymentDate);
    const careRule = ruleOn(careRules, bonus.paymentDate);
    const additionalRule = ruleOn(additionalRules, bonus.paymentDate);
    if (estimateHealth && healthMonths.has(month)) {
      health += employeeRounded(
        healthBase,
        healthNumerator(healthRule.value),
        healthRule.value.fullRateDenominator,
      );
    }
    if (estimateCare && careMonths.has(month))
      care += employeeRounded(
        healthBase,
        careRule.value.fullRateNumerator,
        careRule.value.fullRateDenominator,
      );
    if (estimateAdditional && healthMonths.has(month)) {
      additional += employeeRounded(
        healthBase,
        additionalRule.value.fullRateNumerator,
        additionalRule.value.fullRateDenominator,
      );
    }
    const already = pensionUsedByMonth.get(month) ?? 0;
    const pensionBase = Math.min(
      standardBonus,
      Math.max(0, standardBonusRule.value.pensionMonthlyMaximumYen - already),
    );
    pensionUsedByMonth.set(month, already + pensionBase);
    if (estimatePension && pensionMonths.has(month)) {
      pension += employeeRounded(
        pensionBase,
        pensionRule.value.fullRateNumerator,
        pensionRule.value.fullRateDenominator,
      );
    }
    bonusBasis.push({
      bonusId: bonus.id,
      paymentDate: bonus.paymentDate,
      grossYen: bonus.grossYen,
      healthStandardBonusYen: needsHealthStandard ? healthBase : 0,
      pensionStandardBonusYen: estimatePension ? pensionBase : 0,
    });
  }
  const monthlyEmploymentWages =
    plan.compensation.monthlyEmploymentInsuranceWagesYen ??
    (plan.inputMode === "monthly" &&
    plan.compensation.annualOtherTaxableSalaryYen === 0
      ? Array.from(
          { length: 12 },
          () =>
            plan.compensation.monthlyTaxableSalaryYen +
            plan.compensation.monthlyNonTaxableCommutingYen,
        )
      : null);
  if (estimateEmployment && !monthlyEmploymentWages) {
    return SOCIAL_INSURANCE_REASON.employmentWagesMissing;
  }
  if (
    estimateEmployment &&
    monthlyEmploymentWages?.some((wage) => wage === null)
  ) {
    return SOCIAL_INSURANCE_REASON.employmentWagesPartial;
  }
  let employment = 0;
  for (let month = 1; estimateEmployment && month <= 12; month += 1) {
    const monthlyWage = monthlyEmploymentWages?.[month - 1];
    if (monthlyWage === null || monthlyWage === undefined) {
      return SOCIAL_INSURANCE_REASON.employmentWagesPartial;
    }
    const date = `${String(targetYear)}-${String(month).padStart(2, "0")}-15`;
    const rule = ruleOn(employmentRules, date);
    const payments = [
      monthlyWage,
      ...plan.compensation.bonuses
        .filter(
          (bonus) =>
            bonus.employmentInsuranceEligible &&
            Number(bonus.paymentDate.slice(5, 7)) === month,
        )
        .map((bonus) => bonus.grossYen),
    ];
    employment = add(
      [
        employment,
        employmentInsuranceForPaymentsYen(
          payments,
          rule.value.workerNumeratorByCategory[
            plan.employment.employmentInsuranceCategory
          ],
          rule.value.denominator,
        ),
      ],
      "employment insurance",
    );
    selected.set(rule.metadata.id, rule);
  }
  for (const rule of [
    ...(estimatePension ? [pensionRule] : []),
    ...(needsHealthStandard ? [healthEligibility] : []),
    ...(estimatePension ? [pensionEligibility] : []),
    ...(needsHealthStandard ? [healthStandardRemunerationTable] : []),
    ...(estimatePension ? [pensionStandardRemunerationTable] : []),
    ...(needsHealthStandard || estimatePension ? [standardBonusRule] : []),
  ]) {
    selected.set(rule.metadata.id, rule);
  }
  return {
    health: manual?.annualHealthInsuranceYen ?? health,
    care: manual?.annualCareInsuranceYen ?? care,
    additional: manual?.annualAdditionalInsuranceYen ?? additional,
    pension: manual?.annualPensionYen ?? pension,
    employment: manual?.annualEmploymentInsuranceYen ?? employment,
    appliedRules: [...selected.values()].map(applied),
    basis: {
      employerPrefecture: prefecture,
      healthStandardMonthlyRemunerationYen: needsHealthStandard
        ? healthStandard
        : null,
      pensionStandardMonthlyRemunerationYen: estimatePension
        ? pensionStandard
        : null,
      bonuses: bonusBasis,
    },
  };
}

function emptyResult(
  plan: Readonly<TakeHomePlan>,
  status: TakeHomeResult["status"],
  message: string,
): TakeHomeResult {
  return {
    status,
    planId: plan.id,
    memberId: plan.memberId,
    targetYear: plan.targetYear,
    annualGrossYen: null,
    annualTaxableSalaryYen: null,
    annualNonTaxableCommutingYen: null,
    salaryIncomeYen: null,
    taxableIncomeYen: null,
    nationalIncomeTaxYen: null,
    reconstructionIncomeTaxYen: null,
    residentTaxYen: null,
    healthInsuranceYen: null,
    careInsuranceYen: null,
    additionalInsuranceYen: null,
    pensionYen: null,
    employmentInsuranceYen: null,
    otherStatutoryDeductionYen: 0,
    statutoryDeductionsYen: null,
    annualTakeHomeYen: null,
    averageMonthlyTakeHomeYen: null,
    deductionRatePercent: null,
    incomeTaxBeforeIdecoYen: null,
    incomeTaxAfterIdecoYen: null,
    incomeTaxBenefitFromIdecoYen: null,
    taxableIncomeBeforeIdecoYen: null,
    taxableIncomeAfterIdecoYen: null,
    nationalIncomeTaxBeforeIdecoYen: null,
    nationalIncomeTaxAfterIdecoYen: null,
    reconstructionIncomeTaxBeforeIdecoYen: null,
    reconstructionIncomeTaxAfterIdecoYen: null,
    incomeTaxBeforeIdecoPreRoundedYen: null,
    incomeTaxAfterIdecoPreRoundedYen: null,
    appliedRules: [],
    socialInsuranceBasis: {
      employerPrefecture: null,
      healthStandardMonthlyRemunerationYen: null,
      pensionStandardMonthlyRemunerationYen: null,
      bonuses: [],
    },
    warnings: [message],
    unsupportedConditions: status === "unsupported" ? [message] : [],
    assumptions: [],
  };
}

export function createUnavailableTakeHomeResult(
  plan: Readonly<TakeHomePlan>,
  message: string,
  status: "incomplete" | "unsupported" = "incomplete",
): TakeHomeResult {
  return emptyResult(plan, status, message);
}

function taxableAndTax(
  salaryIncome: number,
  social: number,
  ideco: number,
  other: number,
  preset: TakeHomeYearPreset,
): {
  taxable: number;
  nationalTax: number;
  reconstructionTax: number;
  preRoundedCombinedTax: number;
  combinedTax: number;
} {
  const deduction = add(
    [basicDeductionYenForPreset(salaryIncome, preset), social, ideco, other],
    "income deductions",
  );
  const unit = preset.incomeTax.taxableIncomeRounding.value.unitYen;
  const taxable =
    Math.floor(Math.max(0, salaryIncome - deduction) / unit) * unit;
  const nationalTax = nationalIncomeTaxYenForPreset(taxable, preset);
  const reconstruction = preset.incomeTax.reconstructionTax.value;
  const reconstructionTax = Number(
    (BigInt(nationalTax) * BigInt(reconstruction.rateNumerator)) /
      BigInt(reconstruction.rateDenominator),
  );
  const preRoundedCombinedTax = add(
    [nationalTax, reconstructionTax],
    "income and reconstruction tax",
  );
  const combinedTax =
    Math.floor(
      preRoundedCombinedTax / reconstruction.finalPaymentRoundingUnitYen,
    ) * reconstruction.finalPaymentRoundingUnitYen;
  return {
    taxable,
    nationalTax,
    reconstructionTax,
    preRoundedCombinedTax,
    combinedTax,
  };
}

export function calculateTakeHome(
  plan: Readonly<TakeHomePlan>,
  member: Readonly<HouseholdMember>,
  linkedIdeco?: Readonly<{
    status:
      | "complete"
      | "invalid"
      | "incomplete"
      | "unsupported"
      | "missing-rule"
      | "out-of-range";
    annualContributionYen: number | null;
    message: string;
  }>,
  bonusInput?: TakeHomeCalculationOptions,
): TakeHomeResult {
  try {
    if (plan.memberId !== member.id) {
      return emptyResult(plan, "unsupported", "planと人物が一致しません");
    }
    if (plan.mode === "legacy-manual") {
      const annual = checked(
        plan.manualAverageMonthlyTakeHomeYen * 12,
        "legacy annual take-home",
      );
      return {
        ...emptyResult(plan, "complete", "legacy manual value"),
        annualTakeHomeYen: annual,
        averageMonthlyTakeHomeYen: plan.manualAverageMonthlyTakeHomeYen,
        warnings: ["schema v1/v2から移行した手入力値です"],
        assumptions: ["legacy-manual"],
      };
    }
    if (needsSocialInsuranceRepair(plan))
      return emptyResult(plan, "incomplete", SOCIAL_INSURANCE_PAIR_ERROR);
    let annualIdecoContributionYen = plan.deductions.annualIdecoContributionYen;
    if (plan.deductions.idecoContributionMode === "linked") {
      if (!linkedIdeco)
        return emptyResult(plan, "incomplete", "連携iDeCo計画を解決できません");
      if (
        linkedIdeco.status !== "complete" ||
        linkedIdeco.annualContributionYen === null
      ) {
        const status =
          linkedIdeco.status === "invalid" ? "incomplete" : linkedIdeco.status;
        return emptyResult(plan, status, linkedIdeco.message);
      }
      annualIdecoContributionYen = linkedIdeco.annualContributionYen;
    }
    const preset = getTakeHomeYearPreset(plan.targetYear);
    if (!preset)
      return emptyResult(
        plan,
        "missing-rule",
        "2026年以外のルールは未登録です",
      );
    if (
      !plan.employment.oneEmployerFullYearConfirmed ||
      !plan.employment.salaryIncomeOnlyConfirmed
    ) {
      return emptyResult(
        plan,
        "unsupported",
        "単一勤務先・通年在籍・給与所得のみが自動計算条件です",
      );
    }
    const annualSalary =
      plan.inputMode === "annual"
        ? plan.compensation.annualTaxableSalaryYen +
          plan.compensation.annualOtherTaxableSalaryYen
        : plan.compensation.monthlyTaxableSalaryYen * 12 +
          plan.compensation.annualOtherTaxableSalaryYen +
          plan.compensation.bonuses.reduce(
            (sum, bonus) => sum + bonus.grossYen,
            0,
          );
    checked(annualSalary, "annual salary");
    if (
      annualSalary >
      preset.incomeTax.salaryIncomeDeduction.value.supportedSalaryMaximumYen
    )
      return emptyResult(
        plan,
        "unsupported",
        "給与収入2000万円超は自動計算対象外です",
      );
    const bonusBlock = bonusInsuranceBlockReason(
      plan,
      bonusInput ?? bonusInsuranceInput(plan, member),
    );
    if (bonusBlock) return emptyResult(plan, "incomplete", bonusBlock);
    let social: SocialResult;
    if (plan.socialInsurance.mode === "unsupported-uncomputed") {
      return emptyResult(
        plan,
        "unsupported",
        "社会保険の自動計算に対応しない保険者・加入条件です",
      );
    }
    if (
      plan.socialInsurance.mode === "manual" &&
      !bonusInput?.fillBlankPremiums
    ) {
      const manual = plan.socialInsurance.manual;
      if (
        [
          manual.annualHealthInsuranceYen,
          manual.annualCareInsuranceYen,
          manual.annualAdditionalInsuranceYen,
          manual.annualPensionYen,
          manual.annualEmploymentInsuranceYen,
        ].some((value) => value === null)
      ) {
        return emptyResult(
          plan,
          "incomplete",
          "手入力の社会保険料に未入力があります",
        );
      }
      social = {
        health: manual.annualHealthInsuranceYen ?? 0,
        care: manual.annualCareInsuranceYen ?? 0,
        additional: manual.annualAdditionalInsuranceYen ?? 0,
        pension: manual.annualPensionYen ?? 0,
        employment: manual.annualEmploymentInsuranceYen ?? 0,
        appliedRules: [],
        basis: {
          employerPrefecture: null,
          healthStandardMonthlyRemunerationYen: null,
          pensionStandardMonthlyRemunerationYen: null,
          bonuses: [],
        },
      };
    } else {
      const automatic = automaticSocial(
        plan,
        preset,
        bonusInput?.useNationalHealthRate === true,
        bonusInput?.confirmedCoverageWithoutBirthDate === true,
        bonusInput?.fillBlankPremiums ? plan.socialInsurance.manual : undefined,
      );
      if ("status" in automatic)
        return emptyResult(plan, automatic.status, automatic.message);
      social = automatic;
    }
    let residentTax: number;
    if (plan.residentTax.mode === "manual-annual") {
      if (
        plan.residentTax.annualResidentTaxYen === null &&
        !plan.residentTax.zeroYenConfirmed
      ) {
        return emptyResult(
          plan,
          "incomplete",
          "住民税は手入力または0円確認が必要です",
        );
      }
      residentTax = plan.residentTax.annualResidentTaxYen ?? 0;
    } else return emptyResult(plan, "incomplete", "住民税は自動計算しません");
    const salaryIncome = salaryIncomeYenForPreset(annualSalary, preset);
    const socialTotal = add(
      [
        social.health,
        social.care,
        social.additional,
        social.pension,
        social.employment,
        plan.socialInsurance.manual.annualOtherStatutoryDeductionYen,
      ],
      "social insurance",
    );
    const beforeIdeco = taxableAndTax(
      salaryIncome,
      socialTotal,
      0,
      plan.deductions.annualOtherIncomeDeductionsYen,
      preset,
    );
    const afterIdeco = taxableAndTax(
      salaryIncome,
      socialTotal,
      annualIdecoContributionYen,
      plan.deductions.annualOtherIncomeDeductionsYen,
      preset,
    );
    const annualGross = add(
      [
        annualSalary,
        plan.inputMode === "annual"
          ? plan.compensation.annualNonTaxableCommutingYen
          : plan.compensation.monthlyNonTaxableCommutingYen * 12,
      ],
      "annual gross",
    );
    const deductions = add(
      [afterIdeco.combinedTax, residentTax, socialTotal],
      "statutory deductions",
    );
    const annualTakeHome = checkedSigned(
      annualGross - deductions,
      "annual take-home",
    );
    if (annualTakeHome < 0) {
      return emptyResult(
        plan,
        "incomplete",
        "法定控除合計が年間総支給額を上回るため手取りを計算できません",
      );
    }
    const rules = [
      preset.incomeTax.salaryIncomeDeduction,
      preset.incomeTax.basicDeduction,
      preset.incomeTax.taxableIncomeRounding,
      preset.incomeTax.brackets,
      preset.incomeTax.reconstructionTax,
      ...preset.incomeTax.incomeDeductions,
    ].map(applied);
    const notices: [TakeHomeWarningKind | null, string][] = [
      ["generalEstimate", TAKE_HOME_WARNING.generalEstimate],
      ["idecoLimitNotVerified", TAKE_HOME_WARNING.idecoLimitNotVerified],
      [null, "iDeCoによる住民税軽減額は未計算です"],
    ];
    if (
      plan.socialInsurance.standardRemunerationMode ===
      "estimate-from-remuneration"
    )
      notices.push([
        "standardRemunerationEstimated",
        TAKE_HOME_WARNING.standardRemunerationEstimated,
      ]);
    const insurancePremiumOrigins = {} as Record<
      InsurancePremium,
      InsurancePremiumOrigin
    >;
    for (const premium of Object.keys(
      insurancePremiumFields,
    ) as InsurancePremium[]) {
      const field = insurancePremiumFields[premium];
      insurancePremiumOrigins[premium] =
        (plan.socialInsurance.mode === "manual" ||
          bonusInput?.fillBlankPremiums) &&
        plan.socialInsurance.manual[field] !== null
          ? "manual"
          : premium === "care" &&
              !plan.birthDate &&
              bonusInput?.confirmedCoverageWithoutBirthDate
            ? "no-birth-date-care-excluded"
            : "estimated";
    }
    return {
      status: "complete",
      insurancePremiumOrigins,
      ...(bonusInput?.estimatedPayrollBonus
        ? {
            estimatedPayrollBonus: {
              grossYen: bonusInput.estimatedPayrollBonus.grossYen,
              month: 6 as const,
            },
          }
        : {}),
      planId: plan.id,
      memberId: plan.memberId,
      targetYear: plan.targetYear,
      annualGrossYen: annualGross,
      annualTaxableSalaryYen: annualSalary,
      annualNonTaxableCommutingYen: annualGross - annualSalary,
      salaryIncomeYen: salaryIncome,
      taxableIncomeYen: afterIdeco.taxable,
      nationalIncomeTaxYen: afterIdeco.nationalTax,
      reconstructionIncomeTaxYen: afterIdeco.reconstructionTax,
      residentTaxYen: residentTax,
      healthInsuranceYen: social.health,
      careInsuranceYen: social.care,
      additionalInsuranceYen: social.additional,
      pensionYen: social.pension,
      employmentInsuranceYen: social.employment,
      otherStatutoryDeductionYen:
        plan.socialInsurance.manual.annualOtherStatutoryDeductionYen,
      statutoryDeductionsYen: deductions,
      annualTakeHomeYen: annualTakeHome,
      averageMonthlyTakeHomeYen: Math.floor(annualTakeHome / 12),
      deductionRatePercent:
        annualGross === 0
          ? 0
          : Math.round((deductions / annualGross) * 10_000) / 100,
      incomeTaxBeforeIdecoYen: beforeIdeco.combinedTax,
      incomeTaxAfterIdecoYen: afterIdeco.combinedTax,
      incomeTaxBenefitFromIdecoYen: Math.max(
        0,
        beforeIdeco.combinedTax - afterIdeco.combinedTax,
      ),
      taxableIncomeBeforeIdecoYen: beforeIdeco.taxable,
      taxableIncomeAfterIdecoYen: afterIdeco.taxable,
      nationalIncomeTaxBeforeIdecoYen: beforeIdeco.nationalTax,
      nationalIncomeTaxAfterIdecoYen: afterIdeco.nationalTax,
      reconstructionIncomeTaxBeforeIdecoYen: beforeIdeco.reconstructionTax,
      reconstructionIncomeTaxAfterIdecoYen: afterIdeco.reconstructionTax,
      incomeTaxBeforeIdecoPreRoundedYen: beforeIdeco.preRoundedCombinedTax,
      incomeTaxAfterIdecoPreRoundedYen: afterIdeco.preRoundedCombinedTax,
      appliedRules: [...rules, ...social.appliedRules],
      socialInsuranceBasis: social.basis,
      warnings: notices.map(([, text]) => text),
      warningKinds: notices.map(([kind]) => kind),
      unsupportedConditions: [],
      assumptions: [
        "単一勤務先",
        "通年在籍",
        "給与所得のみ",
        "住民税は手入力",
        `事業所都道府県:${plan.socialInsurance.employerPrefecture ?? "手入力保険料"}`,
      ],
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("missing rule")) {
      return emptyResult(plan, "missing-rule", error.message);
    }
    return emptyResult(
      plan,
      "out-of-range",
      error instanceof Error ? error.message : "計算範囲外です",
    );
  }
}

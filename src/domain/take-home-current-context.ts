import type { AppAction, AppState, HouseholdMember } from "./state";
import {
  bonusInsuranceInput,
  bonusInsuranceInputFromState,
  confirmedBonusInsuranceTreatment,
  bonusInsuranceBlockReason,
  estimateSinglePayrollBonus,
  withDefaultBonusInsuranceTreatment,
  type BonusInsuranceInput,
} from "./take-home-bonus-insurance";
import type {
  BonusInsuranceConfirmation,
  CalculatedTakeHomePlan,
  TakeHomePlan,
  TakeHomeResult,
} from "./take-home-plan";
import {
  createCalculatedTakeHomePlan,
  usesAutomaticInsurance,
  readConfirmationScope,
  legacyEmploymentInsuranceWageField,
  needsSocialInsuranceRepair,
  SOCIAL_INSURANCE_PAIR_ERROR,
} from "./take-home-plan";
import type { PrefectureCode } from "../rules/jp/take-home/social-insurance/rules-2026";
import { calculateTakeHomeFromState } from "./take-home-linked-calculator";
import {
  createUnavailableTakeHomeResult,
  type TakeHomeCalculationOptions,
} from "./take-home-calculator";
import { calculateIdecoPlan, type IdecoPlan } from "./ideco";
import { calculatePayroll, type PayrollPlan } from "./payroll";
import {
  DEFAULT_TAKE_HOME_SUPPORTED_YEAR,
  isTakeHomeSupportedYear,
} from "./take-home-support";
import { getTakeHomeYearPreset } from "../rules/jp/take-home/year-presets";

/**
 * Provenance for the values used by the current Take-home context.  The
 * resolver intentionally keeps this separate from persisted plan data so a
 * render-time estimate cannot be mistaken for a user-confirmed setting.
 */
export interface TakeHomeEstimateProvenance {
  salary: "payroll-statutory" | "persisted-direct" | "none";
  employment: "persisted" | "confirmed" | "assumed" | "none";
  employerPrefecture:
    | "persisted"
    | "transient-explicit"
    | "member-residence-estimate"
    | "national-average"
    | "none";
  residentTax:
    | "current-year-manual"
    | "current-year-estimate"
    | "stale-manual-estimate"
    | "none";
  assumptions: readonly string[];
  warnings: readonly string[];
}

export interface TakeHomeEligibility {
  scope: string;
  oneEmployerFullYear: boolean;
  salaryIncomeOnly: boolean;
  coveredByModel: boolean;
}

export interface CurrentTakeHomeOptions {
  eligibility?: TakeHomeEligibility | undefined;
  transientPayrollScope?: string;
  confirmedPriorHealthBonus?: { key: string; yen: number };
  transientEmployerPrefecture?: PrefectureCode | null;
  transientBonusInsuranceConfirmation?: BonusInsuranceConfirmation;
  /** Confirmed Apr-Dec total of the prior year; null means unconfirmed. */
  transientPriorHealthBonusYen?: number | null;
}

export function actualPayrollForTakeHome(
  state: Readonly<AppState>,
  memberId: string,
  year: number,
): Readonly<PayrollPlan>[] {
  return state.payrollPlans.filter(
    (plan) =>
      plan.memberId === memberId &&
      plan.targetYear === year &&
      plan.active &&
      !plan.archived &&
      (!plan.origin || plan.origin.baseMonthlyYen === "actual"),
  );
}

function calculationEligibility(
  plan: Readonly<CalculatedTakeHomePlan>,
  member: Readonly<HouseholdMember>,
  bonusInput: BonusInsuranceInput | undefined,
  options: CurrentTakeHomeOptions,
  payrollBindingId?: string,
): TakeHomeEligibility | null {
  if (!usesAutomaticInsurance(plan)) return null;
  const scope = JSON.stringify([
    plan.id,
    payrollBindingId,
    bonusInput?.scope,
    member.birthDate ?? plan.birthDate,
    plan.employment.employmentType,
    plan.compensation.monthlyEmploymentInsuranceWagesYen,
    plan.bonusInsuranceConfirmation,
  ]);
  return options.eligibility?.scope === scope
    ? options.eligibility
    : {
        scope,
        oneEmployerFullYear: false,
        salaryIncomeOnly: false,
        coveredByModel: false,
      };
}

export type CurrentTakeHomeContextResolution = (
  | {
      status: "transient-preview";
      currentYear: number;
      member: Readonly<HouseholdMember>;
      payrollPlanId: string;
      payrollScope: string;
      bonusInput: BonusInsuranceInput;
      priorHealthBonusRequired: boolean;
      priorHealthBonusUnconfirmed: boolean;
      plan: CalculatedTakeHomePlan;
      result: TakeHomeResult;
      provenance: TakeHomeEstimateProvenance;
    }
  | {
      status: "persisted";
      currentYear: number;
      member: Readonly<HouseholdMember>;
      plan: TakeHomePlan;
      result: TakeHomeResult;
      source: "payroll-linked" | "direct";
      provenance: TakeHomeEstimateProvenance;
    }
  | {
      status: "disabled" | "integrity-error" | "blocked" | "unsupported-year";
      currentYear: number | null;
      member: Readonly<HouseholdMember> | null;
      plan: TakeHomePlan | null;
      result: TakeHomeResult | null;
      message: string;
      provenance: TakeHomeEstimateProvenance;
    }
) & { eligibility?: TakeHomeEligibility | null };

const EMPTY_PROVENANCE: TakeHomeEstimateProvenance = {
  salary: "none",
  employment: "none",
  employerPrefecture: "none",
  residentTax: "none",
  assumptions: [],
  warnings: [],
};

function currentYearFromReferenceDate(
  referenceDate: string | null,
): number | null {
  if (!referenceDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(referenceDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isSafeInteger(year) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return year;
}

/** A saved plan date is usable from the first birthday on the JST reference date. */
export function usablePlanBirthDate(
  birthDate: string | null,
  referenceDate: string | null,
): string | null {
  if (!birthDate || currentYearFromReferenceDate(birthDate) === null)
    return null;
  if (referenceDate === null) return birthDate;
  if (birthDate > referenceDate) return null;
  const firstBirthday = new Date(birthDate + "T00:00:00Z");
  firstBirthday.setUTCFullYear(firstBirthday.getUTCFullYear() + 1);
  return firstBirthday.toISOString().slice(0, 10) <= referenceDate
    ? birthDate
    : null;
}

function prefectureCode(value: string | undefined): PrefectureCode | null {
  if (!value || !/^JP-(?:0[1-9]|[1-3]\d|4[0-7])$/.test(value)) return null;
  return value as PrefectureCode;
}

function residentTaxFallbackWarning(
  currentYear: number,
  hasOtherIncomeDeductions: boolean,
): string {
  const suffix = hasOtherIncomeDeductions
    ? "その他所得控除は住民税概算へ自動反映していません。"
    : "その他所得控除は未反映です。";
  return `${String(currentYear)}年に支払う住民税を概算しています。前年データがないため、現在の給与・社会保険・iDeCoを前年相当として代用しています。均等割等・税額控除・扶養等は未反映です。${suffix}`;
}

/**
 * Calculate the bounded current-year cash-flow resident-tax estimate defined
 * by TASK-019.  The input salary/social/iDeCo values are current-year
 * proxies; this is deliberately not an exact municipal tax engine.
 */
export function estimateCurrentYearResidentTaxYen(options: {
  annualTaxableSalaryYen: number;
  annualSocialInsuranceYen: number;
  annualOtherStatutoryDeductionYen?: number;
  annualIdecoContributionYen: number;
  targetYear?: number;
}): number {
  const targetYear = options.targetYear ?? DEFAULT_TAKE_HOME_SUPPORTED_YEAR;
  const preset = getTakeHomeYearPreset(targetYear);
  if (!preset) {
    throw new Error(
      `take-home year preset is not registered for ${String(targetYear)}`,
    );
  }
  const annualOtherStatutoryDeductionYen =
    options.annualOtherStatutoryDeductionYen ?? 0;
  for (const [field, value] of Object.entries({
    annualTaxableSalaryYen: options.annualTaxableSalaryYen,
    annualSocialInsuranceYen: options.annualSocialInsuranceYen,
    annualOtherStatutoryDeductionYen,
    annualIdecoContributionYen: options.annualIdecoContributionYen,
  })) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`${field} must be a non-negative safe integer`);
  }
  const residentTaxRule = preset.residentTaxEstimate;
  const salaryIncome = residentTaxRule.salaryIncomeForPriorYear(
    options.annualTaxableSalaryYen,
  );
  const totalDeductions =
    BigInt(options.annualSocialInsuranceYen) +
    BigInt(annualOtherStatutoryDeductionYen) +
    BigInt(options.annualIdecoContributionYen) +
    BigInt(residentTaxRule.basicDeductionYen);
  const taxableBase =
    BigInt(salaryIncome) > totalDeductions
      ? BigInt(salaryIncome) - totalDeductions
      : 0n;
  const roundedTaxable =
    (taxableBase / BigInt(residentTaxRule.taxableRoundingUnitYen)) *
    BigInt(residentTaxRule.taxableRoundingUnitYen);
  return Number(
    (roundedTaxable * BigInt(residentTaxRule.rateNumerator)) /
      BigInt(residentTaxRule.rateDenominator),
  );
}

function linkedIdecoContribution(
  state: Readonly<AppState>,
  plan: Readonly<CalculatedTakeHomePlan>,
  member: Readonly<HouseholdMember>,
  referenceDate: string | null,
): number {
  if (plan.deductions.idecoContributionMode !== "linked")
    return plan.deductions.annualIdecoContributionYen;
  const linked = state.idecoPlans.find(
    (candidate) => candidate.id === plan.deductions.linkedIdecoPlanId,
  );
  if (!linked || linked.memberId !== plan.memberId || !linked.active) return 0;
  const scenario = state.investmentScenarios.find(
    (candidate) => candidate.id === linked.activeScenarioId,
  );
  const result = calculateIdecoPlan(linked, scenario, member, {
    taxYear: plan.targetYear,
    referenceDate,
  });
  return result.status === "complete"
    ? (result.annualPaidContributionYen ?? 0)
    : 0;
}

/** Also used by the display-only estimate of the synced screen. */
export function calculatePlanWithResidentTaxEstimate(
  state: Readonly<AppState>,
  plan: Readonly<CalculatedTakeHomePlan>,
  member: Readonly<HouseholdMember>,
  referenceDate: string | null,
  currentYear: number,
  use: {
    transient?: boolean;
    eligibility?: TakeHomeEligibility | null;
    example?: boolean;
    datedReceipt?: boolean;
    checkCurrentPlanBirthDate?: boolean;
    priorHealthBonusYen?: number;
  },
  bonusInput = bonusInsuranceInputFromState(state, plan, member) ?? undefined,
): {
  result: TakeHomeResult;
  plan: CalculatedTakeHomePlan;
  provenance: TakeHomeEstimateProvenance;
} {
  const workingPlan = structuredClone(plan) as CalculatedTakeHomePlan;
  const assumptions: string[] = [];
  const warnings: string[] = [];

  if (member.birthDate) {
    if (workingPlan.birthDate !== member.birthDate)
      warnings.push("生年月日はプロフィールから参照しています。");
    workingPlan.birthDate = member.birthDate;
  } else {
    if (
      use.checkCurrentPlanBirthDate &&
      !use.datedReceipt &&
      referenceDate !== null
    )
      workingPlan.birthDate = usablePlanBirthDate(
        workingPlan.birthDate,
        referenceDate,
      );
    if (workingPlan.birthDate)
      warnings.push("生年月日は保存済み計算プランから参照しています。");
  }

  const insurance = workingPlan.socialInsurance;
  const automatic = usesAutomaticInsurance(workingPlan);
  const fillBlankPremiums =
    automatic && insurance.mode === "manual" && !use.datedReceipt;
  if (fillBlankPremiums) {
    insurance.mode = "kyokai-auto";
    insurance.standardRemunerationMode =
      insurance.standardMonthlyRemunerationYen === null
        ? "estimate-from-remuneration"
        : "exact-standard-remuneration";
  }
  let employerPrefecture = prefectureCode(
    insurance.employerPrefecture ?? undefined,
  );
  if (automatic && !insurance.employerPrefecture) {
    employerPrefecture = prefectureCode(member.residencePrefecture);
    if (employerPrefecture) {
      insurance.employerPrefecture = employerPrefecture;
      warnings.push(
        "事業所都道府県は居住地から仮設定しています（保存されません）。",
      );
    }
  }
  const useNationalHealthRate =
    automatic && !insurance.employerPrefecture && !use.datedReceipt;
  const employerSource: TakeHomeEstimateProvenance["employerPrefecture"] =
    employerPrefecture
      ? plan.socialInsurance.employerPrefecture
        ? use.transient
          ? "transient-explicit"
          : "persisted"
        : "member-residence-estimate"
      : useNationalHealthRate
        ? "national-average"
        : "none";

  // In the supported year the two saved employment flags default to true.
  // A saved false retains the existing exclusion. Screen confirmation supplies
  // provenance only and never changes the amount or the stored employment.
  const useCurrentAssumptions = automatic && !use.example && !use.datedReceipt;
  if (
    useCurrentAssumptions &&
    (!plan.employment.oneEmployerFullYearConfirmed ||
      !plan.employment.salaryIncomeOnlyConfirmed)
  )
    return {
      result: createUnavailableTakeHomeResult(
        plan,
        "単一勤務先・通年在籍・給与所得のみ以外は自動計算の対象外です。",
        "unsupported",
      ),
      plan: workingPlan,
      provenance: { ...EMPTY_PROVENANCE, employerPrefecture: employerSource },
    };

  const employmentOrigin = use.example
    ? "assumed"
    : useCurrentAssumptions
      ? use.eligibility?.oneEmployerFullYear && use.eligibility.salaryIncomeOnly
        ? "confirmed"
        : "assumed"
      : "persisted";

  // An annual-entry placeholder can look like a real date. Keep the original
  // rows and confirmation key for validation, project only the payment used
  // by the calculator, and never create a schedule from the projected date.
  const estimatedPayrollBonus =
    automatic && !use.example && !use.datedReceipt && bonusInput
      ? estimateSinglePayrollBonus(plan, bonusInput, currentYear)
      : undefined;
  const linkedPriorRequired =
    automatic &&
    !use.example &&
    !use.datedReceipt &&
    bonusInput?.payrollLinked &&
    !estimatedPayrollBonus &&
    hasEarlyBonus(bonusInput);
  const multiplePositiveBonuses =
    (bonusInput?.bonuses.filter(({ grossYen }) => grossYen > 0).length ?? 0) >
    1;
  if (
    linkedPriorRequired &&
    multiplePositiveBonuses &&
    (!plan.bonusInsuranceConfirmation ||
      confirmedBonusInsuranceTreatment(plan, bonusInput) === "ordinary")
  ) {
    // Check the dated rows before asking for the prior total. This provisional
    // ordinary category is used only for validation when there is no declaration.
    const validationPlan: CalculatedTakeHomePlan =
      plan.bonusInsuranceConfirmation
        ? workingPlan
        : {
            ...workingPlan,
            bonusInsuranceConfirmation: {
              treatment: "ordinary",
              scope: bonusInput.scope,
            },
          };
    const bonusBlock = bonusInsuranceBlockReason(validationPlan, bonusInput);
    if (bonusBlock)
      return {
        result: createUnavailableTakeHomeResult(plan, bonusBlock),
        plan: workingPlan,
        provenance: { ...EMPTY_PROVENANCE, employerPrefecture: employerSource },
      };
    const savedPrior =
      confirmedBonusInsuranceTreatment(plan, bonusInput) === "ordinary" &&
      insurance.healthBonusPriorFiscalYearCumulativeYen > 0
        ? insurance.healthBonusPriorFiscalYearCumulativeYen
        : undefined;
    const prior = use.priorHealthBonusYen ?? savedPrior;
    if (prior === undefined) {
      return {
        result: createUnavailableTakeHomeResult(
          plan,
          "1〜3月の賞与があるため、前年4〜12月の健康保険標準賞与累計の確認が必要です。",
        ),
        plan: workingPlan,
        provenance: { ...EMPTY_PROVENANCE, employerPrefecture: employerSource },
      };
    }
    insurance.healthBonusPriorFiscalYearCumulativeYen = prior;
  }
  if (estimatedPayrollBonus)
    assumptions.push(
      "連携賞与は明細未確認の年額を6月の通常賞与1回として概算しています。",
    );
  if (
    automatic &&
    !workingPlan.birthDate &&
    useCurrentAssumptions &&
    (!fillBlankPremiums || insurance.manual.annualCareInsuranceYen === null)
  )
    assumptions.push(
      "生年月日未入力のため、空欄の介護保険料は非該当として概算しています。",
    );
  const calculationInput: TakeHomeCalculationOptions | undefined = bonusInput
    ? {
        ...bonusInput,
        useNationalHealthRate,
        fillBlankPremiums,
        assumeNoCareWithoutBirthDate: useCurrentAssumptions,
        ...(estimatedPayrollBonus ? { estimatedPayrollBonus } : {}),
      }
    : undefined;

  const hasMatchingManualResidentTax =
    workingPlan.residentTax.mode === "manual-annual" &&
    (workingPlan.residentTax.annualResidentTaxYen !== null ||
      workingPlan.residentTax.zeroYenConfirmed) &&
    workingPlan.residentTax.assessmentYear === currentYear;
  let residentTaxMode: TakeHomeEstimateProvenance["residentTax"];
  let baseResult: TakeHomeResult;
  const withBonusDefault = (candidate: CalculatedTakeHomePlan) => {
    if (!bonusInput) return candidate;
    if (
      (estimatedPayrollBonus ||
        (linkedPriorRequired && use.priorHealthBonusYen !== undefined)) &&
      !candidate.bonusInsuranceConfirmation
    )
      return {
        ...candidate,
        bonusInsuranceConfirmation: {
          treatment: "ordinary" as const,
          scope: bonusInput.scope,
        },
      };
    return withDefaultBonusInsuranceTreatment(candidate, bonusInput);
  };
  if (hasMatchingManualResidentTax) {
    baseResult = calculateTakeHomeFromState(
      state,
      withBonusDefault(workingPlan),
      member,
      referenceDate,
      calculationInput,
    );
    residentTaxMode = "current-year-manual";
    assumptions.push(`住民税:手入力（${String(currentYear)}年度）`);
  } else {
    const staleManualYear =
      workingPlan.residentTax.mode === "manual-annual" &&
      workingPlan.residentTax.assessmentYear !== currentYear;
    if (staleManualYear) {
      warnings.push(
        `手入力住民税は${String(workingPlan.residentTax.assessmentYear)}年度のため、${String(currentYear)}年の概算には使用していません。`,
      );
    }
    const zeroResidentPlan = structuredClone(workingPlan);
    zeroResidentPlan.residentTax = {
      ...zeroResidentPlan.residentTax,
      mode: "manual-annual",
      assessmentYear: currentYear,
      annualResidentTaxYen: 0,
      zeroYenConfirmed: true,
    };
    baseResult = calculateTakeHomeFromState(
      state,
      withBonusDefault(zeroResidentPlan),
      member,
      referenceDate,
      calculationInput,
    );
    residentTaxMode = staleManualYear
      ? "stale-manual-estimate"
      : "current-year-estimate";
  }

  if (
    residentTaxMode === "current-year-manual" ||
    baseResult.status !== "complete"
  ) {
    return {
      result: {
        ...baseResult,
        warnings: [...baseResult.warnings, ...warnings],
        assumptions: [...baseResult.assumptions, ...assumptions],
      },
      plan: workingPlan,
      provenance: {
        salary: "persisted-direct",
        employment: employmentOrigin,
        employerPrefecture: employerSource,
        residentTax: residentTaxMode,
        assumptions,
        warnings,
      },
    };
  }

  const annualSocialInsuranceYen = [
    baseResult.healthInsuranceYen,
    baseResult.careInsuranceYen,
    baseResult.additionalInsuranceYen,
    baseResult.pensionYen,
    baseResult.employmentInsuranceYen,
  ].reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const annualOtherStatutoryDeductionYen =
    baseResult.otherStatutoryDeductionYen;
  const annualIdecoContributionYen = linkedIdecoContribution(
    state,
    workingPlan,
    member,
    referenceDate,
  );
  const annualTaxableSalaryYen = baseResult.annualTaxableSalaryYen ?? 0;
  const residentTax = estimateCurrentYearResidentTaxYen({
    annualTaxableSalaryYen,
    annualSocialInsuranceYen,
    annualOtherStatutoryDeductionYen,
    annualIdecoContributionYen,
    targetYear: currentYear,
  });
  const estimatedPlan = structuredClone(workingPlan);
  estimatedPlan.residentTax = {
    ...estimatedPlan.residentTax,
    mode: "manual-annual",
    assessmentYear: currentYear,
    annualResidentTaxYen: residentTax,
    zeroYenConfirmed: residentTax === 0,
  };
  const result = calculateTakeHomeFromState(
    state,
    withBonusDefault(estimatedPlan),
    member,
    referenceDate,
    calculationInput,
  );
  const fallbackWarning = residentTaxFallbackWarning(
    currentYear,
    workingPlan.deductions.annualOtherIncomeDeductionsYen > 0,
  );
  warnings.push(fallbackWarning);
  assumptions.push(
    `住民税は${String(currentYear)}年支払額の概算（前年データの代わりに現在の給与・社会保険・iDeCoを使用）`,
    "配偶者・扶養控除はモデル化していません",
  );
  return {
    result: {
      ...result,
      // The estimate is calculated through a temporary manual-zero/estimate
      // plan so strict primitives remain unchanged.  Remove that temporary
      // label before presenting provenance to callers.
      // Only append to warnings: warningKinds is matched to them by position.
      warnings: [...result.warnings, ...warnings],
      assumptions: [
        ...result.assumptions.filter(
          (assumption) => assumption !== "住民税は手入力",
        ),
        ...assumptions,
      ],
    },
    plan: estimatedPlan,
    provenance: {
      salary: "persisted-direct",
      employment: employmentOrigin,
      employerPrefecture: employerSource,
      residentTax: residentTaxMode,
      assumptions,
      warnings,
    },
  };
}

function hasEarlyBonus(input: BonusInsuranceInput): boolean {
  return input.bonuses.some(
    ({ grossYen, socialInsuranceEligible, paymentDate }) =>
      grossYen > 0 &&
      socialInsuranceEligible &&
      Number(paymentDate.slice(5, 7)) <= 3,
  );
}

function transientPlanFromPayroll(
  member: Readonly<HouseholdMember>,
  payrollPlan: Readonly<AppState["payrollPlans"][number]>,
  currentYear: number,
  explicitEmployerPrefecture: PrefectureCode | null,
  priorHealthBonusYen: number | null,
): CalculatedTakeHomePlan {
  const preset = getTakeHomeYearPreset(currentYear);
  if (!preset) {
    throw new Error(
      `take-home year preset is not registered for ${String(currentYear)}`,
    );
  }
  const previewDefaults = preset.defaults.payrollPreview;
  const payroll = calculatePayroll(payrollPlan);
  const plan = createCalculatedTakeHomePlan({
    id: `transient-take-home:${member.id}:${String(currentYear)}`,
    memberId: member.id,
    targetYear: currentYear,
    birthDate: member.birthDate ?? null,
    residencePrefecture: prefectureCode(member.residencePrefecture),
  });
  plan.inputMode = previewDefaults.inputMode;
  const bonuses = structuredClone(payrollPlan.bonuses);
  const positive = bonuses.filter((bonus) => bonus.grossYen > 0);
  if (
    positive.length === 1 &&
    positive[0]?.paymentDetails === undefined &&
    positive[0]
  ) {
    positive[0].paymentDetails = "unverified";
  }
  plan.compensation = {
    annualTaxableSalaryYen: payroll.annualTaxableSalaryYen,
    annualNonTaxableCommutingYen: payroll.annualNonTaxableCommutingYen,
    monthlyTaxableSalaryYen: payroll.monthlyTaxableSalaryYen,
    monthlyNonTaxableCommutingYen: payroll.monthlyNonTaxableCommutingYen,
    annualOtherTaxableSalaryYen: 0,
    bonuses,
    monthlyEmploymentInsuranceWagesYen: null,
    ...legacyEmploymentInsuranceWageField(null),
  };
  plan.employment.oneEmployerFullYearConfirmed =
    previewDefaults.employment.oneEmployerFullYearConfirmed;
  plan.employment.salaryIncomeOnlyConfirmed =
    previewDefaults.employment.salaryIncomeOnlyConfirmed;
  plan.employment.employmentInsuranceCategory =
    previewDefaults.employment.employmentInsuranceCategory;
  // A residence-derived fallback is applied only to a calculation clone in
  // calculatePlanWithResidentTaxEstimate.  Only a value explicitly selected
  // in the normal UI may enter the plan that can later be persisted.
  plan.socialInsurance.employerPrefecture = explicitEmployerPrefecture;
  if (priorHealthBonusYen !== null)
    plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen =
      priorHealthBonusYen;
  plan.socialInsurance.monthlyRemunerationYen =
    payroll.monthlyTaxableSalaryYen + payroll.monthlyNonTaxableCommutingYen;
  plan.residentTax.assessmentYear =
    currentYear + previewDefaults.residentTaxAssessmentYearOffset;
  return plan;
}

function blockedResolution(
  status: "integrity-error" | "blocked" | "unsupported-year" | "disabled",
  currentYear: number | null,
  member: Readonly<HouseholdMember> | null,
  message: string,
  plan: TakeHomePlan | null = null,
): CurrentTakeHomeContextResolution {
  return {
    status,
    currentYear,
    member,
    plan,
    result: plan ? createUnavailableTakeHomeResult(plan, message) : null,
    message,
    provenance: EMPTY_PROVENANCE,
  };
}

/**
 * Resolve the read-only self/current-year Take-home context.  This function
 * never dispatches, inserts, binds, reactivates, or otherwise mutates state.
 */
export function resolveCurrentTakeHomeContext(
  state: Readonly<AppState>,
  referenceDate: string | null,
  options: CurrentTakeHomeOptions = {},
  exampleOnly = false,
): CurrentTakeHomeContextResolution {
  const currentYear = currentYearFromReferenceDate(referenceDate);
  if (currentYear === null)
    return blockedResolution(
      "blocked",
      null,
      null,
      "基準日が未設定または不正です。",
    );
  const selfMembers = state.members.filter(
    (member) => member.role === "self" && member.active,
  );
  if (selfMembers.length !== 1)
    return blockedResolution(
      "integrity-error",
      currentYear,
      null,
      "有効な本人が1人に解決できません。",
    );
  const member = selfMembers[0];
  if (!member) throw new Error("self member resolution failed");
  if (!isTakeHomeSupportedYear(currentYear))
    return blockedResolution(
      "unsupported-year",
      currentYear,
      member,
      `${String(currentYear)}年の手取り計算ルールは未登録です。別の年へ自動変更していません。`,
    );

  const sameYearCalculatedPlans = state.takeHomePlans.filter(
    (plan): plan is CalculatedTakeHomePlan =>
      plan.mode === "calculated" &&
      plan.memberId === member.id &&
      plan.targetYear === currentYear,
  );
  const activePlans = sameYearCalculatedPlans.filter((plan) => plan.active);
  if (activePlans.length > 1)
    return blockedResolution(
      "integrity-error",
      currentYear,
      member,
      "同じ人物・対象年の有効な手取り計算プランが複数あります。",
    );
  if (activePlans.length === 1) {
    const plan = activePlans[0];
    if (!plan) throw new Error("active take-home plan resolution failed");
    if (needsSocialInsuranceRepair(plan)) {
      return blockedResolution(
        "blocked",
        currentYear,
        member,
        SOCIAL_INSURANCE_PAIR_ERROR,
        plan,
      );
    }
    const bindings = state.takeHomeCompensationBindings.filter(
      (binding) => binding.active && binding.takeHomePlanId === plan.id,
    );
    if (bindings.length > 1)
      return blockedResolution(
        "integrity-error",
        currentYear,
        member,
        "給与連携が複数あるため手取りを計算できません。",
        plan,
      );
    const source = bindings.length === 1 ? "payroll-linked" : "direct";
    if (bindings.length === 1) {
      const binding = bindings[0];
      const payroll = state.payrollPlans.find(
        (candidate) => candidate.id === binding?.payrollPlanId,
      );
      const activeSources = state.payrollPlans.filter(
        (candidate) =>
          !candidate.archived &&
          candidate.active &&
          candidate.memberId === member.id &&
          candidate.targetYear === currentYear,
      );
      if (
        !payroll ||
        payroll.archived ||
        !payroll.active ||
        payroll.memberId !== member.id ||
        payroll.targetYear !== currentYear ||
        activeSources.length !== 1 ||
        activeSources[0]?.id !== payroll.id
      ) {
        return blockedResolution(
          "blocked",
          currentYear,
          member,
          "給与連携元が見つからないか、人物・対象年・有効な給与計画が一致しません。詳細設定から明示的に修復してください。",
          plan,
        );
      }
    }
    const bonusInput =
      bonusInsuranceInputFromState(state, plan, member) ?? undefined;
    const eligibility = calculationEligibility(
      plan,
      member,
      bonusInput,
      options,
      bindings[0]?.payrollPlanId,
    );
    const priorKey = JSON.stringify([plan.id, bonusInput?.scope]);
    const prior = options.confirmedPriorHealthBonus;
    const resolved = calculatePlanWithResidentTaxEstimate(
      state,
      plan,
      member,
      referenceDate,
      currentYear,
      {
        eligibility,
        checkCurrentPlanBirthDate: true,
        ...(prior?.key === priorKey ? { priorHealthBonusYen: prior.yen } : {}),
      },
      bonusInput,
    );
    const sourceProvenance = {
      ...resolved.provenance,
      salary:
        source === "payroll-linked" ? "payroll-statutory" : "persisted-direct",
    } as TakeHomeEstimateProvenance;
    return {
      status: "persisted",
      currentYear,
      member,
      plan,
      result: resolved.result,
      source,
      eligibility,
      provenance: sourceProvenance,
    };
  }

  const activeLegacyPlans = state.takeHomePlans.filter(
    (plan) =>
      plan.mode === "legacy-manual" &&
      plan.active &&
      plan.memberId === member.id &&
      (plan.targetYear === currentYear || plan.targetYear === null),
  );
  if (activeLegacyPlans.length > 1)
    return blockedResolution(
      "integrity-error",
      currentYear,
      member,
      "本人・現在年に適用できる移行済み手入力値が複数あります。詳細設定から明示的に整理してください。",
    );
  if (activeLegacyPlans.length === 1) {
    const plan = activeLegacyPlans[0];
    if (!plan) throw new Error("legacy take-home plan resolution failed");
    return {
      status: "persisted",
      currentYear,
      member,
      plan,
      result: calculateTakeHomeFromState(state, plan, member, referenceDate),
      source: "direct",
      provenance: {
        salary: "persisted-direct",
        employment: "none",
        employerPrefecture: "none",
        residentTax: "none",
        assumptions: ["移行済みの手入力月間手取りを使用"],
        warnings: [
          "移行済み手入力値を保持しています。給与計算へ自動置換していません。",
        ],
      },
    };
  }

  if (sameYearCalculatedPlans.length > 1)
    return blockedResolution(
      "disabled",
      currentYear,
      member,
      "同じ人物・対象年の無効な手取り計算プランが複数あります。「既存データ / 上級者」で各プランを確認してください。",
    );
  if (sameYearCalculatedPlans.length === 1)
    return blockedResolution(
      "disabled",
      currentYear,
      member,
      "計算プランが無効です。詳細設定から明示的に再有効化してください。",
      sameYearCalculatedPlans[0] ?? null,
    );

  const payrollCandidates = state.payrollPlans.filter(
    (plan) =>
      !plan.archived &&
      plan.active &&
      plan.memberId === member.id &&
      plan.targetYear === currentYear,
  );
  if (payrollCandidates.length !== 1)
    return blockedResolution(
      payrollCandidates.length === 0 ? "blocked" : "integrity-error",
      currentYear,
      member,
      payrollCandidates.length === 0
        ? "本人・現在年の有効な給与計算が見つかりません。給与計算タブで作成してください。"
        : "本人・現在年の有効な給与計算が複数あるため、自動選択できません。",
    );
  const payrollPlan = payrollCandidates[0];
  if (!payrollPlan) throw new Error("payroll preview source resolution failed");
  const payrollScope = JSON.stringify([
    member.id,
    member.birthDate,
    member.residencePrefecture,
    payrollPlan,
  ]);
  const previewOptions =
    options.transientPayrollScope === undefined ||
    options.transientPayrollScope === payrollScope
      ? options
      : {};
  let previewPlan: CalculatedTakeHomePlan;
  try {
    previewPlan = transientPlanFromPayroll(
      member,
      payrollPlan,
      currentYear,
      previewOptions.transientEmployerPrefecture ?? null,
      previewOptions.transientPriorHealthBonusYen ?? null,
    );
  } catch (error) {
    return blockedResolution(
      "blocked",
      currentYear,
      member,
      `給与計算結果を利用できません。${error instanceof Error ? ` ${error.message}` : ""}`,
    );
  }
  const bonusInput = bonusInsuranceInput(previewPlan, member, payrollPlan);
  const confirmation = previewOptions.transientBonusInsuranceConfirmation;
  if (
    confirmation &&
    readConfirmationScope(confirmation.scope).scope === bonusInput.scope
  )
    previewPlan.bonusInsuranceConfirmation = confirmation;
  else if (confirmation && confirmation.treatment !== "ordinary")
    previewPlan.bonusInsuranceConfirmation = {
      treatment: confirmation.treatment,
      scope: "invalidated",
    };
  const eligibility = calculationEligibility(
    previewPlan,
    member,
    bonusInput,
    options,
  );
  const resolved = calculatePlanWithResidentTaxEstimate(
    state,
    previewPlan,
    member,
    referenceDate,
    currentYear,
    {
      eligibility,
      transient: true,
      example: exampleOnly,
      ...(typeof previewOptions.transientPriorHealthBonusYen === "number"
        ? { priorHealthBonusYen: previewOptions.transientPriorHealthBonusYen }
        : {}),
    },
    bonusInput,
  );
  // Jan-Mar bonuses share the health-insurance cap with the prior Apr-Dec
  // total, so an unconfirmed total must never look like a confirmed 0 yen.
  const priorHealthBonusRequired =
    !estimateSinglePayrollBonus(previewPlan, bonusInput, currentYear) &&
    hasEarlyBonus(bonusInput);
  const priorHealthBonusUnconfirmed =
    priorHealthBonusRequired &&
    (previewOptions.transientPriorHealthBonusYen ?? null) === null;
  return {
    status: "transient-preview",
    currentYear,
    member,
    payrollPlanId: payrollPlan.id,
    payrollScope,
    bonusInput,
    priorHealthBonusRequired,
    priorHealthBonusUnconfirmed,
    plan: previewPlan,
    eligibility,
    result:
      priorHealthBonusUnconfirmed && resolved.result.status === "complete"
        ? createUnavailableTakeHomeResult(
            previewPlan,
            "前年4〜12月の健康保険標準賞与累計が未確認のため、手取りは未計算です。累計額を入力するか、累計なし（0円）を確認してください。",
          )
        : resolved.result,
    provenance: {
      ...resolved.provenance,
      salary: "payroll-statutory",
    },
  };
}

/** End confirmations on committed changes, including change-then-revert. */
export function invalidateTakeHomeConfirmations(
  state: Readonly<AppState>,
  date: string,
  options: CurrentTakeHomeOptions,
): void {
  if (
    !options.eligibility &&
    !options.transientPayrollScope &&
    !options.confirmedPriorHealthBonus
  )
    return;
  const context = resolveCurrentTakeHomeContext(state, date, options);
  if (options.eligibility?.scope !== context.eligibility?.scope)
    delete options.eligibility;
  if (options.confirmedPriorHealthBonus) {
    const input =
      context.status === "persisted" && context.plan.mode === "calculated"
        ? bonusInsuranceInputFromState(state, context.plan, context.member)
        : null;
    if (
      !input ||
      JSON.stringify([context.plan?.id, input.scope]) !==
        options.confirmedPriorHealthBonus.key
    )
      delete options.confirmedPriorHealthBonus;
  }
  if (
    context.status !== "transient-preview" ||
    context.payrollScope !== options.transientPayrollScope
  ) {
    delete options.transientPayrollScope;
    delete options.transientEmployerPrefecture;
    delete options.transientPriorHealthBonusYen;
    delete options.transientBonusInsuranceConfirmation;
  }
}

/** Build the only action allowed to persist a brand-new Payroll preview. */
export function createTakeHomePreviewPersistenceAction(
  resolution: Extract<
    CurrentTakeHomeContextResolution,
    { status: "transient-preview" }
  >,
): AppAction {
  return {
    type: "add-take-home-plan-with-payroll-binding",
    plan: structuredClone(resolution.plan),
    payrollPlanId: resolution.payrollPlanId,
  };
}

export interface IdecoTaxBenefitComparison {
  taxYear: number | null;
  incomeTaxBenefitYen: number | null;
  residentTaxBeforeIdecoYen: number | null;
  residentTaxAfterIdecoYen: number | null;
  residentTaxBenefitYen: number | null;
  totalTaxBenefitYen: number | null;
  residentTaxEstimateSelected: boolean;
  messages: string[];
  assumptions: string[];
}

function emptyIdecoTaxBenefitComparison(
  taxYear: number | null,
  residentTaxEstimateSelected: boolean,
  messages: string[],
): IdecoTaxBenefitComparison {
  return {
    taxYear,
    incomeTaxBenefitYen: null,
    residentTaxBeforeIdecoYen: null,
    residentTaxAfterIdecoYen: null,
    residentTaxBenefitYen: null,
    totalTaxBenefitYen: null,
    residentTaxEstimateSelected,
    messages,
    assumptions: [],
  };
}

/**
 * Calculate the display-only iDeCo tax benefit comparison (CALCULATIONS §5).
 * Resident tax benefit is computed only when explicitly opted in by the user
 * in the iDeCo view; it never mutates AppState or uses manual resident tax
 * entries to infer a difference.
 */
export function calculateIdecoTaxBenefitComparison(
  state: Readonly<AppState>,
  plan: Readonly<IdecoPlan>,
  member: Readonly<HouseholdMember>,
  referenceDate: string | null,
  options: {
    includeResidentTaxEstimate: boolean;
    taxYear?: number;
  },
): IdecoTaxBenefitComparison {
  const taxYear =
    options.taxYear ?? currentYearFromReferenceDate(referenceDate);
  const selected = options.includeResidentTaxEstimate;
  if (
    referenceDate === null ||
    taxYear === null ||
    !Number.isSafeInteger(taxYear)
  ) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "税計算の基準日が未設定または不正のため、税負担軽減額は未算出です。",
    ]);
  }
  if (!isTakeHomeSupportedYear(taxYear)) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      `${String(taxYear)}年の手取り計算ルールは未登録のため、税負担軽減額は未算出です。`,
    ]);
  }
  if (!member.active || plan.memberId !== member.id || !plan.active) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "有効な対象人物・iDeCo計画でないため、税負担軽減額は未算出です。",
    ]);
  }
  const scenario = state.investmentScenarios.find(
    (candidate) => candidate.id === plan.activeScenarioId,
  );
  const idecoResult = calculateIdecoPlan(plan, scenario, member, {
    taxYear,
    referenceDate,
  });
  if (
    idecoResult.status !== "complete" ||
    idecoResult.annualPaidContributionYen === null
  ) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "iDeCoの税年掛金根拠が確定していないため、税負担軽減額は未算出です。",
    ]);
  }
  const activeCalculatedPlans = state.takeHomePlans.filter(
    (candidate): candidate is CalculatedTakeHomePlan =>
      candidate.mode === "calculated" &&
      candidate.active &&
      candidate.memberId === plan.memberId &&
      candidate.targetYear === taxYear,
  );
  if (activeCalculatedPlans.length > 1) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "同じ人物・対象年の有効な手取り計算プランが複数あり一意に特定できないため、税負担軽減額は未算出です。",
    ]);
  }
  const linkedPlans = activeCalculatedPlans.filter(
    (candidate) =>
      candidate.deductions.idecoContributionMode === "linked" &&
      candidate.deductions.linkedIdecoPlanId === plan.id,
  );
  if (linkedPlans.length !== 1) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "同一人物・対象年の有効な手取り計算プランと一意に連携されていないため、税負担軽減額は未算出です。",
    ]);
  }
  const linkedTakeHome = linkedPlans[0];
  if (!linkedTakeHome) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "連携手取り計算プランを解決できないため、税負担軽減額は未算出です。",
    ]);
  }
  const hasManualResidentTax =
    linkedTakeHome.residentTax.mode === "manual-annual" &&
    (linkedTakeHome.residentTax.annualResidentTaxYen !== null ||
      linkedTakeHome.residentTax.zeroYenConfirmed);
  let takeHomeResult = calculateTakeHomeFromState(
    state,
    linkedTakeHome,
    member,
    referenceDate,
  );
  if (!hasManualResidentTax && takeHomeResult.status === "incomplete") {
    const zeroResidentPlan = structuredClone(linkedTakeHome);
    zeroResidentPlan.residentTax = {
      ...zeroResidentPlan.residentTax,
      mode: "manual-annual",
      assessmentYear: taxYear,
      annualResidentTaxYen: 0,
      zeroYenConfirmed: true,
    };
    takeHomeResult = calculateTakeHomeFromState(
      state,
      zeroResidentPlan,
      member,
      referenceDate,
    );
  }
  if (
    takeHomeResult.status !== "complete" ||
    takeHomeResult.incomeTaxBenefitFromIdecoYen === null ||
    takeHomeResult.annualTaxableSalaryYen === null
  ) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      takeHomeResult.warnings[0] ??
        "連携手取り計算が未完了のため、税負担軽減額は未算出です。",
    ]);
  }
  const incomeTaxBenefitYen = takeHomeResult.incomeTaxBenefitFromIdecoYen;
  if (!selected) {
    return {
      taxYear,
      incomeTaxBenefitYen,
      residentTaxBeforeIdecoYen: null,
      residentTaxAfterIdecoYen: null,
      residentTaxBenefitYen: null,
      totalTaxBenefitYen: null,
      residentTaxEstimateSelected: false,
      messages: [
        "住民税の軽減額は未選択のため未算出です。前年情報不足の簡易仮定に同意する場合のみ「住民税の軽減額も概算する」を選択してください。",
      ],
      assumptions: [],
    };
  }
  const annualSocialInsuranceYen = [
    takeHomeResult.healthInsuranceYen,
    takeHomeResult.careInsuranceYen,
    takeHomeResult.additionalInsuranceYen,
    takeHomeResult.pensionYen,
    takeHomeResult.employmentInsuranceYen,
  ].reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const annualOtherStatutoryDeductionYen =
    takeHomeResult.otherStatutoryDeductionYen;
  const residentTaxBeforeIdecoYen = estimateCurrentYearResidentTaxYen({
    annualTaxableSalaryYen: takeHomeResult.annualTaxableSalaryYen,
    annualSocialInsuranceYen,
    annualOtherStatutoryDeductionYen,
    annualIdecoContributionYen: 0,
    targetYear: taxYear,
  });
  const residentTaxAfterIdecoYen = estimateCurrentYearResidentTaxYen({
    annualTaxableSalaryYen: takeHomeResult.annualTaxableSalaryYen,
    annualSocialInsuranceYen,
    annualOtherStatutoryDeductionYen,
    annualIdecoContributionYen: idecoResult.annualPaidContributionYen,
    targetYear: taxYear,
  });
  const residentTaxBenefitYen = Math.max(
    0,
    residentTaxBeforeIdecoYen - residentTaxAfterIdecoYen,
  );
  const totalTaxBenefitYen = incomeTaxBenefitYen + residentTaxBenefitYen;
  if (!Number.isSafeInteger(totalTaxBenefitYen)) {
    return emptyIdecoTaxBenefitComparison(taxYear, selected, [
      "総税軽減額が安全整数範囲を超えたため未算出です。",
    ]);
  }
  return {
    taxYear,
    incomeTaxBenefitYen,
    residentTaxBeforeIdecoYen,
    residentTaxAfterIdecoYen,
    residentTaxBenefitYen,
    totalTaxBenefitYen,
    residentTaxEstimateSelected: true,
    messages: [
      "住民税軽減額は前年情報不足の簡易仮定（当年の給与・社会保険・他の法定控除・iDeCo掛金を使用）による概算です。手入力の住民税額や実際の決定通知額とは別であり、差が生じます。",
      "住民税概算には均等割等・税額控除・扶養等・その他所得控除は含まれていません。",
    ],
    assumptions: [
      `住民税軽減額の概算: ${String(taxYear)}年の給与・社会保険・他の法定控除・確定iDeCo掛金で掛金なし／ありの差額を算出（表示専用・非永続）`,
    ],
  };
}

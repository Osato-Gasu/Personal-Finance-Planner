import type {
  EmploymentInsuranceCategory,
  PrefectureCode,
} from "../rules/jp/take-home/social-insurance/rules-2026";
import { DEFAULT_TAKE_HOME_SUPPORTED_YEAR } from "./take-home-support";
import { getTakeHomeYearPreset } from "../rules/jp/take-home/year-presets";
import type { TakeHomeWarningKind } from "./take-home-warnings";

export type ISODate = string;
export type TakeHomePlanStatus =
  "complete" | "incomplete" | "unsupported" | "missing-rule" | "out-of-range";

export interface BonusPayment {
  /** Take-home only. An annual payroll snapshot is not a payment detail. */
  paymentDetails?: "entered" | "unverified";
  id: string;
  paymentDate: ISODate;
  grossYen: number;
  socialInsuranceEligible: boolean;
  employmentInsuranceEligible: boolean;
}

export interface CompensationInput {
  annualTaxableSalaryYen: number;
  annualNonTaxableCommutingYen: number;
  monthlyTaxableSalaryYen: number;
  monthlyNonTaxableCommutingYen: number;
  annualOtherTaxableSalaryYen: number;
  bonuses: BonusPayment[];
  monthlyEmploymentInsuranceWagesYen: (number | null)[] | null;
  /** @deprecated Annual totals cannot establish month-specific statutory bases. */
  employmentInsuranceWageOverrideYen: number | null;
}

export interface EmploymentSettings {
  employmentType: "employee";
  oneEmployerFullYearConfirmed: boolean;
  salaryIncomeOnlyConfirmed: boolean;
  employmentInsuranceCategory: EmploymentInsuranceCategory;
  note: string;
}

export type SocialInsuranceMode =
  "kyokai-auto" | "manual" | "unsupported-uncomputed";
export type StandardRemunerationMode =
  | "exact-standard-remuneration"
  | "estimate-from-remuneration"
  | "manual-total"
  | "unsupported-uncomputed";

export type TakeHomePairPolicy = "strict" | "preserve-saved-pair";

const standardModesByInsurance: Record<
  SocialInsuranceMode,
  readonly StandardRemunerationMode[]
> = {
  "kyokai-auto": ["exact-standard-remuneration", "estimate-from-remuneration"],
  manual: ["manual-total"],
  "unsupported-uncomputed": ["unsupported-uncomputed"],
};

export function isSocialInsurancePairValid(
  social: Pick<SocialInsuranceSettings, "mode" | "standardRemunerationMode">,
): boolean {
  return (
    Object.hasOwn(standardModesByInsurance, social.mode) &&
    standardModesByInsurance[social.mode].includes(
      social.standardRemunerationMode,
    )
  );
}

export function needsSocialInsuranceRepair(
  plan: Readonly<TakeHomePlan>,
): boolean {
  return (
    plan.mode === "calculated" &&
    !isSocialInsurancePairValid(plan.socialInsurance)
  );
}

export const SOCIAL_INSURANCE_PAIR_ERROR =
  "社会保険計算方法（socialInsurance.mode）と標準報酬の入力方法（socialInsurance.standardRemunerationMode）の組合せが不整合です。手取り画面で対象プランの組合せを明示して修復してください。";

export interface SocialInsurancePairRepair {
  readonly planId: string;
  readonly mode: SocialInsuranceMode;
  readonly standardRemunerationMode: StandardRemunerationMode;
}

export function repairSocialInsurancePairs(
  plans: readonly TakeHomePlan[],
  repairs: readonly SocialInsurancePairRepair[],
): TakeHomePlan[] {
  const byId = new Map(repairs.map((repair) => [repair.planId, repair]));
  if (repairs.length === 0 || byId.size !== repairs.length)
    throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
  const next = plans.map((plan) => {
    const repair = byId.get(plan.id);
    if (!repair) return plan;
    if (
      plan.mode !== "calculated" ||
      !needsSocialInsuranceRepair(plan) ||
      !isSocialInsurancePairValid(repair)
    )
      throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
    byId.delete(plan.id);
    const repaired = {
      ...plan,
      socialInsurance: {
        ...plan.socialInsurance,
        mode: repair.mode,
        standardRemunerationMode: repair.standardRemunerationMode,
      },
    };
    // An invalid saved pair can carry a scope matching the repaired pair.
    invalidateBonusInsuranceConfirmation(repaired);
    return repaired;
  });
  if (byId.size !== 0) throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
  return next;
}

export interface ManualSocialInsurance {
  annualHealthInsuranceYen: number | null;
  annualCareInsuranceYen: number | null;
  annualAdditionalInsuranceYen: number | null;
  annualPensionYen: number | null;
  annualEmploymentInsuranceYen: number | null;
  annualOtherStatutoryDeductionYen: number;
}

export interface SocialInsuranceSettings {
  mode: SocialInsuranceMode;
  standardRemunerationMode: StandardRemunerationMode;
  employerPrefecture: PrefectureCode | null;
  standardMonthlyRemunerationYen: number | null;
  monthlyRemunerationYen: number | null;
  healthBonusPriorFiscalYearCumulativeYen: number;
  manual: ManualSocialInsurance;
}

export interface ResidentTaxSettings {
  mode: "manual-annual" | "unsupported-uncomputed";
  assessmentYear: number;
  annualResidentTaxYen: number | null;
  zeroYenConfirmed: boolean;
  municipalityNote: string;
}

export interface DeductionSettings {
  annualIdecoContributionYen: number;
  idecoContributionMode: "manual" | "linked";
  linkedIdecoPlanId: string | null;
  annualOtherIncomeDeductionsYen: number;
  otherIncomeDeductionsNote: string;
}

export type BonusInsuranceTreatment =
  "ordinary" | "included-in-monthly" | "unknown-or-mixed";

/**
 * TASK-191: what the person confirmed about the only bonus of a linked payroll.
 * Part of the treatment confirmation, so it is bound to the same scope and ends
 * with it.
 */
export interface SinglePayrollBonusConfirmation {
  /** The payment date and the amount are those really paid. */
  paymentConfirmed: boolean;
  /** This payment is the only insured bonus of the target year. */
  yearConfirmed: boolean;
  /** Confirmed Apr-Dec total of the prior year. Only Jan-Mar payments need it. */
  priorTotalYen?: number;
}

export interface BonusInsuranceConfirmation {
  treatment: BonusInsuranceTreatment;
  /** The conditions it was given for, and after them the TASK-191 record. */
  scope: string;
}

export function invalidateBonusInsuranceConfirmation(
  plan: CalculatedTakeHomePlan,
): void {
  const confirmation = plan.bonusInsuranceConfirmation;
  if (confirmation?.treatment === "ordinary")
    delete plan.bonusInsuranceConfirmation;
  // Keep a negative declaration blocking automatic calculation even with no bonus rows.
  else if (confirmation)
    plan.bonusInsuranceConfirmation = { ...confirmation, scope: "invalidated" };
}

/*
 * TASK-191: the record of a single payroll bonus is kept at the end of the
 * scope text. Every version of the app keeps that text as it is, so a version
 * that does not know the record still accepts the whole saved state; there the
 * scope matches nothing and the treatment is simply asked again. The conditions
 * are JSON text and never contain a line break themselves.
 */
const SINGLE_PAYMENT_MARK = "\nsingle-payment:";

export function scopeWithSinglePayment(
  scope: string,
  record: SinglePayrollBonusConfirmation | null | undefined,
): string {
  return record ? scope + SINGLE_PAYMENT_MARK + JSON.stringify(record) : scope;
}

/** The conditions alone, and the record unless there is none or it is broken. */
export function readConfirmationScope(saved: string): {
  scope: string;
  singlePayment: SinglePayrollBonusConfirmation | null;
} {
  const end = saved.indexOf("\n");
  if (end < 0) return { scope: saved, singlePayment: null };
  let record: unknown = null;
  if (saved.startsWith(SINGLE_PAYMENT_MARK, end))
    try {
      record = JSON.parse(saved.slice(end + SINGLE_PAYMENT_MARK.length));
    } catch {
      // Not readable: not confirmed.
    }
  return {
    scope: saved.slice(0, end),
    singlePayment: parseSinglePayment(record),
  };
}

/** An unreadable record is no confirmation; it must not stop the saved plan. */
function parseSinglePayment(
  value: unknown,
): SinglePayrollBonusConfirmation | null {
  if (
    !isRecord(value) ||
    typeof value.paymentConfirmed !== "boolean" ||
    typeof value.yearConfirmed !== "boolean"
  )
    return null;
  const prior = value.priorTotalYen;
  if (
    prior !== undefined &&
    (typeof prior !== "number" || !Number.isSafeInteger(prior) || prior < 0)
  )
    return null;
  return {
    paymentConfirmed: value.paymentConfirmed,
    yearConfirmed: value.yearConfirmed,
    ...(prior === undefined ? {} : { priorTotalYen: prior }),
  };
}

function parseBonusInsuranceConfirmation(
  value: unknown,
): BonusInsuranceConfirmation {
  if (
    !isRecord(value) ||
    (value.treatment !== "ordinary" &&
      value.treatment !== "included-in-monthly" &&
      value.treatment !== "unknown-or-mixed")
  )
    throw new Error("bonus insurance confirmation is invalid");
  return {
    treatment: value.treatment,
    scope: string(value.scope, "bonus insurance confirmation scope"),
  };
}

export interface CalculatedTakeHomePlan {
  bonusInsuranceConfirmation?: BonusInsuranceConfirmation;
  id: string;
  memberId: string;
  targetYear: number;
  mode: "calculated";
  birthDate: ISODate | null;
  residencePrefecture: PrefectureCode | null;
  inputMode: "annual" | "monthly";
  compensation: CompensationInput;
  employment: EmploymentSettings;
  socialInsurance: SocialInsuranceSettings;
  residentTax: ResidentTaxSettings;
  deductions: DeductionSettings;
  active: boolean;
}

export interface LegacyManualTakeHomePlan {
  id: string;
  memberId: string;
  targetYear: number | null;
  mode: "legacy-manual";
  manualAverageMonthlyTakeHomeYen: number;
  active: boolean;
}

export type TakeHomePlan = CalculatedTakeHomePlan | LegacyManualTakeHomePlan;

export interface AppliedRule {
  id: string;
  domain: string;
  contextKey: string;
  effectiveFrom: string;
  effectiveTo: string;
  effectiveBasis: string;
  status: string;
  publishedAt: string;
  verifiedAt: string;
  verifiedBy: string;
  sourceTitle: string;
  sourceUrls: readonly string[];
  sourcePublisher: string;
  sourceRetrievedAt: string;
  notes: string;
}

export interface AppliedBonusBasis {
  bonusId: string;
  paymentDate: ISODate;
  grossYen: number;
  healthStandardBonusYen: number;
  pensionStandardBonusYen: number;
}

export interface SocialInsuranceBasis {
  employerPrefecture: PrefectureCode | null;
  healthStandardMonthlyRemunerationYen: number | null;
  pensionStandardMonthlyRemunerationYen: number | null;
  bonuses: readonly AppliedBonusBasis[];
}

export const insurancePremiumFields = {
  health: "annualHealthInsuranceYen",
  care: "annualCareInsuranceYen",
  additional: "annualAdditionalInsuranceYen",
  pension: "annualPensionYen",
  employment: "annualEmploymentInsuranceYen",
} as const;
export type InsurancePremium = keyof typeof insurancePremiumFields;

export function usesAutomaticInsurance(
  plan: Readonly<CalculatedTakeHomePlan>,
): boolean {
  const { mode, manual } = plan.socialInsurance;
  return (
    mode === "kyokai-auto" ||
    (mode === "manual" &&
      Object.values(insurancePremiumFields).some(
        (field) => manual[field] === null,
      ))
  );
}
export type InsurancePremiumOrigin =
  "manual" | "estimated" | "no-birth-date-care-excluded";

export interface TakeHomeResult {
  insurancePremiumOrigins?: Readonly<
    Record<InsurancePremium, InsurancePremiumOrigin>
  >;
  estimatedPayrollBonus?: Readonly<{ grossYen: number; month: 6 }>;
  status: TakeHomePlanStatus;
  planId: string;
  memberId: string;
  targetYear: number | null;
  annualGrossYen: number | null;
  annualTaxableSalaryYen: number | null;
  annualNonTaxableCommutingYen: number | null;
  salaryIncomeYen: number | null;
  taxableIncomeYen: number | null;
  nationalIncomeTaxYen: number | null;
  reconstructionIncomeTaxYen: number | null;
  residentTaxYen: number | null;
  healthInsuranceYen: number | null;
  careInsuranceYen: number | null;
  additionalInsuranceYen: number | null;
  pensionYen: number | null;
  employmentInsuranceYen: number | null;
  otherStatutoryDeductionYen: number;
  statutoryDeductionsYen: number | null;
  annualTakeHomeYen: number | null;
  averageMonthlyTakeHomeYen: number | null;
  deductionRatePercent: number | null;
  incomeTaxBeforeIdecoYen: number | null;
  incomeTaxAfterIdecoYen: number | null;
  incomeTaxBenefitFromIdecoYen: number | null;
  taxableIncomeBeforeIdecoYen: number | null;
  taxableIncomeAfterIdecoYen: number | null;
  nationalIncomeTaxBeforeIdecoYen: number | null;
  nationalIncomeTaxAfterIdecoYen: number | null;
  reconstructionIncomeTaxBeforeIdecoYen: number | null;
  reconstructionIncomeTaxAfterIdecoYen: number | null;
  incomeTaxBeforeIdecoPreRoundedYen: number | null;
  incomeTaxAfterIdecoPreRoundedYen: number | null;
  appliedRules: readonly AppliedRule[];
  socialInsuranceBasis: SocialInsuranceBasis;
  warnings: readonly string[];
  /** Kind of the warning at the same position; absent or null: shown as is. */
  warningKinds?: readonly (TakeHomeWarningKind | null)[];
  unsupportedConditions: readonly string[];
  assumptions: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function string(value: unknown, field: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    throw new Error(`${field} must be a string`);
  }
  return value;
}

function boolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${field} must be a boolean`);
  return value;
}

export function assertSafeYenValue(
  value: unknown,
  field: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative safe integer`);
  }
}

function nullableYen(value: unknown, field: string): number | null {
  if (value === null) return null;
  assertSafeYenValue(value, field);
  return value;
}

// Preserve this field for saved records. Calculators do not use it.
export function legacyEmploymentInsuranceWageField(
  storedCompensation: Record<string, unknown> | null,
) {
  return {
    employmentInsuranceWageOverrideYen:
      storedCompensation === null
        ? null
        : nullableYen(
            storedCompensation.employmentInsuranceWageOverrideYen,
            "employmentInsuranceWageOverrideYen",
          ),
  };
}

export function assertIsoDate(value: string, field: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${field} must be an ISO date`);
  }
  const [year, month, day] = value.split("-").map(Number);
  const normalized = new Date(Date.UTC(year ?? 0, (month ?? 0) - 1, day));
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() + 1 !== month ||
    normalized.getUTCDate() !== day
  ) {
    throw new Error(`${field} must be a real calendar date`);
  }
}

const prefectureCodeSet = new Set(
  Array.from(
    { length: 47 },
    (_, index) => `JP-${String(index + 1).padStart(2, "0")}`,
  ),
);

function parseBonus(value: unknown, targetYear: number): BonusPayment {
  if (!isRecord(value)) throw new Error("bonus must be an object");
  const paymentDate = string(value.paymentDate, "bonus paymentDate");
  assertIsoDate(paymentDate, "bonus paymentDate");
  if (Number(paymentDate.slice(0, 4)) !== targetYear) {
    throw new Error("bonus paymentDate must be within targetYear");
  }
  assertSafeYenValue(value.grossYen, "bonus grossYen");
  const paymentDetails = value.paymentDetails;
  if (
    paymentDetails !== undefined &&
    paymentDetails !== "entered" &&
    paymentDetails !== "unverified"
  )
    throw new Error("bonus payment details are invalid");
  return {
    ...(paymentDetails === undefined ? {} : { paymentDetails }),
    id: string(value.id, "bonus id"),
    paymentDate,
    grossYen: value.grossYen,
    socialInsuranceEligible: boolean(
      value.socialInsuranceEligible,
      "bonus socialInsuranceEligible",
    ),
    employmentInsuranceEligible: boolean(
      value.employmentInsuranceEligible,
      "bonus employmentInsuranceEligible",
    ),
  };
}

function parseCalculatedPlan(
  value: Record<string, unknown>,
  profileFallback:
    | {
        birthDate?: string | undefined;
        residencePrefecture?: string | undefined;
      }
    | undefined,
  pairPolicy: TakeHomePairPolicy,
): CalculatedTakeHomePlan {
  if (
    !Number.isSafeInteger(value.targetYear) ||
    (value.targetYear as number) < 1900 ||
    (value.targetYear as number) > 9999
  ) {
    throw new Error("targetYear is invalid");
  }
  const targetYear = value.targetYear as number;
  if (value.inputMode !== "annual" && value.inputMode !== "monthly") {
    throw new Error("inputMode is invalid");
  }
  if (!isRecord(value.compensation))
    throw new Error("compensation is required");
  const compensation = value.compensation;
  for (const field of [
    "annualTaxableSalaryYen",
    "annualNonTaxableCommutingYen",
    "monthlyTaxableSalaryYen",
    "monthlyNonTaxableCommutingYen",
    "annualOtherTaxableSalaryYen",
  ] as const) {
    assertSafeYenValue(compensation[field], `compensation ${field}`);
  }
  const annualTaxableSalaryYen = compensation.annualTaxableSalaryYen as number;
  const annualNonTaxableCommutingYen =
    compensation.annualNonTaxableCommutingYen as number;
  const monthlyTaxableSalaryYen =
    compensation.monthlyTaxableSalaryYen as number;
  const monthlyNonTaxableCommutingYen =
    compensation.monthlyNonTaxableCommutingYen as number;
  const annualOtherTaxableSalaryYen =
    compensation.annualOtherTaxableSalaryYen as number;
  let monthlyEmploymentInsuranceWagesYen: (number | null)[] | null = null;
  if (
    compensation.monthlyEmploymentInsuranceWagesYen !== null &&
    compensation.monthlyEmploymentInsuranceWagesYen !== undefined
  ) {
    if (!Array.isArray(compensation.monthlyEmploymentInsuranceWagesYen)) {
      throw new Error(
        "monthlyEmploymentInsuranceWagesYen must be an array or null",
      );
    }
    if (compensation.monthlyEmploymentInsuranceWagesYen.length !== 12) {
      throw new Error(
        "monthlyEmploymentInsuranceWagesYen must contain 12 months",
      );
    }
    monthlyEmploymentInsuranceWagesYen =
      compensation.monthlyEmploymentInsuranceWagesYen.map((monthly, index) => {
        if (monthly === null) return null;
        assertSafeYenValue(
          monthly,
          `employment insurance wage month ${String(index + 1)}`,
        );
        return monthly;
      });
  }
  if (!Array.isArray(compensation.bonuses))
    throw new Error("bonuses must be an array");
  const bonuses = compensation.bonuses.map((bonus) =>
    parseBonus(bonus, targetYear),
  );
  if (new Set(bonuses.map((bonus) => bonus.id)).size !== bonuses.length) {
    throw new Error("bonus IDs must be unique");
  }
  let annualBonusGrossYen = 0;
  for (const bonus of bonuses) {
    if (bonus.grossYen > Number.MAX_SAFE_INTEGER - annualBonusGrossYen) {
      throw new Error("annual bonus total is out of range");
    }
    annualBonusGrossYen += bonus.grossYen;
  }
  if (
    value.inputMode === "annual" &&
    annualBonusGrossYen > annualTaxableSalaryYen
  ) {
    throw new Error("annual taxable salary must include every bonus");
  }
  if (!isRecord(value.employment)) throw new Error("employment is required");
  const employment = value.employment;
  if (employment.employmentType !== "employee")
    throw new Error("employmentType is unsupported");
  if (
    employment.employmentInsuranceCategory !== "general" &&
    employment.employmentInsuranceCategory !==
      "agriculture-forestry-fishery-sake" &&
    employment.employmentInsuranceCategory !== "construction"
  ) {
    throw new Error("employment insurance category is invalid");
  }
  if (!isRecord(value.socialInsurance))
    throw new Error("socialInsurance is required");
  const social = value.socialInsurance;
  if (
    social.mode !== "kyokai-auto" &&
    social.mode !== "manual" &&
    social.mode !== "unsupported-uncomputed"
  ) {
    throw new Error("social insurance mode is invalid");
  }
  if (
    social.standardRemunerationMode !== "exact-standard-remuneration" &&
    social.standardRemunerationMode !== "estimate-from-remuneration" &&
    social.standardRemunerationMode !== "manual-total" &&
    social.standardRemunerationMode !== "unsupported-uncomputed"
  ) {
    throw new Error("standard remuneration mode is invalid");
  }
  if (
    pairPolicy === "strict" &&
    !isSocialInsurancePairValid({
      mode: social.mode,
      standardRemunerationMode: social.standardRemunerationMode,
    })
  )
    throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
  if (
    social.employerPrefecture !== null &&
    (typeof social.employerPrefecture !== "string" ||
      !prefectureCodeSet.has(social.employerPrefecture))
  ) {
    throw new Error("employerPrefecture is invalid");
  }
  if (!isRecord(social.manual))
    throw new Error("manual social insurance is required");
  assertSafeYenValue(
    social.healthBonusPriorFiscalYearCumulativeYen,
    "healthBonusPriorFiscalYearCumulativeYen",
  );
  const manual: ManualSocialInsurance = {
    annualHealthInsuranceYen: nullableYen(
      social.manual.annualHealthInsuranceYen,
      "annualHealthInsuranceYen",
    ),
    annualCareInsuranceYen: nullableYen(
      social.manual.annualCareInsuranceYen,
      "annualCareInsuranceYen",
    ),
    annualAdditionalInsuranceYen: nullableYen(
      social.manual.annualAdditionalInsuranceYen,
      "annualAdditionalInsuranceYen",
    ),
    annualPensionYen: nullableYen(
      social.manual.annualPensionYen,
      "annualPensionYen",
    ),
    annualEmploymentInsuranceYen: nullableYen(
      social.manual.annualEmploymentInsuranceYen,
      "annualEmploymentInsuranceYen",
    ),
    annualOtherStatutoryDeductionYen: (() => {
      assertSafeYenValue(
        social.manual.annualOtherStatutoryDeductionYen,
        "annualOtherStatutoryDeductionYen",
      );
      return social.manual.annualOtherStatutoryDeductionYen;
    })(),
  };
  if (!isRecord(value.residentTax)) throw new Error("residentTax is required");
  const resident = value.residentTax;
  if (
    resident.mode !== "manual-annual" &&
    resident.mode !== "unsupported-uncomputed"
  ) {
    throw new Error("resident tax mode is invalid");
  }
  if (!Number.isSafeInteger(resident.assessmentYear))
    throw new Error("resident tax assessmentYear is invalid");
  if (!isRecord(value.deductions)) throw new Error("deductions are required");
  const deductions = value.deductions;
  assertSafeYenValue(
    deductions.annualIdecoContributionYen,
    "annualIdecoContributionYen",
  );
  const idecoContributionMode =
    deductions.idecoContributionMode === undefined
      ? "manual"
      : deductions.idecoContributionMode;
  if (idecoContributionMode !== "manual" && idecoContributionMode !== "linked")
    throw new Error("idecoContributionMode is invalid");
  const linkedIdecoPlanId =
    deductions.linkedIdecoPlanId === undefined
      ? null
      : deductions.linkedIdecoPlanId;
  if (linkedIdecoPlanId !== null && typeof linkedIdecoPlanId !== "string")
    throw new Error("linkedIdecoPlanId must be a string or null");
  if (idecoContributionMode === "manual" && linkedIdecoPlanId !== null)
    throw new Error("manual iDeCo deduction must not store a linked plan");
  if (idecoContributionMode === "linked" && !linkedIdecoPlanId)
    throw new Error("linked iDeCo deduction requires a plan reference");
  assertSafeYenValue(
    deductions.annualOtherIncomeDeductionsYen,
    "annualOtherIncomeDeductionsYen",
  );
  const rawBirthDate =
    value.birthDate === undefined
      ? (profileFallback?.birthDate ?? null)
      : value.birthDate;
  if (rawBirthDate !== null) {
    if (typeof rawBirthDate !== "string")
      throw new Error("plan birthDate is invalid");
    assertIsoDate(rawBirthDate, "plan birthDate");
  }
  const rawResidencePrefecture =
    value.residencePrefecture === undefined
      ? (profileFallback?.residencePrefecture ?? null)
      : value.residencePrefecture;
  if (
    rawResidencePrefecture !== null &&
    (typeof rawResidencePrefecture !== "string" ||
      !prefectureCodeSet.has(rawResidencePrefecture))
  ) {
    throw new Error("plan residencePrefecture is invalid");
  }
  return {
    id: string(value.id, "plan id"),
    memberId: string(value.memberId, "plan memberId"),
    targetYear,
    mode: "calculated",
    birthDate: rawBirthDate,
    residencePrefecture: rawResidencePrefecture as PrefectureCode | null,
    inputMode: value.inputMode,
    compensation: {
      annualTaxableSalaryYen,
      annualNonTaxableCommutingYen,
      monthlyTaxableSalaryYen,
      monthlyNonTaxableCommutingYen,
      annualOtherTaxableSalaryYen,
      bonuses,
      monthlyEmploymentInsuranceWagesYen,
      ...legacyEmploymentInsuranceWageField(compensation),
    },
    employment: {
      employmentType: "employee",
      oneEmployerFullYearConfirmed: boolean(
        employment.oneEmployerFullYearConfirmed,
        "oneEmployerFullYearConfirmed",
      ),
      salaryIncomeOnlyConfirmed: boolean(
        employment.salaryIncomeOnlyConfirmed,
        "salaryIncomeOnlyConfirmed",
      ),
      employmentInsuranceCategory: employment.employmentInsuranceCategory,
      note: string(employment.note, "employment note", true),
    },
    ...(value.bonusInsuranceConfirmation === undefined
      ? {}
      : {
          bonusInsuranceConfirmation: parseBonusInsuranceConfirmation(
            value.bonusInsuranceConfirmation,
          ),
        }),
    socialInsurance: {
      mode: social.mode,
      standardRemunerationMode: social.standardRemunerationMode,
      employerPrefecture: social.employerPrefecture as PrefectureCode | null,
      standardMonthlyRemunerationYen: nullableYen(
        social.standardMonthlyRemunerationYen,
        "standardMonthlyRemunerationYen",
      ),
      monthlyRemunerationYen: nullableYen(
        social.monthlyRemunerationYen,
        "monthlyRemunerationYen",
      ),
      healthBonusPriorFiscalYearCumulativeYen:
        social.healthBonusPriorFiscalYearCumulativeYen,
      manual,
    },
    residentTax: {
      mode: resident.mode,
      assessmentYear: resident.assessmentYear as number,
      annualResidentTaxYen: nullableYen(
        resident.annualResidentTaxYen,
        "annualResidentTaxYen",
      ),
      zeroYenConfirmed: boolean(resident.zeroYenConfirmed, "zeroYenConfirmed"),
      municipalityNote: string(
        resident.municipalityNote,
        "municipalityNote",
        true,
      ),
    },
    deductions: {
      annualIdecoContributionYen: deductions.annualIdecoContributionYen,
      idecoContributionMode,
      linkedIdecoPlanId,
      annualOtherIncomeDeductionsYen: deductions.annualOtherIncomeDeductionsYen,
      otherIncomeDeductionsNote: string(
        deductions.otherIncomeDeductionsNote,
        "otherIncomeDeductionsNote",
        true,
      ),
    },
    active: boolean(value.active, "plan active"),
  };
}

export function parseTakeHomePlan(
  value: unknown,
  profileFallback?: {
    birthDate?: string | undefined;
    residencePrefecture?: string | undefined;
  },
  pairPolicy: TakeHomePairPolicy = "strict",
): TakeHomePlan {
  if (!isRecord(value)) throw new Error("take-home plan must be an object");
  if (value.mode === "legacy-manual") {
    if (value.targetYear !== null && !Number.isSafeInteger(value.targetYear)) {
      throw new Error("legacy targetYear is invalid");
    }
    assertSafeYenValue(
      value.manualAverageMonthlyTakeHomeYen,
      "manualAverageMonthlyTakeHomeYen",
    );
    return {
      id: string(value.id, "plan id"),
      memberId: string(value.memberId, "plan memberId"),
      targetYear: value.targetYear as number | null,
      mode: "legacy-manual",
      manualAverageMonthlyTakeHomeYen: value.manualAverageMonthlyTakeHomeYen,
      active: boolean(value.active, "plan active"),
    };
  }
  if (value.mode !== "calculated")
    throw new Error("take-home plan mode is invalid");
  return parseCalculatedPlan(value, profileFallback, pairPolicy);
}

export function validateTakeHomePlan(
  plan: TakeHomePlan,
  pairPolicy: TakeHomePairPolicy = "strict",
): void {
  if (
    plan.mode === "calculated" &&
    (!Object.hasOwn(plan, "birthDate") ||
      !Object.hasOwn(plan, "residencePrefecture") ||
      !Object.hasOwn(plan.compensation, "monthlyEmploymentInsuranceWagesYen"))
  ) {
    throw new Error("calculated plan identity fields are required");
  }
  parseTakeHomePlan(plan, undefined, pairPolicy);
}

export function createCalculatedTakeHomePlan(options: {
  id: string;
  memberId: string;
  targetYear?: number;
  birthDate?: string | null;
  residencePrefecture?: PrefectureCode | null;
}): CalculatedTakeHomePlan {
  const targetYear = options.targetYear ?? DEFAULT_TAKE_HOME_SUPPORTED_YEAR;
  const preset = getTakeHomeYearPreset(targetYear);
  if (!preset) {
    // Unregistered years must never reuse another year's preset defaults.
    // Return an uncomputed, unconfirmed structural shell for legacy/test paths.
    return {
      id: options.id,
      memberId: options.memberId,
      targetYear,
      mode: "calculated",
      birthDate: options.birthDate ?? null,
      residencePrefecture: options.residencePrefecture ?? null,
      inputMode: "annual",
      compensation: {
        annualTaxableSalaryYen: 0,
        annualNonTaxableCommutingYen: 0,
        monthlyTaxableSalaryYen: 0,
        monthlyNonTaxableCommutingYen: 0,
        annualOtherTaxableSalaryYen: 0,
        bonuses: [],
        monthlyEmploymentInsuranceWagesYen: null,
        ...legacyEmploymentInsuranceWageField(null),
      },
      employment: {
        employmentType: "employee",
        oneEmployerFullYearConfirmed: false,
        salaryIncomeOnlyConfirmed: false,
        employmentInsuranceCategory: "general",
        note: "",
      },
      socialInsurance: {
        mode: "unsupported-uncomputed",
        standardRemunerationMode: "unsupported-uncomputed",
        employerPrefecture: null,
        standardMonthlyRemunerationYen: null,
        monthlyRemunerationYen: null,
        healthBonusPriorFiscalYearCumulativeYen: 0,
        manual: {
          annualHealthInsuranceYen: null,
          annualCareInsuranceYen: null,
          annualAdditionalInsuranceYen: null,
          annualPensionYen: null,
          annualEmploymentInsuranceYen: null,
          annualOtherStatutoryDeductionYen: 0,
        },
      },
      residentTax: {
        mode: "unsupported-uncomputed",
        assessmentYear: targetYear + 1,
        annualResidentTaxYen: null,
        zeroYenConfirmed: false,
        municipalityNote: "",
      },
      deductions: {
        annualIdecoContributionYen: 0,
        idecoContributionMode: "manual",
        linkedIdecoPlanId: null,
        annualOtherIncomeDeductionsYen: 0,
        otherIncomeDeductionsNote: "",
      },
      active: true,
    };
  }
  const presetDefaults = preset.defaults.planCreation;
  return {
    id: options.id,
    memberId: options.memberId,
    targetYear,
    mode: "calculated",
    birthDate: options.birthDate ?? null,
    residencePrefecture: options.residencePrefecture ?? null,
    inputMode: presetDefaults.inputMode,
    compensation: {
      annualTaxableSalaryYen: 0,
      annualNonTaxableCommutingYen: 0,
      monthlyTaxableSalaryYen: 0,
      monthlyNonTaxableCommutingYen: 0,
      annualOtherTaxableSalaryYen: 0,
      bonuses: [],
      monthlyEmploymentInsuranceWagesYen: null,
      ...legacyEmploymentInsuranceWageField(null),
    },
    employment: {
      employmentType: presetDefaults.employment.employmentType,
      oneEmployerFullYearConfirmed:
        presetDefaults.employment.oneEmployerFullYearConfirmed,
      salaryIncomeOnlyConfirmed:
        presetDefaults.employment.salaryIncomeOnlyConfirmed,
      employmentInsuranceCategory:
        presetDefaults.employment.employmentInsuranceCategory,
      note: "",
    },
    socialInsurance: {
      mode: presetDefaults.socialInsurance.mode,
      standardRemunerationMode:
        presetDefaults.socialInsurance.standardRemunerationMode,
      employerPrefecture: null,
      standardMonthlyRemunerationYen: null,
      monthlyRemunerationYen: null,
      healthBonusPriorFiscalYearCumulativeYen:
        presetDefaults.socialInsurance.healthBonusPriorFiscalYearCumulativeYen,
      manual: {
        annualHealthInsuranceYen: null,
        annualCareInsuranceYen: null,
        annualAdditionalInsuranceYen: null,
        annualPensionYen: null,
        annualEmploymentInsuranceYen: null,
        annualOtherStatutoryDeductionYen:
          presetDefaults.socialInsurance.annualOtherStatutoryDeductionYen,
      },
    },
    residentTax: {
      mode: presetDefaults.residentTax.mode,
      assessmentYear:
        targetYear + presetDefaults.residentTax.assessmentYearOffset,
      annualResidentTaxYen: null,
      zeroYenConfirmed: presetDefaults.residentTax.zeroYenConfirmed,
      municipalityNote: "",
    },
    deductions: {
      annualIdecoContributionYen:
        presetDefaults.deductions.annualIdecoContributionYen,
      idecoContributionMode: presetDefaults.deductions.idecoContributionMode,
      linkedIdecoPlanId: null,
      annualOtherIncomeDeductionsYen:
        presetDefaults.deductions.annualOtherIncomeDeductionsYen,
      otherIncomeDeductionsNote: "",
    },
    active: true,
  };
}

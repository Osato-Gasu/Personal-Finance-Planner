import { usablePlanBirthDate } from "../../domain/take-home-current-context";
import type { AppState } from "../../domain/state";
import type { CurrentTakeHomeContextResolution } from "../../domain/take-home-current-context";
import { resolveEffectiveTakeHomePlan } from "../../domain/take-home-linked-calculator";
import type {
  CalculatedTakeHomePlan,
  TakeHomeResult,
} from "../../domain/take-home-plan";
import { MANUAL_INSURANCE_FIELDS } from "./take-home-guidance";

export interface TakeHomeFormula {
  grossYen: number;
  /** Social insurance and other statutory deductions, taxes excluded. */
  socialYen: number;
  incomeTaxYen: number;
  residentTaxYen: number;
  takeHomeYen: number;
}

/** Groups an existing result. Nothing is shown unless it adds up exactly. */
export function takeHomeFormula(
  result: Readonly<TakeHomeResult>,
): TakeHomeFormula | null {
  if (result.status !== "complete") return null;
  const {
    annualGrossYen: grossYen,
    incomeTaxAfterIdecoYen: incomeTaxYen,
    residentTaxYen,
    annualTakeHomeYen: takeHomeYen,
  } = result;
  let socialYen = result.otherStatutoryDeductionYen;
  for (const value of [
    result.healthInsuranceYen,
    result.careInsuranceYen,
    result.additionalInsuranceYen,
    result.pensionYen,
    result.employmentInsuranceYen,
  ]) {
    if (value === null) return null;
    socialYen += value;
  }
  if (
    grossYen === null ||
    incomeTaxYen === null ||
    residentTaxYen === null ||
    takeHomeYen === null ||
    grossYen - socialYen - incomeTaxYen - residentTaxYen !== takeHomeYen
  )
    return null;
  return { grossYen, socialYen, incomeTaxYen, residentTaxYen, takeHomeYen };
}

export interface TakeHomeSettingCounts {
  employment: number;
  socialInsurance: number;
  residentTax: number;
  deductions: number;
  total: number;
}

/** Explicit settings that take part in this calculation, by meaning. */
export function takeHomeSettingCounts(
  state: Readonly<AppState>,
  plan: Readonly<CalculatedTakeHomePlan>,
): TakeHomeSettingCounts {
  const resolved = resolveEffectiveTakeHomePlan(state, plan);
  const compensation =
    resolved.status !== "unavailable" && resolved.plan.mode === "calculated"
      ? resolved.plan.compensation
      : plan.compensation;
  const direct = resolved.status === "direct";
  const social = plan.socialInsurance;
  const auto = social.mode === "kyokai-auto";
  const count = (...items: boolean[]) => items.filter(Boolean).length;

  const employment = count(
    !plan.employment.oneEmployerFullYearConfirmed ||
      !plan.employment.salaryIncomeOnlyConfirmed,
    auto && plan.employment.employmentInsuranceCategory !== "general",
    auto &&
      direct &&
      (compensation.monthlyEmploymentInsuranceWagesYen?.some(
        (value) => value !== null,
      ) ??
        false),
  );
  const exact =
    social.standardRemunerationMode === "exact-standard-remuneration";
  // Saving a preview copies the payroll amount here: only a different amount
  // is known to be a setting.
  const inheritedRemuneration =
    direct && plan.inputMode === "annual"
      ? null
      : compensation.monthlyTaxableSalaryYen +
        compensation.monthlyNonTaxableCommutingYen;
  const socialInsurance =
    count(
      !auto || exact,
      auto && social.employerPrefecture !== null,
      auto &&
        (exact
          ? social.standardMonthlyRemunerationYen !== null
          : social.monthlyRemunerationYen !== null &&
            social.monthlyRemunerationYen !== inheritedRemuneration),
      auto &&
        social.healthBonusPriorFiscalYearCumulativeYen > 0 &&
        compensation.bonuses.some(
          (bonus) =>
            bonus.socialInsuranceEligible &&
            bonus.grossYen > 0 &&
            Number(bonus.paymentDate.slice(5, 7)) <= 3,
        ),
      social.manual.annualOtherStatutoryDeductionYen > 0,
    ) +
    (social.mode === "manual"
      ? MANUAL_INSURANCE_FIELDS.filter(
          ([field]) => social.manual[field] !== null,
        ).length
      : 0);
  const residentTax = count(
    plan.residentTax.mode === "manual-annual" &&
      plan.residentTax.assessmentYear === plan.targetYear &&
      (plan.residentTax.annualResidentTaxYen !== null ||
        plan.residentTax.zeroYenConfirmed),
  );
  const deductions = count(
    plan.deductions.idecoContributionMode === "linked"
      ? state.idecoPlans.some(
          (item) =>
            item.id === plan.deductions.linkedIdecoPlanId &&
            item.memberId === plan.memberId &&
            item.active,
        )
      : plan.deductions.annualIdecoContributionYen > 0,
    plan.deductions.annualOtherIncomeDeductionsYen > 0,
  );
  return {
    employment,
    socialInsurance,
    residentTax,
    deductions,
    total: employment + socialInsurance + residentTax + deductions,
  };
}

/**
 * What differs from the standard conditions, most material first. Null when
 * there is no calculated result to describe.
 */
export function takeHomeAssumptionNotes(
  state: Readonly<AppState>,
  context: CurrentTakeHomeContextResolution,
  payrollStatus: "synced" | "pending" | "stale" | null,
): string[] | null {
  const plan = context.plan;
  if (context.result?.status !== "complete" || plan?.mode !== "calculated")
    return null;
  const notes: string[] = [];
  if (payrollStatus === "pending") notes.push("給与は暫定");
  if (payrollStatus === "stale") notes.push("以前の給与");
  const resident = plan.residentTax;
  if (resident.mode === "manual-annual") {
    if (context.provenance.residentTax === "stale-manual-estimate")
      notes.push(`${String(resident.assessmentYear)}年度の住民税は未使用`);
    else if (context.provenance.residentTax !== "current-year-manual")
      notes.push("住民税は概算（手入力が空欄）");
    else if (resident.annualResidentTaxYen === null)
      notes.push("住民税0円（確認済み）");
    else if (resident.annualResidentTaxYen === 0)
      notes.push("住民税0円（手入力）");
    else notes.push("住民税手入力");
  }
  const social = plan.socialInsurance;
  const counts = takeHomeSettingCounts(state, plan);
  if (social.mode === "manual") {
    const origins = context.result.insurancePremiumOrigins;
    notes.push(
      origins && Object.values(origins).some((origin) => origin !== "manual")
        ? "社会保険の空欄は概算"
        : "社会保険手入力",
    );
  } else {
    if (context.provenance.employerPrefecture === "member-residence-estimate")
      notes.push("勤務先の県は仮設定");
    if (counts.socialInsurance > (social.employerPrefecture === null ? 0 : 1))
      notes.push("社会保険の個別設定");
  }
  if (counts.employment > 0) notes.push("雇用の個別設定");
  if (counts.deductions > 0) notes.push("控除の個別設定");
  return notes;
}

/** Year and what differs from the standard conditions, most material first. */
export function takeHomeAssumptionLabel(
  state: Readonly<AppState>,
  context: CurrentTakeHomeContextResolution,
  payrollStatus: "synced" | "pending" | "stale" | null,
): string {
  if (context.currentYear === null) return "計算の前提";
  const year = `${String(context.currentYear)}年`;
  if (context.status === "unsupported-year") return `${year}・ルール未対応`;
  const notes = takeHomeAssumptionNotes(state, context, payrollStatus);
  if (notes === null)
    return context.result?.status === "complete" && context.plan
      ? `${year}・移行済み手入力`
      : `${year}・未計算`;
  if (notes.length === 0) return `${year}・標準条件`;
  return `${year}・${notes[0] ?? ""}${notes.length > 1 ? ` ほか${String(notes.length - 1)}件` : ""}`;
}

/** Which birth date is used, when the saved plan and the profile differ. */
export function takeHomeBirthDateNote(
  context: CurrentTakeHomeContextResolution,
  referenceDate: string | null = null,
): string | null {
  const { plan, member } = context;
  if (plan?.mode !== "calculated" || !member || !plan.birthDate) return null;
  if (member.birthDate)
    return member.birthDate === plan.birthDate
      ? null
      : `生年月日：プロフィールの${member.birthDate}を使用（計算プランに保存した${plan.birthDate}は未使用）`;
  return plan.socialInsurance.mode === "kyokai-auto" &&
    (plan.targetYear !== context.currentYear ||
      usablePlanBirthDate(plan.birthDate, referenceDate))
    ? `生年月日：計算プランに保存した${plan.birthDate}を使用（プロフィールは未登録）`
    : null;
}

/**
 * TASK-188: what the synced take-home screen shows while the person's formal
 * result is not complete. Display only. Nothing here is stored, and neither the
 * household nor the cashflow sheet reads it: they keep using
 * resolveCurrentTakeHomeContext.
 */
import { createInitialState, type AppState } from "./state";
import {
  bonusInsuranceInputFromState,
  confirmedBonusInsuranceTreatment,
  needsActualBonusPayment,
  savedSinglePayment,
  singleBonusState,
  type BonusInsuranceInput,
} from "./take-home-bonus-insurance";
import { ageBoundaryDate } from "./take-home-calculator";
import {
  calculatePlanWithResidentTaxEstimate,
  type CurrentTakeHomeContextResolution,
  type TakeHomeEstimateProvenance,
} from "./take-home-current-context";
import { resolveEffectiveTakeHomePlan } from "./take-home-linked-calculator";
import {
  createCalculatedTakeHomePlan,
  needsSocialInsuranceRepair,
  scopeWithSinglePayment,
  type BonusInsuranceTreatment,
  type CalculatedTakeHomePlan,
  type TakeHomeResult,
} from "./take-home-plan";
import { getTakeHomeYearPreset } from "../rules/jp/take-home/year-presets";

/**
 * Confirmations given on this screen for a saved plan. Held in memory only, and
 * each is bound to the conditions it was given for.
 */
export interface DisplayConfirmations {
  prior?: { key: string; yen: number };
  treatment?: { key: string; value: BonusInsuranceTreatment };
}

/** What can be confirmed for the estimate of a saved plan. */
export interface DisplayBonusQuestion {
  planId: string;
  bonusInput: BonusInsuranceInput;
  priorRequired: boolean;
  priorKey: string;
  priorUnconfirmed: boolean;
  /**
   * TASK-191: the single payroll bonus of an automatic plan. The prior total is
   * then answered by saving it with the plan; this is the saved answer.
   */
  savedPrior: { yen: number | null } | null;
  treatmentKey: string;
  treatment: BonusInsuranceTreatment | null;
}

export type RemunerationSource = "record" | "salary" | "annual-split";

export type TakeHomeDisplayResolution =
  /** The result of the current context is shown as it is. */
  | { kind: "formal" }
  /** Nothing can stand in: unsupported or inconsistent. */
  | { kind: "unavailable"; question?: DisplayBonusQuestion | null }
  | {
      kind: "estimate";
      figures: TakeHomeResult;
      plan: CalculatedTakeHomePlan;
      provenance: TakeHomeEstimateProvenance;
      /** A partly entered set of annual premiums was left out. */
      manualIgnored: boolean;
      remunerationSource: RemunerationSource;
      question: DisplayBonusQuestion | null;
    }
  | {
      kind: "example";
      figures: TakeHomeResult;
      /** The saved plan's calculation copy, to say what it is still missing. */
      shortage: {
        plan: CalculatedTakeHomePlan;
        result: TakeHomeResult;
      } | null;
      question: DisplayBonusQuestion | null;
    };

export const EXAMPLE_MONTHLY_SALARY_YEN = 240_000;

/** A fixed set of assumed conditions. It reads nothing of the user's. */
export function takeHomeExample(targetYear: number): TakeHomeResult | null {
  if (!getTakeHomeYearPreset(targetYear)) return null;
  const state = createInitialState();
  const initial = state.members.find((item) => item.role === "self");
  if (!initial) return null;
  const member = {
    ...initial,
    birthDate: `${String(targetYear - 30)}-01-15`,
    residencePrefecture: "JP-13",
  };
  const plan = createCalculatedTakeHomePlan({
    id: "take-home-example",
    memberId: member.id,
    targetYear,
    birthDate: member.birthDate,
    residencePrefecture: "JP-13",
  });
  plan.inputMode = "monthly";
  plan.compensation.monthlyTaxableSalaryYen = EXAMPLE_MONTHLY_SALARY_YEN;
  plan.socialInsurance.employerPrefecture = "JP-13";
  const { result } = calculatePlanWithResidentTaxEstimate(
    state,
    plan,
    member,
    `${String(targetYear)}-01-01`,
    targetYear,
    { example: true },
  );
  return result.status === "complete" ? result : null;
}

function effectiveOf(
  state: Readonly<AppState>,
  plan: Readonly<CalculatedTakeHomePlan>,
): CalculatedTakeHomePlan | null {
  const resolved = resolveEffectiveTakeHomePlan(state, plan);
  return resolved.status !== "unavailable" &&
    resolved.plan.mode === "calculated"
    ? resolved.plan
    : null;
}

function annualSalaryYen(plan: Readonly<CalculatedTakeHomePlan>): number {
  const pay = plan.compensation;
  return plan.inputMode === "annual"
    ? pay.annualTaxableSalaryYen + pay.annualOtherTaxableSalaryYen
    : pay.monthlyTaxableSalaryYen * 12 +
        pay.annualOtherTaxableSalaryYen +
        pay.bonuses.reduce((sum, bonus) => sum + bonus.grossYen, 0);
}

/** Reaches the age of the first care-insurance category by the target year. */
export function outOfScopeAge(targetYear: number, birthDate: string): boolean {
  const preset = getTakeHomeYearPreset(targetYear);
  if (!preset) return true;
  const care = preset.socialInsurance.careEligibility.value;
  return (
    ageBoundaryDate(
      birthDate,
      care.maximumAgeExclusive,
      care.ageReachedOn,
    ).getUTCFullYear() <= targetYear
  );
}

/** Known to be outside the automatic calculation, whatever else is entered. */
function outOfScope(
  state: Readonly<AppState>,
  plan: Readonly<CalculatedTakeHomePlan>,
): boolean {
  const effective = effectiveOf(state, plan);
  const preset = getTakeHomeYearPreset(plan.targetYear);
  if (!effective || !preset) return true;
  if (
    !plan.employment.oneEmployerFullYearConfirmed ||
    !plan.employment.salaryIncomeOnlyConfirmed ||
    plan.socialInsurance.mode === "unsupported-uncomputed" ||
    annualSalaryYen(effective) >
      preset.incomeTax.salaryIncomeDeduction.value.supportedSalaryMaximumYen
  )
    return true;
  const birthDate =
    state.members.find((item) => item.id === plan.memberId)?.birthDate ??
    plan.birthDate;
  return (
    plan.socialInsurance.mode === "kyokai-auto" &&
    Boolean(birthDate) &&
    outOfScopeAge(plan.targetYear, birthDate as string)
  );
}

/**
 * The regular month inside an annual figure. Only when every bonus in it has
 * actual details can it be told apart; otherwise there is none.
 */
function regularMonthOfAnnual(
  plan: Readonly<CalculatedTakeHomePlan>,
): number | null {
  const pay = plan.compensation;
  const bonuses = pay.bonuses.filter((bonus) => bonus.grossYen > 0);
  if (
    bonuses.length === 0 ||
    pay.annualOtherTaxableSalaryYen !== 0 ||
    bonuses.some((bonus) => needsActualBonusPayment(bonus, pay.bonuses))
  )
    return null;
  const regular =
    pay.annualTaxableSalaryYen -
    bonuses.reduce((sum, bonus) => sum + bonus.grossYen, 0);
  return regular > 0
    ? Math.floor(regular / 12) +
        Math.floor(pay.annualNonTaxableCommutingYen / 12)
    : null;
}

/** The saved plan as it would be estimated automatically. */
function estimationCopy(
  state: Readonly<AppState>,
  saved: Readonly<CalculatedTakeHomePlan>,
): { plan: CalculatedTakeHomePlan; source: RemunerationSource } {
  const plan = structuredClone(saved) as CalculatedTakeHomePlan;
  const social = plan.socialInsurance;
  const manual = social.mode === "manual";
  const grades = getTakeHomeYearPreset(plan.targetYear)?.socialInsurance
    .healthStandardRemunerationTable.value.standardMonthlyValuesYen;
  let exact = social.standardRemunerationMode === "exact-standard-remuneration";
  if (manual) {
    // A record that was valid before the switch to annual premiums is used.
    if ((social.monthlyRemunerationYen ?? 0) <= 0)
      social.monthlyRemunerationYen = null;
    exact =
      social.monthlyRemunerationYen === null &&
      Boolean(grades?.some((v) => v === social.standardMonthlyRemunerationYen));
    social.mode = "kyokai-auto";
  } else if (exact && social.standardMonthlyRemunerationYen === null)
    exact = false;
  social.standardRemunerationMode = exact
    ? "exact-standard-remuneration"
    : "estimate-from-remuneration";
  const recorded = exact || social.monthlyRemunerationYen !== null;
  let source: RemunerationSource = recorded ? "record" : "salary";
  const effective = effectiveOf(state, plan);
  if (effective?.inputMode === "annual") {
    const regular = regularMonthOfAnnual(effective);
    if (regular !== null) {
      if (!recorded) {
        social.monthlyRemunerationYen = regular;
        source = "annual-split";
      }
      plan.compensation.monthlyEmploymentInsuranceWagesYen ??= Array.from(
        { length: 12 },
        () => regular,
      );
    }
  }
  return { plan, source };
}

function needsPriorBonusTotal(input: BonusInsuranceInput): boolean {
  return input.bonuses.some(
    (bonus) =>
      bonus.socialInsuranceEligible &&
      bonus.grossYen > 0 &&
      Number(bonus.paymentDate.slice(5, 7)) <= 3,
  );
}

function example(
  targetYear: number,
  shortage: {
    plan: CalculatedTakeHomePlan;
    result: TakeHomeResult;
  } | null = null,
  question: DisplayBonusQuestion | null = null,
): TakeHomeDisplayResolution {
  const figures = takeHomeExample(targetYear);
  return figures
    ? { kind: "example", figures, shortage, question }
    : { kind: "unavailable" };
}

export function resolveTakeHomeDisplay(
  state: Readonly<AppState>,
  context: CurrentTakeHomeContextResolution,
  referenceDate: string,
  confirmations: DisplayConfirmations = {},
): TakeHomeDisplayResolution {
  const unavailable = { kind: "unavailable" } as const;
  if (context.result?.status === "complete") return { kind: "formal" };
  const { currentYear: year, member } = context;
  if (year === null || !member) return unavailable;
  // Outside the calculation by the formal result itself: no figure stands in.
  const status = context.result?.status;
  if (
    status === "unsupported" ||
    status === "missing-rule" ||
    status === "out-of-range"
  )
    return unavailable;
  if (
    context.eligibility &&
    (!context.eligibility.oneEmployerFullYear ||
      !context.eligibility.salaryIncomeOnly ||
      !context.eligibility.coveredByModel)
  )
    return unavailable;
  if (context.status === "transient-preview") {
    if (
      outOfScope({ ...state, takeHomeCompensationBindings: [] }, context.plan)
    )
      return unavailable;
    return unavailable;
  }
  // No plan and no usable salary yet. Anything else without a plan is
  // inconsistent data that conditions of our own must not paper over.
  if (context.status === "blocked" && !context.plan)
    return member.birthDate && outOfScopeAge(year, member.birthDate)
      ? unavailable
      : example(year);
  if (context.status !== "persisted" || context.plan.mode !== "calculated")
    return unavailable;
  const saved = context.plan;
  if (needsSocialInsuranceRepair(saved) || !effectiveOf(state, saved))
    return unavailable;
  const manualIgnored =
    saved.socialInsurance.mode === "manual" &&
    [
      saved.socialInsurance.manual.annualHealthInsuranceYen,
      saved.socialInsurance.manual.annualCareInsuranceYen,
      saved.socialInsurance.manual.annualAdditionalInsuranceYen,
      saved.socialInsurance.manual.annualPensionYen,
      saved.socialInsurance.manual.annualEmploymentInsuranceYen,
    ].some((value) => value === null);
  // A complete set of entered premiums is what the user chose.
  if (saved.socialInsurance.mode === "manual" && !manualIgnored)
    return outOfScope(state, saved)
      ? unavailable
      : example(year, { plan: saved, result: context.result });
  const { plan, source } = estimationCopy(state, saved);
  if (outOfScope(state, plan)) return unavailable;
  const effective = effectiveOf(state, plan);
  let bonusInput = bonusInsuranceInputFromState(state, plan, member);
  if (!effective || !bonusInput) return unavailable;

  // TASK-191: a single payroll bonus counts only by what is saved with the
  // plan, never by what was only answered on this screen.
  const original = bonusInsuranceInputFromState(state, saved, member);
  const single = original && singleBonusState(saved, original);
  const singlePayment = single && savedSinglePayment(saved);
  const priorRequired = needsPriorBonusTotal(bonusInput);
  const priorKey = JSON.stringify([
    saved.id,
    saved.memberId,
    saved.targetYear,
    bonusInput.bonuses,
  ]);
  const priorYen = single
    ? single.priorMissing
      ? null
      : (single.priorTotalYen ?? null)
    : confirmations.prior?.key === priorKey
      ? confirmations.prior.yen
      : null;
  // The saved number, zero or not, is no evidence that it was ever confirmed.
  if (priorRequired && priorYen !== null) {
    plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen = priorYen;
    bonusInput = bonusInsuranceInputFromState(state, plan, member);
    if (!bonusInput) return unavailable;
  }
  const treatmentKey = JSON.stringify([saved.id, bonusInput.scope]);
  const declared =
    original && confirmedBonusInsuranceTreatment(saved, original);
  const answered =
    confirmations.treatment?.key === treatmentKey
      ? confirmations.treatment.value
      : declared;
  if (answered)
    plan.bonusInsuranceConfirmation = {
      treatment: answered,
      scope: scopeWithSinglePayment(
        bonusInput.scope,
        answered === "ordinary" ? singlePayment : null,
      ),
    };
  const asked =
    saved.bonusInsuranceConfirmation !== undefined ||
    bonusInput.bonuses.some((bonus) => bonus.grossYen > 0);
  const question: DisplayBonusQuestion | null = asked
    ? {
        planId: saved.id,
        bonusInput: original ?? bonusInput,
        priorRequired,
        priorKey,
        priorUnconfirmed: priorRequired && priorYen === null,
        savedPrior: single && { yen: priorYen },
        treatmentKey,
        treatment: confirmedBonusInsuranceTreatment(plan, bonusInput),
      }
    : null;
  const pay = effective.compensation;
  const salaryKnown =
    effective.inputMode === "annual"
      ? pay.annualTaxableSalaryYen > 0
      : pay.monthlyTaxableSalaryYen + pay.monthlyNonTaxableCommutingYen > 0;
  // Unconfirmed prior bonus total: the copy is not calculated at all.
  if (context.source === "payroll-linked")
    return { kind: "unavailable", question };
  if (question?.priorUnconfirmed || !salaryKnown)
    return example(year, { plan, result: context.result }, question);
  const calculated = calculatePlanWithResidentTaxEstimate(
    state,
    plan,
    member,
    referenceDate,
    year,
    {
      eligibility: context.eligibility ?? null,
      checkCurrentPlanBirthDate: true,
    },
    bonusInput,
  );
  const { result } = calculated;
  if (result.status === "complete")
    return {
      kind: "estimate",
      figures: result,
      plan: calculated.plan,
      provenance: calculated.provenance,
      manualIgnored,
      remunerationSource: source,
      question,
    };
  return result.status === "incomplete"
    ? example(year, { plan, result }, question)
    : unavailable;
}

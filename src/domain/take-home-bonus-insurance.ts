import type { PayrollPlan } from "./payroll";
import type { AppState, HouseholdMember } from "./state";
import {
  assertIsoDate,
  usesAutomaticInsurance,
  type BonusInsuranceTreatment,
  type BonusPayment,
  type CalculatedTakeHomePlan,
  readConfirmationScope,
  type SinglePayrollBonusConfirmation,
} from "./take-home-plan";

export interface BonusInsuranceInput {
  scope: string;
  bonuses: readonly BonusPayment[];
  payrollLinked: boolean;
  /** Only on the read-only, validated current calculation. */
  estimatedPayrollBonus?: { id: string; grossYen: number };
  /**
   * Year of the date the calculation is made for; null when unknown. A single
   * payroll bonus stays confirmed only within its target year.
   */
  referenceYear?: number | null;
}

export function bonusInsuranceInput(
  plan: Readonly<CalculatedTakeHomePlan>,
  member: Readonly<HouseholdMember> | undefined,
  payroll?: Readonly<PayrollPlan>,
): BonusInsuranceInput {
  const { compensation, employment, socialInsurance } = plan;
  const rows = (bonuses: readonly BonusPayment[]) =>
    bonuses.map(
      ({
        id,
        paymentDate,
        grossYen,
        socialInsuranceEligible,
        employmentInsuranceEligible,
        paymentDetails,
      }) => [
        id,
        paymentDate,
        grossYen,
        socialInsuranceEligible,
        employmentInsuranceEligible,
        ...(paymentDetails === undefined ? [] : [paymentDetails]),
      ],
    );
  return {
    scope: JSON.stringify([
      1,
      plan.memberId,
      plan.targetYear,
      plan.inputMode,
      socialInsurance.mode,
      socialInsurance.standardRemunerationMode,
      socialInsurance.employerPrefecture,
      socialInsurance.employerPrefecture === null
        ? (member?.residencePrefecture ?? null)
        : null,
      socialInsurance.standardMonthlyRemunerationYen,
      socialInsurance.monthlyRemunerationYen,
      socialInsurance.healthBonusPriorFiscalYearCumulativeYen,
      employment.oneEmployerFullYearConfirmed,
      employment.salaryIncomeOnlyConfirmed,
      employment.employmentInsuranceCategory,
      employment.note,
      payroll
        ? null
        : [
            compensation.annualTaxableSalaryYen,
            compensation.annualNonTaxableCommutingYen,
            compensation.monthlyTaxableSalaryYen,
            compensation.monthlyNonTaxableCommutingYen,
            compensation.annualOtherTaxableSalaryYen,
            rows(compensation.bonuses),
          ],
      payroll
        ? [
            payroll.id,
            payroll.memberId,
            payroll.targetYear,
            payroll.baseMonthlyYen,
            payroll.taxableAllowanceMonthlyYen,
            payroll.averageMonthlyOvertimeMinutes,
            payroll.scheduledMonthlyMinutes,
            payroll.overtimeRateBasisPoints,
            payroll.monthlyNonTaxableCommutingYen,
            payroll.commutingAllowanceMode,
            payroll.nonTaxableCommutingAllowanceYenPerWorkday,
            payroll.commutingAllowanceMode === "car-daily"
              ? payroll.commutingFuelEstimate.averageWorkdaysPerMonthTenths
              : null,
            rows(payroll.bonuses),
          ]
        : null,
    ]),
    bonuses: payroll?.bonuses ?? compensation.bonuses,
    payrollLinked: payroll !== undefined,
  };
}

export function bonusInsuranceInputFromState(
  state: Readonly<AppState>,
  plan: Readonly<CalculatedTakeHomePlan>,
  member = state.members.find((candidate) => candidate.id === plan.memberId),
): BonusInsuranceInput | null {
  const bindings = state.takeHomeCompensationBindings.filter(
    (binding) => binding.active && binding.takeHomePlanId === plan.id,
  );
  if (bindings.length === 0) return bonusInsuranceInput(plan, member);
  if (bindings.length !== 1) return null;
  const sources = state.payrollPlans.filter(
    (payroll) =>
      !payroll.archived &&
      payroll.active &&
      payroll.memberId === plan.memberId &&
      payroll.targetYear === plan.targetYear,
  );
  const source = sources[0];
  return sources.length === 1 &&
    source &&
    source.id === bindings[0]?.payrollPlanId
    ? bonusInsuranceInput(plan, member, source)
    : null;
}

export function confirmedBonusInsuranceTreatment(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
): BonusInsuranceTreatment | null {
  const confirmation = plan.bonusInsuranceConfirmation;
  return confirmation &&
    readConfirmationScope(confirmation.scope).scope === input.scope
    ? confirmation.treatment
    : null;
}

/** Recognize a valid annual figure without accepting its placeholder date as evidence. */
export function estimateSinglePayrollBonus(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
  year: number,
): { id: string; grossYen: number } | undefined {
  if (!input.payrollLinked || year !== plan.targetYear) return;
  const positive = input.bonuses.filter((bonus) => bonus.grossYen > 0);
  const row = positive[0];
  if (
    positive.length !== 1 ||
    !row ||
    !Number.isSafeInteger(row.grossYen) ||
    !row.socialInsuranceEligible ||
    !row.employmentInsuranceEligible ||
    row.paymentDetails === "entered" ||
    !row.paymentDate.startsWith(String(year) + "-") ||
    (plan.bonusInsuranceConfirmation &&
      (confirmedBonusInsuranceTreatment(plan, input) !== "ordinary" ||
        (plan.bonusInsuranceConfirmation.scope.includes("\n") &&
          !savedSinglePayment(plan)))) ||
    singleBonusState(plan, input)?.paymentConfirmed
  )
    return;
  try {
    assertIsoDate(row.paymentDate, "bonus paymentDate");
  } catch {
    return;
  }
  return { id: row.id, grossYen: row.grossYen };
}

export function withDefaultBonusInsuranceTreatment(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
): Readonly<CalculatedTakeHomePlan> {
  if (
    plan.socialInsurance.mode !== "kyokai-auto" ||
    plan.bonusInsuranceConfirmation !== undefined ||
    (plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen === 0 &&
      input.bonuses.some(
        (row) =>
          row.grossYen > 0 &&
          row.socialInsuranceEligible &&
          Number(row.paymentDate.slice(5, 7)) <= 3,
      ))
  )
    return plan;
  return {
    ...plan,
    bonusInsuranceConfirmation: { scope: input.scope, treatment: "ordinary" },
  };
}

export function needsActualBonusPayment(
  row: Readonly<BonusPayment>,
  rows: readonly Readonly<BonusPayment>[],
): boolean {
  if (row.paymentDetails !== undefined)
    return row.paymentDetails === "unverified";
  // Old direct saves can contain a lone annual snapshot with a generated date
  // and no record of the link. Require actual details without changing bytes.
  return (
    row.grossYen > 0 &&
    rows.filter(
      (item) => item.grossYen > 0 && item.paymentDetails === undefined,
    ).length === 1
  );
}

/**
 * TASK-191: the only positive bonus of a linked payroll that a confirmation can
 * make usable. Its row alone does not tell an annual figure from a payment.
 */
export function confirmableSingleBonus(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
): BonusPayment | null {
  const positive = input.bonuses.filter((row) => row.grossYen > 0);
  const only = positive[0];
  return input.payrollLinked &&
    usesAutomaticInsurance(plan) &&
    positive.length === 1 &&
    only?.socialInsuranceEligible &&
    only.paymentDate.startsWith(`${String(plan.targetYear)}-`) &&
    confirmedBonusInsuranceTreatment(plan, input) === "ordinary"
    ? only
    : null;
}

export interface SingleBonusState extends SinglePayrollBonusConfirmation {
  /** A Jan-Mar payment whose prior-year total is not confirmed. */
  priorMissing: boolean;
  complete: boolean;
}

/** What is saved, whether or not it still applies. */
export function savedSinglePayment(
  plan: Readonly<CalculatedTakeHomePlan>,
): SinglePayrollBonusConfirmation | null {
  return readConfirmationScope(plan.bonusInsuranceConfirmation?.scope ?? "")
    .singlePayment;
}

/** Null when the bonus is not one that TASK-191 lets the person confirm. */
export function singleBonusState(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
): SingleBonusState | null {
  const only = confirmableSingleBonus(plan, input);
  if (!only) return null;
  const expired =
    input.referenceYear !== undefined &&
    input.referenceYear !== plan.targetYear;
  const saved = expired ? null : savedSinglePayment(plan);
  const paymentConfirmed = saved?.paymentConfirmed ?? false;
  const yearConfirmed = saved?.yearConfirmed ?? false;
  const priorMissing =
    Number(only.paymentDate.slice(5, 7)) <= 3 &&
    saved?.priorTotalYen !==
      plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen;
  return {
    paymentConfirmed,
    yearConfirmed,
    ...(saved?.priorTotalYen === undefined
      ? {}
      : { priorTotalYen: saved.priorTotalYen }),
    priorMissing,
    complete: paymentConfirmed && yearConfirmed && !priorMissing,
  };
}

/** Removes only what TASK-191 records; the treatment keeps its own rules. */
export function withoutSinglePayment(
  plan: AppState["takeHomePlans"][number],
): AppState["takeHomePlans"][number] {
  if (plan.mode !== "calculated" || !plan.bonusInsuranceConfirmation)
    return plan;
  const { treatment, scope: saved } = plan.bonusInsuranceConfirmation;
  const { scope } = readConfirmationScope(saved);
  return scope === saved
    ? plan
    : { ...plan, bonusInsuranceConfirmation: { treatment, scope } };
}

/** A restored or imported state brings no confirmation of its own. */
export function withoutSinglePayments(state: AppState): AppState {
  const takeHomePlans = state.takeHomePlans.map(withoutSinglePayment);
  return takeHomePlans.some((plan, at) => plan !== state.takeHomePlans[at])
    ? { ...state, takeHomePlans }
    : state;
}

/**
 * For changes that do not pass the reducer: a single-payment confirmation
 * survives only unchanged and with its scope unchanged, so that returning to an
 * earlier value does not bring it back and a change cannot introduce one.
 */
export function endOutdatedSinglePayments(
  before: Readonly<AppState>,
  after: AppState,
): AppState {
  const takeHomePlans = after.takeHomePlans.map((plan) => {
    const stripped = withoutSinglePayment(plan);
    if (stripped === plan || plan.mode !== "calculated") return plan;
    const previous = before.takeHomePlans.find((item) => item.id === plan.id);
    const saved = plan.bonusInsuranceConfirmation?.scope ?? "";
    const { scope } = readConfirmationScope(saved);
    return previous?.mode === "calculated" &&
      previous.bonusInsuranceConfirmation?.scope === saved &&
      bonusInsuranceInputFromState(before, previous)?.scope === scope &&
      bonusInsuranceInputFromState(after, plan)?.scope === scope
      ? plan
      : stripped;
  });
  return takeHomePlans.some((plan, at) => plan !== after.takeHomePlans[at])
    ? { ...after, takeHomePlans }
    : after;
}

export function bonusInsuranceBlockReason(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
): string | null {
  if (plan.socialInsurance.mode !== "kyokai-auto") return null;
  const treatment = confirmedBonusInsuranceTreatment(plan, input);
  const positive = input.bonuses.filter((row) => row.grossYen > 0);
  const single = singleBonusState(plan, input);
  let reason: string;
  if (treatment === "included-in-monthly") {
    reason =
      "標準報酬月額に入る賞与等があるため、このアプリでは組入れ額・適用月を算出できません。";
  } else if (treatment === "unknown-or-mixed") {
    reason =
      "賞与の扱いが未確認、混在、または年度途中で異なる場合は自動計算できません。";
  } else if (
    positive.length === 0 &&
    plan.bonusInsuranceConfirmation?.treatment !== "ordinary" &&
    plan.bonusInsuranceConfirmation !== undefined
  ) {
    reason =
      "入力が変わったため、申告済みの賞与の扱いを勤務先に再確認してください。";
  } else if (positive.length === 0) {
    return null;
  } else if (treatment !== "ordinary") {
    reason =
      "賞与の社会保険区分を勤務先に確認し、現在の入力について選択してください。";
  } else if (
    input.payrollLinked &&
    positive.length === 1 &&
    !single?.complete &&
    input.estimatedPayrollBonus?.id !== positive[0]?.id
  ) {
    // The exact linked calculation uses the person's TASK-191 confirmations.
    // The separately validated annual estimate does not confirm the row.
    reason =
      single?.paymentConfirmed && single.yearConfirmed
        ? "1〜3月の賞与があるため、前年4〜12月の健康保険標準賞与累計の確認が必要です。"
        : single?.paymentConfirmed
          ? "給与連携の賞与1件について、対象年の社保対象の賞与がこの1件だけであることを確認できていません。"
          : single?.yearConfirmed
            ? "給与連携の賞与1件について、実際の支給日と金額を確認できていません。"
            : "給与連携の賞与が年額1行のため、実際の支給月・金額の内訳を確認できません。";
  } else if (positive.some((row) => !row.socialInsuranceEligible)) {
    reason =
      "標準賞与額の自動計算に含めない賞与行があります。入力フラグだけでは支給の区分を確認できません。";
  } else {
    const months = new Set<string>();
    for (const row of positive) {
      const month = row.paymentDate.slice(0, 7);
      try {
        assertIsoDate(row.paymentDate, "bonus paymentDate");
        if (!row.paymentDate.startsWith(`${String(plan.targetYear)}-`))
          throw new Error("bonus year");
      } catch {
        return "実際の賞与支給日が対象年内で確認できません。社会保険計算方法を年額手入力へ切り替えてください。";
      }
      if (months.has(month))
        return "同じ月に対象賞与が複数あり、月内合算が必要です。社会保険計算方法を年額手入力へ切り替えてください。";
      months.add(month);
    }
    if (
      !single?.complete &&
      positive.some(
        (row) =>
          row.id !== input.estimatedPayrollBonus?.id &&
          (input.payrollLinked
            ? row.paymentDetails === "unverified"
            : needsActualBonusPayment(row, input.bonuses)),
      )
    ) {
      reason =
        "賞与の実際の支給日・金額が未確認です。詳細計算設定で実支給の明細を入力し、区分を選び直してください。";
    } else {
      return null;
    }
  }
  return `${reason} 確認できない場合や自動計算に対応しない場合は、社会保険計算方法を年額手入力へ切り替えてください。`;
}

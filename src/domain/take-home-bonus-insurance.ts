import type { PayrollPlan } from "./payroll";
import type { AppState, HouseholdMember } from "./state";
import {
  assertIsoDate,
  type BonusInsuranceTreatment,
  type BonusPayment,
  type CalculatedTakeHomePlan,
} from "./take-home-plan";

export interface BonusInsuranceInput {
  scope: string;
  bonuses: readonly BonusPayment[];
  payrollLinked: boolean;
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
  return confirmation?.scope === input.scope ? confirmation.treatment : null;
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

export function bonusInsuranceBlockReason(
  plan: Readonly<CalculatedTakeHomePlan>,
  input: BonusInsuranceInput,
): string | null {
  if (plan.socialInsurance.mode !== "kyokai-auto") return null;
  const treatment = confirmedBonusInsuranceTreatment(plan, input);
  const positive = input.bonuses.filter((row) => row.grossYen > 0);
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
  } else if (input.payrollLinked && positive.length === 1) {
    // The payroll annual input can synthesize this row, including its date.
    // Legacy linked one-row data have no provenance distinguishing the two.
    reason =
      "給与連携の賞与が年額1行のため、実際の支給月・金額の内訳を確認できません。";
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
      !input.payrollLinked &&
      positive.some((row) => needsActualBonusPayment(row, input.bonuses))
    ) {
      reason =
        "賞与の実際の支給日・金額が未確認です。詳細計算設定で実支給の明細を入力し、区分を選び直してください。";
    } else {
      return null;
    }
  }
  return `${reason} 確認できない場合や自動計算に対応しない場合は、社会保険計算方法を年額手入力へ切り替えてください。`;
}

import type { AppState } from "../../domain/state";
import type { CurrentTakeHomeContextResolution } from "../../domain/take-home-current-context";
import {
  bonusInsuranceBlockReason,
  bonusInsuranceInputFromState,
  confirmedBonusInsuranceTreatment,
  needsActualBonusPayment,
  type BonusInsuranceInput,
} from "../../domain/take-home-bonus-insurance";
import { ageBoundaryDate } from "../../domain/take-home-calculator";
import { resolveEffectiveTakeHomePlan } from "../../domain/take-home-linked-calculator";
import {
  needsSocialInsuranceRepair,
  type CalculatedTakeHomePlan,
} from "../../domain/take-home-plan";
import { getTakeHomeYearPreset } from "../../rules/jp/take-home/year-presets";

/** A place on the screen, or another page, where the shortage is resolved. */
export interface GuidanceTarget {
  /** Name of the control in the layout. */
  key: string;
  reason: string;
  action: string;
  href?: string;
}

export interface TakeHomeGuidance {
  /** Shown when no target exists on the screen. */
  reason: string;
  /** In the order of the screen. */
  targets: GuidanceTarget[];
}

export const MANUAL_INSURANCE_FIELDS = [
  ["annualHealthInsuranceYen", "健康保険年額"],
  ["annualCareInsuranceYen", "介護保険年額"],
  ["annualAdditionalInsuranceYen", "子ども・子育て支援金年額"],
  ["annualPensionYen", "厚生年金年額"],
  ["annualEmploymentInsuranceYen", "雇用保険年額"],
] as const;

const only = (
  reason: string,
  target?: Omit<GuidanceTarget, "reason">,
): TakeHomeGuidance => ({
  reason,
  targets: target ? [{ ...target, reason }] : [],
});

const openPayroll = {
  key: "payroll-edit",
  action: "給与計算へ",
  href: "#/payroll",
};

/**
 * Why the current take-home is not calculated and where that can be resolved.
 * Decided only from saved state and the resolved context, never from messages.
 */
export function takeHomeGuidance(
  state: Readonly<AppState>,
  context: CurrentTakeHomeContextResolution,
): TakeHomeGuidance | null {
  if (context.result?.status === "complete") return null;
  const year = context.currentYear;
  if (year === null) return only("対象年を確認できません");
  const selves = state.members.filter(
    (member) => member.role === "self" && member.active,
  );
  if (selves.length !== 1)
    return only(
      selves.length === 0
        ? "有効な本人が登録されていません"
        : "本人が重複して登録されています",
      { key: "member", action: "ホームで本人を確認", href: "#/" },
    );
  if (context.status === "unsupported-year")
    return only(`${String(year)}年の計算ルールに未対応です`);
  if (context.status === "transient-preview")
    return planGuidance(context.plan, context.plan, context.bonusInput, {
      warnings: context.result.warnings,
      status: context.result.status,
      hasPrefecture: context.provenance.employerPrefecture !== "none",
      priorUnconfirmed: context.priorHealthBonusUnconfirmed,
      persisted: false,
      payrollLinked: true,
      state,
    });

  const memberId = selves[0]?.id;
  const plans = state.takeHomePlans.filter(
    (plan) =>
      plan.memberId === memberId &&
      (plan.targetYear === year ||
        (plan.mode === "legacy-manual" && plan.targetYear === null)),
  );
  const payrolls = state.payrollPlans.filter(
    (plan) =>
      plan.active && plan.memberId === memberId && plan.targetYear === year,
  );
  const plan = context.plan;
  if (!plan) {
    const calculated = plans.filter((item) => item.mode === "calculated");
    const existing = { key: "existing-data", action: "既存データを確認" };
    if (calculated.filter((item) => item.active).length > 1)
      return only("有効な計算プランが複数あります", existing);
    if (plans.filter((item) => item.active).length > 1)
      return only("有効な移行済み手入力が複数あります", existing);
    if (calculated.length > 1)
      return only("無効な計算プランが複数あります", existing);
    if (payrolls.length === 0)
      return only(`${String(year)}年の給与が未入力です`, openPayroll);
    if (payrolls.length > 1)
      return only("有効な給与計算が複数あり、どれを使うか決められません");
    return only("給与計算の結果を利用できません", openPayroll);
  }
  if (plan.mode !== "calculated") return only("手取りを計算できません");
  if (needsSocialInsuranceRepair(plan))
    return only("社会保険の計算方法の組合せが不整合です", {
      key: "repair",
      action: "修復へ移動",
    });
  if (!plan.active)
    return only("計算プランが無効です", {
      key: "toggle-plan",
      action: "有効化へ移動",
    });
  const linked = state.takeHomeCompensationBindings.some(
    (binding) => binding.active && binding.takeHomePlanId === plan.id,
  );
  const effective = resolveEffectiveTakeHomePlan(state, plan);
  if (
    effective.status === "unavailable" ||
    effective.plan.mode !== "calculated"
  ) {
    if (payrolls.length === 0)
      return only("連携元の給与が見つかりません", openPayroll);
    if (payrolls.length > 1)
      return only("有効な給与計算が複数あり、どれを使うか決められません");
    const bound = state.takeHomeCompensationBindings.filter(
      (binding) => binding.active && binding.takeHomePlanId === plan.id,
    );
    if (bound.length === 1 && bound[0]?.payrollPlanId === payrolls[0]?.id)
      return only("給与計算の結果を利用できません", openPayroll);
    return only("給与の連携先を確認できません", {
      key: "payroll-binding",
      action: "給与の入力元へ移動",
    });
  }
  return planGuidance(
    plan,
    effective.plan,
    bonusInsuranceInputFromState(state, plan, selves[0]),
    {
      warnings: context.result?.warnings ?? [],
      status: context.result?.status ?? null,
      hasPrefecture:
        plan.socialInsurance.employerPrefecture !== null ||
        ("provenance" in context &&
          context.provenance.employerPrefecture !== "none"),
      priorUnconfirmed: false,
      persisted: true,
      payrollLinked: linked,
      state,
    },
  );
}

function planGuidance(
  plan: Readonly<CalculatedTakeHomePlan>,
  effective: Readonly<CalculatedTakeHomePlan>,
  bonusInput: BonusInsuranceInput | null,
  about: {
    warnings: readonly string[];
    status: string | null;
    hasPrefecture: boolean;
    priorUnconfirmed: boolean;
    persisted: boolean;
    payrollLinked: boolean;
    state: Readonly<AppState>;
  },
): TakeHomeGuidance {
  const targets: GuidanceTarget[] = [];
  const add = (key: string, reason: string, action: string, href?: string) =>
    targets.push({ key, reason, action, ...(href ? { href } : {}) });
  const { compensation, employment, socialInsurance: social } = effective;

  // Outside these conditions no other input can make the result valid.
  if (
    !employment.oneEmployerFullYearConfirmed ||
    !employment.salaryIncomeOnlyConfirmed
  )
    return only("1社勤務・通年在籍・給与所得のみ以外は自動計算の対象外です", {
      key: employment.oneEmployerFullYearConfirmed
        ? "employment-salary-only"
        : "employment-one-employer",
      action: "雇用の前提を見る",
    });
  const salaryYen =
    effective.inputMode === "annual"
      ? compensation.annualTaxableSalaryYen
      : compensation.monthlyTaxableSalaryYen * 12 +
        compensation.bonuses.reduce((sum, item) => sum + item.grossYen, 0);
  const maximum = getTakeHomeYearPreset(effective.targetYear)?.incomeTax
    .salaryIncomeDeduction.value.supportedSalaryMaximumYen;
  if (
    maximum !== undefined &&
    salaryYen + compensation.annualOtherTaxableSalaryYen > maximum
  )
    return only("給与収入が自動計算の対象範囲を超えています");

  if (social.mode === "kyokai-auto") {
    const member = about.state.members.find(
      (item) => item.id === effective.memberId,
    );
    // No other automatic input can help from the year of turning 65 on.
    const birthDate = member?.birthDate ?? effective.birthDate;
    const care = getTakeHomeYearPreset(effective.targetYear)?.socialInsurance
      .careEligibility.value;
    if (
      birthDate &&
      care &&
      ageBoundaryDate(
        birthDate,
        care.maximumAgeExclusive,
        care.ageReachedOn,
      ).getUTCFullYear() <= effective.targetYear
    )
      return only(
        "年齢により社会保険の自動計算の対象外です",
        about.persisted
          ? { key: "insurance-mode", action: "計算方法へ移動" }
          : // Before saving, the way to manual entry exists only for a bonus.
            bonusInput && bonusInsuranceBlockReason(plan, bonusInput) !== null
            ? { key: "persist", action: "手入力への切替へ移動" }
            : undefined,
      );
    const direct = !about.payrollLinked;
    if (
      effective.inputMode === "monthly" &&
      social.standardRemunerationMode === "estimate-from-remuneration" &&
      compensation.monthlyTaxableSalaryYen +
        compensation.monthlyNonTaxableCommutingYen <=
        0 &&
      (social.monthlyRemunerationYen ?? 0) <= 0
    ) {
      if (direct) add("salary", "月額の給与が0円です", "給与欄へ移動");
      else add("payroll-edit", "給与が0円です", "給与計算へ", "#/payroll");
    }
    if (!member?.birthDate && !effective.birthDate)
      add("birth", "生年月日が未登録です", "生年月日へ移動");
    if (!about.hasPrefecture)
      add(
        "prefecture-correction",
        "勤務先の都道府県が未選択です",
        "都道府県へ移動",
      );
    if (about.priorUnconfirmed)
      add(
        "prior-bonus",
        "前年4〜12月の標準賞与累計が未確認です",
        "累計の確認へ移動",
      );
    if (bonusInput && bonusInsuranceBlockReason(plan, bonusInput) !== null) {
      const treatment = confirmedBonusInsuranceTreatment(plan, bonusInput);
      if (
        !bonusInput.payrollLinked &&
        bonusInput.bonuses.some(
          (item) =>
            item.grossYen > 0 &&
            needsActualBonusPayment(item, bonusInput.bonuses),
        )
      )
        add(
          "bonus-details",
          "賞与の実際の支給日と金額が未確認です",
          "賞与の明細へ移動",
        );
      if (treatment === null)
        add(
          "bonus-treatment",
          "賞与の社会保険区分が未確認です",
          "賞与の区分へ移動",
        );
      else if (targets.at(-1)?.key !== "bonus-details")
        add(
          about.persisted ? "insurance-mode" : "persist",
          "この賞与は社会保険の自動計算の対象外です",
          about.persisted ? "計算方法へ移動" : "手入力への切替へ移動",
        );
    }
    const wages =
      compensation.monthlyEmploymentInsuranceWagesYen ??
      (effective.inputMode === "monthly" &&
      compensation.annualOtherTaxableSalaryYen === 0
        ? null
        : Array.from({ length: 12 }, () => null));
    const month = wages?.findIndex((value) => value === null) ?? -1;
    if (month >= 0)
      add(
        `wage-${String(month + 1)}`,
        `${String(month + 1)}月の雇用保険対象賃金が未入力です`,
        "雇用保険の賃金へ移動",
      );
    if (social.standardRemunerationMode === "exact-standard-remuneration") {
      const standard = social.standardMonthlyRemunerationYen;
      const grades = getTakeHomeYearPreset(effective.targetYear)
        ?.socialInsurance.healthStandardRemunerationTable.value
        .standardMonthlyValuesYen;
      if (standard === null || !grades?.some((value) => value === standard))
        add(
          "remuneration",
          standard === null
            ? "標準報酬月額が未入力です"
            : "標準報酬月額が等級表の金額と一致しません",
          "標準報酬月額へ移動",
        );
    } else if (
      social.monthlyRemunerationYen === null
        ? effective.inputMode === "annual"
        : social.monthlyRemunerationYen <= 0 && !targets.some(isSalary)
    )
      add("remuneration", "報酬月額が未入力です", "報酬月額へ移動");
  } else if (social.mode === "manual") {
    for (const [field, label] of MANUAL_INSURANCE_FIELDS)
      if (social.manual[field] === null)
        add(`manual-${field}`, `${label}が未入力です`, `${label}へ移動`);
  } else
    add(
      "insurance-mode",
      "社会保険の計算方法が「未計算」です",
      "計算方法へ移動",
    );

  if (effective.deductions.idecoContributionMode === "linked") {
    const choices = about.state.idecoPlans.filter(
      (item) => item.memberId === effective.memberId && item.active,
    );
    if (
      !choices.some(
        (item) => item.id === effective.deductions.linkedIdecoPlanId,
      )
    )
      if (choices.length > 0)
        add(
          "linked-ideco",
          "連携するiDeCo計画が未選択です",
          "iDeCo計画の選択へ移動",
        );
      else
        add(
          "ideco-mode",
          "連携できるiDeCo計画がありません",
          "iDeCoの入力方法へ移動",
        );
  }
  if (targets.length > 0) return { reason: targets[0]?.reason ?? "", targets };
  return only(about.warnings[0] ?? "計算できる条件を確認できません");
}

const isSalary = (target: GuidanceTarget) =>
  target.key === "salary" || target.key === "payroll-edit";

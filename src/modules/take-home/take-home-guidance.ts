import type { AppState } from "../../domain/state";
import type { CurrentTakeHomeContextResolution } from "../../domain/take-home-current-context";
import {
  bonusInsuranceBlockReason,
  bonusInsuranceInputFromState,
  confirmedBonusInsuranceTreatment,
  needsActualBonusPayment,
  singleBonusState,
  type BonusInsuranceInput,
  type SingleBonusState,
} from "../../domain/take-home-bonus-insurance";
import { calculateIdecoPlan } from "../../domain/ideco";
import { ageBoundaryDate } from "../../domain/take-home-calculator";
import { outOfScopeAge } from "../../domain/take-home-display-estimate";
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
  /** The button alone does not tell what is missing: say the reason too. */
  sayReason?: true;
}

export interface TakeHomeGuidance {
  /** Shown when no target exists on the screen. */
  reason: string;
  /** The way forward does not lift this reason: say it before the way. */
  reasonFirst?: true;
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
  referenceDate: string,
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
  if (context.eligibility) {
    const employment =
      context.plan?.mode === "calculated" ? context.plan.employment : null;
    if (
      employment &&
      (!employment.oneEmployerFullYearConfirmed ||
        !employment.salaryIncomeOnlyConfirmed)
    ) {
      return {
        ...only(context.result?.warnings[0] ?? "雇用条件を確認してください。", {
          key: employment.oneEmployerFullYearConfirmed
            ? "employment-salary-only"
            : "employment-one-employer",
          action: "雇用条件を確認",
        }),
        reasonFirst: true,
      };
    }
    const { oneEmployerFullYear, salaryIncomeOnly, coveredByModel } =
      context.eligibility;
    if (!oneEmployerFullYear || !salaryIncomeOnly || !coveredByModel) {
      const target =
        !oneEmployerFullYear || !salaryIncomeOnly
          ? { key: "eligibility-employment", action: "雇用条件を確認" }
          : { key: "eligibility-insurance", action: "加入条件を確認" };
      return {
        ...only(
          context.result?.warnings[0] ?? "計算条件を確認してください。",
          target,
        ),
        reasonFirst: true,
      };
    }
  }
  if (context.status === "transient-preview")
    return planGuidance(context.plan, context.plan, context.bonusInput, {
      warnings: context.result.warnings,
      hasPrefecture: context.provenance.employerPrefecture !== "none",
      priorUnconfirmed: context.priorHealthBonusUnconfirmed,
      coverageConfirmed: context.eligibility?.coveredByModel === true,
      persisted: false,
      payrollLinked: true,
      state,
      referenceDate,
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
    if (payrolls.length === 0) {
      // TASK-190: entering a salary would not make an estimate possible.
      const birthDate = selves[0]?.birthDate;
      if (birthDate && outOfScopeAge(year, birthDate))
        return {
          ...only(
            `${String(year)}年に65歳以上となるため、自動概算の対象外です`,
            openPayroll,
          ),
          reasonFirst: true,
        };
      return only(`${String(year)}年の給与が未入力です`, openPayroll);
    }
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
      hasPrefecture:
        plan.socialInsurance.employerPrefecture !== null ||
        ("provenance" in context &&
          context.provenance.employerPrefecture !== "none"),
      priorUnconfirmed: false,
      coverageConfirmed: context.eligibility?.coveredByModel === true,
      persisted: true,
      payrollLinked: linked,
      state,
      referenceDate,
    },
  );
}

function planGuidance(
  plan: Readonly<CalculatedTakeHomePlan>,
  effective: Readonly<CalculatedTakeHomePlan>,
  bonusInput: BonusInsuranceInput | null,
  about: {
    warnings: readonly string[];
    hasPrefecture: boolean;
    priorUnconfirmed: boolean;
    coverageConfirmed: boolean;
    persisted: boolean;
    payrollLinked: boolean;
    state: Readonly<AppState>;
    referenceDate: string;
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
    const bonus = bonusInput && bonusShortage(plan, bonusInput);
    const manualOnly = (reason: string, available: boolean) =>
      only(
        reason,
        !available
          ? undefined
          : about.persisted
            ? { key: "insurance-mode", action: "計算方法へ移動" }
            : { key: "persist", action: "手入力への切替へ移動" },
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
      return manualOnly(
        "年齢により社会保険の自動計算の対象外です",
        // Before saving, the way to manual entry exists only for a bonus.
        about.persisted || bonus !== null,
      );
    if (bonus === "unsupported")
      return manualOnly("この賞与は社会保険の自動計算の対象外です", true);
    const askTreatment = [
      "bonus-treatment",
      "賞与の社会保険区分が未確認です",
      "賞与の区分へ移動",
    ] as const;
    if (bonus === "treatment-only") {
      add(...askTreatment);
      return { reason: askTreatment[1], targets };
    }
    const single = bonus && "single" in bonus ? bonus.single : null;
    // Before saving, the confirmations of a single bonus have no place yet.
    if (single && !about.persisted) {
      const guidance = manualOnly(single, true);
      for (const target of guidance.targets) target.sayReason = true;
      return guidance;
    }
    const direct = !about.payrollLinked;
    if (
      effective.inputMode === "monthly" &&
      social.standardRemunerationMode === "estimate-from-remuneration" &&
      compensation.monthlyTaxableSalaryYen +
        compensation.monthlyNonTaxableCommutingYen <=
        0 &&
      (social.monthlyRemunerationYen === null || !about.persisted)
    ) {
      if (direct) add("salary", "月額の給与が0円です", "給与欄へ移動");
      else add("payroll-edit", "給与が0円です", "給与計算へ", "#/payroll");
    }
    if (!about.coverageConfirmed && !member?.birthDate && !effective.birthDate)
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
    if (bonus && "details" in bonus && bonus.details)
      add(
        "bonus-details",
        "賞与の実際の支給日と金額が未確認です",
        "賞与の明細へ移動",
      );
    if (single) {
      const say = { reason: single, sayReason: true } as const;
      targets.push(
        { ...say, key: "bonus-actual", action: "賞与の確認へ移動" },
        // Annual premiums still selected: the automatic calculation comes first.
        { ...say, key: "insurance-mode", action: "計算方法へ移動" },
      );
    }
    if (bonus && "treatment" in bonus && bonus.treatment) add(...askTreatment);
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
        : social.monthlyRemunerationYen <= 0 && about.persisted
    )
      // A saved zero is used as it is, whatever the salary.
      add(
        "remuneration",
        social.monthlyRemunerationYen === null
          ? "報酬月額が未入力です"
          : "報酬月額が0円です",
        "報酬月額へ移動",
      );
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

  const addIdecoShortage = (ideco: AppState["idecoPlans"][number]) => {
    const member = about.state.members.find(
      (item) => item.id === effective.memberId,
    );
    if (!member) return;
    const outcome = calculateIdecoPlan(
      ideco,
      about.state.investmentScenarios.find(
        (item) => item.id === ideco.activeScenarioId,
      ),
      member,
      { taxYear: effective.targetYear, referenceDate: about.referenceDate },
    );
    if (
      outcome.status === "complete" &&
      outcome.annualPaidContributionYen !== null
    )
      return;
    if (
      !member.birthDate &&
      ideco.projectionTarget.type === "receipt-age" &&
      ideco.annualUnitContributionActive === false
    ) {
      if (targets.some((item) => item.key === "birth")) return;
      // Unlike insurance, iDeCo reads the profile only. The field comes right
      // after the salary on the screen.
      const reason = "iDeCo計画の受取年齢に必要な生年月日が未登録です";
      targets.splice(
        targets.filter((item) => ["salary", "payroll-edit"].includes(item.key))
          .length,
        0,
        { key: "birth", reason, action: "生年月日へ移動" },
      );
    } else
      add(
        "ideco-mode",
        `連携中のiDeCo計画を計算できません（${outcome.messages.join(" ")}）`,
        "iDeCoの入力方法へ移動",
      );
  };
  if (effective.deductions.idecoContributionMode === "linked") {
    const choices = about.state.idecoPlans.filter(
      (item) => item.memberId === effective.memberId && item.active,
    );
    const chosen = choices.find(
      (item) => item.id === effective.deductions.linkedIdecoPlanId,
    );
    if (chosen) addIdecoShortage(chosen);
    else if (choices.length > 0)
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

function singleBonusShortage(state: SingleBonusState): string {
  const needed = "賞与1件の実支給・年内分の確認が必要";
  if (state.paymentConfirmed === state.yearConfirmed) return needed;
  return `${needed}（${state.paymentConfirmed ? "年内分" : "実支給"}が未確認）`;
}

/**
 * What a bonus still needs for automatic insurance. "unsupported": nothing can
 * make it possible. "treatment-only": the same, but the treatment is still
 * unconfirmed and is asked before that is said, as the calculation does.
 */
function bonusShortage(
  plan: CalculatedTakeHomePlan,
  input: BonusInsuranceInput,
):
  | "unsupported"
  | "treatment-only"
  | { details: boolean; treatment: boolean }
  | { single: string }
  | null {
  if (bonusInsuranceBlockReason(plan, input) === null) return null;
  const treatment = confirmedBonusInsuranceTreatment(plan, input);
  if (treatment !== null && treatment !== "ordinary") return "unsupported";
  const single = singleBonusState(plan, input);
  if (single)
    return single.paymentConfirmed && single.yearConfirmed
      ? // Only the prior-year total is left; the layout names its control.
        { details: false, treatment: false }
      : { single: singleBonusShortage(single) };
  // Judge the rows whose details are settled, as if the treatment were
  // ordinary: entering the remaining details cannot lift what blocks these.
  const unconfirmed = input.bonuses.filter(
    (row) =>
      !input.payrollLinked &&
      row.grossYen > 0 &&
      row.socialInsuranceEligible &&
      needsActualBonusPayment(row, input.bonuses),
  );
  const settledBlock = bonusInsuranceBlockReason(
    {
      ...plan,
      bonusInsuranceConfirmation: { scope: input.scope, treatment: "ordinary" },
    },
    {
      ...input,
      bonuses: input.bonuses.filter((row) => !unconfirmed.includes(row)),
    },
  );
  if (settledBlock !== null)
    return treatment === null ? "treatment-only" : "unsupported";
  return { details: unconfirmed.length > 0, treatment: treatment === null };
}

import {
  needsSocialInsuranceRepair,
  SOCIAL_INSURANCE_PAIR_ERROR,
  type SocialInsurancePairRepair,
  type TakeHomePlan,
} from "../../domain/take-home-plan";

const choices = [
  [
    "協会けんぽ / 標準報酬月額を直接入力",
    "kyokai-auto",
    "exact-standard-remuneration",
  ],
  [
    "協会けんぽ / 報酬月額から概算",
    "kyokai-auto",
    "estimate-from-remuneration",
  ],
  ["年額を手入力", "manual", "manual-total"],
  ["未計算（未対応）", "unsupported-uncomputed", "unsupported-uncomputed"],
] as const;

export function createSocialInsuranceRepairForm(
  document: Document,
  plans: readonly TakeHomePlan[],
  memberName: (id: string) => string,
): { form: HTMLFormElement; read: () => SocialInsurancePairRepair[] } {
  const form = document.createElement("form");
  form.className = "form-grid compact";
  const explanation = document.createElement("p");
  explanation.setAttribute("role", "alert");
  explanation.textContent =
    SOCIAL_INSURANCE_PAIR_ERROR +
    "修復までは対象プランの手取り・連携値を算出しません。";
  form.append(explanation);
  const inputs = plans.flatMap((plan) => {
    if (plan.mode !== "calculated" || !needsSocialInsuranceRepair(plan))
      return [];
    const label = document.createElement("label");
    label.textContent = `修復する組合せ（${memberName(plan.memberId)} / ${String(plan.targetYear)}年 / ${plan.id}）`;
    const current = document.createElement("p");
    current.textContent = `保存されている組合せ: ${plan.socialInsurance.mode} / ${plan.socialInsurance.standardRemunerationMode}`;
    const select = document.createElement("select");
    select.required = true;
    const prompt = document.createElement("option");
    prompt.textContent = "組合せを選択";
    prompt.value = "";
    select.append(prompt);
    for (const [index, [description]] of choices.entries()) {
      const option = document.createElement("option");
      option.textContent = description;
      option.value = String(index);
      select.append(option);
    }
    label.append(select);
    form.append(current, label);
    return [{ planId: plan.id, select }];
  });
  return {
    form,
    read: () =>
      inputs.map(({ planId, select }) => {
        const choice =
          select.value === "" ? undefined : choices[Number(select.value)];
        if (!choice)
          throw new Error("修復する組合せをすべて選択してください。");
        return { planId, mode: choice[1], standardRemunerationMode: choice[2] };
      }),
  };
}

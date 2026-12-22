import type { CurrentTakeHomeContextResolution } from "../../domain/take-home-current-context";
import type { TakeHomeResult } from "../../domain/take-home-plan";
import type { TakeHomeWarningKind } from "../../domain/take-home-warnings";

export type HelpTopic =
  | "all"
  | "payroll"
  | "primary"
  | "employment"
  | "socialInsurance"
  | "residentTax"
  | "deductions"
  | "source";

export interface HelpText {
  title: string;
  lead: string;
  points: readonly string[];
  source: string;
}

const officialSource =
  "計算できたときは、「内訳」の「適用ルールと公式根拠」に公式資料があります。";

const categories: Record<Exclude<HelpTopic, "all">, HelpText> = {
  payroll: {
    title: "給与からの説明",
    lead: "給与計算と連携しているとき（保存前の概算を含む）は、正式給与を所得税と住民税の概算に使います。社会保険料の算定に使うのは自動計算のときで、年額の手入力では入力した保険料を使います。",
    points: [
      "課税月額・非課税の通勤手当・賞与を引き継ぎます。変更は給与計算の画面で行います。",
      "ガソリン代を差し引いた実質月収は、税・社会保険の計算に使いません。",
      "手取り画面で直接入力したプランは、そのプランの金額を使います。給与連携へ自動では切り替えません。",
    ],
    source: "給与計算の画面",
  },
  primary: {
    title: "主要項目の説明",
    lead: "結果を大きく左右し、確認が必要な項目だけを表示します。",
    points: [
      "生年月日を介護保険などの対象判定に使うのは、社会保険の自動計算のときです。年額の手入力では、入力した保険料を使います。「生年月日を登録」の日付はプロフィールに、「計算プランの生年月日」の日付は計算プランに保存し、両方あるときはプロフィールの日付を使います。",
      "勤務先の都道府県が未設定で、プロフィールに居住地があれば、居住地を仮に設定し、社会保険の自動計算に使います。年額の手入力では、都道府県を保険料の算定に使いません。仮の値は保存しません。",
      "賞与の区分は支給回数では判定しません。「通常の賞与のみ」は、実際の支給月と金額を確認でき、標準報酬月額への組入れがない場合に選びます。",
      "通常の月例通勤手当や慶弔金などの対象外支給は、賞与に含めません。",
      "社会保険の自動計算では、1〜3月の賞与を前年4〜12月の標準賞与累計と合わせて健康保険の年度上限を判定します。",
      "未反映の計算は、給与連携を保存するまで家計の入力元と確定済み収支表に使われません。",
    ],
    source: "勤務先の給与明細・賞与明細、住民税の決定通知書",
  },
  employment: {
    title: "雇用の説明",
    lead: "1社勤務・通年在籍・給与所得のみの場合に自動計算できます。",
    points: [
      "前提に当てはまらない場合は、自動計算の対象外です。",
      "社会保険の自動計算では、雇用保険の事業区分で料率が変わります。初期値は「一般」です。",
      "給与連携中の雇用保険料は、社会保険の自動計算では給与計算の月額と対象の賞与から算定し、年額の手入力では入力した額を使います。どちらも、保存済みの月別の対象賃金は使いません。",
      "給与連携していない直接入力の自動計算では、月別の対象賃金を月額給与より優先します。年額入力や、その他課税給与がある場合は12か月分の入力が必要です。",
    ],
    source: officialSource,
  },
  socialInsurance: {
    title: "社会保険の説明",
    lead: "協会けんぽの料率による自動計算か、年額の手入力を選びます。",
    points: [
      "自動計算では、勤務先の都道府県、報酬月額（または標準報酬月額）、賞与などから保険料を概算します。",
      "社会保険の自動計算で「報酬月額から概算」を選んだ場合、給与連携中または月額の直接入力で報酬月額が空欄なら、課税月額と非課税通勤手当の合計を使います。年額の直接入力では、報酬月額の入力が必要です。「標準報酬月額を直接入力」を選んだ場合は、給与の入力方法にかかわらず、健康保険の等級表にある標準報酬月額を入力してください。いずれも0円では計算できません。",
      "給与を変えても、保存済みの報酬月額は自動では変わりません。",
      "手入力では、健康保険・介護保険・支援金・厚生年金・雇用保険の年額をすべて入力します。0円も入力します。",
      "その他法定控除は、自動計算と手入力のどちらでも控除に含めます。",
    ],
    source: officialSource,
  },
  residentTax: {
    title: "住民税の説明",
    lead: "「住民税年額を入力する」が有効で、同じ年度の金額か0円の確認があれば手入力を、それ以外は概算を使います。",
    points: [
      "概算は前年の所得の代わりに、現在の給与・社会保険・iDeCoを使います。",
      "均等割・税額控除・扶養・その他所得控除は概算に反映しません。",
      "別の年度の手入力は、保持したまま計算に使いません。",
      "空欄だけでは0円とみなしません。0円のときは、0を入力するか、金額を空欄にして「住民税0円を確認」を選びます。金額が入っていれば、確認を選んでいてもその金額が優先です。いずれも、手入力が有効で年度が同じときだけ使います。",
    ],
    source: "市区町村の住民税決定通知書",
  },
  deductions: {
    title: "控除の説明",
    lead: "所得税の計算で差し引くiDeCo掛金とその他所得控除です。",
    points: [
      "iDeCoは年額の手入力か、iDeCo計画との連携のどちらか一方を使います。",
      "iDeCo計画との連携中は、iDeCo計画の計算結果を使います。この画面では制度上限を判定し直しません。",
      "年額の手入力では、掛金の制度上限を検証しません。iDeCoによる住民税の軽減額は個別には計算しません。",
      "その他所得控除は所得税だけに反映し、住民税の概算には反映しません。",
    ],
    source: "iDeCo計画、年末調整・確定申告の控除額",
  },
  source: {
    title: "入力源・旧データの説明",
    lead: "どの給与とプランを使うかを確認・変更します。",
    points: [
      "給与連携中は、手取り画面に保存済みの直接入力を計算に使いません。",
      "給与の入力元を切り替えても、保存済みの直接入力は残ります。",
      "対象年は保存時の年のままで、基準日が変わっても自動では変わりません。",
      "家計の月間手取りへの連携と解除もここで行います。",
    ],
    source: "給与計算の画面、家計簿の収入設定",
  },
};

/** Codes, and texts that the fixed points already say. */
const alreadySaid = new Set([
  "legacy-manual",
  "単一勤務先",
  "通年在籍",
  "給与所得のみ",
  "住民税は手入力",
  "配偶者・扶養控除はモデル化していません",
]);

/** The plan or preview that the shown result was calculated from. */
export type HelpBasis = Pick<
  CurrentTakeHomeContextResolution,
  "status" | "plan"
>;

/**
 * Says two calculator warnings in the terms of the input that was really used.
 * Null drops a warning that does not apply to this result, or one that the
 * fixed points already say.
 */
function preciseWarning(
  kind: TakeHomeWarningKind | null,
  text: string,
  result: Readonly<TakeHomeResult>,
  basis: HelpBasis | null,
): string | null {
  if (kind === "generalEstimate") return null;
  const plan =
    basis?.plan?.mode === "calculated" && basis.plan.id === result.planId
      ? basis.plan
      : null;
  if (kind === "idecoLimitNotVerified")
    return plan?.deductions.idecoContributionMode === "manual" &&
      plan.deductions.annualIdecoContributionYen > 0
      ? "年額で入力したiDeCo掛金が制度上限内かは、この手取り試算では確認していません"
      : null;
  if (kind !== "standardRemunerationEstimated") return text;
  if (!plan) return "標準報酬月額は概算です";
  const social = plan.socialInsurance;
  if (
    social.mode !== "kyokai-auto" ||
    social.standardRemunerationMode !== "estimate-from-remuneration"
  )
    return null;
  // An unsaved preview already holds the salary total as its remuneration,
  // and a complete result with a blank one has fallen back to the salary.
  return basis?.status === "transient-preview" ||
    social.monthlyRemunerationYen === null
    ? "標準報酬月額は、課税給与月額と非課税通勤手当の合計からの概算です"
    : "標準報酬月額は、設定済みの報酬月額からの概算です";
}

export function takeHomeHelp(
  topic: HelpTopic,
  yearLabel: string,
  result: Readonly<TakeHomeResult> | null,
  legacyManual: boolean,
  basis: HelpBasis | null = null,
): HelpText {
  if (topic !== "all") return categories[topic];
  if (legacyManual)
    return {
      title: "計算の前提",
      lead: `${yearLabel}。以前の形式から移行した、手取りの手入力値を使います。`,
      points: [
        "月平均は保存済みの手入力値です。年手取りはその12倍です。",
        "税・社会保険は計算していないため、内訳はありません。",
      ],
      source: "移行済みの手入力値",
    };
  const applied =
    result?.status === "complete"
      ? [
          ...result.assumptions.filter(
            (text) =>
              !alreadySaid.has(text) && !text.startsWith("事業所都道府県:"),
          ),
          ...result.warnings.flatMap((text, index) => {
            const kind = result.warningKinds?.[index] ?? null;
            return preciseWarning(kind, text, result, basis) ?? [];
          }),
        ]
      : [];
  return {
    title: "計算の前提",
    lead: `${yearLabel}。実際の給与明細・年末調整・確定申告・住民税決定通知とは差が出る場合があります。`,
    points: [
      "月平均は年間手取りを12で割った額です。賞与や年額の税・社会保険を均等にしているため、各月の振込額とは異なります。",
      "配偶者・扶養控除は計算に含めていません。該当する場合は実際の税額と異なります。",
      "1社勤務・通年在籍・給与所得のみの場合が自動計算の対象です。",
      ...new Set(applied),
    ],
    source: officialSource,
  };
}

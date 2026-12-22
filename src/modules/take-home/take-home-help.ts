import type { TakeHomeResult } from "../../domain/take-home-plan";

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
  "「内訳」の「適用ルールと公式根拠」に公式資料があります。";

const categories: Record<Exclude<HelpTopic, "all">, HelpText> = {
  payroll: {
    title: "給与からの説明",
    lead: "給与計算で入れた正式給与を、税と社会保険の計算に使います。",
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
      "生年月日は介護保険などの対象判定に使い、プロフィールに保存します。",
      "勤務先の都道府県が未設定なら、居住地で仮に計算します。仮の値は保存しません。",
      "賞与の区分は支給回数では判定しません。「通常の賞与のみ」は、実際の支給月と金額を確認でき、標準報酬月額への組入れがない場合に選びます。",
      "通常の月例通勤手当や慶弔金などの対象外支給は、賞与に含めません。",
      "1〜3月の賞与は、前年4〜12月の標準賞与累計と合わせて健康保険の年度上限を判定します。",
      "未反映の計算は、給与連携を保存するまで家計の入力元と確定済み収支表に使われません。",
    ],
    source: "勤務先の給与明細・賞与明細、住民税の決定通知書",
  },
  employment: {
    title: "雇用の説明",
    lead: "1社勤務・通年在籍・給与所得のみの場合に自動計算できます。",
    points: [
      "前提に当てはまらない場合は、自動計算の対象外です。",
      "雇用保険の事業区分で料率が変わります。初期値は「一般」です。",
      "保存済みの月別の対象賃金があるときは、月額給与より優先して使います。",
    ],
    source: officialSource,
  },
  socialInsurance: {
    title: "社会保険の説明",
    lead: "協会けんぽの料率による自動計算か、年額の手入力を選びます。",
    points: [
      "自動計算では、勤務先の都道府県と報酬月額から保険料を概算します。",
      "報酬月額が空欄なら月額給与から概算します。給与を変えても、保存済みの報酬月額は自動では変わりません。",
      "手入力では、健康保険・介護保険・支援金・厚生年金・雇用保険の年額をすべて入力します。0円も入力します。",
      "その他法定控除は、自動計算と手入力のどちらでも控除に含めます。",
    ],
    source: officialSource,
  },
  residentTax: {
    title: "住民税の説明",
    lead: "同じ年度の手入力があればその額を、なければ概算を使います。",
    points: [
      "概算は前年の所得の代わりに、現在の給与・社会保険・iDeCoを使います。",
      "均等割・税額控除・扶養・その他所得控除は概算に反映しません。",
      "別の年度の手入力は、保持したまま計算に使いません。",
      "空欄は0円とみなしません。0円のときは0を入力するか「住民税0円を確認」を選びます。",
    ],
    source: "市区町村の住民税決定通知書",
  },
  deductions: {
    title: "控除の説明",
    lead: "所得税の計算で差し引くiDeCo掛金とその他所得控除です。",
    points: [
      "iDeCoは年額の手入力か、iDeCo計画との連携のどちらか一方を使います。",
      "掛金の制度上限は検証しません。iDeCoによる住民税の軽減額も未計算です。",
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
  "概算です。給与明細・年末調整・確定申告・住民税決定通知と差が生じる場合があります",
]);

export function takeHomeHelp(
  topic: HelpTopic,
  yearLabel: string,
  result: Readonly<TakeHomeResult> | null,
): HelpText {
  if (topic !== "all") return categories[topic];
  const applied =
    result?.status === "complete"
      ? [...result.assumptions, ...result.warnings].filter(
          (text) =>
            !alreadySaid.has(text) && !text.startsWith("事業所都道府県:"),
        )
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

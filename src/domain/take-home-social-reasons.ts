/**
 * Why automatic social insurance cannot be calculated. The status of the result
 * comes from the reason itself; the message is only what is shown. Never decide
 * by the text, so that rewording changes nothing.
 */
export const SOCIAL_INSURANCE_REASON = {
  prefectureMissing: {
    status: "incomplete",
    message: "事業所都道府県が未入力です",
  },
  birthDateMissing: {
    status: "incomplete",
    message: "生年月日が未入力です",
  },
  /** Shown after the target year. */
  age75ReachedInTargetYear: {
    status: "unsupported",
    message: "年中の75歳到達後に必要な後期高齢者医療保険料は自動計算対象外です",
  },
  age75OrOver: {
    status: "unsupported",
    message: "75歳以上の健康保険は協会けんぽ自動計算対象外です",
  },
  careFirstCategory: {
    status: "unsupported",
    message:
      "65～74歳の介護保険第1号被保険者の保険料は自動計算対象外です。第1号介護保険料を0円として扱っていません。社会保険計算方法を年額手入力へ切り替え、項目別に入力してください",
  },
  remunerationMissing: {
    status: "incomplete",
    message: "標準報酬月額または報酬月額が未入力です",
  },
  remunerationNotPositive: {
    status: "incomplete",
    message: "標準報酬月額または報酬月額は正の金額が必要です",
  },
  standardRemunerationOffGrade: {
    status: "incomplete",
    message: "標準報酬月額が公式等級に一致しません",
  },
  employmentWagesMissing: {
    status: "incomplete",
    message: "雇用保険の月別対象賃金（賞与を除く）が未入力です",
  },
  employmentWagesPartial: {
    status: "incomplete",
    message:
      "雇用保険の月別対象賃金（賞与を除く）は12か月すべての入力が必要です",
  },
} satisfies Record<
  string,
  { status: "incomplete" | "unsupported"; message: string }
>;

export type SocialInsuranceReason =
  (typeof SOCIAL_INSURANCE_REASON)[keyof typeof SOCIAL_INSURANCE_REASON];

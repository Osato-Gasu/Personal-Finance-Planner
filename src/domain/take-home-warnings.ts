/**
 * Calculator warnings that a screen treats differently. The key is the kind of
 * the warning (`TakeHomeResult.warningKinds`); the text is only what is shown.
 * Decide by the kind, never by the text, so that rewording changes nothing.
 */
export const TAKE_HOME_WARNING = {
  generalEstimate:
    "概算です。給与明細・年末調整・確定申告・住民税決定通知と差が生じる場合があります",
  idecoLimitNotVerified: "iDeCo掛金の制度上限は未検証です",
  standardRemunerationEstimated: "標準報酬月額は入力した報酬月額からの概算です",
};

export type TakeHomeWarningKind = keyof typeof TAKE_HOME_WARNING;

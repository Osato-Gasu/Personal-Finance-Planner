// Quantities are stepped in their existing integer storage units.
export type NumericSaveMode = "immediate" | "submit" | "draft" | "simulation";

export interface NumericDefinition {
  unit: string;
  condition: string;
  save: NumericSaveMode;
  scale: number;
  min: number;
  max: number;
  step: number;
  empty: "zero" | "null" | "reject";
  storedNull: "blank" | "inherit" | "unused";
  format: "number" | "digits" | "tenths" | "basis-points" | "hundredths";
}

function definition(
  unit: string,
  condition: string,
  save: NumericSaveMode,
  scale = 1,
  min = 0,
  step = 1,
  empty: NumericDefinition["empty"] = "reject",
  storedNull: NumericDefinition["storedNull"] = empty === "null"
    ? "blank"
    : "unused",
): NumericDefinition {
  return {
    unit,
    condition,
    save,
    scale,
    min,
    max: Number.MAX_SAFE_INTEGER,
    step,
    empty,
    storedNull,
    format:
      save !== "submit" || scale === 60
        ? "number"
        : scale === 10
          ? "tenths"
          : scale === 10_000
            ? "basis-points"
            : "digits",
  };
}

function takeHome(
  unit: string,
  condition: string,
  empty: NumericDefinition["empty"] = "zero",
  storedNull?: NumericDefinition["storedNull"],
) {
  return definition(unit, condition, "immediate", 1, 0, 1, empty, storedNull);
}

function payroll(
  unit: string,
  condition = "給与計画フォーム",
  scale = 1,
  min = 0,
  empty: NumericDefinition["empty"] = "reject",
) {
  return definition(unit, condition, "submit", scale, min, 1, empty);
}

function expanded(
  unit: string,
  condition: string,
  save: NumericSaveMode,
  options: Partial<
    Pick<
      NumericDefinition,
      "scale" | "min" | "max" | "step" | "empty" | "format"
    >
  > = {},
): NumericDefinition {
  return {
    ...definition(
      unit,
      condition,
      save,
      options.scale,
      options.min,
      options.step,
      options.empty,
    ),
    format: "number",
    ...options,
  };
}

const car = "車通勤ONまたは旧月額方式（OFFでは保持してロック）";
export const numericFields = {
  "payroll-base": payroll("円／月"),
  "payroll-allowance": payroll("円／月"),
  "payroll-overtime": {
    ...payroll("時間／月", "給与計画フォーム", 60, 0, "zero"),
    step: 60,
  },
  "payroll-workdays": payroll("日／月", car, 10, 0, "null"),
  "payroll-annual-bonus": payroll("円／年"),
  "payroll-scheduled": payroll("時間／月", "詳細", 60, 1),
  "payroll-rate": payroll("倍率", "詳細", 10_000),
  "payroll-daily-commuting-allowance": payroll("円／日", car),
  "payroll-gasoline-price": payroll("円／L", car, 1, 0, "null"),
  "payroll-distance": payroll("km／日", car, 10, 0, "null"),
  "payroll-efficiency": payroll("km/L", car, 10, 1, "null"),
  "take-home-annual-salary": takeHome("円／年", "年収入力"),
  "take-home-annual-commute": takeHome("円／年", "年収入力"),
  "take-home-monthly-salary": takeHome("円／月", "月収入力"),
  "take-home-monthly-commute": takeHome("円／月", "月収入力"),
  "take-home-employment-wage": takeHome(
    "円／月",
    "年収入力またはその他年額課税給与あり、月別",
    "null",
  ),
  "take-home-prior-health-bonus": takeHome(
    "円",
    "協会けんぽ自動計算、前年4〜12月累計",
  ),
  "take-home-standard-remuneration": takeHome(
    "円／月",
    "標準報酬直接入力",
    "zero",
    "inherit",
  ),
  "take-home-monthly-remuneration": takeHome(
    "円／月",
    "標準報酬直接入力以外",
    "zero",
    "inherit",
  ),
  "take-home-annualHealthInsuranceYen": takeHome(
    "円／年",
    "社会保険手入力",
    "zero",
    "inherit",
  ),
  "take-home-annualCareInsuranceYen": takeHome(
    "円／年",
    "社会保険手入力",
    "zero",
    "inherit",
  ),
  "take-home-annualAdditionalInsuranceYen": takeHome(
    "円／年",
    "社会保険手入力",
    "zero",
    "inherit",
  ),
  "take-home-annualPensionYen": takeHome(
    "円／年",
    "社会保険手入力",
    "zero",
    "inherit",
  ),
  "take-home-annualEmploymentInsuranceYen": takeHome(
    "円／年",
    "社会保険手入力",
    "zero",
    "inherit",
  ),
  "take-home-other-statutory": takeHome("円／年", "詳細計算設定"),
  "take-home-assessment-year": takeHome("年度", "住民税年額手入力"),
  "take-home-resident-tax": takeHome(
    "円／年",
    "住民税年額手入力",
    "zero",
    "inherit",
  ),
  "take-home-ideco": takeHome("円／年", "iDeCo手入力"),
  "take-home-other-income": takeHome("円／年", "詳細計算設定"),
  "take-home-bonus": takeHome("円／回", "賞与明細、行ID別"),
  "budget-self-income": expanded("円／月", "世帯設定・手動連携", "submit"),
  "budget-partner-income": expanded("円／月", "世帯設定・手動連携", "submit"),
  "budget-simple-expense": expanded("円／月", "簡易集計", "submit"),
  "budget-global-share": expanded(
    "%",
    "世帯既定・カテゴリ／共同費目の個別負担",
    "submit",
    { scale: 100, step: 10, max: 10000 },
  ),
  "budget-category-share": expanded(
    "%",
    "世帯既定・カテゴリ／共同費目の個別負担",
    "submit",
    { scale: 100, step: 10, max: 10000 },
  ),
  "budget-expense-share": expanded(
    "%",
    "世帯既定・カテゴリ／共同費目の個別負担",
    "submit",
    { scale: 100, step: 10, max: 10000 },
  ),
  "budget-expense-amount": expanded("円／回", "新規／既存費目", "submit", {
    min: 1,
  }),
  "budget-expense-cycle": expanded(
    "周期単位",
    "新規／既存費目・単位選択に追従",
    "submit",
    { min: 1 },
  ),
  "budget-expense-occurrences": expanded(
    "回／周期",
    "新規／既存費目",
    "submit",
    { min: 1 },
  ),
  "nisa-current-balance": expanded("円", "NISA 計画", "immediate", {
    empty: "null",
  }),
  "nisa-current-book-value": expanded("円", "NISA 計画", "immediate", {
    empty: "null",
  }),
  "nisa-used-limit": expanded("円", "NISA 計画", "immediate", {
    empty: "null",
  }),
  "nisa-used-growth-limit": expanded("円", "NISA 計画", "immediate", {
    empty: "null",
  }),
  "nisa-monthly-tsumitate": expanded("円／月", "NISA 計画", "immediate", {
    empty: "null",
  }),
  "nisa-monthly-growth": expanded("円／月", "NISA 計画", "immediate", {
    empty: "null",
  }),
  "nisa-purchase-amount": expanded("円／回", "NISA 臨時拠出", "immediate", {
    empty: "null",
  }),
  "ideco-employer-dc": expanded("円／月", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-other-pension": expanded("円／月", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-national-pension": expanded("円／月", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-additional-premium": expanded("円／月", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-monthly-contribution": expanded("円／月", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-monthly-fee": expanded("円／月", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-current-balance": expanded("円", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-current-contribution": expanded("円", "iDeCo 計画", "immediate", {
    empty: "null",
  }),
  "ideco-receipt-age": expanded("歳", "iDeCo 受取年齢指定", "immediate", {
    empty: "zero",
    min: 1,
    max: 120,
  }),
  "ideco-tax-year": expanded(
    "年",
    "iDeCo 税年スナップショットの税年",
    "immediate",
    { min: 1900, max: 9999, empty: "zero" },
  ),
  "ideco-paid-contribution": expanded(
    "円／年",
    "iDeCo 税年スナップショット",
    "immediate",
    { empty: "zero" },
  ),
  "investment-return": expanded(
    "bp",
    "NISA／iDeCo の選択中シナリオ",
    "immediate",
    { min: -10000, empty: "null" },
  ),
  "investment-fee": expanded(
    "bp",
    "NISA／iDeCo の選択中シナリオ",
    "immediate",
    { empty: "null" },
  ),
  "investment-inflation": expanded(
    "bp",
    "NISA／iDeCo の選択中シナリオ",
    "immediate",
    { min: -9999, empty: "null" },
  ),
  "life-start-year": expanded("年", "ライフプラン設定", "submit", {
    min: 1,
    max: 9999,
    empty: "null",
    format: "digits",
  }),
  "life-event-start": expanded(
    "年",
    "ライフプラン新規／既存イベント",
    "submit",
    { min: 1, max: 9999, format: "digits" },
  ),
  "life-event-end": expanded("年", "ライフプラン新規／既存イベント", "submit", {
    min: 1,
    max: 9999,
    format: "digits",
  }),
  "life-years": expanded("年", "ライフプラン設定", "submit", {
    min: 1,
    max: 60,
    format: "digits",
  }),
  "life-starting-assets": expanded("円", "ライフプラン設定", "submit", {
    format: "digits",
  }),
  "life-event-amount": expanded(
    "円／年",
    "ライフプラン新規／既存イベント",
    "submit",
    { format: "digits" },
  ),
  "month-end-takeHome": expanded("円", "人物・年月の下書き", "draft", {
    empty: "null",
  }),
  "month-end-livingCosts": expanded("円", "人物・年月の下書き", "draft", {
    empty: "null",
  }),
  "month-end-repayments": expanded("円", "人物・年月の下書き", "draft", {
    empty: "null",
  }),
  "month-end-cash": expanded("円", "人物・年月の下書き", "draft", {
    empty: "null",
  }),
  "month-end-nisa": expanded("円", "人物・年月の下書き", "draft", {
    empty: "null",
  }),
  "month-end-ideco": expanded("円", "人物・年月の下書き", "draft", {
    empty: "null",
  }),
  "month-end-principal": expanded("円", "人物・年月・借入別の下書き", "draft", {
    empty: "null",
  }),
  "month-end-unpaidInterest": expanded(
    "円",
    "人物・年月・借入別の下書き",
    "draft",
    { empty: "null" },
  ),
  "month-end-accruedInterest": expanded(
    "円",
    "人物・年月・借入別の下書き",
    "draft",
    { empty: "null" },
  ),
  "repayment-cash": expanded("円", "両案の共通開始条件", "simulation"),
  "repayment-income": expanded(
    "円／月",
    "通常月の既定／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-living": expanded(
    "円／月",
    "通常月の既定／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-nisa": expanded(
    "円／月",
    "通常月の既定／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-ideco": expanded(
    "円／月",
    "通常月の既定／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-regularBudget": expanded(
    "円／月",
    "通常月の既定／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-extraBudget": expanded(
    "円／月",
    "通常月の既定／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-source-repayment": expanded(
    "円／月",
    "家計から試算にコピーする際の控除額",
    "simulation",
  ),
  "repayment-source-nisa": expanded(
    "円／月",
    "家計から試算にコピーする際の控除額",
    "simulation",
  ),
  "repayment-source-ideco": expanded(
    "円／月",
    "家計から試算にコピーする際の控除額",
    "simulation",
  ),
  "repayment-principal": expanded("円", "借入先別の開始条件", "simulation"),
  "repayment-confirmed": expanded("円", "借入先別の開始条件", "simulation"),
  "repayment-accrued": expanded("円", "借入先別の開始条件", "simulation"),
  "repayment-monthly": expanded(
    "円／月",
    "借入先別の通常返済／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-regular-amount": expanded(
    "円／月",
    "借入先別の通常返済／月別上書き（空欄は継承）",
    "simulation",
  ),
  "repayment-rate": expanded("%", "借入先別の固定年利", "simulation", {
    scale: 100,
    step: 10,
    format: "hundredths",
  }),
  "repayment-day": expanded("日", "初回以降の返済日番号", "simulation", {
    min: 1,
    max: 31,
  }),
  "repayment-bonus-amount": expanded(
    "円／回",
    "賞与／追加返済の行",
    "simulation",
  ),
  "repayment-extra-amount": expanded(
    "円／回",
    "賞与／追加返済の行",
    "simulation",
  ),
  "settings-backup-reminder": expanded("日", "バックアップ通知設定", "submit", {
    min: 1,
    max: 365,
  }),
} satisfies Record<string, NumericDefinition>;

export type NumericKey = keyof typeof numericFields;

export const numericExclusions = {
  "payroll-selection": "計画識別、対象者と年",
  "payroll-legacy-bonus-date": "既存明細の日付表示",
  "payroll-results": "旧通勤月額、既存賞与明細、計算結果は読み取り専用",
  "take-home-birth-date": "専用日付入力（本人訂正・計算設定）",
  "take-home-bonus-date": "専用日付入力",
  "take-home-results": "対象年、給与連携と計算結果は読み取り専用",
  "budget-text":
    "費目・カテゴリ・表示名・メモ・検索は自由記述、分類・並べ替えは選択",
  "budget-results": "換算額、集計額、連携済み手取りは読み取り専用",
  "investment-dates":
    "生年月日、開始・目標・臨時購入・払込済年月は専用日付／年月",
  "investment-identities-and-results": "人物・計画・シナリオの選択／試算結果",
  "life-plan-dates-and-results":
    "基準日は専用日付入力、集計とシナリオの結果は読み取り専用",
  "repayment-dates-and-identities":
    "専用日付／年月、人物／借入先番号は参照先識別、借入先名は自由記述",
  "repayment-results": "試算結果の月・借入先は選択、計算結果は読み取り専用",
  "month-end-dates-and-identities":
    "専用年月、履歴・借入の選択、表示上のIDと履歴は読み取り専用",
  "month-end-text": "出所・訂正理由・借入先名は自由記述",
  "settings-text-and-file": "表示名、バックアップファイル選択",
  sliders: "全段対象外",
} as const;

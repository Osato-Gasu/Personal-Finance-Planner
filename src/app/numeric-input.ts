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
  "payroll-overtime": payroll("時間／月", "給与計画フォーム", 60, 0, "zero"),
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

export function exactStorageInteger(
  text: string,
  scale: number,
): number | null {
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/iu.exec(
    text,
  );
  if (!m || !Number.isFinite(Number(text))) return null;
  const fraction = m[3] ?? m[4] ?? "";
  const digits = ((m[2] ?? "") + fraction).replace(/^0+/u, "");
  if (digits === "") return 0;
  const shift = Number(m[5] ?? 0) - fraction.length;
  if (!Number.isSafeInteger(shift) || shift > 16 || shift < -digits.length - 5)
    return null;
  let scaled = BigInt(digits) * BigInt(scale);
  if (shift >= 0) scaled *= 10n ** BigInt(shift);
  else {
    const divisor = 10n ** BigInt(-shift);
    if (scaled % divisor !== 0n) return null;
    scaled /= divisor;
  }
  const result = Number(m[1] === "-" ? -scaled : scaled);
  return Number.isSafeInteger(result) ? result : null;
}

export function readNumericStep(
  model: NumericDefinition,
  text: string,
  retained: number | undefined,
  direction: number,
): number | string {
  if (text === "") return "空欄または継承値は増減できません。";
  if (retained === undefined) {
    const format = model.format;
    const valid =
      format === "number" ||
      (format === "digits" && /^\d+$/u.test(text)) ||
      (format === "tenths" && /^\d+(?:\.\d)?$/u.test(text)) ||
      (format === "hundredths" && /^\d+(?:\.\d{1,2})?$/u.test(text)) ||
      (format === "basis-points" && /^\d+(?:\.\d{1,4})?$/u.test(text));
    if (!valid) return "送信時に使える数値形式で入力してください。";
  }
  const value = retained ?? exactStorageInteger(text, model.scale);
  if (value === null)
    return model.scale === 60
      ? "整数分に換算できません。"
      : "保存できる数値に換算できません。";
  if (value < model.min || value > model.max) return "現在値が入力範囲外です。";
  const next = value + direction * model.step;
  return Number.isSafeInteger(next) && next >= model.min && next <= model.max
    ? next
    : "次の値が入力範囲外です。";
}

interface Options {
  document: Document;
  input: HTMLInputElement;
  key: NumericKey;
  instance: string;
  label: string;
  initialStored?: number | undefined;
  displayPrecision?: ((stored: number) => string) | undefined;
  isLocked?: () => boolean;
  inherited?: boolean;
  preserveInputConstraints?: boolean;
  unit?: () => string;
  unitSource?: HTMLElement;
  onLocalStep?: () => void;
  lockReason?: () => string | undefined;

  onStep?: (stored: number) => Promise<boolean>;
  announce?: (message: string) => void;
}

export function numericControl(options: Options) {
  const { document, input } = options;
  const model = numericFields[options.key];
  if (!options.preserveInputConstraints) {
    input.min = String(model.min / model.scale);
    // Time validity is checked in integer minutes, not in rounded fractional hours.
    input.step = model.scale === 60 ? "any" : String(1 / model.scale);
  }
  const getUnit = () => options.unit?.() ?? model.unit;
  const group = document.createElement("div");
  const row = document.createElement("div");
  const unit = document.createElement("span");
  const note = document.createElement("small");
  const reason = document.createElement("small");
  const localStatus = document.createElement("span");
  const identity = JSON.stringify([options.key, options.instance]);
  group.className = "numeric-control";
  row.className = "numeric-control-row";
  unit.textContent = getUnit();
  unit.id = input.id + "-unit";
  note.id = input.id + "-precision";
  reason.id = input.id + "-numeric-reason";
  reason.setAttribute("role", "status");
  localStatus.className = "numeric-sr-only";
  localStatus.setAttribute("role", "status");
  group.dataset.numericKey = options.key;
  group.dataset.numericInstance = options.instance;
  group.dataset.numericMode = model.save;
  input.setAttribute(
    "aria-describedby",
    [unit.id, note.id, reason.id].join(" "),
  );
  input.dataset.numericFocus = identity + ":input";
  row.append(input, unit);
  group.append(row, note, reason, localStatus);
  let retained = options.initialStored;
  let retainedText = input.value;
  let dirty = false;
  let composing = false;
  let pending = false;
  const currentStored = () =>
    input.value === retainedText ? retained : undefined;
  const updatePrecision = () => {
    const stored = currentStored();
    note.textContent =
      stored === undefined ? "" : (options.displayPrecision?.(stored) ?? "");
  };
  updatePrecision();
  input.addEventListener("input", () => {
    retained = undefined;
    dirty = true;
    reason.textContent = "";
    updatePrecision();
  });
  input.addEventListener("change", () => {
    if (input.value !== retainedText) retained = undefined;
    if (!composing) dirty = false;
    updatePrecision();
  });
  input.addEventListener("blur", () => {
    if (!composing) dirty = false;
  });
  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    dirty = true;
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault();
  });
  input.addEventListener(
    "wheel",
    (e) => {
      if (document.activeElement === input) e.preventDefault();
    },
    { passive: false },
  );
  function blocked(): string | undefined {
    if (pending || options.isLocked?.()) return "保存中は増減できません。";
    if (input.disabled || input.readOnly) return "ロック中は増減できません。";
    if (composing || dirty) return "入力を確定してから増減してください。";
    if (input.matches(":disabled")) return "ロック中は増減できません。";
    const locked = options.lockReason?.();
    if (locked) return locked;
    if (options.inherited)
      return "継承値は増減できません。値を入力してください。";
    if (input.validity.badInput) return "有効な数値を入力してください。";
    if (
      options.preserveInputConstraints &&
      model.save === "submit" &&
      input.validity.stepMismatch
    )
      return "この欄で送信できる精度の数値を入力してください。";
    return undefined;
  }
  for (const direction of [-1, 1]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = direction < 0 ? "−" : "+";
    button.dataset.numericDirection = String(direction);
    button.dataset.numericFocus = identity + ":" + String(direction);
    const updateButtonLabel = () => {
      const stepLabel =
        model.scale === 60
          ? String(model.step) + "分（" + model.unit + "）"
          : String(model.step / model.scale) + " " + getUnit();
      button.setAttribute(
        "aria-label",
        options.label +
          "を" +
          stepLabel +
          (direction < 0 ? "減らす" : "増やす"),
      );
    };
    updateButtonLabel();
    options.unitSource?.addEventListener("change", () => {
      unit.textContent = getUnit();
      updateButtonLabel();
    });
    button.setAttribute("aria-describedby", reason.id);
    let downReason: string | undefined;
    let pointer = false;
    button.addEventListener("pointerdown", (e) => {
      pointer = true;
      downReason = blocked();
      if (downReason) e.preventDefault();
    });
    button.addEventListener("pointercancel", () => {
      pointer = false;
    });
    button.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      pointer = false;
      if (e.repeat) e.preventDefault();
      else downReason = blocked();
    });
    button.addEventListener("click", (e) => {
      const startedBlocked =
        (pointer && e.detail !== 0) || e.detail === 0 ? downReason : undefined;
      pointer = false;
      downReason = undefined;
      const result =
        startedBlocked ??
        blocked() ??
        readNumericStep(model, input.value, currentStored(), direction);
      if (typeof result === "string") {
        reason.textContent = result;
        return;
      }
      reason.textContent = "";
      const display = String(result / model.scale);
      const exact = options.displayPrecision?.(result);
      const announcement =
        options.label +
        " " +
        display +
        " " +
        getUnit() +
        (exact ? "、" + exact : "");
      if (options.onStep) {
        options.announce?.("");
        pending = true;
        void options
          .onStep(result)
          .then(
            (saved) => {
              if (saved) options.announce?.(announcement);
            },
            () => {
              reason.textContent = "保存できませんでした。";
            },
          )
          .finally(() => {
            pending = false;
          });
      } else {
        input.value = display;
        retainedText = input.value;
        retained = result;
        updatePrecision();
        options.onLocalStep?.();
        localStatus.textContent = announcement;
      }
    });
    row.append(button);
  }
  return { group, currentStored, isComposing: () => composing };
}

/** Keep the existing editor's HTML constraints and put the buttons outside its label. */
export function numericField(
  options: Omit<Options, "preserveInputConstraints">,
  label: HTMLLabelElement,
): HTMLDivElement {
  const { document, input, key, instance } = options;
  const wrapper = document.createElement("div");
  wrapper.className = "numeric-field";
  input.id ||= "numeric-" + encodeURIComponent(JSON.stringify([key, instance]));
  label.htmlFor = input.id;
  wrapper.append(
    label,
    numericControl({ ...options, preserveInputConstraints: true }).group,
  );
  return wrapper;
}

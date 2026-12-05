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
  format: "number" | "digits" | "tenths" | "basis-points";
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
} satisfies Record<string, NumericDefinition>;

export type NumericKey = keyof typeof numericFields;

export const numericExclusions = {
  "payroll-selection": "計画識別、対象者と年",
  "payroll-legacy-bonus-date": "既存明細の日付表示",
  "payroll-results": "旧通勤月額、既存賞与明細、計算結果は読み取り専用",
  "take-home-birth-date": "専用日付入力（本人訂正・計算設定）",
  "take-home-bonus-date": "専用日付入力",
  "take-home-results": "対象年、給与連携と計算結果は読み取り専用",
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
  onStep?: (stored: number) => Promise<boolean>;
  announce?: (message: string) => void;
}

export function numericControl(options: Options) {
  const { document, input } = options;
  const model = numericFields[options.key];
  input.min = String(model.min / model.scale);
  // Time validity is checked in integer minutes, not in rounded fractional hours.
  input.step = model.scale === 60 ? "any" : String(1 / model.scale);
  const group = document.createElement("div");
  const row = document.createElement("div");
  const unit = document.createElement("span");
  const note = document.createElement("small");
  const reason = document.createElement("small");
  const localStatus = document.createElement("span");
  const identity = JSON.stringify([options.key, options.instance]);
  group.className = "numeric-control";
  row.className = "numeric-control-row";
  unit.textContent = model.unit;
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
    if (options.inherited)
      return "継承値は増減できません。値を入力してください。";
    if (input.validity.badInput) return "有効な数値を入力してください。";
    return undefined;
  }
  for (const direction of [-1, 1]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = direction < 0 ? "−" : "+";
    button.dataset.numericDirection = String(direction);
    button.dataset.numericFocus = identity + ":" + String(direction);
    const stepLabel =
      model.scale === 60
        ? String(model.step) + "分（" + model.unit + "）"
        : String(model.step / model.scale) + " " + model.unit;
    button.setAttribute(
      "aria-label",
      options.label + "を" + stepLabel + (direction < 0 ? "減らす" : "増やす"),
    );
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
        model.unit +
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
        localStatus.textContent = announcement;
      }
    });
    row.append(button);
  }
  return { group, currentStored, isComposing: () => composing };
}

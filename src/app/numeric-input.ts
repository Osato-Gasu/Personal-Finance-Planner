import {
  numericFields,
  type NumericDefinition,
  type NumericKey,
} from "./numeric-definitions";
import {
  attachStepEditor,
  configuredStep,
  formatHourlyStep,
  onStepSettingsChanged,
} from "./numeric-step-view";
export {
  numericFields,
  numericExclusions,
  type NumericDefinition,
  type NumericKey,
  type NumericSaveMode,
} from "./numeric-definitions";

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

// Floating-point division can lose the last decimal place for large steps.
export function formatStepValue(stored: number, scale: number): string {
  if (scale !== 10 && scale !== 100) return String(stored / scale);
  const places = scale === 10 ? 1 : 2;
  const digits = String(Math.abs(stored)).padStart(places + 1, "0");
  const fraction = digits.slice(-places).replace(/0+$/u, "");
  return (
    (stored < 0 ? "-" : "") +
    digits.slice(0, -places) +
    (fraction ? "." + fraction : "")
  );
}

export function formatBasisPoints(stored: number): string {
  // A floating-point division can lose the last digit near MAX_SAFE_INTEGER.
  const digits = String(stored).padStart(5, "0");
  const fraction = digits.slice(-4).replace(/0+$/u, "");
  return digits.slice(0, -4) + (fraction ? "." + fraction : "");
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
  hideStepEditor?: boolean;
  hideSteppers?: boolean;
  document: Document;
  input: HTMLInputElement;
  editorDefinition?: NumericDefinition;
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
  showHourlyStep?: boolean;
  onLocalStep?: () => void;
  lockReason?: () => string | undefined;

  onStep?: (stored: number) => Promise<boolean>;
  announce?: (message: string) => void;
}

/** Share the unit frame with editors whose own handlers already save the input. */
function numericFrame(document: Document, input: HTMLInputElement, text = "") {
  const frame = document.createElement("span");
  const unit = document.createElement("span");
  frame.className = "numeric-frame";
  unit.className = "numeric-unit";
  unit.textContent = text;
  frame.append(input, unit);
  return { frame, unit };
}

export function appendLabeledNumericInput(
  document: Document,
  parent: HTMLElement,
  input: HTMLInputElement,
  unitText: string,
): void {
  const { frame, unit } = numericFrame(document, input, unitText);
  unit.setAttribute("aria-hidden", "true");
  parent.append(frame);
}

export function numericControl(options: Options) {
  const { document, input } = options;
  const model = options.editorDefinition ?? numericFields[options.key];
  const displayValue = (value: number) =>
    model.format === "basis-points"
      ? formatBasisPoints(value)
      : formatStepValue(value, model.scale);
  const step = () =>
    options.editorDefinition
      ? model.step
      : configuredStep(document, options.key);
  if (!options.preserveInputConstraints) {
    input.min = String(model.min / model.scale);
    // Time validity is checked in integer minutes, not in rounded fractional hours.
    input.step = model.scale === 60 ? "any" : String(1 / model.scale);
  }
  const getUnit = () => options.unit?.() ?? model.unit;
  const group = document.createElement("div");
  const row = document.createElement("div");
  const { frame, unit } = numericFrame(document, input);
  const note = document.createElement("small");
  const reason = document.createElement("small");
  const localStatus = document.createElement("span");
  const identity = JSON.stringify([options.key, options.instance]);
  group.className = options.editorDefinition
    ? "step-quantity"
    : "numeric-control";
  row.className = "numeric-control-row";
  const renderUnit = () => {
    unit.textContent = getUnit();
  };
  renderUnit();
  options.unitSource?.addEventListener("change", renderUnit);
  unit.id = input.id + "-unit";
  note.id = input.id + "-precision";
  reason.id = input.id + "-numeric-reason";
  reason.setAttribute("role", "status");
  localStatus.className = "numeric-sr-only";
  localStatus.setAttribute("role", "status");
  if (!options.editorDefinition) group.dataset.numericKey = options.key;
  group.dataset.numericInstance = options.instance;
  group.dataset.numericMode = model.save;
  const descriptions = [unit.id, note.id, reason.id];
  if (!options.editorDefinition)
    input.dataset.numericFocus = identity + ":input";
  row.append(frame);
  group.append(row, note, reason, localStatus);
  if (options.showHourlyStep && !options.editorDefinition) {
    const stepHint = document.createElement("small");
    stepHint.id = input.id + "-effective-step";
    descriptions.push(stepHint.id);
    const update = () => {
      stepHint.textContent = "刻み幅：" + formatHourlyStep(step());
    };
    update();
    onStepSettingsChanged(stepHint, update);
    group.append(stepHint);
  }
  input.setAttribute("aria-describedby", descriptions.join(" "));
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
  for (const direction of options.hideSteppers ? [] : [-1, 1]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = direction < 0 ? "−" : "+";
    button.dataset[
      options.editorDefinition ? "stepDirection" : "numericDirection"
    ] = String(direction);
    if (!options.editorDefinition)
      button.dataset.numericFocus = identity + ":" + String(direction);
    const updateButtonLabel = () => {
      const stepLabel =
        model.scale === 60
          ? String(step()) + "分（" + model.unit + "）"
          : formatStepValue(step(), model.scale) + " " + getUnit();
      button.setAttribute(
        "aria-label",
        options.label +
          "を" +
          stepLabel +
          (direction < 0 ? "減らす" : "増やす"),
      );
    };
    updateButtonLabel();
    options.unitSource?.addEventListener("change", updateButtonLabel);
    if (!options.editorDefinition)
      onStepSettingsChanged(button, updateButtonLabel);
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
        readNumericStep(
          { ...model, step: step() },
          input.value,
          currentStored(),
          direction,
        );
      if (typeof result === "string") {
        reason.textContent = result;
        return;
      }
      reason.textContent = "";
      const display = displayValue(result);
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
  if (
    !options.editorDefinition &&
    !options.hideStepEditor &&
    !options.hideSteppers
  )
    attachStepEditor(
      document,
      group,
      options.key,
      identity,
      options.label,
      getUnit,
      options.unitSource,
      options.showHourlyStep,
    );
  return {
    group,
    currentStored,
    isComposing: () => composing,
    setCommitted(value: number) {
      input.value = displayValue(value);
      retainedText = input.value;
      retained = value;
      dirty = false;
      updatePrecision();
    },
  };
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

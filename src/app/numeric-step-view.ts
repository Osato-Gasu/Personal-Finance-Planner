import {
  numericFields,
  type NumericDefinition,
  type NumericKey,
} from "./numeric-definitions";
import {
  exactStorageInteger,
  formatStepValue,
  numericControl,
} from "./numeric-input";
import {
  NumericStepStore,
  numericStepRoute,
  type Result,
} from "./numeric-step-store";

const contextByDocument = new WeakMap<Document, NumericStepStore>();
const changed = "step-preference-update";
const commonModels = new Map<
  string,
  { key: NumericKey; model: NumericDefinition }
>();
const keys = Object.keys(numericFields) as NumericKey[];

function maximum(d: NumericDefinition) {
  return Math.min(d.max, d.max - d.min);
}

for (const key of keys) {
  const model = numericFields[key];
  const previous = commonModels.get(model.unit)?.model;
  if (
    !previous ||
    model.scale > previous.scale ||
    (model.scale === previous.scale && maximum(model) > maximum(previous))
  )
    commonModels.set(model.unit, { key, model });
}

function valid(
  value: unknown,
  d: NumericDefinition | undefined,
): value is number {
  return (
    d !== undefined &&
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= maximum(d)
  );
}

function validation(key: string, value: unknown): value is number {
  const item = key.slice(5);
  return valid(
    value,
    key.startsWith("item:") && Object.hasOwn(numericFields, item)
      ? numericFields[item as NumericKey]
      : key.startsWith("unit:")
        ? commonModels.get(item)?.model
        : undefined,
  );
}

function signal(root: HTMLElement) {
  for (const node of root.querySelectorAll("[data-step-refresh]"))
    node.dispatchEvent(new Event(changed));
}

export function connectNumericSteps(
  window: Window,
  document: Document,
  root: HTMLElement,
  allowed: () => boolean,
) {
  // Construct only inside the existing application mount. Failures never
  // escape into the financial startup path.
  try {
    const store = new NumericStepStore(
      window.indexedDB,
      document.defaultView?.IDBKeyRange ?? IDBKeyRange,
      allowed,
      validation,
      () => signal(root),
    );
    contextByDocument.set(document, store);
    let started = false;
    return {
      refresh: () => {
        if (!started && allowed()) {
          started = true;
          void store.load(
            numericStepRoute(window.location.href, window.crypto.subtle),
          );
        }
        signal(root);
      },
      close: () => {
        store.close();
        if (contextByDocument.get(document) === store)
          contextByDocument.delete(document);
      },
    };
  } catch {
    return { refresh() {}, close() {} };
  }
}

const ownKey = (key: NumericKey) => "item:" + key;
const sharedKey = (unit: string) => "unit:" + unit;
const defaultStep = "項目既定";

function effective(key: NumericKey, prefs: NumericStepStore | undefined) {
  const d = numericFields[key];
  const item = prefs?.get(ownKey(key));
  if (item !== undefined)
    return valid(item, d)
      ? { step: item, source: "項目設定" }
      : { step: d.step, source: "項目設定が無効なため項目既定" };
  const unit = commonModels.get(d.unit)?.model;
  const common = prefs?.get(sharedKey(d.unit));
  if (common === undefined) return { step: d.step, source: defaultStep };
  if (unit && valid(common, unit)) {
    const scaled = BigInt(common) * BigInt(d.scale);
    if (scaled % BigInt(unit.scale) === 0n) {
      const step = Number(scaled / BigInt(unit.scale));
      if (valid(step, d)) return { step, source: "単位共通設定" };
    }
  }
  return {
    step: d.step,
    source: "単位共通設定が範囲・精度に合わないため項目既定",
  };
}

export function configuredStep(document: Document, key: NumericKey) {
  return effective(key, contextByDocument.get(document)).step;
}

export function formatHourlyStep(minutes: number) {
  const remainder = minutes % 60;
  const hours = String((minutes - remainder) / 60);
  // Cancelling the factor of 3 in 60 leaves a terminating decimal.
  if (remainder % 3 === 0)
    return hours + String(remainder / 60).slice(1) + " 時間";
  return (
    "約" +
    hours +
    (remainder / 60).toFixed(4).slice(1) +
    " 時間（" +
    String(minutes) +
    "分）"
  );
}

export function onStepSettingsChanged(
  element: HTMLElement,
  update: () => void,
) {
  element.dataset.stepRefresh = "";
  element.addEventListener(changed, update);
}

const outcomeMessages: Record<Result, string> = {
  saved: "刻み幅を保存しました。",
  unchanged: "解除する刻み設定はありません。",
  failed: "刻み幅を保存できませんでした。前の値を維持します。",
  expired: "期限内に書き込みを開始できず、刻み幅を保存しませんでした。",
  pending:
    "刻み幅の保存結果は未確認です。確定を待つか、再読み込みしてください。",
};

function guidance(prefs: NumericStepStore | undefined) {
  if (prefs?.awaitingResult)
    return "刻み幅の保存結果は未確認です。確定を待つか、再読み込みしてください。";
  switch (prefs?.phase) {
    case "loading":
      return "刻み設定の準備中です。";
    case "ready":
      return "";
    case "reload":
      return "刻み設定を利用できません。再読み込みしてください。";
    default:
      return "この起動経路では刻み設定を永続化できません。";
  }
}

function editor(
  document: Document,
  key: NumericKey,
  identity: string,
  label: string,
  d: NumericDefinition,
  getUnit: () => string,
  common: boolean,
  showHourlyStep = false,
) {
  const prefs = contextByDocument.get(document);
  const panel = document.createElement("details");
  panel.className = "step-panel";
  panel.dataset[common ? "stepUnit" : "stepItem"] = common ? d.unit : key;
  const summary = document.createElement("summary");
  summary.textContent = common ? d.unit + "の共通刻み" : "刻み幅の詳細設定";
  if (!common) summary.setAttribute("aria-label", label + "の刻み幅の詳細設定");
  panel.append(summary);
  const body = document.createElement("div");
  body.className = "step-panel-body";
  const info = document.createElement("p");
  info.setAttribute("aria-live", "polite");
  const outcome = document.createElement("p");
  outcome.setAttribute("role", "status");
  const input = document.createElement("input");
  input.type = "number";
  // An explicit empty form owner keeps this editor out of an enclosing
  // financial form's validation and submission without disabling the input.
  input.setAttribute("form", "");
  input.id =
    "step-" + encodeURIComponent(JSON.stringify([common, key, identity]));
  const caption = document.createElement("label");
  caption.htmlFor = input.id;
  caption.textContent = label + "の刻み幅" + (showHourlyStep ? "（時間）" : "");
  const save = document.createElement("button");
  const reset = document.createElement("button");
  save.type = reset.type = "button";
  save.textContent = "刻み幅を確定";
  reset.textContent = common
    ? "共通設定を解除"
    : "項目設定を解除（既定に戻す）";
  let editing = false;
  let blocked = false;
  const preferenceKey = common ? sharedKey(d.unit) : ownKey(key);
  const fixed = numericControl({
    document,
    input,
    key,
    label,
    instance: identity,
    unit: getUnit,
    editorDefinition: {
      ...d,
      min: 1,
      max: maximum(d),
      step: 1,
      format: "number",
    },
    isLocked: () => blocked,
    onLocalStep: () => {
      editing = true;
    },
    displayPrecision: (n) =>
      d.scale === 60 ? String(n) + "分（正確な値）" : "",
  });
  const update = () => {
    const value = prefs?.get(preferenceKey);
    const { step, source } = common
      ? valid(value, d)
        ? { step: value, source: "単位共通設定" }
        : {
            step: d.step,
            source: value === undefined ? "共通設定なし" : "共通設定が無効",
          }
      : effective(key, prefs);
    info.textContent = [
      "実効刻み：" +
        (showHourlyStep
          ? formatHourlyStep(step)
          : formatStepValue(step, d.scale) +
            " " +
            getUnit() +
            (d.scale === 60 ? "（" + String(step) + "分）" : "")) +
        "（" +
        source +
        "）",
      guidance(prefs),
    ]
      .filter(Boolean)
      .join(" ");
    if (!editing) fixed.setCommitted(step);
    const disabled = blocked || fixed.isComposing() || !prefs?.canEdit;
    save.setAttribute("aria-disabled", String(disabled));
    reset.setAttribute("aria-disabled", String(disabled));
    input.readOnly = blocked;
  };
  const submit = (restore: boolean) => {
    if (blocked || fixed.isComposing() || !prefs?.canEdit) return;
    const value = restore
      ? null
      : (fixed.currentStored() ?? exactStorageInteger(input.value, d.scale));
    if (!restore && !valid(value, d)) {
      outcome.textContent = "正の数を、項目の精度と範囲内で入力してください。";
      return;
    }
    blocked = true;
    outcome.textContent = "";
    update();
    prefs.edit(preferenceKey, value, (result) => {
      blocked = result === "pending";
      if (!blocked) editing = false;
      outcome.textContent = outcomeMessages[result];
      update();
    });
  };
  input.addEventListener("input", () => {
    editing = true;
    outcome.textContent = "";
  });
  input.addEventListener("compositionstart", update);
  input.addEventListener("compositionend", update);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.isComposing) submit(false);
    }
  });
  body.addEventListener("input", (event) => event.stopPropagation());
  body.addEventListener("change", (event) => event.stopPropagation());
  save.addEventListener("click", () => submit(false));
  reset.addEventListener("click", () => submit(true));
  body.append(info, caption, fixed.group, save, reset, outcome);
  panel.addEventListener("toggle", () => {
    if (panel.open) {
      panel.append(body);
      update();
    } else body.remove();
  });
  onStepSettingsChanged(panel, update);
  return panel;
}

export function attachStepEditor(
  document: Document,
  group: HTMLElement,
  key: NumericKey,
  identity: string,
  label: string,
  getUnit: () => string,
  unitSource?: HTMLElement,
  showHourlyStep = false,
) {
  const panel = editor(
    document,
    key,
    identity,
    label,
    numericFields[key],
    showHourlyStep ? () => "時間" : getUnit,
    false,
    showHourlyStep,
  );
  group.append(panel);
  unitSource?.addEventListener("change", () =>
    panel.dispatchEvent(new Event(changed)),
  );
}

export function renderUnitStepSettings(document: Document, main: HTMLElement) {
  const panel = document.createElement("details");
  panel.className = "step-panel settings-step-group";
  const summary = document.createElement("summary");
  summary.textContent = "数値入力の共通刻み幅";
  panel.append(summary);
  panel.addEventListener("toggle", () => {
    if (!panel.open || panel.childElementCount !== 1) return;
    const note = document.createElement("p");
    note.textContent =
      "項目設定、互換性のある単位共通設定、項目既定の順です。同じ端末・起動経路・プロファイルだけで使えます。HTMLを移動すると引き継がれません。";
    panel.append(note);
    for (const [unit, { key, model }] of commonModels)
      panel.append(editor(document, key, unit, unit, model, () => unit, true));
  });
  main.append(panel);
}

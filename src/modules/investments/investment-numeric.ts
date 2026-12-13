import {
  exactStorageInteger,
  numericField,
  type NumericKey,
} from "../../app/numeric-input";
import type { Store } from "../../app/store";

export function investmentNumber(
  document: Document,
  store: Store,
  announce: (value: string) => void,
  key: NumericKey,
  instance: string,
  name: string,
  value: number | null,
  onChange: (value: number | null, immediate?: boolean) => Promise<boolean>,
  testId: string | undefined,
  nonNegativeInput: boolean,
  placeholder: string,
): HTMLElement {
  const label = document.createElement("label");
  label.textContent = name;
  const input = document.createElement("input");
  input.type = "number";
  if (nonNegativeInput) input.min = "0";
  input.step = "1";
  input.value = value === null ? "" : String(value);
  input.placeholder = placeholder;
  if (testId) input.dataset.testid = testId;
  input.addEventListener("change", () => {
    const next = exactStorageInteger(input.value, 1);
    if (input.validity.badInput || (input.value !== "" && next === null)) {
      announce(`${name}は保存できる範囲の整数で入力してください。`);
      return;
    }
    void onChange(next);
  });
  const generation = store.getSaveGeneration();
  return numericField(
    {
      document,
      input,
      key,
      instance,
      label: name,
      announce,
      isLocked: () => store.isWritePending(),
      lockReason: () =>
        !input.isConnected || generation !== store.getSaveGeneration()
          ? "表示が更新されました。入力欄を開き直してください。"
          : undefined,
      onStep: (next) => onChange(next, true),
    },
    label,
  );
}

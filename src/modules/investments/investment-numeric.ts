import { numericField, type NumericKey } from "../../app/numeric-input";
import type { Store } from "../../app/store";

const writes = new WeakMap<Store, number>();

export function investmentWritePending(store: Store): boolean {
  return (writes.get(store) ?? 0) > 0;
}

export async function trackInvestmentWrite(
  store: Store,
  operation: () => void,
  immediate: boolean,
): Promise<void> {
  writes.set(store, (writes.get(store) ?? 0) + 1);
  try {
    await store.write(operation, false, store.getSaveGeneration(), immediate);
  } finally {
    writes.set(store, (writes.get(store) ?? 1) - 1);
  }
}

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
    void onChange(input.value === "" ? null : Number(input.value));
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
      isLocked: () => investmentWritePending(store),
      lockReason: () =>
        !input.isConnected || generation !== store.getSaveGeneration()
          ? "表示が更新されました。入力欄を開き直してください。"
          : undefined,
      onStep: (next) => onChange(next, true),
    },
    label,
  );
}

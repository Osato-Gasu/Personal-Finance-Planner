import {
  initialBudgetSlots,
  orderedBudgetItems,
  representativeRank,
  representativeNames,
  type RepresentativeSlot,
} from "../../domain/budget-ui";
import {
  budgetDisplayState,
  canPreviewSimple,
  emptyRepresentativeSlots,
  initialBudget,
  modelRows,
  resolveProjectedBudgetIncome,
} from "../initial-projection";
import {
  appendLabeledNumericInput,
  exactStorageInteger,
  numericField,
  type NumericKey,
} from "../../app/numeric-input";
import { BudgetDateChanged, type Store } from "../../app/store";
import {
  compareMonthlyExpense,
  formatFrequency,
  monthlyExpenseRoundedYenOrNull,
  tryCalculateBudgetSummary,
  type BudgetCalculationResult,
} from "../../domain/budget";
import { resolveIncomeTarget } from "../../domain/linked-value";
import {
  displayNameFromEditor,
  displayNameToEditor,
} from "../../domain/display-name";
import type {
  AppAction,
  AppState,
  BudgetCategory,
  CycleUnit,
  ExpenseItem,
  ExpenseScope,
  ShareMode,
} from "../../domain/state";

export type EntityIdFactory = () => string;
type PerformAction = (action: AppAction, onSaved?: () => void) => void;

/** The settings of one person, built and wired by the renderer. */
export interface BudgetPersonParts {
  readonly name: HTMLElement;
  readonly policy: HTMLElement;
  readonly income: HTMLElement;
  /** State of the linked income and its unlink action; redrawn in place. */
  readonly links: HTMLElement;
}

export interface BudgetCategoryParts {
  readonly category: Readonly<BudgetCategory>;
  readonly actions: HTMLElement;
  readonly form: HTMLFormElement;
  readonly moveTarget: HTMLElement | null;
  readonly remove: HTMLButtonElement;
}

export interface BudgetExpenseParts {
  readonly item: Readonly<ExpenseItem>;
  readonly category: Readonly<BudgetCategory>;
  readonly actions: HTMLElement;
  readonly remove: HTMLButtonElement;
  /** Null while no category is active, as an expense then has no editor. */
  readonly form: HTMLFormElement | null;
}

export interface BudgetSpendingParts {
  readonly state: Readonly<AppState>;
  readonly mode: HTMLElement;
  readonly simpleForm: HTMLFormElement;
  readonly rows: HTMLElement[];
  readonly addForm: HTMLFormElement;
  readonly emptyCategories: readonly BudgetCategoryParts[];
}

/**
 * Places the controls of the renderer on the screen. It only arranges: every
 * value, validation and save stays with the renderer.
 */
export interface BudgetLayout {
  summary(
    result: BudgetCalculationResult,
    status: HTMLElement,
    ratio: number,
  ): HTMLElement;
  household(parts: {
    readonly form: HTMLFormElement;
    readonly self: BudgetPersonParts;
    readonly partner: BudgetPersonParts;
    readonly partnerActive: HTMLElement;
    readonly partnerCheckbox: HTMLInputElement;
    readonly share: HTMLElement;
    readonly submit: HTMLButtonElement;
  }): HTMLElement;
  spending(parts: BudgetSpendingParts): HTMLElement;
}

interface BudgetUiState {
  error: string | null;
  search: string;
  categoryFilter: string;
  scopeFilter: "all" | ExpenseScope;
  activeFilter: "all" | "active" | "inactive";
  sort: "purpose" | "category" | "monthly";
}

function node<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  return result;
}

function required<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

interface BudgetNumericInput {
  hideStepEditor?: boolean;
  onLocalStep?: () => void;
  key: NumericKey;
  instance: string;
  isLocked: () => boolean;
  lockReason?: () => string | undefined;
}

function labeledInput(
  document: Document,
  labelText: string,
  options: {
    type?: string;
    value?: string;
    placeholder?: string | undefined;
    min?: string;
    max?: string;
    step?: string;
    required?: boolean;
    readOnly?: boolean;
    name: string;
    numeric?: BudgetNumericInput;
    unit?: string;
  },
): { wrapper: HTMLElement; input: HTMLInputElement } {
  const wrapper = node(document, "label");
  wrapper.append(node(document, "span", labelText));
  const input = node(document, "input");
  input.name = options.name;
  input.type = options.type ?? "text";
  input.value = options.value ?? "";
  if (options.placeholder !== undefined)
    input.placeholder = options.placeholder;
  if (options.min !== undefined) input.min = options.min;
  if (options.max !== undefined) input.max = options.max;
  if (options.step !== undefined) input.step = options.step;
  input.required = options.required ?? false;
  input.readOnly = options.readOnly ?? false;
  if (options.numeric)
    return {
      wrapper: numericField(
        { document, input, label: labelText, ...options.numeric },
        wrapper,
      ),
      input,
    };
  if (options.unit)
    appendLabeledNumericInput(document, wrapper, input, options.unit);
  else wrapper.append(input);
  return { wrapper, input };
}

function labeledTextArea(
  document: Document,
  labelText: string,
  options: { value: string; name: string },
): { wrapper: HTMLLabelElement; input: HTMLTextAreaElement } {
  const wrapper = node(document, "label");
  wrapper.append(node(document, "span", labelText));
  const input = node(document, "textarea");
  input.name = options.name;
  input.value = options.value;
  input.required = true;
  input.rows = 3;
  wrapper.append(input);
  return { wrapper, input };
}

function labeledSelect<T extends string>(
  document: Document,
  labelText: string,
  name: string,
  value: T,
  options: readonly [T, string][],
): { wrapper: HTMLLabelElement; select: HTMLSelectElement } {
  const wrapper = node(document, "label");
  wrapper.append(node(document, "span", labelText));
  const select = node(document, "select");
  select.name = name;
  for (const [optionValue, optionLabel] of options) {
    const option = node(document, "option", optionLabel);
    option.value = optionValue;
    option.selected = optionValue === value;
    select.append(option);
  }
  wrapper.append(select);
  return { wrapper, select };
}

function yen(value: number | null): string {
  return value === null ? "未計算" : `${value.toLocaleString("ja-JP")}円`;
}

function integerValue(
  input: HTMLInputElement,
  label: string,
  minimum?: number,
): number | null {
  const value = exactStorageInteger(input.value, 1);
  if (value === null || (minimum !== undefined && value < minimum)) {
    input.setCustomValidity(
      `${label}は保存できる範囲の整数で入力してください。`,
    );
    input.reportValidity();
    input.setCustomValidity("");
    return null;
  }
  return value;
}

// The browser anchors pattern to the entire input. Check the range before rounding.
const sharePattern = String.raw`0*(?:[0-9]{1,2}(?:\.[0-9]{1,4})?|100(?:\.0{1,4})?)`;

// Native change can be absent when a user retypes the original amount.
// A deliberate same-value edit must still confirm its origin.
function commitEditedInput(input: HTMLInputElement, commit: () => void) {
  let edited = false;
  input.addEventListener("input", () => {
    edited = true;
  });
  input.addEventListener("change", () => {
    edited = false;
    commit();
  });
  input.addEventListener("blur", () => {
    if (edited) {
      edited = false;
      commit();
    }
  });
}

function labeledShareInput(
  document: Document,
  label: string,
  name: string,
  basisPoints: number,
  numeric: BudgetNumericInput,
) {
  const field = labeledInput(document, label, {
    name,
    value: String(basisPoints / 100),
    numeric: {
      ...numeric,
      lockReason: () =>
        numeric.lockReason?.() ??
        (field.input.validity.patternMismatch
          ? "0〜100の範囲で、小数4桁以内の数字を入力してください。"
          : undefined),
    },
  });
  const { input } = field;
  input.inputMode = "decimal";
  input.addEventListener("input", () => input.setCustomValidity(""));
  input.addEventListener("invalid", () => {
    input.setCustomValidity(
      input.validity.valueMissing
        ? `${label}を入力してください。`
        : `${label}は0〜100の範囲で、小数4桁以内の数字を入力してください。`,
    );
  });
  return {
    ...field,
    setActive(active: boolean) {
      if (input.required === active) return;
      input.required = active;
      if (active) input.pattern = sharePattern;
      else {
        input.removeAttribute("pattern");
        input.setCustomValidity("");
      }
    },
  };
}

function basisPoints(input: HTMLInputElement): number | null {
  if (!input.reportValidity()) return null;
  const [whole, fraction = ""] = input.value.split(".");
  const tenThousandths = Number(fraction.padEnd(4, "0"));
  return Number(whole) * 100 + Math.floor((tenThousandths + 50) / 100);
}

function shareFields(
  document: Document,
  prefix: string,
  shareMode: ShareMode,
  selfShareBasisPoints: number | undefined,
  key: "budget-category-share" | "budget-expense-share",
  instance: string,
  isLocked: () => boolean,
  scope?: HTMLSelectElement,
  hideInherited = false,
): {
  fragment: DocumentFragment;
  mode: HTMLSelectElement;
  percentage: HTMLInputElement;
} {
  const fragment = document.createDocumentFragment();
  const select = labeledSelect(
    document,
    `${prefix}負担設定`,
    `${prefix}-share-mode`,
    shareMode,
    [
      ["inherit", "上位設定を継承"],
      ["custom", "個別設定"],
    ],
  );
  const isCustom = () =>
    select.select.value === "custom" && (!scope || scope.value === "shared");
  const percentage = labeledShareInput(
    document,
    `${prefix}本人割合（%）`,
    `${prefix}-self-share`,
    selfShareBasisPoints ?? 5000,
    {
      key,
      instance,
      isLocked,
      hideStepEditor: hideInherited,
      lockReason: () =>
        isCustom() ? undefined : "個別負担が有効な場合だけ増減できます。",
    },
  );
  const syncShare = () => {
    const custom = isCustom();
    percentage.setActive(custom);
    if (hideInherited) percentage.wrapper.hidden = !custom;
  };
  select.select.addEventListener("change", syncShare);
  scope?.addEventListener("change", syncShare);
  syncShare();
  fragment.append(select.wrapper, percentage.wrapper);
  return { fragment, mode: select.select, percentage: percentage.input };
}

import type { CurrentTakeHomeOptions } from "../../domain/take-home-current-context";

export function createBudgetRenderer(options: {
  takeHomeOptions?: CurrentTakeHomeOptions;
  saveHint?: string;
  layout?: BudgetLayout;
  browserWindow: Window;
  document: Document;
  store: Store;
  createId: EntityIdFactory;
  onBudgetDraft?: (state: Readonly<AppState>) => void;
  requestRender: () => void;
  getReferenceDate: () => string;
}): (main: HTMLElement) => void {
  const ui: BudgetUiState = {
    error: null,
    search: "",
    categoryFilter: "all",
    scopeFilter: "all",
    activeFilter: "all",
    sort: "purpose",
  };
  const resolveFormalIncome: typeof resolveIncomeTarget = (
    state,
    targetId,
    date,
  ) =>
    resolveIncomeTarget(
      state,
      targetId,
      date,
      undefined,
      options.takeHomeOptions,
    );
  const isLocked = () => options.store.isWritePending();
  // A mode switch alone cannot turn the model amount into an actual expense.
  let previewSimple = false;
  const openExpenseDetails = new Set<string>();
  const isProvisionalSimple = (state: Readonly<AppState>) =>
    Boolean(options.layout) &&
    canPreviewSimple(state) &&
    (previewSimple || state.budget.mode === "simple");
  const displayed = () => {
    const state = options.store.getState();
    return options.layout ? budgetDisplayState(state, previewSimple) : state;
  };
  let refreshPublished = () => {};
  options.store.subscribe(() => refreshPublished());
  return (main: HTMLElement): void => {
    let referenceDate = options.getReferenceDate();
    let retry: HTMLButtonElement | undefined;
    const perform: PerformAction = (action, onSaved) => {
      ui.error = null;
      retry?.remove();
      retry = undefined;
      void options.store
        .dispatchFromUi(action, undefined, false, referenceDate)
        .then(onSaved)
        .catch((error: unknown) => {
          ui.error =
            error instanceof Error ? error.message : "操作に失敗しました";
          if (error instanceof BudgetDateChanged) {
            if (!status.isConnected) return;
            referenceDate = error.currentDate;
            status.setAttribute("role", "alert");
            status.textContent = ui.error;
            refreshSummary();
            refreshIncome(referenceDate);
            if (
              action.type === "set-budget-mode" ||
              action.type === "set-budget-income-policy"
            ) {
              retry = node(
                options.document,
                "button",
                "選択内容を再確認して保存",
              );
              retry.type = "button";
              retry.addEventListener("click", () => perform(action), {
                once: true,
              });
              status.append(retry);
            }
            return;
          }
          options.requestRender();
        });
    };
    main.classList.add("budget-page");
    const status = node(options.document, "div");
    status.className = "operation-status";
    status.setAttribute("role", ui.error ? "alert" : "status");
    status.textContent =
      ui.error ??
      options.saveHint ??
      "入力はこの端末のlocalStorageへ自動保存されます。";
    const layout = options.layout;
    if (!layout) main.append(status);
    let summarySection: Element | null = null;
    let draft:
      | {
          item: ExpenseItem;
          category?: BudgetCategory;
          slot?: RepresentativeSlot;
        }
      | undefined;
    const displayedBudget = () => {
      const ledger = options.store.select((state) => state);
      const base = budgetDisplayState(ledger, previewSimple);
      if (!draft) return base;
      const { item, category, slot } = draft;
      const ui =
        slot && category
          ? {
              ...base.ui,
              [`budgetOrigin-${item.id}`]: { categoryId: category.id, slot },
            }
          : base.ui;
      return {
        ...base,
        ...(ui ? { ui } : {}),
        budget: {
          ...base.budget,
          categories: category
            ? [...base.budget.categories, category]
            : base.budget.categories,
          items: [
            ...base.budget.items.filter((row) => row.id !== item.id),
            item,
          ],
        },
      };
    };
    const refreshSummary = () => {
      const summaryResult = tryCalculateBudgetSummary(
        layout ? initialBudget(displayedBudget()) : options.store.getState(),
        referenceDate,
        layout
          ? resolveProjectedBudgetIncome(
              options.store.select((ledger) => ledger),
              options.takeHomeOptions,
            )
          : resolveFormalIncome,
      );
      const { budget, members } = options.store.getState();
      if (layout)
        main.append(
          layout.summary(
            summaryResult,
            status,
            budget.burdenRatioAdopted ||
              members.some((m) => m.role === "partner" && m.active)
              ? budget.burdenRatioBps
              : 10000,
          ),
        );
      else if (summaryResult.status === "calculated")
        renderSummary(main, summaryResult.summary);
      else renderOutOfRangeSummary(main, summaryResult.message);
      const next = main.lastElementChild;
      if (next) summarySection?.replaceWith(next);
      summarySection = next;
    };
    refreshPublished = () => {
      if (!main.isConnected) return;
      draft = undefined;
      refreshSummary();
      if (layout) options.onBudgetDraft?.(displayedBudget());
    };
    refreshSummary();
    const refreshIncome = renderHousehold(main, perform, referenceDate);
    if (layout) {
      options.onBudgetDraft?.(displayedBudget());
      main.insertBefore(
        layout.spending(
          spendingParts(perform, (next) => {
            draft = next;
            refreshSummary();
            options.onBudgetDraft?.(displayedBudget());
          }),
        ),
        main.lastElementChild,
      );
      return;
    }
    renderMode(main, perform);
    renderCategories(main, perform);
    renderExpenses(main, perform);
  };

  function spendingParts(
    performAction: PerformAction,
    showDraft: (draft?: {
      item: ExpenseItem;
      category?: BudgetCategory;
      slot?: RepresentativeSlot;
    }) => void,
  ): BudgetSpendingParts {
    const ledger = options.store.select((state) => state);
    const { categories, items } = ledger.budget;
    const active = categories.filter((category) => category.active);
    const byId = new Map(categories.map((category) => [category.id, category]));
    const sorted = orderedBudgetItems(ledger);
    const ids = sorted.map(({ id }) => id);
    const rerender: PerformAction = (action) =>
      performAction(action, options.requestRender);
    const document = options.document;
    const slots = initialBudgetSlots(ledger);
    const previews = [
      ...modelRows(ledger).map(({ category, item }) => {
        // Existing items can already own a legacy preview ID.
        const id = item.id.startsWith("initial-expense-preview-")
          ? options.createId()
          : item.id;
        return {
          rank: category.sortOrder,
          row: flatRow({ ...item, id }, category, true),
        };
      }),
      ...emptyRepresentativeSlots(ledger).map((slot) => {
        const category = newCategory(representativeNames[slot]);
        return {
          rank: representativeRank(slot),
          row: flatRow(
            newItem(category.id, category.name, null, 1),
            category,
            true,
            slot,
          ),
        };
      }),
    ];
    const rows: HTMLElement[] = [];
    for (const item of sorted) {
      const rank = slots?.get(item.categoryId) ?? Infinity;
      while (previews[0] && previews[0].rank < rank)
        rows.push(required(previews.shift(), "preview row is missing").row);
      rows.push(
        flatRow(
          item,
          required(byId.get(item.categoryId), "expense category is missing"),
          false,
        ),
      );
    }
    rows.push(...previews.map(({ row }) => row));
    return {
      state: displayed(),
      ...createMode(performAction),
      rows,
      addForm: flatAddForm(),
      emptyCategories: sortedCategories()
        .filter(
          (category) =>
            !items.some(
              (item) => item.categoryId === category.id && !item.archived,
            ),
        )
        .map((category) => createCategoryParts(category, rerender)),
    };

    function newCategory(name: string): BudgetCategory {
      return {
        id: options.createId(),
        name: name.length <= 50 ? name : "生活費",
        description: "",
        sortOrder: categories.length,
        shareMode: "inherit",
        active: true,
      };
    }

    function newItem(
      categoryId: string,
      purpose: string,
      amountYen: number | null,
      cycleValue: number,
    ): ExpenseItem {
      return {
        id: options.createId(),
        categoryId,
        purpose,
        amountYen,
        cycleValue,
        kind: "living-expense",
        scope: "shared",
        origin: amountYen === null ? "provisional" : "actual",
        cycleUnit: "month",
        occurrencesPerCycle: 1,
        shareMode: "inherit",
        source: { type: "manual" },
        memo: "",
        active: true,
      };
    }

    function amountField(item?: ExpenseItem, preview = false) {
      const field = labeledInput(
        document,
        item ? `${item.purpose}の金額` : "金額",
        {
          name:
            item?.id.startsWith("initial-expense-") && preview
              ? item.id
              : "expense-amount",
          type: "number",
          unit: "円",
          min: preview ? "0" : "1",
          step: "1",
          value: item?.amountYen?.toString() ?? "",
          required: !item,
        },
      );
      field.input.setAttribute(
        "aria-label",
        item ? `${item.purpose}の金額` : "金額",
      );
      if (preview || item?.origin === "provisional")
        field.input.classList.add("is-provisional");
      return field;
    }

    function cycleField(item?: ExpenseItem) {
      const choices = [1, 3, 6, 12, 24].map((months): [string, string] => [
        String(months),
        months === 1 ? "毎月" : `${String(months)}か月`,
      ]);
      const standard =
        !item ||
        (item.cycleUnit === "month" &&
          item.occurrencesPerCycle === 1 &&
          choices.some(([key]) => key === String(item.cycleValue)));
      if (!standard) choices.unshift(["current", formatFrequency(item)]);
      return labeledSelect(
        document,
        item ? `${item.purpose}の周期` : "周期",
        "expense-month-cycle",
        standard ? String(item?.cycleValue ?? 1) : "current",
        choices,
      );
    }

    function flatAddForm() {
      const form = node(document, "form");
      form.className = "form-grid budget-add-form";
      const name = labeledInput(document, "費目名", {
        name: "expense-purpose",
        required: true,
      });
      name.input.maxLength = 100;
      const amount = amountField();
      const cycle = cycleField();
      const submit = node(document, "button", "追加");
      submit.type = "submit";
      form.append(name.wrapper, amount.wrapper, cycle.wrapper, submit);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (isLocked()) return;
        const purpose = name.input.value.trim();
        const amountYen = integerValue(amount.input, "金額", 1);
        if (!purpose) {
          name.input.setCustomValidity("費目名を入力してください。");
          name.input.reportValidity();
          name.input.setCustomValidity("");
          return;
        }
        if (amountYen === null) return;
        const category = newCategory(purpose);
        const item = newItem(
          category.id,
          purpose,
          amountYen,
          Number(cycle.select.value),
        );
        rerender({ type: "add-budget-row", category, item, append: true });
      });
      return form;
    }

    function flatRow(
      item: ExpenseItem,
      category: BudgetCategory,
      preview: boolean,
      slot?: RepresentativeSlot,
    ) {
      const row = node(document, "div");
      row.className = "budget-row budget-expense";
      row.setAttribute("role", "row");
      const name = node(document, "div");
      name.className = "budget-expense-name";
      const title = node(document, "h5", item.purpose);
      name.append(title);
      if (!category.active || !item.active)
        name.append(
          node(document, "small", !category.active ? "分類が無効" : "無効"),
        );
      const amount = amountField(item, preview);
      amount.wrapper.classList.add("budget-expense-amount");
      if (amount.wrapper.firstElementChild)
        amount.wrapper.firstElementChild.textContent = "金額";
      const cycle = cycleField(item);
      cycle.wrapper.classList.add("budget-month-cycle");
      cycle.select.setAttribute("aria-label", `${item.purpose}の周期`);
      if (cycle.wrapper.firstElementChild)
        cycle.wrapper.firstElementChild.textContent = "周期";
      if (cycle.select.value === "current") {
        const frequency = node(document, "small", formatFrequency(item));
        frequency.className = "budget-legacy-frequency";
        cycle.wrapper.append(frequency);
      }
      const total = node(document, "span");
      total.className = "budget-row-amount";
      const monthly = node(
        document,
        "span",
        item.amountYen === null
          ? "—"
          : yen(monthlyExpenseRoundedYenOrNull(item)),
      );
      total.append(node(document, "span", "月負担"), monthly);
      const detailButton = node(document, "button", "⚙");
      detailButton.type = "button";
      detailButton.className = "budget-row-detail";
      detailButton.setAttribute("aria-label", `${item.purpose}の詳細を編集`);
      const remove = node(document, "button", "×");
      remove.type = "button";
      remove.className = "budget-row-remove";
      remove.setAttribute("aria-label", `${item.purpose}を削除`);
      remove.disabled = preview;
      for (const cell of [
        name,
        amount.wrapper,
        cycle.wrapper,
        total,
        detailButton,
        remove,
      ]) {
        const wrapper = node(document, "div");
        wrapper.className =
          required(cell.classList[0], "row cell class is missing") + "-cell";
        wrapper.setAttribute("role", "cell");
        wrapper.append(cell);
        row.append(wrapper);
      }
      let composing = false;
      let saved = item;
      function readAmount() {
        if (!amount.input.validity.valid || amount.input.value === "")
          return null;
        const value = exactStorageInteger(amount.input.value, 1);
        return value !== null && value >= (preview ? 0 : 1) ? value : null;
      }
      function readCycle() {
        return cycle.select.value === "current"
          ? {
              cycleUnit: saved.cycleUnit,
              cycleValue: saved.cycleValue,
              occurrencesPerCycle: saved.occurrencesPerCycle,
            }
          : {
              cycleUnit: "month" as const,
              cycleValue: Number(cycle.select.value),
              occurrencesPerCycle: saved.occurrencesPerCycle,
            };
      }
      function paintDraft() {
        if (composing) return;
        const value = readAmount();
        const candidate =
          value === null
            ? saved
            : { ...saved, ...readCycle(), amountYen: value };
        try {
          monthly.textContent =
            candidate.amountYen === null
              ? "—"
              : yen(monthlyExpenseRoundedYenOrNull(candidate));
          showDraft(
            value === null
              ? undefined
              : {
                  item: candidate,
                  ...(preview ? { category } : {}),
                  ...(slot ? { slot } : {}),
                },
          );
        } catch {
          monthly.textContent = "未計算";
          showDraft();
        }
      }
      function commitAmount() {
        if (composing || isLocked()) return;
        const value = readAmount();
        if (value === null) {
          showDraft();
          return;
        }
        if (preview) {
          rerender({
            type: "add-budget-row",
            category,
            item: {
              ...item,
              ...readCycle(),
              amountYen: value,
              origin: "actual",
            },
            ...(slot ? { representative: slot } : {}),
          });
          return;
        }
        if (saved.amountYen === value && saved.origin !== "provisional") return;
        performAction(
          {
            type: "update-expense",
            itemId: item.id,
            amountUpdate: { kind: "confirm", value },
            changes: {},
          },
          () => {
            saved = { ...saved, amountYen: value, origin: "actual" };
            amount.input.classList.remove("is-provisional");
          },
        );
      }
      amount.input.addEventListener("compositionstart", () => {
        composing = true;
      });
      amount.input.addEventListener("compositionend", () => {
        composing = false;
        paintDraft();
      });
      amount.input.addEventListener("input", paintDraft);
      commitEditedInput(amount.input, commitAmount);
      amount.input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing && !composing) {
          event.preventDefault();
          amount.input.blur();
        }
      });
      cycle.select.addEventListener("change", () => {
        if (preview) {
          paintDraft();
          if (item.amountYen !== null) commitAmount();
          return;
        }
        if (cycle.select.value === "current") return;
        rerender({
          type: "update-expense",
          itemId: item.id,
          amountUpdate: { kind: "unchanged" },
          changes: readCycle(),
        });
      });
      detailButton.disabled = preview;
      if (preview) return row;
      amount.input.disabled = !category.active;
      cycle.select.disabled = !category.active;
      remove.addEventListener("click", () => {
        if (options.browserWindow.confirm(`${item.purpose}を削除しますか？`))
          rerender({ type: "delete-expense", itemId: item.id });
      });
      const panel = node(document, "div");
      panel.className = "budget-flat-detail";
      panel.id = "budget-detail-" + options.createId();
      panel.hidden = !openExpenseDetails.has(item.id);
      detailButton.setAttribute("aria-controls", panel.id);
      detailButton.setAttribute("aria-expanded", String(!panel.hidden));
      detailButton.addEventListener("click", () => {
        panel.hidden = !panel.hidden;
        if (panel.hidden) openExpenseDetails.delete(item.id);
        else openExpenseDetails.add(item.id);
        detailButton.setAttribute("aria-expanded", String(!panel.hidden));
      });
      panel.append(expenseDetails());
      const panelRow = node(document, "div");
      panelRow.className = "budget-flat-detail-row";
      panelRow.setAttribute("role", "row");
      const panelCell = node(document, "div");
      panelCell.setAttribute("role", "cell");
      panelCell.setAttribute("aria-colspan", "6");
      panelCell.append(panel);
      panelRow.append(panelCell);
      const group = node(document, "div");
      group.setAttribute("role", "rowgroup");
      group.append(row, panelRow);
      return group;

      function expenseDetails() {
        const root = node(document, "div");
        const form = node(document, "form");
        form.className = "form-grid expense-form";
        const label = labeledInput(document, "費目名", {
          name: "expense-purpose",
          value: item.purpose,
          required: true,
        });
        const memo = labeledInput(document, "メモ", {
          name: "expense-memo",
          value: item.memo,
        });
        const destination = labeledSelect(
          document,
          "費目カテゴリ",
          "expense-category",
          category.id,
          [...(!category.active ? [category] : []), ...active].map((entry) => [
            entry.id,
            entry.name,
          ]),
        );
        const share = shareFields(
          document,
          "費目",
          item.shareMode,
          item.selfShareBasisPoints,
          "budget-expense-share",
          item.id,
          isLocked,
          undefined,
          true,
        );
        form.append(label.wrapper, memo.wrapper, destination.wrapper);
        if (item.scope === "shared") form.append(share.fragment);
        function update(
          changes: Extract<AppAction, { type: "update-expense" }>["changes"],
          done?: () => void,
        ) {
          performAction(
            {
              type: "update-expense",
              itemId: item.id,
              amountUpdate: { kind: "unchanged" },
              changes,
            },
            done,
          );
        }
        form.addEventListener("submit", (event) => event.preventDefault());
        label.input.addEventListener("change", () => {
          if (!label.input.reportValidity()) return;
          update({ purpose: label.input.value }, options.requestRender);
        });
        memo.input.addEventListener("change", () =>
          update({ memo: memo.input.value }),
        );
        destination.select.addEventListener("change", () =>
          update(
            { categoryId: destination.select.value },
            options.requestRender,
          ),
        );
        function updateShare() {
          if (share.mode.value === "inherit") update({ shareMode: "inherit" });
          else {
            const value = basisPoints(share.percentage);
            if (value !== null)
              update({ shareMode: "custom", selfShareBasisPoints: value });
          }
        }
        share.mode.addEventListener("change", updateShare);
        share.percentage.addEventListener("change", updateShare);
        label.input.disabled =
          memo.input.disabled =
          share.mode.disabled =
          share.percentage.disabled =
            !category.active;
        root.append(form);
        const actions = node(document, "div");
        actions.className = "button-row";
        const at = ids.indexOf(item.id);
        for (const [step, text] of [
          [-1, "上へ"],
          [1, "下へ"],
        ] as const) {
          const move = node(document, "button", text);
          move.disabled = at + step < 0 || at + step >= ids.length;
          move.addEventListener("click", () => {
            const next = ids.filter((id) => id !== item.id);
            next.splice(at + step, 0, item.id);
            rerender({ type: "set-budget-order", ids: next });
          });
          actions.append(move);
        }
        const duplicate = node(document, "button", "複製");
        duplicate.disabled = !category.active;
        duplicate.addEventListener("click", () =>
          rerender({
            type: "duplicate-expense",
            itemId: item.id,
            newId: options.createId(),
            append: true,
          }),
        );
        const enabled = node(
          document,
          "button",
          item.active ? "一時無効化" : "有効化",
        );
        enabled.addEventListener("click", () =>
          rerender({
            type: "set-expense-active",
            itemId: item.id,
            active: !item.active,
          }),
        );
        actions.append(enabled, duplicate);
        root.append(
          actions,
          node(
            document,
            "p",
            `対象：${{ self: "本人", partner: "相手", shared: "共同" }[item.scope]}`,
          ),
        );
        const categoryDetail = node(document, "details");
        categoryDetail.append(
          node(document, "summary", `共有カテゴリ：${category.name}`),
          node(
            document,
            "p",
            `この設定は「${category.name}」を使う全${String(items.filter((entry) => entry.categoryId === category.id).length)}件に適用されます。`,
          ),
        );
        const parts = createCategoryParts(category, rerender);
        categoryDetail.append(parts.form, parts.actions);
        root.append(categoryDetail);
        return root;
      }
    }
  }

  function renderSummary(
    main: HTMLElement,
    summary: Extract<
      ReturnType<typeof tryCalculateBudgetSummary>,
      { status: "calculated" }
    >["summary"],
  ): void {
    const section = node(options.document, "section");
    section.dataset.area = "result";
    section.append(node(options.document, "h3", "家計サマリー"));
    const grid = node(options.document, "div");
    grid.className = "summary-grid budget-totals";
    const cards: [string, string, string][] = [
      ["世帯手取り", yen(summary.householdIncomeYen), "household-income"],
      ["生活費合計", yen(summary.householdExpenseYen), "household-expense"],
      [
        "家計簿後の残額（投資可能額）",
        yen(summary.householdRemainingYen),
        "household-remaining",
      ],
      [
        "集計モード",
        summary.mode === "detailed" ? "詳細集計" : "簡易集計",
        "budget-mode",
      ],
      [
        "支出率",
        summary.spendingRatePercent === null
          ? "未計算"
          : `${summary.spendingRatePercent.toFixed(1)}%`,
        "spending-rate",
      ],
      [
        "支出状態",
        summary.overspent === null
          ? "未計算"
          : summary.overspent
            ? "支出超過"
            : "範囲内",
        "spending-status",
      ],
    ];
    for (const [label, value, testId] of cards) {
      const card = node(options.document, "article");
      card.className = "summary-card";
      card.dataset.testid = testId;
      card.append(
        node(options.document, "h4", label),
        node(options.document, "p", value),
      );
      if (label.includes("手残り") && value.startsWith("-"))
        card.append(node(options.document, "strong", "支出超過"));
      grid.append(card);
    }
    const members = node(options.document, "div");
    members.className = "summary-grid budget-members";
    for (const member of [summary.self, summary.partner]) {
      const card = node(options.document, "article");
      card.className = "summary-card member-summary";
      card.dataset.testid =
        member === summary.self ? "self-summary" : "partner-summary";
      card.append(
        node(
          options.document,
          "h4",
          `${member.displayName}${member.active ? "" : "（inactive）"}`,
        ),
      );
      card.append(
        node(options.document, "p", `手取り ${yen(member.incomeYen)}`),
      );
      card.append(
        node(options.document, "p", `負担額 ${yen(member.expenseYen)}`),
      );
      card.append(
        node(options.document, "p", `手残り ${yen(member.remainingYen)}`),
      );
      if (member.remainingYen !== null && member.remainingYen < 0)
        card.append(node(options.document, "strong", "支出超過"));
      if (member.unresolvedIncome)
        card.append(
          node(options.document, "strong", "連携値を解決できないため未計算"),
        );
      members.append(card);
    }
    section.append(grid);
    if (options.layout) {
      const people = node(options.document, "details");
      people.append(
        node(options.document, "summary", "本人・同居人の内訳"),
        members,
      );
      section.append(people);
    } else section.append(members);
    if (summary.mode === "detailed" && summary.categories.length > 0) {
      const table = node(options.document, "table");
      table.className = "summary-table";
      const caption = node(options.document, "caption", "カテゴリ別内訳");
      const head = node(options.document, "thead");
      const row = node(options.document, "tr");
      for (const label of ["カテゴリ", "月換算", "本人", "相手", "構成比"])
        row.append(node(options.document, "th", label));
      head.append(row);
      const body = node(options.document, "tbody");
      for (const category of summary.categories) {
        const categoryRow = node(options.document, "tr");
        for (const value of [
          category.name,
          yen(category.householdExpenseYen),
          yen(category.selfExpenseYen),
          yen(category.partnerExpenseYen),
          `${category.householdSharePercent.toFixed(1)}%`,
        ])
          categoryRow.append(node(options.document, "td", value));
        body.append(categoryRow);
      }
      table.append(caption, head, body);
      section.append(table);
    }
    main.append(section);
  }

  function renderOutOfRangeSummary(main: HTMLElement, detail: string): void {
    const section = node(options.document, "section");
    section.dataset.area = "result";
    section.append(node(options.document, "h3", "家計サマリー"));
    const status = node(
      options.document,
      "p",
      "計算範囲超過／未計算：保存データは変更していません。入力値を見直してください。",
    );
    status.dataset.testid = "calculation-status";
    status.setAttribute("role", "status");
    status.title = detail;
    section.append(status);
    main.append(section);
  }

  function renderHousehold(
    main: HTMLElement,
    performAction: (action: AppAction) => void,
    initialDate: string,
  ): (day: string) => void {
    const state = options.store.getState();
    const self = required(
      state.members.find((member) => member.role === "self"),
      "self is missing",
    );
    const partner = required(
      state.members.find((member) => member.role === "partner"),
      "partner is missing",
    );
    const selfTarget = required(
      state.incomeTargets.find((target) => target.memberId === self.id),
      "self income target is missing",
    );
    const partnerTarget = required(
      state.incomeTargets.find((target) => target.memberId === partner.id),
      "partner income target is missing",
    );
    const resolveIncome = options.layout
      ? resolveProjectedBudgetIncome(
          options.store.select((ledger) => ledger),
          options.takeHomeOptions,
        )
      : resolveFormalIncome;
    const selfResolved = resolveIncome(state, selfTarget.id, initialDate);
    const partnerResolved = resolveIncomeTarget(
      state,
      partnerTarget.id,
      initialDate,
    );
    const selfPolicy =
      state.budgetIncomePolicies.find(
        (policy) => policy.targetId === selfTarget.id,
      )?.mode ?? "legacy";
    const partnerPolicy =
      state.budgetIncomePolicies.find(
        (policy) => policy.targetId === partnerTarget.id,
      )?.mode ?? "legacy";
    const selfLinked =
      selfResolved.status === "selected" ||
      selfResolved.status === "broken-link";
    const partnerLinked =
      partnerResolved.status === "selected" ||
      partnerResolved.status === "broken-link";
    const section = node(options.document, "section");
    section.dataset.area = "input";
    section.append(node(options.document, "h3", "世帯・手取り設定"));
    const form = node(options.document, "form");
    form.className = "form-grid";
    const selfName = labeledTextArea(options.document, "本人表示名", {
      name: "self-name",
      value: displayNameToEditor(self.displayName),
    });
    const selfPolicySelect = labeledSelect(
      options.document,
      "本人手取りの連携方法",
      "self-income-policy",
      selfPolicy,
      [
        ["auto-take-home", "対象年の手取り計算から自動連携"],
        ["legacy", "従来の手動／個別連携"],
      ],
    );
    selfPolicySelect.select.addEventListener("change", () =>
      performAction({
        type: "set-budget-income-policy",
        targetId: selfTarget.id,
        mode: selfPolicySelect.select.value as "auto-take-home" | "legacy",
      }),
    );
    const selfIncome = labeledInput(options.document, "本人の月間手取り", {
      name: "self-income",
      numeric: {
        key: "budget-self-income",
        instance: selfTarget.id,
        isLocked,
        onLocalStep: () => {
          if (options.layout) form.requestSubmit();
        },
      },
      type: "number",
      value:
        selfResolved.status === "selected"
          ? String(selfResolved.valueYen)
          : selfResolved.status === "broken-link"
            ? ""
            : String(selfTarget.manualYen),
      placeholder: selfResolved.status === "broken-link" ? "未算出" : undefined,
      min: "0",
      step: "1",
      required: selfResolved.status !== "broken-link",
      readOnly: selfLinked,
    });
    const partnerMode = node(options.document, "label");
    const partnerCheckbox = node(options.document, "input");
    partnerCheckbox.type = "checkbox";
    partnerCheckbox.name = "partner-active";
    partnerCheckbox.checked = partner.active;
    partnerMode.append(
      partnerCheckbox,
      node(options.document, "span", "同棲モード"),
    );
    const partnerName = labeledTextArea(options.document, "相手表示名", {
      name: "partner-name",
      value: displayNameToEditor(partner.displayName),
    });
    const partnerPolicySelect = labeledSelect(
      options.document,
      "相手手取りの連携方法",
      "partner-income-policy",
      partnerPolicy,
      [
        ["auto-take-home", "対象年の手取り計算から自動連携"],
        ["legacy", "従来の手動／個別連携"],
      ],
    );
    partnerPolicySelect.select.addEventListener("change", () =>
      performAction({
        type: "set-budget-income-policy",
        targetId: partnerTarget.id,
        mode: partnerPolicySelect.select.value as "auto-take-home" | "legacy",
      }),
    );
    const partnerIncome = labeledInput(options.document, "相手の月間手取り", {
      name: "partner-income",
      numeric: {
        key: "budget-partner-income",
        instance: partnerTarget.id,
        isLocked,
      },
      type: "number",
      value:
        partnerResolved.status === "selected"
          ? String(partnerResolved.valueYen)
          : partnerResolved.status === "broken-link"
            ? ""
            : String(partnerTarget.manualYen),
      placeholder:
        partnerResolved.status === "broken-link" ? "未算出" : undefined,
      min: "0",
      step: "1",
      required: partnerResolved.status !== "broken-link",
      readOnly: partnerLinked,
    });
    let ratioEdited = false;
    const markRatioEdited = () => {
      ratioEdited = true;
    };
    const globalShare = labeledShareInput(
      options.document,
      "本人の既定負担割合（%）",
      "global-share",
      state.budget.burdenRatioBps,
      {
        key: "budget-global-share",
        hideStepEditor: Boolean(options.layout),
        onLocalStep: () => {
          markRatioEdited();
          if (options.layout) form.requestSubmit();
        },
        instance: "household",
        isLocked,
      },
    );
    globalShare.input.addEventListener("input", markRatioEdited);
    globalShare.setActive(true);
    let share = globalShare.wrapper;
    if (options.layout) {
      const presets = node(options.document, "div");
      presets.className = "budget-presets";
      presets.setAttribute("role", "group");
      presets.setAttribute("aria-label", "本人の既定負担割合");
      const savedRatio = state.budget.burdenRatioBps;
      globalShare.wrapper.hidden =
        savedRatio === 5_000 || savedRatio === 10_000;
      for (const [label, value] of [
        ["ひとり100%", 100],
        ["折半50%", 50],
        ["任意%", null],
      ] as const) {
        const button = node(options.document, "button", label);
        button.type = "button";
        button.setAttribute(
          "aria-pressed",
          String(
            value === null
              ? savedRatio !== 5_000 && savedRatio !== 10_000
              : savedRatio === value * 100,
          ),
        );
        button.addEventListener("click", () => {
          globalShare.wrapper.hidden = value !== null;
          for (const preset of presets.children)
            preset.setAttribute("aria-pressed", String(preset === button));
          if (value === null) {
            globalShare.input.focus();
            globalShare.input.select();
            return;
          }
          globalShare.input.value = String(value);
          markRatioEdited();
          form.requestSubmit();
        });
        presets.append(button);
      }
      share = node(options.document, "div");
      share.append(presets, globalShare.wrapper);
      selfIncome.wrapper.querySelector(".step-panel")?.remove();
      commitEditedInput(globalShare.input, () => {
        markRatioEdited();
        form.requestSubmit();
      });
      selfIncome.input.addEventListener("change", () => form.requestSubmit());
    }
    const layout = options.layout;
    const selfLinks = node(options.document, "div");
    // Without a layout both people share one block below the fields.
    const partnerLinks = layout ? node(options.document, "div") : selfLinks;
    const showLinks = (
      day: string,
      currentSelf: typeof selfResolved,
      currentPartner: typeof partnerResolved,
    ) => {
      if (selfLinked)
        selfLinks.append(
          node(
            options.document,
            "p",
            currentSelf.status === "selected"
              ? "本人手取りは給与・手取り計算から連携しています。"
              : "手取り計算で連携元を確認してください。",
          ),
        );
      if (currentSelf.status === "selected" && selfPolicy === "legacy") {
        const unlinkSelf = node(
          options.document,
          "button",
          "本人手取りの連携を解除",
        );
        unlinkSelf.type = "button";
        unlinkSelf.addEventListener("click", () =>
          performAction({
            type: "unlink-income",
            targetId: selfTarget.id,
            manualYen: currentSelf.valueYen,
            referenceDate: day,
          }),
        );
        selfLinks.append(unlinkSelf);
      }
      if (partnerLinked)
        partnerLinks.append(
          node(
            options.document,
            "p",
            currentPartner.status === "selected"
              ? "相手手取りは連携値のためread-onlyです。"
              : "相手手取りの連携を解決できません。",
          ),
        );
      if (currentPartner.status === "selected" && partnerPolicy === "legacy") {
        const unlinkPartner = node(
          options.document,
          "button",
          "相手手取りの連携を解除",
        );
        unlinkPartner.type = "button";
        unlinkPartner.addEventListener("click", () =>
          performAction({
            type: "unlink-income",
            targetId: partnerTarget.id,
            manualYen: currentPartner.valueYen,
            referenceDate: day,
          }),
        );
        partnerLinks.append(unlinkPartner);
      }
    };
    showLinks(initialDate, selfResolved, partnerResolved);
    const submit = node(options.document, "button", "世帯設定を保存");
    submit.type = "submit";
    if (!layout)
      form.append(
        selfName.wrapper,
        selfPolicySelect.wrapper,
        selfIncome.wrapper,
        partnerMode,
        partnerName.wrapper,
        partnerPolicySelect.wrapper,
        partnerIncome.wrapper,
        globalShare.wrapper,
        selfLinks,
        submit,
      );
    let selfNameTouched = false;
    let partnerNameTouched = false;
    selfName.input.addEventListener("input", () => {
      selfNameTouched = true;
    });
    partnerName.input.addEventListener("input", () => {
      partnerNameTouched = true;
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const bps = exactStorageInteger(globalShare.input.value, 100);
      if (bps === null) {
        globalShare.input.setCustomValidity(
          "負担割合は小数第2位まで入力してください。",
        );
        globalShare.input.reportValidity();
        globalShare.input.setCustomValidity("");
        return;
      }
      // A first confirmation changes adoption even when the number matches.
      // Skip repeats before dispatch so they cannot fall back to a full save.
      if (layout && ratioEdited) {
        const current = options.store.getState().budget;
        if (current.burdenRatioAdopted && current.burdenRatioBps === bps) {
          ratioEdited = false;
          return;
        }
      }
      const selfManualYen =
        selfLinked || (layout && ratioEdited)
          ? undefined
          : integerValue(selfIncome.input, "本人の月間手取り");
      if (selfManualYen === null) return;
      const partnerManualYen =
        partnerLinked || layout
          ? undefined
          : integerValue(partnerIncome.input, "相手の月間手取り");
      if (partnerManualYen === null) return;
      performAction({
        type: "update-household",
        selfName: selfNameTouched
          ? displayNameFromEditor(selfName.input.value)
          : self.displayName,
        partnerName: partnerNameTouched
          ? displayNameFromEditor(partnerName.input.value)
          : partner.displayName,
        partnerActive: partnerCheckbox.checked,
        selfManualYen,
        partnerManualYen,
        burdenRatioUpdate: ratioEdited
          ? { kind: "confirm", value: bps }
          : { kind: "unchanged" },
      });
    });
    section.append(form);
    main.append(
      layout
        ? layout.household({
            form,
            self: {
              name: selfName.wrapper,
              policy: selfPolicySelect.wrapper,
              income: selfIncome.wrapper,
              links: selfLinks,
            },
            partner: {
              name: partnerName.wrapper,
              policy: partnerPolicySelect.wrapper,
              income: partnerIncome.wrapper,
              links: partnerLinks,
            },
            partnerActive: partnerMode,
            partnerCheckbox,
            share,
            submit,
          })
        : section,
    );
    return (day) => {
      const currentSelf = resolveIncome(state, selfTarget.id, day);
      const currentPartner = resolveIncomeTarget(state, partnerTarget.id, day);
      for (const [field, resolved] of [
        [selfIncome.input, currentSelf],
        [partnerIncome.input, currentPartner],
      ] as const) {
        if (resolved.status === "manual") continue;
        field.value =
          resolved.status === "selected" ? String(resolved.valueYen) : "";
        field.placeholder = resolved.status === "broken-link" ? "未算出" : "";
        field.required = resolved.status !== "broken-link";
      }
      selfLinks.replaceChildren();
      partnerLinks.replaceChildren();
      showLinks(day, currentSelf, currentPartner);
    };
  }

  function renderMode(
    main: HTMLElement,
    performAction: (action: AppAction) => void,
  ): void {
    const section = node(options.document, "section");
    section.dataset.area = "input";
    section.append(node(options.document, "h3", "集計モード"));
    const { mode, simpleForm } = createMode(performAction);
    section.append(mode, simpleForm);
    main.append(section);
  }

  function createMode(performAction: (action: AppAction) => void): {
    mode: HTMLElement;
    simpleForm: HTMLFormElement;
  } {
    const rawState = options.store.getState();
    const provisionalSimple = isProvisionalSimple(rawState);
    const state = displayed();
    const fieldset = node(options.document, "fieldset");
    fieldset.append(node(options.document, "legend", "詳細／簡易モード"));
    for (const [value, label] of [
      ["detailed", "詳細集計"],
      ["simple", "簡易集計"],
    ] as const) {
      const wrapper = node(options.document, "label");
      const radio = node(options.document, "input");
      radio.type = "radio";
      radio.name = "budget-mode";
      radio.value = value;
      radio.checked = state.budget.mode === value;
      radio.addEventListener("change", () => {
        if (
          previewSimple ||
          (options.layout && value === "simple" && canPreviewSimple(state))
        ) {
          previewSimple = value === "simple";
          options.requestRender();
          return;
        }
        performAction({ type: "set-budget-mode", mode: value });
      });
      wrapper.append(radio, node(options.document, "span", label));
      fieldset.append(wrapper);
    }
    const simpleForm = node(options.document, "form");
    simpleForm.className = "inline-form";
    const simple = labeledInput(
      options.document,
      options.layout ? "月間生活費（負担割合の適用前）" : "月間世帯生活費",
      {
        name: "simple-expense",
        numeric: {
          key: "budget-simple-expense",
          onLocalStep: () => {
            if (options.layout) simpleForm.requestSubmit();
          },
          instance: "household",
          isLocked,
        },
        type: "number",
        value: String(state.budget.simpleMonthlyExpenseYen),
        min: "0",
        step: "1",
        required: true,
      },
    );
    if (provisionalSimple) {
      simple.input.classList.add("is-provisional");
      simpleForm.append(
        node(options.document, "small", "仮・未編集（初期値）"),
      );
    }
    simpleForm.append(simple.wrapper);
    const button = node(options.document, "button", "簡易生活費を保存");
    button.type = "submit";
    if (options.layout) {
      commitEditedInput(simple.input, () => simpleForm.requestSubmit());
    } else simpleForm.append(button);
    simpleForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const amountYen = integerValue(simple.input, "月間世帯生活費");
      if (amountYen === null) return;
      if (previewSimple) {
        const day = options.getReferenceDate();
        void options.store
          .write(() => {
            options.store.dispatch(
              { type: "set-simple-expense", amountYen },
              day,
            );
            options.store.dispatch(
              { type: "set-budget-mode", mode: "simple" },
              day,
            );
          })
          .then(
            () => {
              previewSimple = false;
              options.requestRender();
            },
            (error: unknown) => {
              ui.error =
                error instanceof Error ? error.message : "保存できませんでした";
              options.requestRender();
            },
          );
      } else performAction({ type: "set-simple-expense", amountYen });
    });
    return { mode: fieldset, simpleForm };
  }

  function renderCategories(
    main: HTMLElement,
    performAction: (action: AppAction) => void,
  ): void {
    const section = node(options.document, "section");
    section.append(node(options.document, "h3", "カテゴリ管理"));
    section.append(createCategoryForm(performAction));
    const list = node(options.document, "div");
    list.className = "entity-list";
    const categories = sortedCategories();
    if (categories.length === 0)
      list.append(
        node(options.document, "p", "最初にカテゴリを追加してください。"),
      );
    for (const category of categories)
      list.append(renderCategoryCard(category, performAction));
    section.append(list);
    main.append(section);
  }

  function sortedCategories(): Readonly<BudgetCategory>[] {
    return [...options.store.getState().budget.categories].sort(
      (a, b) =>
        Number(b.active) - Number(a.active) || a.sortOrder - b.sortOrder,
    );
  }

  function createCategoryForm(
    performAction: (action: AppAction) => void,
  ): HTMLFormElement {
    const state = options.store.getState();
    const form = node(options.document, "form");
    form.className = "form-grid";
    const name = labeledInput(options.document, "カテゴリ名", {
      name: "category-name",
      required: true,
    });
    const description = labeledInput(options.document, "カテゴリ説明", {
      name: "category-description",
    });
    const share = shareFields(
      options.document,
      "カテゴリ",
      "inherit",
      undefined,
      "budget-category-share",
      "new-category",
      isLocked,
    );
    form.append(name.wrapper, description.wrapper, share.fragment);
    const add = node(options.document, "button", "カテゴリを追加");
    add.type = "submit";
    form.append(add);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const mode = share.mode.value as ShareMode;
      const selfShareBasisPoints =
        mode === "custom" ? basisPoints(share.percentage) : undefined;
      if (selfShareBasisPoints === null) return;
      const category: BudgetCategory = {
        id: options.createId(),
        name: name.input.value,
        description: description.input.value,
        shareMode: mode,
        sortOrder: state.budget.categories.filter(
          (candidate) => candidate.active,
        ).length,
        active: true,
      };
      if (selfShareBasisPoints !== undefined)
        category.selfShareBasisPoints = selfShareBasisPoints;
      performAction({ type: "add-category", category });
    });
    return form;
  }

  function renderCategoryCard(
    category: Readonly<BudgetCategory>,
    performAction: (action: AppAction) => void,
  ): HTMLElement {
    const { actions, form, moveTarget, remove } = createCategoryParts(
      category,
      performAction,
    );
    const article = node(options.document, "article");
    article.className = "entity-card";
    article.append(node(options.document, "h4", category.name));
    article.append(
      node(options.document, "p", category.description || "説明なし"),
    );
    article.append(
      node(
        options.document,
        "p",
        category.active ? "状態：有効" : "状態：無効",
      ),
    );
    article.append(actions);
    const details = node(options.document, "details");
    details.append(node(options.document, "summary", "編集"), form);
    article.append(details);
    if (moveTarget) article.append(moveTarget);
    article.append(remove);
    return article;
  }

  function createCategoryParts(
    category: Readonly<BudgetCategory>,
    performAction: (action: AppAction) => void,
  ): BudgetCategoryParts {
    const state = options.store.getState();
    const actions = node(options.document, "div");
    actions.className = "button-row";
    const up = node(options.document, "button", `${category.name}を上へ`);
    up.disabled = !category.active || category.sortOrder === 0;
    up.addEventListener("click", () =>
      performAction({
        type: "move-category",
        categoryId: category.id,
        direction: "up",
      }),
    );
    const down = node(options.document, "button", `${category.name}を下へ`);
    down.disabled =
      !category.active ||
      category.sortOrder ===
        state.budget.categories.filter((candidate) => candidate.active).length -
          1;
    down.addEventListener("click", () =>
      performAction({
        type: "move-category",
        categoryId: category.id,
        direction: "down",
      }),
    );
    const toggle = node(
      options.document,
      "button",
      `${category.name}を${category.active ? "無効化" : "有効化"}`,
    );
    toggle.addEventListener("click", () =>
      performAction({
        type: "set-category-active",
        categoryId: category.id,
        active: !category.active,
      }),
    );
    actions.append(up, down, toggle);
    const edit = node(options.document, "form");
    edit.className = "form-grid compact";
    const name = labeledInput(options.document, `${category.name}の名前`, {
      name: "edit-category-name",
      value: category.name,
      required: true,
    });
    const description = labeledInput(
      options.document,
      `${category.name}の説明`,
      { name: "edit-category-description", value: category.description },
    );
    const share = shareFields(
      options.document,
      `${category.name}カテゴリ`,
      category.shareMode,
      category.selfShareBasisPoints,
      "budget-category-share",
      category.id,
      isLocked,
      undefined,
      Boolean(options.layout),
    );
    const save = node(options.document, "button", "カテゴリ編集を保存");
    save.type = "submit";
    edit.append(name.wrapper, description.wrapper, share.fragment);
    if (options.layout)
      edit.addEventListener("change", () => edit.requestSubmit());
    else edit.append(save);
    edit.addEventListener("submit", (event) => {
      event.preventDefault();
      const mode = share.mode.value as ShareMode;
      const selfShareBasisPoints =
        mode === "custom" ? basisPoints(share.percentage) : undefined;
      if (selfShareBasisPoints === null) return;
      performAction({
        type: "update-category",
        categoryId: category.id,
        changes: {
          name: name.input.value,
          description: description.input.value,
          shareMode: mode,
          selfShareBasisPoints,
        },
      });
    });
    const hasItems = state.budget.items.some(
      (item) => item.categoryId === category.id,
    );
    const moveTargets = state.budget.categories.filter(
      (candidate) => candidate.active && candidate.id !== category.id,
    );
    let moveTargetSelect: HTMLSelectElement | undefined;
    let moveTargetField: HTMLElement | null = null;
    if (hasItems && moveTargets.length > 0) {
      const moveTarget = labeledSelect(
        options.document,
        `${category.name}削除時の費目移動先`,
        "category-delete-target",
        required(moveTargets[0], "move target is missing").id,
        moveTargets.map(
          (target) => [target.id, target.name] as [string, string],
        ),
      );
      moveTargetSelect = moveTarget.select;
      moveTargetField = moveTarget.wrapper;
    }
    const deleteButton = node(
      options.document,
      "button",
      `${category.name}を削除`,
    );
    deleteButton.addEventListener("click", () => {
      if (!options.browserWindow.confirm(`${category.name}を削除しますか？`))
        return;
      let moveToCategoryId: string | undefined;
      if (hasItems) {
        if (!moveTargetSelect) {
          ui.error = "費目があるカテゴリにはactiveな移動先が必要です";
          options.requestRender();
          return;
        }
        moveToCategoryId = moveTargetSelect.value;
      }
      performAction({
        type: "delete-category",
        categoryId: category.id,
        moveToCategoryId,
      });
    });
    return {
      category,
      actions,
      form: edit,
      moveTarget: moveTargetField,
      remove: deleteButton,
    };
  }

  function renderExpenses(
    main: HTMLElement,
    performAction: (action: AppAction) => void,
  ): void {
    const state = options.store.getState();
    const section = node(options.document, "section");
    section.className = "budget-expenses";
    section.append(node(options.document, "h3", "費目管理"));
    const { activeCategories, items, categories } = selectExpenses();
    if (activeCategories.length > 0)
      section.append(renderExpenseForm(activeCategories, performAction));
    else
      section.append(
        node(
          options.document,
          "p",
          "費目を追加・編集するには、カテゴリを追加するか、既存のカテゴリを有効化してください。",
        ),
      );
    section.append(renderExpenseFilters());
    const list = node(options.document, "div");
    list.className = "entity-list expense-list";
    if (items.length === 0)
      list.append(
        node(
          options.document,
          "p",
          state.budget.items.length === 0
            ? "費目はまだありません。"
            : "条件に一致する費目はありません。",
        ),
      );
    for (const item of items)
      list.append(
        renderExpenseCard(
          item,
          required(
            categories.get(item.categoryId),
            "expense category is missing",
          ),
          activeCategories,
          performAction,
        ),
      );
    section.append(list);
    main.append(section);
  }

  function selectExpenses() {
    const state = options.store.getState();
    const activeCategories = state.budget.categories
      .filter((category) => category.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const categories = new Map(
      state.budget.categories.map((category) => [category.id, category]),
    );
    let items = state.budget.items.filter((item) => {
      const matchesSearch = item.purpose
        .toLocaleLowerCase("ja")
        .includes(ui.search.toLocaleLowerCase("ja"));
      const matchesCategory =
        ui.categoryFilter === "all" || item.categoryId === ui.categoryFilter;
      const matchesScope =
        ui.scopeFilter === "all" || item.scope === ui.scopeFilter;
      const matchesActive =
        ui.activeFilter === "all" ||
        item.active === (ui.activeFilter === "active");
      return matchesSearch && matchesCategory && matchesScope && matchesActive;
    });
    items = [...items].sort((left, right) => {
      if (ui.sort === "monthly") {
        return compareMonthlyExpense(left, right);
      }
      if (ui.sort === "category")
        return (categories.get(left.categoryId)?.name ?? "").localeCompare(
          categories.get(right.categoryId)?.name ?? "",
          "ja",
        );
      return left.purpose.localeCompare(right.purpose, "ja");
    });
    return { activeCategories, items, categories };
  }

  function renderExpenseForm(
    activeCategories: readonly Readonly<BudgetCategory>[],
    performAction: PerformAction,
    existing?: Readonly<ExpenseItem>,
    onAmountStep?: () => void,
  ): HTMLFormElement {
    const form = node(options.document, "form");
    form.className = "form-grid expense-form";
    const category = labeledSelect(
      options.document,
      "費目カテゴリ",
      "expense-category",
      required(activeCategories[0], "active category is missing").id,
      activeCategories.map((item) => [item.id, item.name] as [string, string]),
    );
    const purpose = labeledInput(options.document, "用途", {
      name: "expense-purpose",
      required: true,
    });
    const amount = labeledInput(options.document, "1回あたり出費", {
      name: "expense-amount",
      numeric: {
        key: "budget-expense-amount",
        instance: existing?.id ?? "new-expense",
        isLocked,
        ...(onAmountStep ? { onLocalStep: onAmountStep } : {}),
      },
      type: "number",
      min: existing ? "0" : "1",
      step: "1",
      required: !existing,
    });
    const cycle = labeledInput(options.document, "周期値", {
      name: "expense-cycle",
      type: "number",
      value: "1",
      min: "1",
      step: "1",
      required: true,
    });
    const unit = labeledSelect<CycleUnit>(
      options.document,
      "周期単位",
      "expense-unit",
      "month",
      [
        ["day", "日"],
        ["week", "週"],
        ["month", "月"],
        ["year", "年"],
      ],
    );
    const occurrences = labeledInput(options.document, "周期内回数", {
      name: "expense-occurrences",
      numeric: {
        key: "budget-expense-occurrences",
        instance: existing?.id ?? "new-expense",
        isLocked,
      },
      type: "number",
      value: "1",
      min: "1",
      step: "1",
      required: true,
    });
    const scope = labeledSelect<ExpenseScope>(
      options.document,
      "費目範囲",
      "expense-scope",
      existing?.scope ?? "shared",
      [
        ["shared", "共同"],
        ["self", "本人"],
        ["partner", "相手"],
      ],
    );
    const share = shareFields(
      options.document,
      "費目",
      existing?.shareMode ?? "inherit",
      existing?.selfShareBasisPoints,
      "budget-expense-share",
      existing?.id ?? "new-expense",
      isLocked,
      scope.select,
    );
    const cycleControl = numericField(
      {
        document: options.document,
        input: cycle.input,
        key: "budget-expense-cycle",
        instance: existing?.id ?? "new-expense",
        isLocked,
        label: "周期値",
        unit: () => unit.select.selectedOptions[0]?.textContent ?? "周期単位",
        unitSource: unit.select,
      },
      cycle.wrapper as HTMLLabelElement,
    );
    const memo = labeledInput(options.document, "メモ", {
      name: "expense-memo",
    });
    const monthCycle = options.layout
      ? renderMonthCycle(performAction, existing)
      : undefined;
    form.append(
      category.wrapper,
      purpose.wrapper,
      amount.wrapper,
      cycleControl,
      unit.wrapper,
      occurrences.wrapper,
      scope.wrapper,
      share.fragment,
      memo.wrapper,
    );
    if (options.layout) {
      for (const control of [
        cycleControl,
        unit.wrapper,
        occurrences.wrapper,
        scope.wrapper,
      ])
        control.hidden = true;
      if (monthCycle) amount.wrapper.after(monthCycle.fields);
    }
    const add = node(options.document, "button", "費目を追加");
    add.type = "submit";
    form.append(add);
    if (existing) return form;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const selectedScope = scope.select.value as ExpenseScope;
      const selectedShare =
        selectedScope === "shared"
          ? (share.mode.value as ShareMode)
          : "inherit";
      const selfShareBasisPoints =
        selectedShare === "custom" ? basisPoints(share.percentage) : undefined;
      if (selfShareBasisPoints === null) return;
      const amountYen = integerValue(amount.input, "1回あたり出費");
      if (amountYen === null) return;
      const cycleValue = monthCycle
        ? monthCycle.readMonths()
        : integerValue(cycle.input, "周期値");
      if (cycleValue === null) return;
      const occurrencesPerCycle = integerValue(occurrences.input, "周期内回数");
      if (occurrencesPerCycle === null) return;
      const item: ExpenseItem = {
        id: options.createId(),
        categoryId: category.select.value,
        purpose: purpose.input.value,
        kind: "living-expense",
        scope: selectedScope,
        amountYen,
        cycleValue,
        cycleUnit: unit.select.value as CycleUnit,
        occurrencesPerCycle,
        shareMode: selectedShare,
        source: { type: "manual" },
        memo: memo.input.value,
        active: true,
      };
      if (selfShareBasisPoints !== undefined)
        item.selfShareBasisPoints = selfShareBasisPoints;
      performAction(
        { type: "add-expense", item },
        options.layout ? options.requestRender : undefined,
      );
    });
    return form;
  }

  function renderMonthCycle(
    performAction: PerformAction,
    existing?: Readonly<ExpenseItem>,
  ) {
    const fields = node(options.document, "div");
    fields.className = "budget-month-cycle";
    const choices: [string, string][] = [
      ["monthly", "毎月"],
      ["interval", "Nか月ごと"],
    ];
    const legacy = existing !== undefined && existing.cycleUnit !== "month";
    if (legacy) choices.unshift(["legacy", formatFrequency(existing)]);
    const hasInterval =
      existing?.cycleUnit === "month" && existing.cycleValue > 1;
    const mode = labeledSelect(
      options.document,
      "周期",
      "expense-month-cycle",
      legacy ? "legacy" : hasInterval ? "interval" : "monthly",
      choices,
    );
    const months = labeledInput(options.document, "月数", {
      name: "expense-month-count",
      required: !existing,
      value: hasInterval ? String(existing.cycleValue) : "",
    });
    months.input.inputMode = "numeric";
    const updateVisibility = () => {
      const hidden = mode.select.value !== "interval";
      months.wrapper.hidden = hidden;
      // Existing rows validate this draft independently of other edits.
      months.input.disabled = hidden;
    };
    const readMonths = () =>
      mode.select.value === "monthly"
        ? 1
        : integerValue(months.input, "月数", 1);
    updateVisibility();
    fields.append(mode.wrapper, months.wrapper);
    mode.select.addEventListener("change", () => {
      updateVisibility();
      if (mode.select.value === "interval") months.input.focus();
    });
    if (existing) {
      const commit = () => {
        if (mode.select.value === "legacy") return;
        const cycleValue = readMonths();
        if (
          cycleValue === null ||
          (existing.cycleUnit === "month" && existing.cycleValue === cycleValue)
        )
          return;
        performAction(
          {
            type: "update-expense",
            itemId: existing.id,
            amountUpdate: { kind: "unchanged" },
            changes: { cycleUnit: "month", cycleValue },
          },
          options.requestRender,
        );
      };
      mode.select.addEventListener("change", () => {
        if (mode.select.value === "monthly") commit();
      });
      commitEditedInput(months.input, commit);
      months.input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        months.input.blur();
      });
    }
    return { fields, readMonths };
  }

  function renderExpenseFilters(): HTMLElement {
    const controls = node(options.document, "div");
    controls.className = "filter-grid";
    const search = labeledInput(options.document, "用途検索", {
      name: "expense-search",
      value: ui.search,
    });
    const categoryOptions: [string, string][] = [["all", "すべて"]];
    for (const category of options.store.getState().budget.categories)
      categoryOptions.push([category.id, category.name]);
    const category = labeledSelect(
      options.document,
      "カテゴリ絞り込み",
      "category-filter",
      ui.categoryFilter,
      categoryOptions,
    );
    const scope = labeledSelect(
      options.document,
      "scope絞り込み",
      "scope-filter",
      ui.scopeFilter,
      [
        ["all", "すべて"],
        ["shared", "共同"],
        ["self", "本人"],
        ["partner", "相手"],
      ],
    );
    const active = labeledSelect(
      options.document,
      "状態絞り込み",
      "active-filter",
      ui.activeFilter,
      [
        ["all", "すべて"],
        ["active", "有効"],
        ["inactive", "無効"],
      ],
    );
    const sort = labeledSelect(
      options.document,
      "並び替え",
      "expense-sort",
      ui.sort,
      [
        ["purpose", "用途"],
        ["category", "カテゴリ"],
        ["monthly", "月換算額"],
      ],
    );
    const captureSearchAndRender = (): void => {
      const selectionStart = search.input.selectionStart;
      const selectionEnd = search.input.selectionEnd;
      const selectionDirection = search.input.selectionDirection;
      ui.search = search.input.value;
      options.requestRender();
      const restored = options.document.querySelector<HTMLInputElement>(
        'input[name="expense-search"]',
      );
      if (!restored) return;
      restored.focus();
      if (selectionStart !== null && selectionEnd !== null) {
        restored.setSelectionRange(
          selectionStart,
          selectionEnd,
          selectionDirection ?? undefined,
        );
      }
    };
    let composing = false;
    search.input.addEventListener("compositionstart", () => {
      composing = true;
    });
    search.input.addEventListener("compositionend", () => {
      composing = false;
      captureSearchAndRender();
    });
    search.input.addEventListener("input", () => {
      ui.search = search.input.value;
      if (!composing) captureSearchAndRender();
    });
    const updateFilters = (): void => {
      ui.categoryFilter = category.select.value;
      ui.scopeFilter = scope.select.value as BudgetUiState["scopeFilter"];
      ui.activeFilter = active.select.value as BudgetUiState["activeFilter"];
      ui.sort = sort.select.value as BudgetUiState["sort"];
      options.requestRender();
    };
    category.select.addEventListener("change", updateFilters);
    scope.select.addEventListener("change", updateFilters);
    active.select.addEventListener("change", updateFilters);
    sort.select.addEventListener("change", updateFilters);
    controls.append(
      search.wrapper,
      category.wrapper,
      scope.wrapper,
      active.wrapper,
      sort.wrapper,
    );
    return controls;
  }

  function renderExpenseCard(
    item: Readonly<ExpenseItem>,
    category: Readonly<BudgetCategory>,
    activeCategories: readonly Readonly<BudgetCategory>[],
    performAction: (action: AppAction) => void,
  ): HTMLElement {
    const article = node(options.document, "article");
    article.className = "entity-card";
    article.append(node(options.document, "h4", item.purpose));
    article.append(node(options.document, "p", `カテゴリ：${category.name}`));
    article.append(
      node(options.document, "p", `頻度：${formatFrequency(item)}`),
    );
    article.append(
      node(
        options.document,
        "p",
        (() => {
          const monthly = monthlyExpenseRoundedYenOrNull(item);
          return monthly === null
            ? "月換算：計算範囲超過／未計算"
            : `月換算：${yen(monthly)}`;
        })(),
      ),
    );
    article.append(
      node(
        options.document,
        "p",
        `範囲：${item.scope}／状態：${item.active ? "有効" : "無効"}`,
      ),
    );
    const { actions, form } = createExpenseParts(
      item,
      category,
      activeCategories,
      performAction,
    );
    article.append(actions);
    if (!form) return article;
    const details = node(options.document, "details");
    details.append(node(options.document, "summary", "編集"), form);
    article.append(details);
    return article;
  }

  function createExpenseParts(
    item: Readonly<ExpenseItem>,
    category: Readonly<BudgetCategory>,
    activeCategories: readonly Readonly<BudgetCategory>[],
    performAction: PerformAction,
  ): BudgetExpenseParts {
    const row = node(options.document, "div");
    row.className = "button-row";
    const duplicate = node(options.document, "button", `${item.purpose}を複製`);
    duplicate.disabled = activeCategories.length === 0;
    duplicate.addEventListener("click", () =>
      performAction({
        type: "duplicate-expense",
        itemId: item.id,
        newId: options.createId(),
      }),
    );
    const toggle = node(
      options.document,
      "button",
      `${item.purpose}を${item.active ? "無効化" : "有効化"}`,
    );
    toggle.addEventListener("click", () =>
      performAction({
        type: "set-expense-active",
        itemId: item.id,
        active: !item.active,
      }),
    );
    const remove = node(options.document, "button", `${item.purpose}を削除`);
    remove.addEventListener("click", () => {
      if (options.browserWindow.confirm(`${item.purpose}を削除しますか？`))
        performAction({ type: "delete-expense", itemId: item.id });
    });
    row.append(duplicate, toggle);
    if (activeCategories.length === 0)
      return { item, category, actions: row, remove, form: null };

    let amountEdited = false;
    const markAmountEdited = () => {
      amountEdited = true;
    };
    const replacement = renderExpenseForm(
      activeCategories,
      performAction,
      item,
      () => {
        markAmountEdited();
        if (options.layout) replacement.requestSubmit();
      },
    );
    required(
      replacement.querySelector<HTMLSelectElement>('[name="expense-category"]'),
      "category control is missing",
    ).value = item.categoryId;
    required(
      replacement.querySelector<HTMLInputElement>('[name="expense-purpose"]'),
      "purpose control is missing",
    ).value = item.purpose;
    const amount = required(
      replacement.querySelector<HTMLInputElement>('[name="expense-amount"]'),
      "amount control is missing",
    );
    amount.value = item.amountYen === null ? "" : String(item.amountYen);
    amount.addEventListener("input", markAmountEdited);
    required(
      replacement.querySelector<HTMLInputElement>('[name="expense-cycle"]'),
      "cycle control is missing",
    ).value = String(item.cycleValue);
    required(
      replacement.querySelector<HTMLSelectElement>('[name="expense-unit"]'),
      "unit control is missing",
    ).value = item.cycleUnit;
    replacement
      .querySelector('[name="expense-unit"]')
      ?.dispatchEvent(new Event("change"));
    required(
      replacement.querySelector<HTMLInputElement>(
        '[name="expense-occurrences"]',
      ),
      "occurrences control is missing",
    ).value = String(item.occurrencesPerCycle);
    required(
      replacement.querySelector<HTMLInputElement>('[name="expense-memo"]'),
      "memo control is missing",
    ).value = item.memo;
    required(
      replacement.querySelector('button[type="submit"]'),
      "edit submit is missing",
    ).textContent = "費目編集を保存";
    if (options.layout) {
      replacement.querySelector('button[type="submit"]')?.remove();
      let dirty = false;
      const isCycleEditor = (event: Event) =>
        event.target instanceof Element &&
        event.target.closest(".budget-month-cycle") !== null;
      replacement.addEventListener("input", (event) => {
        if (isCycleEditor(event)) return;
        dirty = true;
      });
      replacement.addEventListener("change", (event) => {
        if (!isCycleEditor(event) && event.target instanceof HTMLSelectElement)
          replacement.requestSubmit();
      });
      replacement.addEventListener("focusout", (event) => {
        if (
          !dirty ||
          isCycleEditor(event) ||
          !(event.target instanceof HTMLInputElement)
        )
          return;
        dirty = false;
        replacement.requestSubmit();
      });
      if (item.origin === "provisional") {
        amount.classList.add("is-provisional");
        amount.title = "未編集（初期値）";
      }
    }
    replacement.addEventListener("submit", (event) => {
      event.preventDefault();
      const categoryId = required(
        replacement.querySelector<HTMLSelectElement>(
          '[name="expense-category"]',
        ),
        "category control is missing",
      ).value;
      const purpose = required(
        replacement.querySelector<HTMLInputElement>('[name="expense-purpose"]'),
        "purpose control is missing",
      ).value;
      let amountYen: number | null = null;
      if (amountEdited) {
        if (amount.validity.badInput) return;
        if (options.layout || amount.value !== "") {
          amountYen = integerValue(
            amount,
            "1回あたり出費",
            options.layout ? 1 : undefined,
          );
          if (amountYen === null) return;
        }
      }
      const cycleValue = integerValue(
        required(
          replacement.querySelector<HTMLInputElement>('[name="expense-cycle"]'),
          "cycle control is missing",
        ),
        "周期値",
      );
      if (cycleValue === null) return;
      const cycleUnit = required(
        replacement.querySelector<HTMLSelectElement>('[name="expense-unit"]'),
        "unit control is missing",
      ).value as CycleUnit;
      const occurrencesPerCycle = integerValue(
        required(
          replacement.querySelector<HTMLInputElement>(
            '[name="expense-occurrences"]',
          ),
          "occurrences control is missing",
        ),
        "周期内回数",
      );
      if (occurrencesPerCycle === null) return;
      const scope = required(
        replacement.querySelector<HTMLSelectElement>('[name="expense-scope"]'),
        "scope control is missing",
      ).value as ExpenseScope;
      const shareMode =
        scope === "shared"
          ? (required(
              replacement.querySelector<HTMLSelectElement>(
                '[name="費目-share-mode"]',
              ),
              "share control is missing",
            ).value as ShareMode)
          : "inherit";
      const selfShareBasisPoints =
        shareMode === "custom"
          ? basisPoints(
              required(
                replacement.querySelector<HTMLInputElement>(
                  '[name="費目-self-share"]',
                ),
                "share percentage is missing",
              ),
            )
          : undefined;
      if (selfShareBasisPoints === null) return;
      const memo = required(
        replacement.querySelector<HTMLInputElement>('[name="expense-memo"]'),
        "memo control is missing",
      ).value;
      performAction(
        {
          type: "update-expense",
          itemId: item.id,
          amountUpdate: amountEdited
            ? { kind: "confirm", value: amountYen }
            : { kind: "unchanged" },
          changes: {
            categoryId,
            purpose,
            scope,
            cycleValue,
            cycleUnit,
            occurrencesPerCycle,
            shareMode,
            selfShareBasisPoints,
            memo,
            active: item.active,
          },
        },
        options.layout && amountEdited ? options.requestRender : undefined,
      );
    });
    return { item, category, actions: row, remove, form: replacement };
  }
}

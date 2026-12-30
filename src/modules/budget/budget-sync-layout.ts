import { bindInlineHelp, helpIcon } from "../../app/inline-help";
import { budgetDisplayRemaining } from "../initial-projection";
import {
  formatFrequency,
  monthlyExpenseRoundedYenOrNull,
  tryCalculateBudgetSummary,
} from "../../domain/budget";
import type { ExpenseScope } from "../../domain/state";
import type {
  BudgetCategoryParts,
  BudgetExpenseParts,
  BudgetLayout,
} from "./budget-view";

const scopeLabels: Record<ExpenseScope, string> = {
  shared: "共同",
  self: "本人",
  partner: "相手",
};
const outOfRange = "計算範囲超過／未計算";

const yen = (value: number | null) =>
  value === null ? "未計算" : `${value.toLocaleString("ja-JP")}円`;

/**
 * Blocks the user opened. A save or a filter redraws the whole screen, so they
 * are kept outside it until the screen is left. Never saved.
 */
const opened = new Map<string, boolean>();
const watched = new WeakSet<Document>();
function forgetOnLeave(document: Document): void {
  if (watched.has(document)) return;
  watched.add(document);
  document.defaultView?.addEventListener("hashchange", () => {
    opened.clear();
  });
}

/** Compact household screen of the synced web version. */
export function createBudgetSyncLayout(document: Document): BudgetLayout {
  forgetOnLeave(document);

  function node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function fold(
    key: string,
    className: string,
    title: string | readonly HTMLElement[],
    contents: readonly (HTMLElement | null)[],
    initiallyOpen = false,
  ): HTMLDetailsElement {
    const details = node("details", className);
    const summary = node("summary");
    if (typeof title === "string") summary.textContent = title;
    else summary.append(...title);
    details.append(summary, ...contents.filter((element) => element !== null));
    details.open = opened.get(key) ?? initiallyOpen;
    // Before "toggle", which is late: a redraw may come first.
    summary.addEventListener("click", (event) => {
      if (!event.defaultPrevented) opened.set(key, !details.open);
    });
    // Opened without a click: an invalid field, or a search in the page.
    details.addEventListener("toggle", () => {
      if (details.open !== (opened.get(key) ?? initiallyOpen))
        opened.set(key, details.open);
    });
    return details;
  }

  /** The browser cannot point at an invalid field inside a closed block. */
  function revealInvalid(root: HTMLElement): void {
    root.addEventListener(
      "invalid",
      (event) => {
        let element = event.target instanceof Element ? event.target : null;
        while (element && element !== root) {
          if (element instanceof HTMLDetailsElement) element.open = true;
          element = element.parentElement;
        }
      },
      true,
    );
  }

  /** Focused fields scroll clear of the fixed summary, whatever its height. */
  function reserveHeight(bar: HTMLElement): void {
    const name = "--budget-bar-height";
    let scroller: HTMLElement | null = null;
    // Also called when the bar is removed: its size becomes zero.
    const observer = new ResizeObserver(() => {
      if (bar.isConnected) {
        scroller = bar.closest("main");
        const height = Math.ceil(bar.getBoundingClientRect().height);
        scroller?.style.setProperty(name, `${String(height)}px`);
        return;
      }
      observer.disconnect();
      if (scroller?.querySelector(".budget-bar")) return;
      scroller?.style.removeProperty(name);
      if (scroller?.getAttribute("style") === "")
        scroller.removeAttribute("style");
    });
    observer.observe(bar);
  }

  function figure(testId: string, label: string, value: string) {
    const element = node("div", "budget-figure");
    element.dataset.testid = testId;
    element.append(node("span", "", label), node("strong", "", value));
    return element;
  }

  function tag(text: string, alert = false, testId?: string) {
    const element = node("span", alert ? "budget-tag is-alert" : "budget-tag");
    element.textContent = text;
    if (testId) element.dataset.testid = testId;
    return element;
  }

  /**
   * The mock shows only name/amount/cycle/delete inline; the rest folds.
   * Moved (not hidden) out of the flat row, so they show once the fold opens.
   */
  function advancedExpenseFields(form: HTMLFormElement): HTMLElement[] {
    const advanced: HTMLElement[] = [];
    for (const name of [
      "expense-category",
      "expense-purpose",
      "expense-memo",
      "費目-share-mode",
      "費目-self-share",
    ]) {
      const field = form.querySelector(`[name="${name}"]`);
      const wrapper = field?.closest(".numeric-field, label");
      if (wrapper instanceof HTMLElement) advanced.push(wrapper);
    }
    return advanced;
  }

  function expenseRow(
    { item, category, actions, remove, form }: BudgetExpenseParts,
    showCategory: boolean,
  ): HTMLElement {
    const monthly = monthlyExpenseRoundedYenOrNull(item);
    const row = node("div", "budget-row budget-expense");
    row.setAttribute("role", "row");
    const name = node("h5", "budget-expense-name", item.purpose);
    name.setAttribute("role", "cell");
    row.append(name);
    if (!item.active) row.append(tag("無効"));
    if (form) {
      const advanced = advancedExpenseFields(form);
      const amount = form.querySelector(
        '[data-numeric-key="budget-expense-amount"]',
      );
      amount?.classList.add("budget-expense-amount");
      amount?.setAttribute("role", "cell");
      form.querySelector(".budget-month-cycle")?.setAttribute("role", "cell");
      row.append(form);
      const detail = fold(
        `expense-manage:${item.id}`,
        "budget-fold budget-manage",
        "詳細を編集",
        [...advanced, actions],
      );
      detail
        .querySelector("summary")
        ?.setAttribute("aria-label", `${item.purpose}の詳細を編集`);
      form.append(detail);
    } else {
      const amount = node("span", "budget-expense-amount", yen(item.amountYen));
      amount.setAttribute("role", "cell");
      row.append(amount, actions);
    }
    remove.classList.add("budget-row-remove");
    remove.setAttribute("aria-label", remove.textContent);
    remove.textContent = "×";
    row.append(
      remove,
      node(
        "span",
        "budget-row-amount",
        monthly === null ? outOfRange : yen(monthly),
      ),
      node(
        "span",
        "budget-row-note budget-expense-description",
        [
          ...(showCategory ? [category.name] : []),
          item.cycleUnit === "month" && item.cycleValue === 1
            ? item.occurrencesPerCycle === 1
              ? "毎月"
              : `毎月${String(item.occurrencesPerCycle)}回`
            : formatFrequency(item),
          scopeLabels[item.scope],
        ].join("・"),
      ),
    );
    return row;
  }

  function categoryRow(
    { category, actions, form, moveTarget, remove }: BudgetCategoryParts,
    amount: string,
    expenses: readonly BudgetExpenseParts[],
    count: number,
    filtered: boolean,
  ): HTMLElement {
    const about = node("span", "budget-row-note", `${String(count)}件`);
    if (!category.active) about.append(" ", tag("無効"));
    const list = node("div", "budget-rows");
    if (count === 0)
      list.append(node("p", "budget-note", "費目はまだありません。"));
    else if (filtered)
      list.append(
        node(
          "p",
          "budget-note",
          "絞り込み・並び替え中の費目は上の一覧にあります。",
        ),
      );
    else list.append(...expenses.map((item) => expenseRow(item, false)));
    const manage = fold(
      `category-edit:${category.id}`,
      "budget-fold budget-manage",
      "カテゴリの編集・並べ替え・削除",
      [form, actions, moveTarget, remove],
    );
    manage
      .querySelector("summary")
      ?.setAttribute("aria-label", `${category.name}の編集・並べ替え・削除`);
    return fold(
      `category:${category.id}`,
      "budget-row budget-category",
      [
        node("h4", "", category.name),
        about,
        node("span", "budget-row-amount", amount),
      ],
      [
        category.description
          ? node("p", "budget-note", category.description)
          : null,
        list,
        manage,
      ],
      true,
    );
  }

  return {
    summary(result, status, ratio) {
      const section = node("section", "budget-summary");
      section.dataset.area = "result";
      section.setAttribute("aria-label", "家計サマリー");
      const bar = node("div", "budget-bar");
      const figures = node("div", "budget-figures");
      const tags = node("div", "budget-tags");
      const summary = result.status === "calculated" ? result.summary : null;
      const household = summary?.partner.active;
      figures.append(
        figure(
          "household-income",
          household ? "世帯手取り（月）" : "手取り（月）",
          yen(
            (household
              ? summary.householdIncomeYen
              : summary?.self.incomeYen) ?? null,
          ),
        ),
        figure(
          "household-expense",
          household ? "世帯生活費合計" : "生活費合計",
          yen(
            (household
              ? summary.householdExpenseYen
              : summary?.self.expenseYen) ?? null,
          ),
        ),
        figure(
          "household-remaining",
          household ? "世帯の月の余り" : "月の余り",
          yen(budgetDisplayRemaining(summary)),
        ),
      );
      if (summary) {
        if (ratio !== 10000)
          figures.children[1]?.append(
            tag("負担割合 " + String(ratio / 100) + "%（共有費の既定）"),
          );
        const missingIncome = household
          ? summary.householdIncomeYen === null
          : summary.self.unresolvedIncome;
        if (missingIncome) {
          tags.append(tag("手取り未計算", true));
          const reasons = new Set(
            [
              summary.self.incomeReason,
              household ? summary.partner.incomeReason : undefined,
            ].filter((reason) => reason !== undefined),
          );
          for (const reason of reasons) tags.append(tag(reason, true));
          if (household && summary.self.incomeYen !== null)
            tags.append(
              tag(
                `本人 手取り ${yen(summary.self.incomeYen)} ／ 生活費 ${yen(summary.self.expenseYen)} ／ 余り ${yen(summary.self.remainingYen)}`,
              ),
            );
        } else if (
          household ? summary.overspent : (summary.self.remainingYen ?? 0) < 0
        )
          tags.append(tag("支出超過", true));
      } else if (result.status === "out-of-range") {
        const warning = tag(outOfRange, true, "calculation-status");
        warning.setAttribute("role", "status");
        warning.title = result.message;
        tags.append(warning);
      }
      // In the fixed summary, so that a refused save is seen from any field.
      tags.append(status);
      bar.append(figures, tags);
      reserveHeight(bar);
      section.append(bar);
      return section;
    },
    household({ form, self, share }) {
      const section = node("section", "budget-section");
      revealInvalid(section);
      self.links.classList.add("budget-links");
      form.append(
        fold("share", "budget-fold", "負担割合", [share]),
        fold("income", "budget-fold", "手取り連携・計上日の設定", [
          self.policy,
          self.income,
          self.links,
        ]),
      );
      section.append(form);
      return section;
    },
    spending(parts) {
      const { state, filtered } = parts;
      const simple = state.budget.mode === "simple";
      const section = node("section", "budget-section");
      revealInvalid(section);
      const heading = node("div", "budget-heading");
      parts.mode.classList.add("budget-mode");
      heading.append(parts.mode);
      section.append(heading);

      // Saved category amounts, also while the simple total is in use.
      const detailed = tryCalculateBudgetSummary({
        ...state,
        budget: { ...state.budget, mode: "detailed" },
      });
      const amounts =
        detailed.status === "calculated"
          ? new Map(
              detailed.summary.categories.map((category) => [
                category.categoryId,
                detailed.summary.partner.active
                  ? category.householdExpenseYen
                  : category.selfExpenseYen,
              ]),
            )
          : null;

      const tools = node("div", "budget-tools");
      tools.append(
        fold(
          "add-category",
          "budget-fold",
          "カテゴリを追加する",
          [parts.categoryForm],
          false,
        ),
        fold("add-expense", "budget-fold", "費目を追加する", [
          parts.expenseForm ??
            node(
              "p",
              "budget-note",
              "費目を追加・編集するには、カテゴリを追加するか、既存のカテゴリを有効化してください。",
            ),
        ]),
        fold("filters", "budget-fold", "費目の検索・絞り込み・並び替え", [
          parts.filters,
        ]),
      );
      const list = node("div", "budget-rows budget-expense-table");
      list.setAttribute("role", "table");
      list.setAttribute("aria-label", "費目リスト");
      const columns = node("div", "budget-expense budget-expense-header");
      columns.setAttribute("role", "row");
      for (const label of ["費目名", "金額", "周期", "月負担", "削除"]) {
        const cell = node("span", "", label);
        cell.setAttribute("role", "columnheader");
        columns.append(cell);
      }
      list.append(columns, ...parts.initialRows);
      for (const entry of parts.categories) {
        const { id, active } = entry.category;
        list.append(
          categoryRow(
            entry,
            !active
              ? "集計外"
              : amounts
                ? yen(amounts.get(id) ?? 0)
                : outOfRange,
            parts.expenses.filter(({ item }) => item.categoryId === id),
            state.budget.items.filter((item) => item.categoryId === id).length,
            filtered,
          ),
        );
      }
      const details: HTMLElement[] = [];
      if (filtered) {
        // One list in the chosen order, across the categories.
        const matches = node("div", "budget-rows budget-matches");
        matches.append(
          node(
            "p",
            "budget-note",
            parts.expenses.length === 0
              ? "条件に一致する費目はありません。"
              : `条件に一致する費目 ${String(parts.expenses.length)}件`,
          ),
          ...parts.expenses.map((item) => expenseRow(item, true)),
        );
        details.push(matches);
      }
      details.push(list);
      parts.simpleForm.classList.add("budget-simple");
      if (simple) section.append(parts.simpleForm);
      else {
        const help = helpIcon(document, "月割りの使い方");
        help.classList.add("budget-cycle-help");
        const panel = node(
          "p",
          "",
          "家計簿は月割り、貯金表は発生月。重複入力しない。",
        );
        panel.id = "budget-month-cycle-help";
        bindInlineHelp(help, panel, opened.get(panel.id), (open) => {
          opened.set(panel.id, open);
        });
        heading.append(help);
        section.append(panel);
        parts.categoryForm
          .querySelectorAll(".step-panel")
          .forEach((panel) => panel.remove());
        section.append(...details, tools);
      }
      return section;
    },
  };
}

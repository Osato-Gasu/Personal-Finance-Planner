import {
  formatFrequency,
  monthlyExpenseRoundedYenOrNull,
  tryCalculateBudgetSummary,
  type BudgetSummary,
} from "../../domain/budget";
import type { ExpenseScope } from "../../domain/state";
import type {
  BudgetCategoryParts,
  BudgetExpenseParts,
  BudgetLayout,
  BudgetPersonParts,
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

  function supplement(summary: BudgetSummary): HTMLDetailsElement {
    const rate = figure(
      "spending-rate",
      "支出率",
      summary.spendingRatePercent === null
        ? "未計算"
        : `${summary.spendingRatePercent.toFixed(1)}%`,
    );
    const table = (caption: string, labels: readonly string[]) => {
      const element = node("table", "budget-table");
      const head = node("tr");
      for (const label of labels) {
        const cell = node("th", "", label);
        cell.scope = "col";
        head.append(cell);
      }
      const thead = node("thead");
      thead.append(head);
      const body = node("tbody");
      element.append(node("caption", "", caption), thead, body);
      const scroll = node("div", "budget-table-scroll");
      scroll.append(element);
      return { scroll, body };
    };
    const people = table("人物別", ["", "手取り", "負担額", "手残り"]);
    for (const [testId, person] of [
      ["self-summary", summary.self],
      ["partner-summary", summary.partner],
    ] as const) {
      const row = node("tr");
      row.dataset.testid = testId;
      const name = node(
        "th",
        "",
        `${person.displayName}${person.active ? "" : "（inactive）"}`,
      );
      name.scope = "row";
      row.append(
        name,
        node("td", "", yen(person.incomeYen)),
        node("td", "", yen(person.expenseYen)),
        node("td", "", yen(person.remainingYen)),
      );
      people.body.append(row);
    }
    const contents: HTMLElement[] = [rate, people.scroll];
    if (summary.mode === "detailed" && summary.categories.length > 0) {
      const categories = table("カテゴリ別内訳", [
        "カテゴリ",
        "月換算",
        "本人",
        "相手",
        "構成比",
      ]);
      for (const category of summary.categories) {
        const row = node("tr");
        const name = node("th", "", category.name);
        name.scope = "row";
        row.append(
          name,
          node("td", "", yen(category.householdExpenseYen)),
          node("td", "", yen(category.selfExpenseYen)),
          node("td", "", yen(category.partnerExpenseYen)),
          node("td", "", `${category.householdSharePercent.toFixed(1)}%`),
        );
        categories.body.append(row);
      }
      contents.push(categories.scroll);
    }
    return fold(
      "supplement",
      "budget-fold",
      "支出率・人物別・カテゴリ別の内訳",
      contents,
    );
  }

  function person(parts: BudgetPersonParts): readonly HTMLElement[] {
    parts.links.classList.add("budget-links");
    // One line until a longer name needs more.
    for (const area of parts.name.querySelectorAll("textarea")) area.rows = 1;
    return [parts.name, parts.policy, parts.income, parts.links];
  }

  function expenseRow(
    { item, category, actions, form }: BudgetExpenseParts,
    showCategory: boolean,
  ): HTMLElement {
    const monthly = monthlyExpenseRoundedYenOrNull(item);
    const about = node(
      "span",
      "budget-row-note",
      [
        ...(showCategory ? [category.name] : []),
        formatFrequency(item),
        scopeLabels[item.scope],
      ].join("・"),
    );
    if (!item.active) about.append(" ", tag("無効"));
    return fold(
      `expense:${item.id}`,
      "budget-row budget-expense",
      [
        node("h5", "", item.purpose),
        about,
        node(
          "span",
          "budget-row-amount",
          monthly === null ? outOfRange : yen(monthly),
        ),
      ],
      [form, actions],
    );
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
    );
  }

  return {
    summary(result, status) {
      const section = node("section", "budget-summary");
      section.dataset.area = "result";
      section.setAttribute("aria-label", "家計サマリー");
      const bar = node("div", "budget-bar");
      const figures = node("div", "budget-figures");
      const tags = node("div", "budget-tags");
      const summary = result.status === "calculated" ? result.summary : null;
      figures.append(
        figure(
          "household-income",
          "世帯手取り",
          yen(summary?.householdIncomeYen ?? null),
        ),
        figure(
          "household-expense",
          "生活費合計",
          yen(summary?.householdExpenseYen ?? null),
        ),
        figure(
          "household-remaining",
          "家計簿後の残額（投資可能額）",
          yen(summary?.householdRemainingYen ?? null),
        ),
      );
      if (summary) {
        tags.append(
          tag(
            summary.mode === "detailed" ? "詳細集計" : "簡易集計",
            false,
            "budget-mode",
          ),
          tag(
            summary.overspent === null
              ? "支出状態 未計算"
              : summary.overspent
                ? "支出超過"
                : "範囲内",
            summary.overspent !== false,
            "spending-status",
          ),
        );
        for (const [label, member] of [
          ["本人", summary.self],
          ["相手", summary.partner],
        ] as const) {
          if (!member.active) continue;
          if (member.unresolvedIncome)
            tags.append(tag(`${label}：連携を解決できず未計算`, true));
          else if (member.remainingYen !== null && member.remainingYen < 0)
            tags.append(tag(`${label}：支出超過`, true));
        }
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
      section.append(
        summary
          ? supplement(summary)
          : node(
              "p",
              "budget-note",
              "保存データは変更していません。入力値を見直してください。",
            ),
      );
      return section;
    },

    household({
      form,
      self,
      partner,
      partnerActive,
      partnerCheckbox,
      share,
      submit,
    }) {
      const section = node("section", "budget-section");
      section.dataset.area = "input";
      revealInvalid(section);
      form.className = "budget-household";
      const common = node("div", "budget-household-common");
      common.append(partnerActive, share);
      const people = node("div", "budget-people");
      const selfGroup = node("div", "budget-person");
      selfGroup.setAttribute("role", "group");
      selfGroup.setAttribute("aria-label", "本人");
      selfGroup.append(node("h4", "", "本人"), ...person(self));
      // Off only folds it: the saved partner settings stay in the form.
      const partnerGroup = node("details", "budget-person");
      const partnerTitle = node("summary");
      partnerGroup.append(partnerTitle, ...person(partner));
      const follow = () => {
        partnerGroup.open = partnerCheckbox.checked;
        partnerTitle.textContent = partnerCheckbox.checked
          ? "相手"
          : "相手（同棲モードOFF・内容は保持）";
      };
      partnerCheckbox.addEventListener("change", follow);
      follow();
      people.append(selfGroup, partnerGroup);
      form.append(common, people, submit);
      const help = fold("help", "budget-fold", "割合・連携・残額の見方", [
        node(
          "p",
          "budget-note",
          "負担割合は共同費だけに使い、費目、カテゴリ、世帯の既定の順に優先します。相手の割合は100%との差です。本人・相手の個人費には使いません。",
        ),
        node(
          "p",
          "budget-note",
          "自動連携は、対象年の有効な手取り計算が1件だけ完成しているときに使います。0件・複数・未計算のときは0円にせず未計算と表示します。",
        ),
        node(
          "p",
          "budget-note",
          "家計簿後の残額は投資に回せる上限の目安で、自動では投資しません。",
        ),
      ]);
      section.append(node("h3", "", "世帯・手取り設定"), form, help);
      return section;
    },

    spending(parts) {
      const { state, filtered } = parts;
      const simple = state.budget.mode === "simple";
      const section = node("section", "budget-section");
      revealInvalid(section);
      const heading = node("div", "budget-heading");
      parts.mode.classList.add("budget-mode");
      heading.append(node("h3", "", "生活費"), parts.mode);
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
                category.householdExpenseYen,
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
          state.budget.categories.length === 0,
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
      const list = node("div", "budget-rows");
      if (state.budget.categories.length === 0)
        list.append(
          node("p", "budget-note", "最初にカテゴリを追加してください。"),
        );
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
      const details: HTMLElement[] = [tools];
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
      if (simple)
        section.append(
          parts.simpleForm,
          fold(
            "details",
            "budget-fold",
            "カテゴリ・費目（簡易集計では合計に使いません）",
            details,
          ),
        );
      else
        section.append(
          ...details,
          fold(
            "simple",
            "budget-fold",
            "簡易集計の月額（詳細集計では使いません）",
            [parts.simpleForm],
          ),
        );
      return section;
    },
  };
}

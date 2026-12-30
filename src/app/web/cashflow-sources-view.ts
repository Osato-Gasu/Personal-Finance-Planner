import { emptyCashflow, type CashflowState } from "../../domain/cashflow";
import {
  budgetPaymentsBasis,
  deriveScheduledBudget,
  deriveScheduledReceipts,
  latestSchedules,
  saveUpstreamSchedule,
  takeHomeDepositsBasis,
} from "../../domain/cashflow-sources";
import type { AppState } from "../../domain/state";

function element<K extends keyof HTMLElementTagNameMap>(
  root: HTMLElement,
  tag: K,
  title = "",
) {
  const node = document.createElement(tag);
  node.textContent = title;
  root.append(node);
  return node;
}

function field(root: HTMLElement, label: string, type: string, value = "") {
  const node = element(element(root, "label", label), "input");
  node.type = type;
  node.value = value;
  return node;
}

function action(root: HTMLElement, title: string, run: () => void) {
  const node = element(root, "button", title);
  node.type = "button";
  node.onclick = run;
}

export function editCashflowSource(
  root: HTMLElement,
  state: AppState,
  kind: "salary" | "budget",
  commit: (cashflow: CashflowState) => void,
  existingDetail?: HTMLDetailsElement,
) {
  const data = state.cashflow ?? emptyCashflow;
  const memberId =
    state.savingsScenarios?.[0].memberId ?? state.members[0]?.id ?? "";
  if (!memberId) return;
  const detail = existingDetail ?? element(root, "details");
  if (!existingDetail) {
    detail.className = "savings";
    element(
      detail,
      "summary",
      kind === "salary" ? "計算の前提・計上日" : "収支表への生活費の計上日",
    );
  }
  const section = element(detail, "section");
  if (kind === "salary")
    element(section, "h4", "収支表への手取りの計上日と内訳");
  const form = element(section, "div");
  const display = element(section, "p");
  display.setAttribute("role", "status");
  const current = latestSchedules(data, memberId).filter(
    (plan) => plan.kind === kind,
  );
  function handle(operation: () => void) {
    try {
      display.textContent = "";
      operation();
    } catch (error) {
      display.textContent =
        error instanceof Error ? error.message : "元の計画を確認してください。";
    }
  }
  if (kind === "budget") {
    const month = field(form, "生活費を反映する月", "month");
    const inputs = element(form, "div");
    function budget() {
      const basis = budgetPaymentsBasis(state, memberId);
      if (!month.value) throw Error("生活費を反映する月を選んでください。");
      inputs.replaceChildren();
      const prior = current.find(
        (row) => row.entries[0]?.date.slice(0, 7) === month.value,
      );
      const date = new Map(
        basis.categories.map(({ id, label, yen }) => [
          id,
          field(
            inputs,
            label + " " + yen.toLocaleString("ja-JP") + "円の支払日",
            "date",
            prior?.entries.find((row) => row.id === id)?.date,
          ),
        ]),
      );
      action(inputs, "生活費の計上予定を保存", () =>
        handle(() => {
          const plan = deriveScheduledBudget(
            state,
            memberId,
            month.value,
            new Map([...date].map(([id, field]) => [id, field.value])),
            prior?.id ?? crypto.randomUUID(),
            crypto.randomUUID(),
          );
          commit(saveUpstreamSchedule(data, plan));
        }),
      );
    }
    month.onchange = () => {
      inputs.replaceChildren();
      handle(budget);
    };
    return;
  }
  const sourceLabel = element(form, "label", "計上元の手取り計画");
  sourceLabel.classList.add("payroll-deposit-source");
  const select = element(sourceLabel, "select");
  select.setAttribute("aria-label", "計上元の手取り計画");
  select.add(new Option("選択", ""));
  for (const source of state.takeHomePlans)
    if (
      source.memberId === memberId &&
      source.active &&
      source.targetYear !== null
    )
      select.add(
        new Option(String(source.targetYear) + "年の手取り", source.id),
      );
  const rows = element(form, "div");
  select.onchange = () => {
    rows.replaceChildren();
    if (!select.value) return;
    handle(() => {
      const basis = takeHomeDepositsBasis(state, memberId, select.value);
      const prior = current.find((row) => row.sourceId === select.value);
      element(
        rows,
        "p",
        "年間の手取り " +
          basis.annual.toLocaleString("ja-JP") +
          "円。支給ごとの手取りと入金日が確認できる場合に登録します。",
      );
      const items: {
        id: string;
        row: HTMLElement;
        date: HTMLInputElement;
        yen: HTMLInputElement;
        label: HTMLInputElement;
      }[] = [];
      function add(initial?: NonNullable<typeof prior>["entries"][number]) {
        const row = element(rows, "fieldset");
        element(row, "legend", "給与または賞与");
        items.push({
          row,
          id: initial?.id ?? crypto.randomUUID(),
          date: field(row, "実際の入金予定日", "date", initial?.date),
          yen: field(
            row,
            "この支給の手取り（円）",
            "number",
            initial ? String(initial.yen) : "",
          ),
          label: field(row, "収入の名前", "text", initial?.label ?? "給与"),
        });
        action(row, "支給日を削除", () => row.remove());
      }
      for (const priorRow of prior?.entries ?? []) add(priorRow);
      action(rows, "支給日を追加", () => add());
      action(rows, "手取りの計上予定を保存", () =>
        handle(() => {
          const entries = items
            .filter(({ row }) => row.isConnected)
            .map(({ id, date, yen, label }) => ({
              id,
              label: label.value.trim(),
              date: date.value,
              yen: /^\d+$/.test(yen.value) ? Number(yen.value) : NaN,
            }));
          const plan = deriveScheduledReceipts(
            state,
            memberId,
            select.value,
            entries,
            prior?.id ?? crypto.randomUUID(),
            crypto.randomUUID(),
          );
          commit(saveUpstreamSchedule(data, plan));
        }),
      );
    });
  };
}

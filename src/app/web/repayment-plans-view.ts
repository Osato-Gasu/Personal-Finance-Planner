import {
  emptyCashflow,
  latestRepaymentPlans,
  projectRepayment,
  storeRepaymentPlan,
  type CashflowState,
  type PlannedLoan,
  type RepaymentTerms,
} from "../../domain/cashflow";
import type { AppState } from "../../domain/state";

function el<K extends keyof HTMLElementTagNameMap>(
  root: HTMLElement,
  tag: K,
  text = "",
) {
  const item = document.createElement(tag);
  item.textContent = text;
  root.append(item);
  return item;
}

function field(
  root: HTMLElement,
  label: string,
  value: string | number,
  type = "text",
) {
  const input = el(el(root, "label", label), "input");
  input.type = type;
  input.value = String(value);
  return input;
}

function button(root: HTMLElement, label: string, run: () => void) {
  const control = el(root, "button", label);
  control.type = "button";
  control.onclick = run;
}

function integer(input: HTMLInputElement) {
  if (!/^\d+$/.test(input.value) || !Number.isSafeInteger(Number(input.value)))
    throw Error("数値欄は0以上の整数で入力してください。");
  return Number(input.value);
}

function getInputs<T>(root: HTMLElement, read: () => T) {
  return {
    read,
    remove: () => root.remove(),
    get active() {
      return root.isConnected;
    },
  };
}

export function showRepaymentPlans(
  root: HTMLElement,
  state: AppState,
  commit: ((cashflow: CashflowState) => void) | null,
) {
  const data = state.cashflow ?? emptyCashflow;
  const box = el(root, "section");
  box.className = "savings";
  const person = el(el(box, "label", "対象メンバー"), "select");
  for (const member of state.members.filter(({ active }) => active))
    person.add(new Option(member.displayName, member.id));
  person.value =
    state.savingsScenarios?.[0].memberId ?? state.members[0]?.id ?? "";
  const links = el(box, "div");
  const form = el(box, "div");
  function choose() {
    links.replaceChildren();
    form.replaceChildren();
    for (const plan of latestRepaymentPlans(data, person.value))
      button(links, plan.name, () => edit(plan));
    if (commit) button(links, "返済案を作る", () => edit());
  }
  function edit(old?: RepaymentTerms) {
    form.replaceChildren();
    const editable = !!commit;
    const panel = el(form, "fieldset");
    panel.disabled = !editable;
    el(panel, "legend", old ? old.name : "新しい返済案");
    const name = field(panel, "返済案の名前", old?.name ?? "");
    const cutoff = field(
      panel,
      "開始基準日（月末・JST）",
      old?.cutoff ?? "",
      "date",
    );
    const loans = el(panel, "div");
    const extraRows = el(panel, "div");
    const loanFields: ReturnType<typeof loanEditor>[] = [];
    const extraFields: ReturnType<typeof extraEditor>[] = [];
    for (const loan of old?.loans ?? []) loanFields.push(loanEditor(loan));
    for (const extra of old?.extras ?? []) extraFields.push(extraEditor(extra));
    function loanEditor(loan?: PlannedLoan) {
      const id = loan?.id ?? crypto.randomUUID();
      const item = el(loans, "fieldset");
      el(item, "legend", "借入先");
      const lender = field(item, "借入先の名前", loan?.name ?? "");
      const principal = field(
        item,
        "開始元本（円）",
        loan?.principal ?? 0,
        "number",
      );
      const interest = field(
        item,
        "基準日の確定利息（円）",
        loan?.confirmedInterest ?? 0,
        "number",
      );
      const accrued = field(
        item,
        "基準日の経過利息（円）",
        loan?.accruedInterest ?? 0,
        "number",
      );
      const rate = field(
        item,
        "年利（基準点、10％は1000）",
        loan?.rateBasisPoints ?? 0,
        "number",
      );
      const drawDate = field(
        item,
        "これから借りる日（既存債務は空欄）",
        loan?.draw?.date ?? "",
        "date",
      );
      const drawAmount = field(
        item,
        "借入実行額（円）",
        loan?.draw?.amount ?? 0,
        "number",
      );
      const first = field(
        item,
        "初回定例返済日",
        loan?.firstDate ?? "",
        "date",
      );
      const day = field(
        item,
        "毎月の返済日（1〜31）",
        loan?.day ?? 1,
        "number",
      );
      const monthly = field(
        item,
        "毎月の返済設定額（円）",
        loan?.monthly ?? 0,
        "number",
      );
      const months = el(item, "div");
      const overrides: ReturnType<typeof overrideEditor>[] = [];
      for (const [month, amount] of Object.entries(loan?.overrides ?? {}))
        overrides.push(overrideEditor(month, amount));
      function overrideEditor(month = "", amount = 0) {
        const row = el(months, "div");
        const date = field(row, "返済額を変える月", month, "month");
        const value = field(row, "その月の返済設定額（円）", amount, "number");
        const fields = getInputs(
          row,
          () => [date.value, integer(value)] as const,
        );
        button(row, "月別設定を削除", fields.remove);
        return fields;
      }
      button(item, "月別返済額を追加", () => overrides.push(overrideEditor()));
      const fields = getInputs(item, (): PlannedLoan => {
        const entries = overrides
          .filter(({ active }) => active)
          .map(({ read }) => read());
        if (new Set(entries.map(([month]) => month)).size !== entries.length)
          throw Error("同じ借入先と月の返済設定が重複しています。");
        if (!drawDate.value && integer(drawAmount))
          throw Error("借入実行日を入力してください。");
        return {
          id,
          name: lender.value.trim(),
          principal: integer(principal),
          confirmedInterest: integer(interest),
          accruedInterest: integer(accrued),
          rateBasisPoints: integer(rate),
          firstDate: first.value,
          day: integer(day),
          monthly: integer(monthly),
          overrides: Object.fromEntries(entries),
          ...(drawDate.value
            ? { draw: { date: drawDate.value, amount: integer(drawAmount) } }
            : {}),
        };
      });
      button(item, "この借入先を削除", fields.remove);
      return {
        ...fields,
        get active() {
          return item.isConnected;
        },
        id,
        lender,
      };
    }
    function extraEditor(extra?: RepaymentTerms["extras"][number]) {
      const row = el(extraRows, "fieldset");
      el(row, "legend", "臨時返済");
      const id = extra?.id ?? crypto.randomUUID();
      const select = el(el(row, "label", "臨時返済の借入先"), "select");
      const update = (selected = select.value) => {
        select.replaceChildren(new Option("選択", ""));
        for (const loan of loanFields.filter(({ active }) => active))
          select.add(new Option(loan.lender.value || "名称未入力", loan.id));
        select.value = selected;
      };
      select.onfocus = () => update();
      update(extra?.loanId);
      const date = field(row, "臨時返済日", extra?.date ?? "", "date");
      const amount = field(
        row,
        "臨時返済の設定額（円）",
        extra?.amount ?? 0,
        "number",
      );
      const fields = getInputs(row, () => ({
        id,
        loanId: select.value,
        date: date.value,
        amount: integer(amount),
      }));
      button(row, "臨時返済を削除", fields.remove);
      return fields;
    }
    button(panel, "借入先を追加", () => loanFields.push(loanEditor()));
    button(panel, "臨時返済を追加", () => extraFields.push(extraEditor()));
    const message = el(panel, "p");
    message.setAttribute("role", "status");
    button(panel, "返済計画を保存", () => {
      try {
        const proposed: RepaymentTerms = {
          id: old?.id ?? crypto.randomUUID(),
          memberId: person.value,
          version: crypto.randomUUID(),
          name: name.value.trim(),
          cutoff: cutoff.value,
          loans: loanFields
            .filter(({ active }) => active)
            .map(({ read }) => read()),
          extras: extraFields
            .filter(({ active }) => active)
            .map(({ read }) => read()),
        };
        const saved = storeRepaymentPlan(data, proposed);
        const result = projectRepayment(proposed);
        const summary = result.payoff
          ? "完済見込み：" + result.payoff
          : "試算期間内にすべての完済日を確定できません。";
        if (confirm(summary + "\n返済計画を保存しますか？")) commit?.(saved);
      } catch (e) {
        message.textContent =
          e instanceof Error ? e.message : "返済計画を確認してください。";
      }
    });
    if (!editable) el(form, "p", "編集はオンラインで行えます。");
  }
  person.onchange = choose;
  choose();
}

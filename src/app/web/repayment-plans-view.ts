import {
  owner,
  activeCashflow,
  modelDebt,
  onPlanChange,
  fold,
  band,
  yen,
  modelNotice,
} from "./plan-display";
import {
  emptyCashflow,
  projectRepayment,
  storeRepaymentPlan,
  type CashflowState,
  type PlannedLoan,
  type RepaymentTerms,
  validateRepaymentTerms,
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
  memory: { preview?: RepaymentTerms; edited?: Set<string> } = {},
) {
  const data = state.cashflow ?? emptyCashflow;
  const box = el(root, "section");
  box.className = "savings";

  const memberId = owner(state).id;
  const { repayment } = activeCashflow(state);
  const form = el(box, "div");
  const edited = (memory.edited ??= new Set<string>());
  edit(
    repayment ??
      (memory.preview?.memberId === memberId
        ? memory.preview
        : modelDebt(memberId)),
  );
  function edit(old: RepaymentTerms) {
    const editable = !!commit;
    const summary = band(form);
    const notice = el(form, "p");
    const panel = el(form, "fieldset");
    panel.disabled = !editable;
    const loans = el(panel, "div");
    const conditions = fold(panel, "計算条件");
    const name = field(conditions, "計画名", old.name);
    const cutoff = field(
      conditions,
      "開始基準日（月末・JST）",
      old.cutoff,
      "date",
    );
    const extraRows = fold(panel, "臨時返済");
    const loanFields: ReturnType<typeof loanEditor>[] = [];
    const extraFields: ReturnType<typeof extraEditor>[] = [];
    for (const loan of old.loans) loanFields.push(loanEditor(loan));
    for (const extra of old.extras) extraFields.push(extraEditor(extra));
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
      const detail = fold(item, "利息・返済日・月別設定");
      const interest = field(
        detail,
        "基準日の確定利息（円）",
        loan?.confirmedInterest ?? 0,
        "number",
      );
      const accrued = field(
        detail,
        "基準日の経過利息（円）",
        loan?.accruedInterest ?? 0,
        "number",
      );
      const rate = field(
        item,
        "年利（bp）",
        loan?.rateBasisPoints ?? 0,
        "number",
      );
      const drawDate = field(
        detail,
        "これから借りる日（既存債務は空欄）",
        loan?.draw?.date ?? "",
        "date",
      );
      const drawAmount = field(
        detail,
        "借入実行額（円）",
        loan?.draw?.amount ?? 0,
        "number",
      );
      const first = field(
        detail,
        "初回定例返済日",
        loan?.firstDate ?? "",
        "date",
      );
      const day = field(
        detail,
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

      item.className = "loan-row";
      item.append(detail);
      if (!repayment && id === "preview") {
        for (const [key, input] of Object.entries({
          lender,
          principal,
          rate,
          monthly,
        })) {
          const mark = el(
            input.parentElement ?? item,
            "small",
            "仮・未編集（初期値）",
          );
          const refresh = () => {
            mark.hidden = edited.has(key);
            input.classList.toggle("model-value", !mark.hidden);
          };
          refresh();
          input.oninput = () => {
            if (
              input.value.trim() &&
              (input === lender ||
                (/^\d+$/.test(input.value) &&
                  Number.isSafeInteger(Number(input.value))))
            )
              edited.add(key);
            refresh();
          };
        }
      }
      const months = el(detail, "div");

      const overrides: ReturnType<typeof overrideEditor>[] = [];
      for (const [month, amount] of Object.entries(loan?.overrides ?? {}))
        overrides.push(overrideEditor(month, amount));
      function overrideEditor(month = "", amount: string | number = "") {
        const row = el(months, "div");
        const date = field(row, "返済額を変える月", month, "month");
        const value = field(row, "その月の返済設定額（円）", amount, "number");
        const fields = getInputs(
          row,
          () => [date.value, integer(value)] as const,
        );
        button(row, "月別設定を削除", () => {
          fields.remove();
          update(!!repayment);
        });
        return fields;
      }
      button(detail, "月別返済額を追加", () =>
        overrides.push(overrideEditor()),
      );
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
          name:
            loan && loan.name === lender.value
              ? loan.name
              : lender.value.trim(),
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
      button(detail, "この借入先を削除", () => {
        if (confirm("この借入先を削除しますか？")) {
          fields.remove();
          update(!!repayment);
        }
      });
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
      const refreshOptions = (selected = select.value) => {
        select.replaceChildren(new Option("選択", ""));
        for (const loan of loanFields.filter(({ active }) => active))
          select.add(new Option(loan.lender.value || "名称未入力", loan.id));
        select.value = selected;
      };
      select.onfocus = () => refreshOptions();
      refreshOptions(extra?.loanId);
      const date = field(row, "臨時返済日", extra?.date ?? "", "date");
      const amount = field(
        row,
        "臨時返済の設定額（円）",
        extra?.amount ?? "",
        "number",
      );
      const fields = getInputs(row, () => ({
        id,
        loanId: select.value,
        date: date.value,
        amount: integer(amount),
      }));
      button(row, "臨時返済を削除", () => {
        fields.remove();
        update(!!repayment);
      });
      return fields;
    }
    button(panel, "借入先を追加", () => loanFields.push(loanEditor()));
    button(extraRows, "臨時返済を追加", () => extraFields.push(extraEditor()));
    const message = el(panel, "p");
    message.setAttribute("role", "status");

    const schedule = el(fold(form, "返済スケジュール表"), "div");
    const version = crypto.randomUUID();
    const planId = repayment?.id ?? crypto.randomUUID();
    function update(publish: boolean) {
      message.textContent = "";
      schedule.replaceChildren();

      try {
        const proposed: RepaymentTerms = {
          ...repayment,
          id: planId,
          memberId,
          version,
          name: name.value.trim(),
          cutoff: cutoff.value,
          loans: loanFields
            .filter(({ active }) => active)
            .map(({ read }) => read()),
          extras: extraFields
            .filter(({ active }) => active)
            .map(({ read }) => read()),
        };

        validateRepaymentTerms(proposed);
        const result = projectRepayment(proposed);
        const model =
          proposed.loans.some((l) => l.id === "preview") &&
          !repayment &&
          edited.size < 4;
        notice.textContent = model
          ? modelNotice
          : repayment
            ? ""
            : "試算・未採用";
        summary(
          ["初月の返済", yen(result.months[0]?.paid ?? 0n)],
          [
            "総元本",
            yen(proposed.loans.reduce((a, l) => a + BigInt(l.principal), 0n)),
          ],
          ["完済予定", result.payoff ?? "期間内未完済"],
        );
        const table = el(schedule, "table");
        const header = el(el(table, "thead"), "tr");
        for (const label of ["年月", "返済額", "利息", "残高"])
          el(header, "th", label);
        const body = el(table, "tbody");
        for (const month of result.months) {
          const tr = el(body, "tr");
          for (const value of [
            month.month,
            yen(month.paid),
            yen(month.interest),
            yen(month.balance),
          ])
            el(tr, "td", value);
          if (result.payoff?.startsWith(month.month)) break;
        }
        if (!repayment) memory.preview = proposed;
        if (publish && commit) {
          if (model) {
            message.textContent =
              "借入先名、元本、年利、月額をすべて入力してください。";
            return;
          }
          if (
            repayment &&
            JSON.stringify({ ...proposed, version: old.version }) ===
              JSON.stringify(old)
          )
            return;
          const saved = storeRepaymentPlan(data, proposed);
          commit({
            ...saved,
            repaymentPlans: [...data.repaymentPlans, proposed],
          });
        }
      } catch (error) {
        summary();
        message.textContent =
          error instanceof Error
            ? error.message
            : "返済条件を確認してください。";
      }
    }
    panel.addEventListener("input", () => update(false));
    onPlanChange(panel, () => update(!!repayment));

    if (!repayment && commit)
      button(form, "入力した借入条件を確定", () => update(true));
    update(false);
    if (!editable) el(form, "p", "編集はオンラインで行えます。");
  }
}

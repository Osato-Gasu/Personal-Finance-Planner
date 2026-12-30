import { appendLabeledNumericInput } from "../numeric-input";
import { exactStorageInteger, formatStepValue } from "../numeric-input";
import {
  owner,
  activeCashflow,
  modelDebt,
  onPlanChange,
  fold,
  band,
  yen,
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
  unit?: string,
) {
  const wrapper = el(root, "label", label);
  const input = document.createElement("input");
  input.type = type;
  input.value = String(value);
  if (unit) appendLabeledNumericInput(document, wrapper, input, unit);
  else wrapper.append(input);
  return input;
}

function button(root: HTMLElement, label: string, run: () => void) {
  const control = el(root, "button", label);
  control.type = "button";
  control.onclick = run;
  return control;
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

  const memberId = owner(state).id;
  const { repayment } = activeCashflow(state);
  const form = el(box, "div");
  edit(repayment ?? { ...modelDebt(memberId), loans: [] });
  function edit(old: RepaymentTerms) {
    const editable = !!commit;
    const summary = band(form);
    form.className = "repayment-plan";
    const notice = el(form, "p");
    notice.hidden = true;
    const panel = el(form, "fieldset");
    panel.disabled = !editable;
    panel.className = "repayment-fields";
    const lenderCard = el(panel, "div");
    lenderCard.className = "repayment-lenders";
    const lenderTitle = el(lenderCard, "h2", "借入先リスト");
    const empty = el(
      lenderCard,
      "p",
      "借入先は登録されていません（返済月額 0円）",
    );
    const loans = el(lenderCard, "div");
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
      const lender = field(item, "借入先の名前", loan?.name ?? "借入先");
      const principal = field(
        item,
        "開始元本（円）",
        loan?.principal ?? 0,
        "number",
        "円",
      );
      const detail = fold(item, "詳細設定（利息・返済日・月別設定）");
      detail.className = "repayment-loan-detail";
      const interest = field(
        detail,
        "基準日の確定利息（円）",
        loan?.confirmedInterest ?? 0,
        "number",
        "円",
      );
      const accrued = field(
        detail,
        "基準日の経過利息（円）",
        loan?.accruedInterest ?? 0,
        "number",
        "円",
      );
      const rate = field(
        item,
        "年利（%）",
        formatStepValue(loan?.rateBasisPoints ?? 0, 100),
        "text",
        "%",
      );
      rate.inputMode = "decimal";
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
        "円",
      );
      const first = field(
        detail,
        "初回定例返済日",
        loan?.firstDate ?? modelDebt(memberId).loans[0]?.firstDate ?? "",
        "date",
      );
      const day = field(
        detail,
        "毎月の返済日（1〜31）",
        loan?.day ?? 1,
        "number",
        "日",
      );
      const monthly = field(
        item,
        "毎月の返済設定額（円）",
        loan?.monthly ?? 0,
        "number",
        "円",
      );

      item.className = "loan-row";
      item.append(
        monthly.parentElement?.parentElement as HTMLElement,
        rate.parentElement?.parentElement as HTMLElement,
        detail,
      );
      const months = el(detail, "div");

      const overrides: ReturnType<typeof overrideEditor>[] = [];
      for (const [month, amount] of Object.entries(loan?.overrides ?? {}))
        overrides.push(overrideEditor(month, amount));
      function overrideEditor(month = "", amount: string | number = "") {
        const row = el(months, "div");
        const date = field(row, "返済額を変える月", month, "month");
        const value = field(
          row,
          "その月の返済設定額（円）",
          amount,
          "number",
          "円",
        );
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
        const rateBasisPoints = /^\d+(?:\.\d{1,2})?$/.test(rate.value)
          ? exactStorageInteger(rate.value, 100)
          : null;
        if (rateBasisPoints === null)
          throw Error("年利（%）は小数第2位まで入力してください。");
        return {
          id,
          name:
            loan && loan.name === lender.value
              ? loan.name
              : lender.value.trim(),
          principal: integer(principal),
          confirmedInterest: integer(interest),
          accruedInterest: integer(accrued),
          rateBasisPoints,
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
    const addLoan = button(lenderCard, "＋ 借入先を追加", () => {
      loanFields.push(loanEditor());
      setLoanVisibility(true);
      loans.querySelector<HTMLElement>(".loan-row:last-child input")?.focus();
    });
    addLoan.className = "btn-primary";
    function setLoanVisibility(hasLoans: boolean) {
      empty.hidden = hasLoans;
      lenderTitle.hidden = !hasLoans;
      conditions.hidden = !hasLoans;
      extraRows.hidden = !hasLoans;
      scheduleDetails.hidden = !hasLoans;
    }
    button(extraRows, "臨時返済を追加", () => extraFields.push(extraEditor()));
    const message = el(panel, "p");
    message.setAttribute("role", "status");

    const scheduleDetails = fold(form, "返済スケジュール表");
    const schedule = el(scheduleDetails, "div");
    setLoanVisibility(old.loans.length > 0);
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
        setLoanVisibility(proposed.loans.length > 0);
        const payoffLabel =
          proposed.loans.length === 0
            ? "借入先なし"
            : result.payoff !== null && result.payoff <= proposed.cutoff
              ? "完済済み"
              : (result.payoff ?? "期間内未完済");
        summary(
          [
            "毎月の返済合計",
            yen(
              proposed.loans.reduce(
                (sum, loan) => sum + BigInt(loan.monthly),
                0n,
              ),
            ),
          ],
          [
            "総残高",
            yen(proposed.loans.reduce((a, l) => a + BigInt(l.principal), 0n)),
          ],
          ["完済予定", payoffLabel],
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
        if (publish && commit) {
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
    onPlanChange(panel, (event) => {
      const field = event.target as HTMLInputElement | null;
      update(
        !!repayment ||
          field?.type === "number" ||
          field?.inputMode === "decimal",
      );
    });

    update(false);
    if (!editable) el(form, "p", "編集はオンラインで行えます。");
  }
}

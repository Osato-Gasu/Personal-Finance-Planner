import { appendLabeledNumericInput } from "../numeric-input";
import {
  activeCashflow,
  band,
  fold,
  readLiveBudget,
  savingsModel,
  owner,
  single,
  today,
} from "./plan-display";
import {
  hasLivingExpenseReplacement,
  monthTotals,
  plannedMonths,
  type MonthlyProjection,
} from "./monthly-forecast";
import {
  latestActual,
  householdActualYen,
  forecastCash,
  validAmount,
} from "../../domain/savings-actuals";
import {
  latestRepaymentPlans,
  projectRepayment,
  type LegacyRepaymentMatch,
  type PaymentInclusion,
  type ProjectionLink,
  type RepaymentTerms,
  type CashflowState,
  type RepaymentChange,
} from "../../domain/cashflow";
import {
  calculateLinkedSavings,
  calculateSourceSavings,
  confirmRepaymentLink,
  confirmSourceLink,
  hasNewRepaymentVersion,
  legacyRepaymentMonths,
  linkedPlan,
  sourceApproval,
  upstreamReviewKinds,
  validateSavingsLinkChange,
  validateSourceSwitch,
} from "../../domain/cashflow-projection";
import {
  adopt,
  labels,
  sources,
  hasDifference,
  resolveStart,
} from "../../domain/savings-import";
import {
  validatePayments,
  type Source,
  type Payments,
} from "../../domain/savings";
import { savingsFor, type AppState } from "../../domain/state";
import { jstDate, monthEndDate } from "../../domain/month-end";
import {
  calculateNisaSavings,
  nisaNeedsReview,
  validateNisaLink,
} from "../../domain/cashflow-nisa-projection";
import type { NisaCashChange } from "../../domain/nisa-cashflow";
import { showNisaMonth, showNisaSavingsControls } from "./nisa-savings-view";
import {
  latestSchedules,
  verifySourceBasis,
} from "../../domain/cashflow-sources";
import {
  simulateSavings,
  type SavingsScenario,
  type Schedule,
  type Rule,
  type Revision,
} from "../../domain/savings";
import {
  isCycle,
  planMonth,
  putCycle,
  putLivingChange,
  putSingle,
} from "./savings-plans";
import {
  changeRule,
  initialEnd,
  shiftMonth,
  validateSavingsForSave,
  origin,
  repaymentComparisonRows,
  savingsCsv,
  signed,
  type Scope,
  type Table,
} from "./savings-edit";

function el<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  text = "",
  style = "",
) {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = style;
  parent.append(item);
  return item;
}
function action(
  parent: HTMLElement,
  title: string,
  run: () => void,
  style = "",
) {
  const b = el(parent, "button", title, style);
  b.type = "button";
  b.onclick = run;
  return b;
}
function field(parent: HTMLElement, title: string, value = "", type = "text") {
  const label = el(parent, "label", title);
  const input = document.createElement("input");
  input.type = type;
  input.value = value;
  if (title.includes("（円") && ["number", "text"].includes(type))
    appendLabeledNumericInput(document, label, input, "円");
  else if (title === "周期（月）")
    appendLabeledNumericInput(document, label, input, "月");
  else label.append(input);
  return input;
}
function choice(
  parent: HTMLElement,
  title: string,
  options: string[][],
  value: string,
) {
  const select = el(el(parent, "label", title), "select");
  select.setAttribute("aria-label", title);
  for (const [key, label] of options) select.add(new Option(label, key));
  select.value = value;
  return select;
}
function number(value: string) {
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("金額・日付は整数で入力してください。");
  return Number(value);
}
const money = (n: number) => n.toLocaleString("ja-JP") + "円";
const amount = (a: Schedule["amount"]) =>
  a.mode === "direct" ? a.yen : a.items.reduce((n, i) => n + i.yen, 0);
function exportFile(months: Table) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([savingsCsv(months)], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "貯金シミュレーション.csv";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function amountFields(
  box: HTMLElement,
  initial: Schedule["amount"],
  flat: boolean,
  onPartsChange: () => void,
) {
  const mode = flat
    ? null
    : choice(
        box,
        "金額の入力方法",
        [
          ["direct", "直接入力"],
          ["breakdown", "内訳の合計"],
        ],
        initial.mode,
      );
  const direct = field(
    box,
    "金額（円）",
    initial.mode === "direct" ? String(initial.yen) : "",
  );
  direct.inputMode = "numeric";
  const parts = el(box, "div");
  const lines = el(parts, "div");
  const total = el(parts, "p");
  function read() {
    return Array.from(lines.children, (line) => {
      const [name, price] = line.querySelectorAll("input");
      if (!name || !price) throw Error();
      return { label: name.value, yen: number(price.value) };
    });
  }
  function update() {
    try {
      const n = read().reduce((sum, i) => sum + i.yen, 0);
      total.textContent = Number.isSafeInteger(n)
        ? "内訳合計 " + money(n)
        : "合計額を確認してください。";
    } catch {
      total.textContent = "内訳の金額を入力してください。";
    }
  }
  function append(label = "", yen = "") {
    const line = el(lines, "div", "", "part");
    field(line, "内訳名", label);
    const price = field(line, "内訳額（円）", yen);
    price.inputMode = "numeric";
    price.oninput = onPartsChange;
    action(
      line,
      "内訳を削除",
      () => {
        line.remove();
        update();
        onPartsChange();
      },
      "quiet",
    );
    update();
  }
  if (initial.mode === "breakdown")
    for (const i of initial.items) append(i.label, String(i.yen));
  action(
    parts,
    "内訳を追加",
    () => {
      append();
      onPartsChange();
    },
    "quiet",
  );
  parts.oninput = update;
  function toggle() {
    const detailed = mode?.value === "breakdown";
    parts.hidden = !detailed;
    const directLabel = direct.parentElement?.parentElement;
    if (directLabel) directLabel.hidden = detailed;
    if (detailed && !lines.childElementCount) append();
  }
  if (mode) mode.onchange = toggle;
  toggle();
  return {
    mode,
    direct,
    read: (): Schedule["amount"] =>
      mode?.value === "breakdown"
        ? { mode: "breakdown", items: read() }
        : { mode: "direct", yen: number(direct.value) },
  };
}

type Single = SavingsScenario["singles"][number];
type Entry =
  | { kind: "rule"; rule: Rule; month: string }
  | { kind: "new"; month: string }
  | { kind: "single"; month: string; single?: Single };
type Proposal = { scenario: SavingsScenario; impact: string };
type LinkedProjection = ReturnType<typeof calculateLinkedSavings>;

function loanBalances(
  terms: RepaymentTerms,
  projection: LinkedProjection,
  month: string,
) {
  const row = projection.repayment.months.find(
    (period) => period.month === month,
  );
  return new Map(
    terms.loans.flatMap((loan, index) => {
      const debt = row?.byLoan[index];
      if (!debt && month !== terms.cutoff.slice(0, 7)) return [];
      const principal = debt?.balance ?? BigInt(loan.principal);
      const interest =
        debt?.unpaidInterest ??
        BigInt(loan.confirmedInterest) + BigInt(loan.accruedInterest);
      return [
        [
          loan.id,
          {
            name: loan.name,
            text:
              "元本 " +
              principal.toLocaleString("ja-JP") +
              "円、未払利息 " +
              interest.toLocaleString("ja-JP") +
              "円",
          },
        ] as const,
      ];
    }),
  );
}

function showProjectionComparison(
  projectCash: (table: Table) => Table,
  container: HTMLElement,
  priorCash: Table,
  next: LinkedProjection | { cash: { months: Table } },
  terms: RepaymentTerms | undefined,
  previous?: { terms: RepaymentTerms; projection: LinkedProjection },
  priorStops?: ProjectionLink["stops"],
  nextStops?: ProjectionLink["stops"],
) {
  container.replaceChildren();
  const beforeMonths = new Map(
    projectCash(priorCash).map((month) => [month.month, month]),
  );
  for (const month of projectCash(next.cash.months)) {
    const before = beforeMonths.get(month.month);
    const details = el(container, "details");
    details.open = true;
    el(
      details,
      "summary",
      month.month +
        " 最低 " +
        (before ? money(before.minimum) + " → " : "") +
        money(month.minimum),
    );
    el(
      details,
      "p",
      "月末現金 " +
        (before ? money(before.closing) + " → " : "") +
        money(month.closing),
    );
    const describe = ({
      date,
      label,
      yen,
      direction,
    }: Table[number]["rows"][number]) =>
      date +
      " " +
      label +
      " " +
      (direction === "income" ? "+" : "−") +
      money(yen);
    const oldRows = repaymentComparisonRows(before, priorStops, nextStops);
    const newRows = repaymentComparisonRows(month, priorStops, nextStops);
    if (oldRows.length || newRows.length) {
      el(details, "p", "変更前の相手先・日付・金額");
      const oldList = el(details, "ul");
      for (const row of oldRows) el(oldList, "li", describe(row));
      if (!oldRows.length) el(oldList, "li", "対応する投影なし");
      el(details, "p", "変更後の相手先・日付・金額");
      const newList = el(details, "ul");
      for (const row of newRows) el(newList, "li", describe(row));
      if (!newRows.length) el(newList, "li", "対応する投影なし");
    }
    const oldDebt = previous
      ? loanBalances(previous.terms, previous.projection, month.month)
      : new Map<string, { name: string; text: string }>();
    const newDebt =
      terms && "repayment" in next
        ? loanBalances(terms, next, month.month)
        : new Map<string, { name: string; text: string }>();
    const debts = new Set([...oldDebt.keys(), ...newDebt.keys()]);
    if (debts.size) {
      const list = el(details, "ul");
      for (const id of debts) {
        const old = oldDebt.get(id);
        const current = newDebt.get(id);
        const name = current?.name ?? old?.name ?? id;
        el(
          list,
          "li",
          name +
            " 月末残高 " +
            (old ? old.text + " → " : "") +
            (current?.text ?? "対象外"),
        );
      }
    }
  }
}

import type { CurrentTakeHomeOptions } from "../../domain/take-home-current-context";

export function showSavings(
  root: HTMLElement,
  state: AppState,
  commit: ((scenario: SavingsScenario) => void) | null,
  commitLink:
    | ((cashflow: CashflowState, scenario: SavingsScenario) => void)
    | null = null,
  commitActual:
    ((month: string, value: number | null) => Promise<void>) | null = null,
  pending = false,
  onDraftClosed?: () => void,
  projectionInput?: MonthlyProjection,
  commitFuture?: (previous: SavingsScenario, next: SavingsScenario) => void,
  takeHomeOptions?: CurrentTakeHomeOptions,
) {
  let [s] = savingsFor(state);
  if (projectionInput && !state.savingsScenarios && !projectionInput.scenario)
    projectionInput = { ...projectionInput, scenario: s };
  const actual = state.savingsActuals?.find((r) => r.memberId === s.memberId);
  const anchor = latestActual(actual);
  const currentOpening = resolveStart(state, s);

  if (s.memberId !== owner(state).id) {
    el(
      root,
      "p",
      "本人の貯金表を確認できません。既存データは保持されています。",
    );
    return;
  }
  const { visible: cashflow, hidden } = activeCashflow(state);
  if (hidden) {
    el(root, "p", "選定外の計画との連携は現行には未反映です。");
    commitLink = null;
    commit = null;
    commitFuture = undefined;
  }
  const referenceDate = today();
  const current = referenceDate.slice(0, 7);
  const preview =
    currentOpening.mode === "auto" &&
    !anchor &&
    !cashflow.link &&
    !cashflow.nisaLink;
  let warning = state.savingsScenarios ? s.warningYen : savingsModel.warning;

  const approved = cashflow.link;
  const savedOpening = approved?.opening ?? cashflow.nisaLink?.opening;
  const start = savedOpening
    ? { mode: "manual" as const, ...savedOpening }
    : currentOpening.mode === "auto" && anchor
      ? {
          mode: "manual" as const,
          date: monthEndDate(anchor.month),
          yen: anchor.yen,
        }
      : preview
        ? {
            mode: "manual" as const,
            date: monthEndDate(shiftMonth(current, -1)),
            yen: savingsModel.opening,
          }
        : currentOpening;
  // An adopted ledger or an explicit scenario projection supplies its own base.
  const useLiveBudget =
    !savedOpening &&
    !hidden &&
    !s.imports?.length &&
    !(state.savingsScenarios && projectionInput);
  const partner = useLiveBudget
    ? state.members.find((member) => member.role === "partner" && member.active)
    : undefined;
  const actualDate = anchor ? monthEndDate(anchor.month) : "";
  const personalDate =
    currentOpening.mode === "manual" ? currentOpening.date : "";
  const householdDate =
    (personalDate > actualDate ? personalDate : actualDate) ||
    monthEndDate(shiftMonth(current, -1));
  const householdOpening = partner
    ? {
        date: householdDate,
        yen: householdActualYen(state, s.memberId, partner.id, householdDate),
      }
    : undefined;
  let budget:
    | (ReturnType<typeof readLiveBudget>["summary"]["self"] &
        Omit<ReturnType<typeof readLiveBudget>, "summary">)
    | undefined;
  function projectCash(table: Table, opening?: typeof householdOpening) {
    // An automatic opening from actuals has no forecast for the anchor itself.
    const forecast = opening
      ? table.filter((m) => monthEndDate(m.month) > opening.date)
      : !savedOpening && currentOpening.mode === "auto" && anchor
        ? table.filter((m) => m.month > anchor.month)
        : table;

    const months = opening ? forecast : forecastCash(forecast, anchor, warning);

    if (useLiveBudget) {
      const { summary, ...display } = readLiveBudget(
        state,
        referenceDate,
        takeHomeOptions,
      );
      budget = { ...summary.self, ...display };
      const { self, partner, householdIncomeYen, householdExpenseYen } =
        summary;
      let unknownBalance = opening?.yen === null;
      let carry = 0n;
      function withCarry(yen: number) {
        const balance = Number(BigInt(yen) + carry);
        if (!Number.isSafeInteger(balance))
          throw Error("予測金額が範囲外です。");
        return balance;
      }
      const projected = months
        .filter((m) => !preview || m.month >= current)
        .map((m) => {
          if (
            m.month < current ||
            (anchor && m.month <= anchor.month) ||
            (!opening &&
              start.mode === "manual" &&
              monthEndDate(m.month) <= start.date)
          )
            return unknownBalance ? { ...m, unknownBalance } : m;
          const manualIncome =
            !!opening &&
            m.rows.some(
              (row) =>
                row.direction === "income" &&
                (row.source === "single" || row.source === "rule"),
            );
          const automaticIncome =
            opening && !manualIncome ? householdIncomeYen : self.incomeYen;
          const unknownIncome = !!opening && automaticIncome === null;
          const income = automaticIncome ?? self.incomeYen ?? 0;
          unknownBalance ||= unknownIncome;
          // Only prior months' live cash affects dated balances.
          const openingBalance = withCarry(m.opening);
          const minimum = withCarry(m.minimum);
          const rows = m.rows.map((row) => ({
            ...row,
            balance: withCarry(row.balance),
          }));
          const previewIncome = monthTotals(m).income + income;
          if (!Number.isSafeInteger(previewIncome))
            throw Error("予測金額が範囲外です。");
          const replacement = hasLivingExpenseReplacement(m, s);
          const expense = opening
            ? replacement
              ? partner.expenseYen
              : householdExpenseYen
            : replacement
              ? 0
              : self.expenseYen;
          carry += BigInt(income) - BigInt(expense);
          return {
            ...m,
            opening: openingBalance,
            rows,
            minimum,
            warning: minimum < warning,
            closing: withCarry(m.closing),
            previewIncome,
            unknownIncome,
            unknownBalance,
          };
        });
      return plannedMonths(
        projected,
        s,
        cashflow,
        current,
        anchor?.month,
        projectionInput,
        {
          expenseYen: self.expenseYen,
          portions: budget.portions,
          household: !!opening,
        },
      );
    }
    return plannedMonths(
      months,
      s,
      cashflow,
      current,
      anchor?.month,
      projectionInput,
    );
  }
  const needsBridge =
    !!savedOpening &&
    (currentOpening.mode !== "manual" ||
      currentOpening.date !== savedOpening.date ||
      currentOpening.yen !== savedOpening.yen);
  const pendingSources = upstreamReviewKinds(state, cashflow);
  const scheduleChanged = pendingSources.size > 0;
  const planChanged = hasNewRepaymentVersion(cashflow);
  let trial: RepaymentChange | undefined;
  let nisaTrial: NisaCashChange | undefined;

  const box = el(root, "div", "", "savings");
  if (pending) box.dataset.actualPending = "true";
  const front = el(box, "div", "", "savings-front");
  const summary = band(front);
  const grid = el(front, "div");
  const future = el(box, "details", "", "future-plans");
  const futureSummary = el(future, "summary", "将来の変動・イベント予定");
  const top = fold(box, "計算条件");
  const editor = el(box, "div", "", "editor");
  editor.hidden = true;
  const content = fold(box, "収支の明細・取り込み・連携");
  let end = start.mode === "manual" ? initialEnd(start.date) : "";
  if (preview) end = shiftMonth(current, 11);
  if (anchor && anchor.month >= end)
    end = initialEnd(monthEndDate(anchor.month));
  if (householdOpening && householdOpening.date.slice(0, 7) >= end)
    end = initialEnd(householdOpening.date);
  // A confirmed month-end can predate the default window. Include today's
  // month so the initial live budget has a row to feed.
  if (useLiveBudget && !state.savingsScenarios && end < current) end = current;
  function cancel() {
    editor.replaceChildren();
    editor.hidden = true;
    content.hidden = false;
    top.hidden = false;
    front.hidden = false;
    future.hidden = false;
  }
  function begin(title: string) {
    editor.replaceChildren();
    top.hidden = true;
    front.hidden = true;
    content.hidden = true;
    future.hidden = true;
    editor.hidden = false;
    el(editor, "h2", title);

    editor.scrollIntoView({ block: "start" });
  }
  function checkPlan(next: SavingsScenario) {
    const opening = resolveStart(state, next);
    const sameOpening =
      JSON.stringify(s.opening) === JSON.stringify(next.opening);
    validateSavingsForSave(next, end, sameOpening ? start : opening);
    if (approved) {
      const basis = sameOpening
        ? approved.opening
        : opening.mode === "manual"
          ? opening
          : null;
      if (!basis) throw Error("連携の基準残高を確認してください。");
      validateSavingsLinkChange(s, next, cashflow, basis);
    }
    if (cashflow.nisaLink) {
      if (opening.mode !== "manual")
        throw Error("NISA連携の基準日と開始残高を確認してください。");
      validateNisaLink(state, next, opening, cashflow, false);
    }
  }
  function submit(parent: HTMLElement, proposal: () => Proposal) {
    const impact = el(parent, "p", "", "impact");
    const error = el(parent, "p", "", "alert");
    error.setAttribute("role", "alert");
    const bar = el(parent, "div", "", "actions");
    action(bar, "保存内容を確認", () => {
      try {
        const plan = proposal();
        if (
          plan.scenario.memberId !== s.memberId &&
          (s.imports?.length || s.comparison)
        )
          throw Error("取込済みデータの対象は変更できません。");
        checkPlan(plan.scenario);
        error.textContent = "";
        impact.textContent = plan.impact;
        if (confirm(plan.impact + "\nこの内容で保存しますか？"))
          commit?.(plan.scenario);
      } catch (e) {
        error.textContent =
          e instanceof Error ? e.message : "入力を確認してください。";
      }
    });
    action(bar, "取消", cancel, "quiet");
    return { impact, error };
  }
  function settings() {
    const mode = choice(
      top,
      "開始残高の参照",
      [
        ["auto", "最新の確定月末"],
        ["manual", "手動"],
      ],
      preview || start.mode === "auto" ? "manual" : s.opening.mode,
    );
    el(
      top,
      "p",
      "自動では対象者の最新確定月末の現預金を使います。手動の場合のみ以下の基準日と金額を使用します。",
    );
    const date = field(
      top,
      "基準日（当日終了時）",
      start.mode === "manual" ? start.date : "",
      "date",
    );
    const balance = field(
      top,
      "開始残高（円）",
      start.mode === "manual" ? String(start.yen) : "",
    );
    const warningField = field(top, "警告ライン（円）", String(warning));

    const error = el(top, "p", "", "alert");
    error.setAttribute("role", "alert");
    const touched = new Set<HTMLInputElement>();
    for (const input of [balance, warningField]) {
      const model = input === balance ? preview : !state.savingsScenarios;
      if (!model) continue;
      input.classList.add("model-value");
      const badge = el(
        input.parentElement?.parentElement ?? top,
        "small",
        "仮・未編集（初期値）",
      );
      input.addEventListener("input", () => {
        if (
          /^\d+$/.test(input.value) &&
          Number.isSafeInteger(Number(input.value))
        ) {
          touched.add(input);
          badge.hidden = true;
          input.classList.remove("model-value");
        }
      });
    }
    function change() {
      try {
        if (preview && mode.value === "manual" && !touched.has(balance))
          throw Error("開始残高を入力してください。");
        if (!state.savingsScenarios && !touched.has(warningField))
          throw Error("警告ラインを入力してください。");
        const next: SavingsScenario = {
          ...s,
          opening:
            mode.value === "auto"
              ? { mode: "auto" }
              : {
                  mode: "manual",
                  date: date.value,
                  yen: number(balance.value),
                },
          warningYen: number(warningField.value),
        };
        const opening = resolveStart(state, next);
        validateSavingsForSave(next, end, opening);
        if (approved) {
          const basis =
            JSON.stringify(next.opening) === JSON.stringify(s.opening)
              ? approved.opening
              : opening.mode === "manual"
                ? opening
                : null;
          if (!basis) throw Error("連携の基準残高を確認してください。");
          validateSavingsLinkChange(s, next, cashflow, basis);
        }
        if (cashflow.nisaLink) {
          if (opening.mode !== "manual")
            throw Error("NISA連携の基準日を確認してください。");
          validateNisaLink(state, next, opening, cashflow, false);
        }
        if (JSON.stringify(next) !== JSON.stringify(s)) commit?.(next);
      } catch (e) {
        error.textContent =
          e instanceof Error ? e.message : "計算条件を確認してください。";
      }
    }

    top.addEventListener("change", change);
    top.addEventListener("input", () => {
      if (!preview || start.mode !== "manual") return;
      try {
        const amount = number(balance.value),
          threshold = number(warningField.value);
        if (amount < 0 || threshold < 0)
          throw Error("0以上の整数を入力してください。");
        start.yen = amount;
        warning = threshold;
        draw();
      } catch (e) {
        error.textContent =
          e instanceof Error ? e.message : "金額を確認してください。";
      }
    });
    const clearError = () => {
      error.textContent = "";
    };

    date.oninput = clearError;
    balance.oninput = clearError;
    warningField.oninput = clearError;
    const toggle = () => {
      clearError();
      date.disabled = balance.disabled = mode.value === "auto";
    };
    mode.onchange = toggle;
    toggle();
  }
  function edit(entry: Entry) {
    const { month } = entry;
    if (entry.kind === "single" && commitFuture) {
      showPlanEditor(entry);
      return;
    }
    if (entry.kind === "rule" && commitFuture) {
      const revision = origin(entry.rule, month);
      const exception = s.overrides.some(
        (row) => row.ruleId === entry.rule.id && row.month === month,
      );
      if (
        !exception &&
        revision?.isActive &&
        (revision.cycle || revision.livingChange)
      ) {
        showPlanEditor({
          kind: revision.cycle ? "cycle" : "living",
          month,
          rule: entry.rule,
          revision,
        });
        return;
      }
    }
    begin(
      entry.kind === "single"
        ? "単発の収支"
        : entry.kind === "new"
          ? "繰り返しを追加"
          : month + " の繰り返し",
    );
    const rule = entry.kind === "rule" ? entry.rule : null;
    const base = rule && origin(rule, month);
    const override =
      rule &&
      s.overrides.find((o) => o.month === month && o.ruleId === rule.id);
    const single = entry.kind === "single" ? entry.single : undefined;
    const imported = rule && s.imports?.some((a) => a.ruleId === rule.id);
    if (imported)
      el(
        editor,
        "p",
        "取込行の手動変更はこの月だけに保存し、再取込後も維持します。以後の変更は取り込みから行ってください。",
      );
    const scope =
      rule && !imported
        ? choice(
            editor,
            "適用範囲",
            [
              ["month", "この月だけ"],
              ["forward", "この月以降"],
              ["original", "元ルール"],
            ],
            "month",
          )
        : null;
    if (scope)
      el(
        editor,
        "p",
        "適用範囲を切り替えると、選択した範囲の保存済みの値を読み直します。",
      );
    const body = el(editor, "div");
    function form() {
      body.replaceChildren();
      const range = (scope?.value ?? "month") as Scope;
      const source =
        range === "month" && override
          ? override.schedule
          : base?.isActive
            ? base.schedule
            : undefined;
      const active = rule
        ? choice(
            body,
            "操作",
            range === "month"
              ? override
                ? [
                    ["set", "月別設定"],
                    ["remove", "月別設定を解除"],
                  ]
                : [["set", "月別設定"]]
              : [
                  ["set", "繰り返しを設定"],
                  ["stop", "停止"],
                ],
            "set",
          )
        : null;
      const remove = single
        ? choice(
            body,
            "操作",
            [
              ["set", "変更"],
              ["remove", "単発を削除"],
            ],
            "set",
          )
        : null;
      const inputs = el(body, "div");
      const from =
        entry.kind === "new" ? field(inputs, "開始月", month, "month") : null;
      const date =
        entry.kind === "single"
          ? field(
              inputs,
              "取引日",
              single?.date ??
                (start.mode === "manual" && month === start.date.slice(0, 7)
                  ? ""
                  : month + "-01"),
              "date",
            )
          : null;
      const day = date
        ? null
        : field(inputs, "毎月の日（1〜31）", String(source?.day ?? 1));
      const label = el(el(inputs, "label", "費目"), "textarea");
      label.rows = 2;
      label.value = source?.label ?? single?.label ?? "";
      const direction = choice(
        inputs,
        "収支",
        [
          ["expense", "支出"],
          ["income", "収入"],
        ],
        source?.direction ?? single?.direction ?? "expense",
      );
      const {
        mode: amountMode,
        direct,
        read,
      } = amountFields(
        inputs,
        source?.amount ?? { mode: "direct", yen: single?.yen ?? 0 },
        !!date,
        () => {
          error.textContent = "";
          explain();
        },
      );
      const deletionImpact = single
        ? single.date + " の単発を削除します。"
        : "";
      const proposal = (): Proposal => {
        const scenario = structuredClone(s);
        if (
          anchor &&
          ((entry.kind === "rule" &&
            (month <= anchor.month ||
              (range === "original" &&
                base &&
                base.effectiveFrom <= anchor.month))) ||
            (from && from.value <= anchor.month))
        )
          throw Error("実績月より後の月を選んでください。");
        if (
          rule &&
          range === "forward" &&
          rule.revisions.some((r) => r.effectiveFrom === month)
        )
          throw Error("同じ月に予約があります。元ルールから編集してください。");
        if (rule && active?.value !== "set")
          return changeRule(s, rule.id, month, range, null);
        if (single && remove?.value === "remove") {
          scenario.singles = scenario.singles.filter((i) => i.id !== single.id);
          return { scenario, impact: deletionImpact };
        }
        const a = read();
        const schedule: Schedule = {
          day: day ? number(day.value) : 1,
          label: label.value,
          direction: direction.value === "income" ? "income" : "expense",
          amount: a,
        };
        if (rule) return changeRule(s, rule.id, month, range, schedule);
        if (date && a.mode === "direct") {
          if (start.mode === "manual" && date.value <= start.date)
            throw Error("単発は基準日より後の日付を指定してください。");
          const item = {
            id: single?.id ?? crypto.randomUUID(),
            date: date.value,
            label: label.value,
            direction: schedule.direction,
            yen: a.yen,
          };
          scenario.singles = scenario.singles.filter((i) => i.id !== item.id);
          scenario.singles.push(item);
          return {
            scenario,
            impact:
              (single ? single.date + " → " : "") + date.value + " の単発",
          };
        }
        if (!from) throw Error("開始月を確認してください。");
        if (start.mode === "manual" && from.value < start.date.slice(0, 7))
          throw Error("開始月は基準月以降を指定してください。");
        scenario.rules.push({
          id: crypto.randomUUID(),
          revisions: [{ effectiveFrom: from.value, isActive: true, schedule }],
        });
        return { scenario, impact: from.value + " から（終了なし）" };
      };
      const { impact, error } = submit(body, () => {
        const plan = proposal();
        const desc = inputs.hidden
          ? active?.value === "stop"
            ? "停止"
            : "削除・解除"
          : label.value +
            " " +
            (direction.value === "income" ? "収入" : "支出") +
            " " +
            money(amount(read()));
        return { ...plan, impact: desc + "\n" + plan.impact };
      });
      function explain() {
        inputs.hidden = !!(
          (active && active.value !== "set") ||
          (remove && remove.value !== "set")
        );
        if (rule)
          impact.textContent = changeRule(
            s,
            rule.id,
            month,
            range,
            null,
          ).impact.replace(
            "（月別設定を解除）",
            active?.value === "remove" ? "（月別設定を解除）" : "（月別設定）",
          );
        else if (remove?.value === "remove")
          impact.textContent = deletionImpact;
        else
          impact.textContent = date
            ? date.value + " の単発"
            : (from?.value ?? "") + " から（終了なし）";
      }
      body.oninput = (event) => {
        if (
          event.target === active ||
          event.target === remove ||
          event.target === from ||
          event.target === date ||
          event.target === day ||
          event.target === direct ||
          event.target === amountMode
        )
          error.textContent = "";
        explain();
      };
      explain();
    }
    if (scope) scope.onchange = form;
    form();
  }
  if (commit) settings();
  else el(top, "p", "警告ライン " + money(warning));

  function actualCell(parent: HTMLElement, month: string) {
    const value = actual?.months[month];
    const title = month + " 月末残高";
    const label =
      value === undefined
        ? "未入力"
        : (pending ? "同期中 " : "") + money(value);
    if (!commitActual) {
      el(parent, "span", label);
      return;
    }
    const saveActual = commitActual;
    const cell = el(parent, "div", "", "savings-actual-field");
    const original = value === undefined ? "" : String(value);
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.placeholder = "実績入力";
    input.setAttribute("aria-label", title + "（円）");
    input.defaultValue = original;
    input.value = original;
    appendLabeledNumericInput(document, cell, input, "円");
    const error = el(cell, "span", "", "alert");
    error.setAttribute("role", "alert");

    const close = () => {
      input.value = original;
      input.removeAttribute("aria-invalid");
      delete input.dataset.actualDraft;
      error.textContent = "";
      onDraftClosed?.();
    };
    input.oninput = () => {
      input.dataset.actualDraft = month;
      input.removeAttribute("aria-invalid");
      error.textContent = "";
    };
    input.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") input.blur();
      if (event.key === "Escape") close();
    };
    input.onblur = () => {
      if (input.dataset.actualDraft === undefined) return;
      const text = input.value.trim();
      const next = text === "" ? null : Number(text);
      if (next !== null && (!/^[0-9]+$/.test(text) || !validAmount(next))) {
        input.setAttribute("aria-invalid", "true");
        error.textContent = "0以上の整数で入力してください。";
        return;
      }
      if (
        next === (value ?? null) ||
        (next === null && !window.confirm(month + " の実績を消去しますか？"))
      ) {
        close();
        return;
      }
      input.disabled = true;
      error.textContent = "同期中…";
      void saveActual(month, next).catch(() => {
        input.disabled = false;
        error.textContent = "同期の結果を確認してください。";
      });
    };
  }
  if (commitActual) {
    const picker = el(content, "div");
    const selected = field(
      picker,
      "実績の対象月",
      anchor?.month ?? jstDate(new Date().toISOString()).slice(0, 7),
      "month",
    );
    const target = el(picker, "div");
    const select = () => {
      target.replaceChildren();
      if (/^[1-9][0-9]{3}-(0[1-9]|1[012])$/.test(selected.value))
        actualCell(target, selected.value);
    };
    selected.onchange = select;
    select();
  }
  if (anchor)
    el(
      content,
      "p",
      householdOpening
        ? anchor.month + " の本人月末実績 " + money(anchor.yen)
        : anchor.month +
            " の月末残高" +
            money(anchor.yen) +
            "を翌月からの予測に使用します。",
    );
  if (start.mode === "auto") {
    el(
      content,
      "p",
      "予測を始めるには対象月の月末残高を入力してください。計算条件で開始残高を手動設定することもできます。",
    );
    return;
  }
  el(
    content,
    "p",
    (householdOpening
      ? householdOpening.date +
        " 世帯の開始残高 " +
        (householdOpening.yen === null ? "未入力" : money(householdOpening.yen))
      : start.date + " 終了時 " + money(start.yen)) +
      " ｜ 警告 " +
      money(warning) +
      " 未満",
  );
  const first = start.date.slice(0, 7);
  if (!householdOpening)
    el(
      content,
      "p",
      preview
        ? "仮の開始残高"
        : s.opening.mode === "auto"
          ? currentOpening.mode === "auto"
            ? "月末残高から自動開始：" + first
            : "最新の確定月末を自動参照：" + first
          : "手動の開始残高",
    );
  const available = sources(state, s);
  const section = el(content, "details", "", "imports");
  el(section, "summary", "予算・給与・返済の取り込み");
  el(
    section,
    "p",
    "反映するまで表は変わりません。給与は控除前の総支給額です。予算に返済を含めている場合は二重計上にご注意ください。",
  );
  for (const a of s.imports ?? []) {
    const changed = hasDifference(s, a, available);
    const info =
      labels[a.source.kind] +
      " " +
      a.from +
      " から反映済み " +
      (a.source.kind === "repayment"
        ? a.source.data.plan
        : (a.source.kind === "salary" ? a.source.id + " " : "") +
          money(a.source.yen));
    el(section, "p", info + "（採用 " + a.at.slice(0, 10) + " UTC）");
    if (changed !== false)
      el(
        content,
        "p",
        labels[a.source.kind] +
          " " +
          a.from +
          (changed === null
            ? " からの採用分は参照元なし・照合不可"
            : " からの採用分に差分あり・未反映"),
        "impact",
      );
  }
  function applySource(v: Source) {
    begin(labels[v.kind] + "の取り込み");
    const from = field(editor, "適用月", "", "month");
    from.min = first;
    const day = field(editor, "計上日（1〜31）", "31");
    el(
      editor,
      "p",
      "同じ種類の取込ルールに反映します。基準日までの収支は計上しません。月別設定は維持します。",
    );
    const { impact, error } = submit(editor, () => {
      if (from.value < first)
        throw Error("基準月以降の適用月を指定してください。");
      return adopt(s, v, from.value, number(day.value));
    });
    const clearFeedback = () => {
      error.textContent = "";
      impact.textContent = "";
    };
    from.oninput = clearFeedback;
    day.oninput = clearFeedback;
  }
  if (commit) {
    if (s.comparison)
      action(
        section,
        "比較用の返済ファイルを解除",
        () => {
          begin("比較用ファイルの解除");
          submit(editor, () => {
            const scenario = structuredClone(s);
            delete scenario.comparison;
            return {
              scenario,
              impact:
                "比較用ファイルだけ解除します。採用済みの予定は残ります。",
            };
          });
        },
        "quiet",
      );
    action(
      section,
      "返済ファイルを比較用に読み込む",
      () => {
        begin("返済計画の比較");
        const file = field(editor, "返済計画（JSON）", "", "file");
        file.accept = ".json";
        el(
          editor,
          "p",
          "返済画面から出力したJSONを編集・整形せず選んでください。",
        );
        const preview = el(editor, "p");
        let data: Payments | undefined;
        file.onchange = async () => {
          data = undefined;
          impact.textContent = "";
          preview.textContent = "";
          const selected = file.files?.[0];
          if (!selected) return;
          try {
            if (selected.size > 100000) throw Error();
            const raw = await selected.text();
            const parsed: unknown = JSON.parse(raw);
            if (JSON.stringify(parsed) !== raw.trim()) throw Error();
            if (file.files?.[0] !== selected) return;
            validatePayments(parsed, s.memberId);
            data = parsed;
            error.textContent = "";
            preview.textContent =
              parsed.plan +
              " " +
              String(parsed.rows[0]?.month) +
              " から " +
              String(parsed.rows.at(-1)?.month) +
              " まで";
          } catch {
            if (file.files?.[0] !== selected) return;
            preview.textContent = "返済ファイルの対象を確認してください。";
          }
        };
        const { impact, error } = submit(editor, () => {
          if (!data) throw Error("有効な返済ファイルを選択してください。");
          return {
            scenario: { ...s, comparison: data },
            impact: data.plan + " を比較用に保存します。収支には反映しません。",
          };
        });
      },
      "quiet",
    );
    for (const v of available) {
      const detail =
        v.kind === "repayment"
          ? v.data.plan +
            " " +
            String(v.data.rows[0]?.month) +
            "〜" +
            String(v.data.rows.at(-1)?.month)
          : (v.kind === "salary"
              ? String(
                  state.payrollPlans.find((p) => p.id === v.id)?.targetYear,
                ) +
                "年 " +
                v.id +
                " "
              : "") + money(v.yen);
      action(section, labels[v.kind] + " " + detail + " を反映", () =>
        applySource(v),
      );
    }
  }
  const linkSection = el(content, "section");
  el(linkSection, "h2", "計上予定との連携");
  const entry = el(linkSection, "a", "返済計画を開く");
  entry.href = "#/repayment-plans";
  const incomeSource = el(linkSection, "a", "給与・手取りの計上予定を開く");
  incomeSource.href = "#/payroll";
  const costSource = el(linkSection, "a", "生活費の計上予定を開く");
  costSource.href = "#/budget";
  if (cashflow.link) {
    el(
      linkSection,
      "p",
      "連携中：" + (linkedPlan(cashflow)?.name ?? "給与・生活費の計上予定"),
    );
    if (planChanged || scheduleChanged || needsBridge)
      el(
        linkSection,
        "p",
        (planChanged ? "返済計画が更新されました。 " : "") +
          (pendingSources.has("salary")
            ? "給与・手取りの計上予定が要確認です。 "
            : "") +
          (pendingSources.has("budget")
            ? "生活費の計上予定が要確認です。 "
            : "") +
          (needsBridge ? "連携の基準残高が更新されました。 " : "") +
          "要更新。承認済みの版を表示中です。",
        "alert",
      );
    if (commitLink)
      action(
        linkSection,
        cashflow.link.planId
          ? "返済計画の連携を解除"
          : "上流の計上予定の連携を解除",
        () => {
          if (
            !confirm(
              "収支表への連携を解除し、元の収支ルールの表示に戻しますか？",
            )
          )
            return;
          const next = { ...cashflow };
          delete next.link;
          commitLink(next, s);
        },
        "quiet",
      );
  }
  const choices = single(latestRepaymentPlans(cashflow, s.memberId));
  const latestSources = latestSchedules(cashflow, s.memberId);
  if (commitLink && latestSources.length && !linkedPlan(cashflow)) {
    const controls = el(linkSection, "fieldset");
    el(controls, "legend", "給与・生活費の計上予定");
    const items = latestSources.map((schedule) => {
      const day = schedule.entries[0]?.date ?? "";
      const label =
        schedule.kind === "salary"
          ? `給与・手取り ${day.slice(0, 4)}`
          : `生活費 ${day.slice(0, 7)}`;
      const check = field(controls, label, "", "checkbox");
      check.checked =
        approved?.sources?.some(({ id }) => schedule.id === id) ?? false;
      return { check, schedule };
    });
    const checked = field(
      controls,
      "既存の収支行との重複を確認しました",
      "",
      "checkbox",
    );
    const note = el(controls, "p");
    note.setAttribute("role", "status");
    const comparison = el(controls, "div");
    controls.addEventListener("input", () => {
      comparison.replaceChildren();
      note.textContent = "";
    });
    action(controls, "上流の連携内容を確認", () => {
      comparison.replaceChildren();
      try {
        if (!checked.checked || currentOpening.mode !== "manual")
          throw Error("既存の収支行と収支表の基準残高を確認してください。");
        const schedules = items
          .filter(({ check }) => check.checked)
          .map(({ schedule }) => schedule);
        const next = confirmSourceLink(
          state,
          s,
          currentOpening,
          cashflow,
          schedules,
          jstDate(new Date().toISOString()),
        );
        const through = schedules
          .flatMap(({ entries }) => entries.map(({ date }) => date.slice(0, 7)))
          .reduce(
            (last, month) => (month > last ? month : last),
            period?.value || end,
          );
        const result = (data: CashflowState, basis: typeof currentOpening) =>
          data.nisaLink
            ? calculateNisaSavings(s, through, basis, data).cash.months
            : data.link
              ? calculateSourceSavings(s, through, basis, data).cash.months
              : simulateSavings({ ...s, opening: basis }, through).months;
        showProjectionComparison(
          projectCash,
          comparison,
          result(cashflow, start),
          { cash: { months: result(next, currentOpening) } },
          undefined,
          undefined,
          approved?.stops,
          next.link?.stops,
        );
        note.textContent = "変更前と変更後を確認してください。";
        action(comparison, "表示した上流の連携内容を保存", () => {
          if (confirm("表示した計上予定を収支表へ連携しますか？"))
            commitLink(next, s);
        });
      } catch (e) {
        note.textContent =
          e instanceof Error ? e.message : "上流の計上予定を確認してください。";
      }
    });
  }
  if (commitLink && choices.length) {
    const selected = choice(
      linkSection,
      "収支表へ連携する返済案",
      choices.map(({ id, name }) => [id, name]),
      cashflow.link?.planId ?? choices[0]?.id ?? "",
    );
    const review = el(linkSection, "details");
    el(review, "summary", "既存の収支行との対応を確認");
    el(
      review,
      "p",
      "この連携で置き換える手動の返済行を選択してください。既に採用した返済ファイルの行は月全体を照合します。",
    );
    const previousRules = new Set(approved?.manualRepayments?.rules);
    const previousSingles = new Set(approved?.manualRepayments?.singles);
    const imported = new Set(s.imports?.map(({ ruleId }) => ruleId));
    const rules = s.rules
      .filter(({ id }) => !imported.has(id))
      .map((rule) => {
        const title = rule.revisions.filter((row) => row.isActive).at(-1)
          ?.schedule.label;
        const control = field(
          review,
          "繰り返し：" + (title ?? rule.id),
          rule.id,
          "checkbox",
        );
        control.checked = previousRules.has(rule.id);
        return control;
      });
    const singles = s.singles
      .filter(
        ({ direction, date }) => direction === "expense" && date > start.date,
      )
      .map((row) => {
        const control = field(
          review,
          row.date + "：" + row.label,
          row.id,
          "checkbox",
        );
        control.checked = previousSingles.has(row.id);
        return control;
      });
    const sourceGroup = el(linkSection, "fieldset");
    el(sourceGroup, "legend", "上流の計上予定");
    const scheduled = latestSchedules(cashflow, s.memberId).map((source) => {
      const label =
        (source.kind === "salary" ? "給与・手取り " : "生活費 ") +
        (source.entries[0]?.date.slice(0, source.kind === "salary" ? 4 : 7) ??
          "");
      const checked = field(sourceGroup, label, "", "checkbox");
      checked.checked =
        cashflow.link?.sources?.some(({ id }) => id === source.id) ?? false;
      return { checked, source };
    });
    const inclusion = el(review, "fieldset");
    el(inclusion, "legend", "給与・生活費に含まれる返済");
    const rows = el(inclusion, "div");
    const entries = new Map(
      scheduled.flatMap(({ source }) =>
        source.entries.map(
          (entry) =>
            [JSON.stringify([source.id, entry.id]), { source, entry }] as const,
        ),
      ),
    );
    const inclusions: ReturnType<typeof addInclusion>[] = [];
    function addInclusion(initial?: PaymentInclusion) {
      const row = el(rows, "div");
      const source = choice(
        row,
        "返済額を含む上流の行",
        [
          ["", "選択"],
          ...[...entries].map(([key, { entry }]) => [
            key,
            entry.date + " " + entry.label + " " + money(entry.yen),
          ]),
        ],
        initial ? JSON.stringify([initial.sourceId, initial.entryId]) : "",
      );
      const selectedPlan = choices.find(({ id }) => id === selected.value);
      const names = new Map(
        selectedPlan?.loans.map(({ id, name }) => [id, name]),
      );
      const payments = selectedPlan
        ? projectRepayment(selectedPlan).events
        : [];
      const payment = choice(
        row,
        "その行に含まれる返済",
        [
          ["", "選択"],
          ...payments
            .filter(({ kind, paid }) => kind !== "draw" && paid > 0n)
            .map(({ id, date, paid, loanId }) => [
              id,
              date +
                " " +
                (names.get(loanId) ?? "") +
                " " +
                paid.toLocaleString("ja-JP") +
                "円",
            ]),
        ],
        initial?.repaymentId ?? "",
      );
      action(row, "この対応を解除", () => row.remove(), "quiet");
      return {
        row,
        read(): PaymentInclusion {
          const selectedEntry = entries.get(source.value);
          if (!selectedEntry || !payment.value)
            throw Error("返済を含む上流の行と返済予定を選んでください。");
          return {
            sourceId: selectedEntry.source.id,
            entryId: selectedEntry.entry.id,
            repaymentId: payment.value,
          };
        },
      };
    }
    for (const previous of cashflow.link?.includedPayments ?? [])
      inclusions.push(addInclusion(previous));
    action(
      inclusion,
      "含まれる返済を指定",
      () => inclusions.push(addInclusion()),
      "quiet",
    );
    const legacy = el(review, "div");
    let legacyMonths: ReturnType<typeof setLegacyMonths> = [];
    const legacyError = el(legacy, "p", "", "alert");
    const legacyInputs = el(legacy, "div");
    function setLegacyMonths() {
      legacyInputs.replaceChildren();
      const next = choices.find(({ id }) => id === selected.value);
      if (!next || currentOpening.mode !== "manual") return [];
      const matches = legacyRepaymentMonths(s, currentOpening, next);
      if (!matches.length) return [];
      el(
        legacyInputs,
        "p",
        "旧月額が元の借入先すべてと対応する版を月ごとに選んでください。",
      );
      const savedPlans = cashflow.repaymentPlans.filter(
        (row) =>
          row.memberId === s.memberId &&
          row.id === next.id &&
          row.version !== next.version,
      );
      const byRef = new Map(
        savedPlans.map((row) => [JSON.stringify([row.id, row.version]), row]),
      );
      return matches.map((row) => {
        const month = row.date.slice(0, 7);
        const remembered = approved?.legacyRepayments?.find(
          (proof) => proof.month === month && proof.ruleId === row.id,
        );
        const proof = choice(
          legacyInputs,
          month + " 旧月額 " + money(row.yen) + " の元返済案",
          [
            ["", "対応未確認"],
            ...[...byRef].map(([key, plan]) => [
              key,
              plan.name +
                "（" +
                plan.version.slice(0, 8) +
                "、" +
                plan.loans.map(({ name }) => name).join("、") +
                "）",
            ]),
          ],
          remembered
            ? JSON.stringify([remembered.planId, remembered.version])
            : "",
        );
        return {
          read(): LegacyRepaymentMatch {
            const original = byRef.get(proof.value);
            if (!original)
              throw Error(month + " の旧月額の内訳を確認してください。");
            return {
              month,
              ruleId: row.id,
              planId: original.id,
              version: original.version,
            };
          },
        };
      });
    }
    function refreshLegacy() {
      legacyError.textContent = "";
      try {
        legacyMonths = setLegacyMonths();
      } catch (e) {
        legacyMonths = [];
        legacyError.textContent =
          e instanceof Error ? e.message : "旧月額を確認してください。";
      }
    }
    refreshLegacy();
    selected.onchange = () => {
      rows.replaceChildren();
      inclusions.length = 0;
      refreshLegacy();
    };
    const checkedRows = field(
      review,
      "返済を含む行を確認しました",
      "",
      "checkbox",
    );
    const preview = el(linkSection, "p");
    preview.setAttribute("role", "status");
    const linkedComparison = el(linkSection, "div");
    linkSection.addEventListener("input", () => {
      linkedComparison.replaceChildren();
      preview.textContent = "";
    });
    action(linkSection, "連携内容を確認", () => {
      linkedComparison.replaceChildren();
      try {
        const plan = choices.find(({ id }) => id === selected.value);
        if (!plan || !checkedRows.checked)
          throw Error("連携する返済案と既存の収支行を確認してください。");
        if (currentOpening.mode !== "manual")
          throw Error("新しい計画の基準残高が確認できません。");
        const selectedSources = scheduled
          .filter(({ checked }) => checked.checked)
          .map(({ source }) => source);
        selectedSources.forEach((source) => verifySourceBasis(state, source));
        const projected = confirmRepaymentLink(
          cashflow,
          s,
          currentOpening,
          plan,
          {
            rules: rules
              .filter(({ checked }) => checked)
              .map(({ value }) => value),
            singles: singles
              .filter(({ checked }) => checked)
              .map(({ value }) => value),
          },
          selectedSources,
          inclusions
            .filter(({ row }) => row.isConnected)
            .map((entry) => entry.read()),
          legacyMonths.map((entry) => entry.read()),
          sourceApproval(
            state,
            s.memberId,
            currentOpening,
            cashflow,
            selectedSources,
            jstDate(new Date().toISOString()),
          ),
        );
        validateSourceSwitch(
          state,
          cashflow,
          projected,
          jstDate(new Date().toISOString()),
        );
        const requested = period?.value ?? end;
        const through =
          currentOpening.date.slice(0, 7) > requested
            ? initialEnd(currentOpening.date)
            : requested;
        const after = withNisaCash(
          calculateLinkedSavings(s, through, currentOpening, projected),
          through,
          currentOpening,
          projected,
        );
        const previousTerms = linkedPlan(cashflow);
        const previous =
          previousTerms && approved
            ? {
                terms: previousTerms,
                projection: withNisaCash(
                  calculateLinkedSavings(
                    s,
                    through,
                    approved.opening,
                    cashflow,
                  ),
                  through,
                  approved.opening,
                  cashflow,
                ),
              }
            : undefined;
        const before =
          previous?.projection.cash.months ??
          (cashflow.nisaLink
            ? calculateNisaSavings(s, through, start, cashflow).cash.months
            : approved && !approved.planId
              ? calculateSourceSavings(s, through, approved.opening, cashflow)
                  .cash.months
              : simulateSavings({ ...s, opening: start }, through).months);
        showProjectionComparison(
          projectCash,
          linkedComparison,
          before,
          after,
          plan,
          previous,
          approved?.stops,
          projected.link?.stops,
        );
        preview.textContent = "変更前と変更後を確認してください。";
        action(linkedComparison, "表示した連携内容を保存", () => {
          if (confirm("この返済案を連携しますか？")) commitLink(projected, s);
        });
      } catch (e) {
        preview.textContent =
          e instanceof Error ? e.message : "返済計画を確認してください。";
      }
    });
  }
  function withNisaCash(
    projection: ReturnType<typeof calculateLinkedSavings>,
    through: string,
    basis: { date: string; yen: number },
    data: CashflowState,
    change?: RepaymentChange,
  ) {
    if (!data.nisaLink) return projection;
    return {
      ...projection,
      cash: calculateNisaSavings(
        s,
        through,
        basis,
        data,
        change ? { repayment: change } : undefined,
      ).cash,
    };
  }
  const plan = linkedPlan(cashflow);
  if (plan && commit) {
    const test = el(linkSection, "details");
    el(test, "summary", "返済額を試す");
    const loan = choice(
      test,
      "試算する借入先",
      plan.loans.map(({ id, name }) => [id, name]),
      "",
    );
    const month = field(test, "試算の対象月", "", "month");
    const amount = field(test, "試算の返済設定額（円）", "", "number");
    const scope = choice(
      test,
      "変更の範囲",
      [
        ["month", "この月だけ"],
        ["following", "この月以降"],
      ],
      "month",
    );
    const message = el(test, "p");
    message.setAttribute("role", "status");
    const trialComparison = el(test, "div");
    action(test, "試算を表示", () => {
      trialComparison.replaceChildren();
      try {
        if (
          planChanged ||
          scheduleChanged ||
          needsBridge ||
          nisaNeedsReview(state, cashflow)
        )
          throw Error(
            "元計画または基準残高が更新されました。連携を再確認してください。",
          );
        const candidate: RepaymentChange = {
          loanId: loan.value,
          baseVersion: plan.version,
          month: month.value,
          monthly: number(amount.value),
          scope: scope.value === "following" ? "following" : "month",
        };
        const through = period?.value ?? end;
        const prior = withNisaCash(
          calculateLinkedSavings(s, through, start, cashflow),
          through,
          start,
          cashflow,
        );
        const after = withNisaCash(
          calculateLinkedSavings(s, through, start, cashflow, candidate),
          through,
          start,
          cashflow,
          candidate,
        );
        const oldLoan = prior.repayment.byLoan.find(
          ({ loanId }) => loanId === candidate.loanId,
        );
        const newLoan = after.repayment.byLoan.find(
          ({ loanId }) => loanId === candidate.loanId,
        );
        message.textContent =
          "元案 " +
          (oldLoan?.payoff ?? "試算期間内未完済") +
          " → 試算 " +
          (newLoan?.payoff ?? "試算期間内未完済");
        showProjectionComparison(
          projectCash,
          trialComparison,
          prior.cash.months,
          after,
          plan,
          {
            terms: plan,
            projection: prior,
          },
        );
        trial = candidate;
        nisaTrial = undefined;
        draw();
      } catch (e) {
        message.textContent =
          e instanceof Error ? e.message : "試算条件を確認してください。";
      }
    });
    action(
      test,
      "試算を破棄",
      () => {
        trial = undefined;
        message.textContent = "";
        trialComparison.replaceChildren();
        draw();
      },
      "quiet",
    );
  }
  const period = commit ? field(content, "表示終了月", end, "month") : null;
  if (period) period.min = first;
  const plansList = el(future, "div", "", "future-list");
  const planForm = el(future, "div", "", "future-editor");
  type PlanEntry =
    | { kind: "single"; month: string; single?: Single }
    | { kind: "cycle"; month: string; rule: Rule; revision: Revision }
    | { kind: "living"; month: string; rule: Rule; revision: Revision };
  const planKinds = [
    ["single", "単発イベント"],
    ["cycle", "周期イベント"],
    ["living", "生活費の変更"],
  ];
  const labelFor = (kind: string) =>
    planKinds.find(([key]) => key === kind)?.[1] ?? "";
  function resetPlanForm() {
    planForm.replaceChildren();
    if (!commitFuture) return;
    const kind = choice(planForm, "予定の種類", planKinds, "single");
    const body = el(planForm, "div");
    function render() {
      body.replaceChildren();
      renderPlanForm(body, kind.value);
    }
    kind.onchange = render;
    render();
  }
  function showPlanEditor(entry: PlanEntry) {
    future.open = true;
    planForm.replaceChildren();
    el(planForm, "h2", labelFor(entry.kind));
    renderPlanForm(planForm, entry.kind, entry);
    planForm.scrollIntoView({ block: "nearest" });
  }
  function renderPlanForm(
    parent: HTMLElement,
    kind: string,
    entry?: PlanEntry,
  ) {
    const single = entry?.kind === "single" ? entry.single : undefined;
    let rule = entry && entry.kind !== "single" ? entry.rule : undefined;
    let revision =
      entry && entry.kind !== "single" ? entry.revision : undefined;
    const editing = !!(single || revision);
    const schedule = revision?.isActive ? revision.schedule : undefined;
    const cycle = isCycle(revision) ? revision.cycle : undefined;
    const legacyDate = !!single && !single.monthSpecified;
    const guess = entry?.month ?? (first > current ? first : current);
    const initial = legacyDate
      ? single.date
      : (cycle?.start ??
        (revision
          ? revision.effectiveFrom
          : (single?.date.slice(0, 7) ?? planMonth(guess, anchor?.month))));
    const fields = el(parent, "div", "", "future-fields");
    const when = field(
      fields,
      legacyDate ? "取引日" : kind === "cycle" ? "起点年月" : "適用月",
      initial,
      legacyDate ? "date" : "month",
    );
    if (
      revision &&
      (kind === "living" || !!(anchor && cycle && cycle.start <= anchor.month))
    )
      when.disabled = true;
    const name =
      kind === "living"
        ? null
        : field(fields, "名称", single?.label ?? schedule?.label ?? "");
    const oldAmount = single?.yen ?? (schedule && amount(schedule.amount));
    const oldDirection = single?.direction ?? schedule?.direction;
    const cost = field(
      fields,
      kind === "living" ? "変更後の月額（円）" : "金額（円、支出はマイナス）",
      oldAmount === undefined
        ? ""
        : String(
            oldDirection === "expense" && kind !== "living"
              ? -oldAmount
              : oldAmount,
          ),
      "number",
    );
    const interval =
      kind === "cycle"
        ? field(fields, "周期（月）", String(cycle?.interval ?? 24), "number")
        : null;
    if (interval) interval.min = "1";
    const until =
      kind === "cycle"
        ? field(fields, "終了月（任意）", cycle?.end ?? "", "month")
        : null;
    const previousSource =
      single?.budgetExpenseId ??
      (isCycle(revision) ? revision.budgetExpenseId : undefined);
    const knownExpenses = new Set(
      state.budget.items
        .filter(
          (item) =>
            item.active && !item.archived && item.origin !== "provisional",
        )
        .map((item) => item.id),
    );
    if (previousSource) knownExpenses.add(previousSource);
    const source =
      kind !== "living" && knownExpenses.size
        ? choice(
            fields,
            "同じ支出の家計簿費目（任意）",
            [
              ["", "なし"],
              ...[...knownExpenses].map((id) => [
                id,
                state.budget.items.find((item) => item.id === id)?.purpose ||
                  id,
              ]),
            ],
            previousSource ?? "",
          )
        : null;
    const message = el(parent, "p");
    const error = el(parent, "p", "", "alert");
    error.setAttribute("role", "alert");
    const controls = el(parent, "div", "", "actions");
    const readOnly = !!(
      single &&
      anchor &&
      single.date.slice(0, 7) <= anchor.month
    );
    fields.inert = readOnly;
    const itemId = single?.id ?? rule?.id ?? crypto.randomUUID();
    function describe() {
      message.textContent = readOnly ? "実績月以前の予定です。" : "";
      if (
        kind === "living" &&
        when.value &&
        anchor &&
        when.value <= anchor.month
      )
        message.textContent =
          anchor.month === "9999-12"
            ? "実績月より後の月がありません。"
            : planMonth(when.value, anchor.month) + " から適用します。";
    }
    function apply(remove = false) {
      try {
        if (!commitFuture) return;
        const yen = remove ? 0 : number(cost.value);
        const direction =
          yen < 0
            ? "expense"
            : yen > 0
              ? "income"
              : (oldDirection ?? "expense");
        const expenseId = source?.value;
        if (expenseId && direction === "income" && !remove)
          throw Error("家計簿の費目を指定する場合は支出額を入力してください。");
        const reference = expenseId ? { budgetExpenseId: expenseId } : {};
        const month = when.value.slice(0, 7);
        let next: SavingsScenario;
        let applied = month;
        if (kind === "single") {
          const date = remove
            ? ""
            : legacyDate
              ? when.value
              : monthEndDate(month);
          if (!remove && start.mode === "manual" && date <= start.date)
            throw Error("単発は基準日より後の日付を指定してください。");
          next = putSingle(
            s,
            remove
              ? null
              : {
                  id: itemId,
                  date,
                  direction,
                  label: name?.value ?? "",
                  yen: Math.abs(yen),
                  ...(!legacyDate ? { monthSpecified: true as const } : {}),
                  ...reference,
                },
            s.singles.find((row) => row.id === itemId),
            anchor?.month,
          );
        } else if (kind === "cycle") {
          if (
            isCycle(revision) &&
            (revision.cycle.start === month ||
              (anchor && revision.effectiveFrom <= anchor.month))
          )
            applied = planMonth(revision.effectiveFrom, anchor?.month);
          next = putCycle(
            s,
            itemId,
            remove
              ? null
              : {
                  schedule: {
                    label: name?.value ?? "",
                    direction,
                    day: 31,
                    amount: { mode: "direct", yen: Math.abs(yen) },
                  },
                  cycle: {
                    start: month,
                    interval: number(interval?.value ?? ""),
                    ...(until?.value ? { end: until.value } : {}),
                  },
                  ...reference,
                },
            revision,
            anchor?.month,
          );
        } else {
          applied = planMonth(month, anchor?.month);
          if (!rule) {
            const adopted = s.imports?.find(
              (row) => row.source.kind === "budget",
            );
            rule = s.rules.find((row) =>
              adopted ? row.id === adopted.ruleId : row.householdLiving,
            );
            if (!rule && !useLiveBudget)
              throw Error(
                "置き換える生活費を確認できません。採用済みの計上予定は現在の連携から管理してください。",
              );
          }
          next = putLivingChange(
            s,
            rule ?? { id: itemId, revisions: [], householdLiving: true },
            month,
            remove ? null : yen,
            revision,
            anchor?.month,
          );
        }
        if (JSON.stringify(next) === JSON.stringify(s)) return;
        checkPlan(next);
        commitFuture(s, next);
        if (projectionInput?.scenario === s)
          projectionInput = { ...projectionInput, scenario: next };
        s = next;
        if (!remove && period && applied > period.value) period.value = applied;
        draw();
        if (!editing || remove) resetPlanForm();
        else if (rule && revision) {
          rule = s.rules.find((row) => row.id === rule?.id);
          revision = rule && origin(rule, applied);
        }
        error.textContent = "";
      } catch (e) {
        error.textContent =
          e instanceof Error ? e.message : "入力を確認してください。";
      }
    }
    fields.addEventListener("input", () => {
      describe();
      if (editing && !readOnly) apply();
    });
    if (editing) {
      if (!readOnly) {
        fields.addEventListener("change", () => apply());
        action(
          controls,
          kind === "cycle" ? "周期イベントを停止" : "予定を削除",
          () => apply(true),
          "quiet",
        );
      }
      action(controls, "予定一覧に戻る", resetPlanForm, "quiet");
    } else {
      action(controls, "追加", () => apply());
    }
    describe();
  }
  function drawPlans() {
    plansList.replaceChildren();
    const entries: {
      entry: Entry | PlanEntry;
      month: string;
      label: string;
    }[] = s.singles.map((single) => ({
      entry: { kind: "single", single, month: single.date.slice(0, 7) },
      month: single.date,
      label:
        labelFor("single") + "　" + single.label + "　" + money(signed(single)),
    }));
    for (const rule of s.rules) {
      for (const revision of rule.revisions) {
        const month = revision.effectiveFrom;
        if (!revision.isActive) continue;
        const { cycle, livingChange, schedule } = revision;
        const kind = cycle ? "cycle" : livingChange ? "living" : "rule";
        const cycleText = cycle
          ? "　" +
            String(cycle.interval) +
            "か月ごと" +
            (cycle.end ? " ／ " + cycle.end + "まで" : "")
          : "";
        entries.push({
          month,
          entry:
            kind === "rule"
              ? { kind, rule, month }
              : { kind, rule, month, revision },
          label:
            (labelFor(kind) || "繰り返し") +
            "　" +
            schedule.label +
            cycleText +
            "　" +
            money(amount(schedule.amount)),
        });
      }
    }
    futureSummary.textContent =
      "将来の変動・イベント予定（" + String(entries.length) + "件）";
    for (const { month, entry, label } of entries.sort((a, b) =>
      a.month.localeCompare(b.month),
    )) {
      const row = el(plansList, "div", "", "future-plan");
      if (commitFuture)
        action(
          row,
          month + "　" + label,
          () =>
            entry.kind === "cycle" || entry.kind === "living"
              ? showPlanEditor(entry)
              : edit(entry),
          "label-edit",
        );
      else el(row, "span", month + "　" + label);
    }
  }
  resetPlanForm();
  showNisaSavingsControls(
    content,
    state,
    s,
    currentOpening.mode === "manual" ? currentOpening : undefined,
    start,
    cashflow,
    projectCash,
    () => period?.value ?? end,
    commitLink ? (data) => commitLink(data, s) : null,
    (change) => {
      nisaTrial = change;
      if (change) {
        trial = undefined;
        if (period && period.value < change.month) period.value = change.month;
      }
      draw();
    },
    needsBridge || scheduleChanged || planChanged,
  );
  const output = el(content, "div");
  function draw() {
    drawPlans();
    output.replaceChildren();
    grid.replaceChildren();
    summary();
    let months: Table;
    let projection: ReturnType<typeof calculateLinkedSavings> | undefined;
    let nisa: ReturnType<typeof calculateNisaSavings> | undefined;
    try {
      const through = period?.value ?? end;
      nisa =
        cashflow.nisaLink && start.mode === "manual"
          ? calculateNisaSavings(s, through, start, cashflow, {
              projectCash,
              ...(trial ? { repayment: trial } : {}),
              ...(nisaTrial ? { nisa: nisaTrial } : {}),
            })
          : undefined;
      projection =
        nisa?.repayment ??
        (cashflow.link?.planId && start.mode === "manual"
          ? calculateLinkedSavings(s, through, start, cashflow, trial)
          : undefined);
      months =
        nisa?.cash.months ??
        projectCash(
          projection?.cash.months ??
            (cashflow.link && start.mode === "manual"
              ? calculateSourceSavings(s, through, start, cashflow).cash.months
              : simulateSavings(
                  {
                    ...s,
                    // A neutral offset allows monthly flows to render without a known balance.
                    opening: householdOpening
                      ? {
                          mode: "manual",
                          date: householdOpening.date,
                          yen: householdOpening.yen ?? 0,
                        }
                      : start,
                  },
                  through,
                ).months),
          householdOpening,
        );
      for (const month of months) monthTotals(month);
      end = through;
    } catch (e) {
      el(
        grid,
        "p",
        e instanceof Error ? e.message : "期間または金額を確認してください。",
        "alert",
      );
      return;
    }
    const actions = el(output, "div", "", "actions");
    if (trial) el(output, "p", "返済額の試算を表示中（未保存）");
    if (nisaTrial) el(output, "p", "NISAの試算を表示中（未保存）");
    if (projection || nisa)
      el(output, "p", "同日の表示と最低残高には、日付内の試算順を使います。");
    if (nisa)
      el(
        output,
        "p",
        "純資産に含めるのは現金、連携中のNISA、確認済みの負債です。",
      );
    const nisaMonths = new Map(
      nisa?.netAssets.map((month) => [month.month, month]),
    );
    const nisaEvents = new Map(nisa?.events.map((event) => [event.id, event]));
    const loanEvents = new Map(
      projection?.repayment.events.map((event) => [
        JSON.stringify([s.memberId, cashflow.link?.planId, event.id]),
        event,
      ]),
    );
    if (commit) {
      action(actions, "繰り返しを追加", () =>
        edit({ kind: "new", month: first }),
      );
      action(actions, "単発を追加", () =>
        edit({ kind: "single", month: first }),
      );
    }
    action(actions, "表示中の表をCSV保存", () => exportFile(months), "quiet");

    const missingIncome = !householdOpening && budget?.incomeYen === null;
    if (missingIncome)
      el(
        grid,
        "p",
        budget?.incomeReason ??
          "手取りを確認してください。残高の試算には未計算の手取りを含めていません。",
        "alert",
      );
    if (householdOpening?.yen === null)
      el(
        grid,
        "p",
        "世帯の開始残高には同じ基準日の本人と相手の月末実績が必要です。",
        "alert",
      );
    if (trial || nisaTrial) el(grid, "p", "試算中・未採用");
    const last = months.at(-1);
    const forecast =
      months.find(({ month }) => month === shiftMonth(current, 11)) ?? last;
    const currentRow = months.find(({ month }) => month === current);
    const totals = currentRow ? monthTotals(currentRow) : null;
    if (forecast) {
      const currentBalance = anchor?.yen ?? months[0]?.opening ?? 0;
      summary(
        householdOpening
          ? [
              "世帯の開始残高",
              householdOpening.yen === null
                ? "未入力"
                : money(householdOpening.yen),
            ]
          : ["現在残高", money(currentBalance)],
        [
          forecast.month + (householdOpening ? " 世帯予測残高" : " 予測残高"),
          forecast.unknownBalance ? "未計算" : money(forecast.closing),
        ],
        [
          "当月の純増額",
          totals && !missingIncome && !currentRow?.unknownIncome
            ? money(totals.income - totals.expense)
            : "未計算",
        ],
      );
      const balances = [
        householdOpening ? householdOpening.yen : currentBalance,
        forecast.unknownBalance ? null : forecast.closing,
        totals && !missingIncome && !currentRow?.unknownIncome
          ? totals.income - totals.expense
          : null,
      ];
      const summaryCards = front.firstElementChild?.children;
      for (const [index, balance] of balances.entries()) {
        if (
          balance !== null &&
          (balance < 0 || (index < 2 && balance < warning))
        ) {
          summaryCards?.[index]?.classList.add("is-danger");
        }
      }
    }
    const wrap = el(grid, "div", "", "month-wrap");
    const monthly = el(wrap, "table", "", "month-grid");
    monthly.setAttribute("aria-label", "貯金表");
    const head = el(el(monthly, "thead"), "tr");
    const headings = householdOpening
      ? ["年月", "世帯収入", "世帯支出", "世帯予測残高", "本人実績残高"]
      : ["年月", "収入", "支出", "予測残高", "実績残高"];
    for (const label of headings) el(head, "th", label);
    const body = el(monthly, "tbody");
    const rows = new Map(months.map((m) => [m.month, m]));
    for (const key of [
      ...new Set([...Object.keys(actual?.months ?? {}), ...rows.keys()]),
    ].sort()) {
      const m = rows.get(key);
      const row = el(body, "tr");
      const actualBalance = actual?.months[key];
      const recorded = actualBalance !== undefined;
      if (recorded) row.className = "recorded";
      const balance =
        actualBalance ?? (m && !m.unknownBalance ? m.closing : null);
      if (typeof balance === "number" && (balance < 0 || balance < warning)) {
        row.className = recorded ? "recorded is-danger" : "is-danger";
      }
      const monthCell = el(row, "th", key);
      if (recorded) el(monthCell, "small", "✓ 実績", "actual-badge");
      if (!anchor || key > anchor.month) {
        for (const event of m?.rows ?? []) {
          const rule =
            event.source === "rule"
              ? s.rules.find((row) => row.id === event.id)
              : undefined;
          const revision = rule && origin(rule, key);
          const exception =
            rule &&
            s.overrides.some(
              (row) => row.ruleId === rule.id && row.month === key,
            );
          if (event.source === "single" || (!exception && isCycle(revision)))
            el(monthCell, "small", event.label, "future-tag");
          if (
            !exception &&
            revision?.isActive &&
            revision.livingChange &&
            revision.effectiveFrom === key
          )
            el(monthCell, "small", "生活費変更", "future-tag living-tag");
        }
      }
      const totals = m ? monthTotals(m) : null;
      el(
        row,
        "td",
        m?.unknownIncome
          ? totals?.income
            ? "未計算（計上済み " + money(totals.income) + "）"
            : "未計算"
          : missingIncome && m && "previewIncome" in m && !totals?.income
            ? "未計算"
            : totals
              ? totals.income.toLocaleString("ja-JP")
              : "—",
      );
      el(row, "td", totals ? totals.expense.toLocaleString("ja-JP") : "—");
      el(
        row,
        "td",
        m && !m.unknownBalance ? m.closing.toLocaleString("ja-JP") : "—",
        "forecast-balance",
      );
      actualCell(el(row, "td"), key);
    }
    for (const m of months) {
      const panel = el(output, "article");
      el(panel, "h2", m.month);
      el(
        panel,
        "p",
        m.unknownBalance
          ? "最低 未計算"
          : "最低 " +
              money(m.minimum) +
              "（" +
              m.minimumDate +
              "）" +
              (m.warning ? " ・ 警告ライン未満" : ""),
        !m.unknownBalance && m.warning ? "alert" : "",
      );
      el(
        panel,
        "p",
        m.unknownBalance
          ? "月初 — ／ 月末 —"
          : "月初 " + money(m.opening) + " ／ 月末 " + money(m.closing),
      );

      showNisaMonth(panel, nisaMonths.get(m.month));
      const debt = projection?.debt.find(({ month }) => month === m.month);
      if (debt)
        el(
          panel,
          "p",
          debt.principal === null
            ? "月末の借金残高は不明"
            : "月末借金 " +
                money(debt.principal + debt.interest) +
                "（元本 " +
                money(debt.principal) +
                "、未払利息 " +
                money(debt.interest) +
                "）",
        );
      if (projection && plan) {
        const balances = loanBalances(plan, projection, m.month);
        if (balances.size) {
          const list = el(panel, "ul");
          for (const { name, text } of balances.values())
            el(list, "li", name + " 月末残高 " + text);
        }
      }
      const table = el(panel, "table");
      table.setAttribute("aria-label", m.month + " の収支");
      const heading = el(el(table, "thead"), "tr");
      for (const text of ["月日", "費目", "収支", "残高"])
        el(heading, "th", text);
      const tbody = el(table, "tbody");
      for (const row of m.rows) {
        const tr = el(tbody, "tr");
        el(tr, "td", row.date.slice(5).replace("-", "/"));
        const cell = el(tr, "td");
        const rule =
          row.source === "rule"
            ? s.rules.find((r) => r.id === row.id)
            : undefined;
        const single =
          row.source === "single"
            ? s.singles.find((i) => i.id === row.id)
            : undefined;
        const change = () => {
          if (rule) edit({ kind: "rule", rule, month: m.month });
          else if (single) edit({ kind: "single", single, month: m.month });
        };
        if (commit && (rule || single))
          action(cell, row.label, change, "label-edit");
        else el(cell, "span", row.label);
        const nisaEvent = nisaEvents.get(row.id);
        if (nisaEvent)
          el(
            cell,
            "small",
            nisaEvent.kind === "nisa-withdrawal"
              ? "売却簿価 " +
                  money(nisaEvent.bookYen) +
                  (nisaEvent.saleLimitYen === undefined
                    ? ""
                    : " ／ 売却直前の上限 " + money(nisaEvent.saleLimitYen))
              : nisaEvent.timing === "beginning"
                ? "月初相当で運用"
                : "月末相当で運用",
          );
        const event = loanEvents.get(row.id);
        if (event) {
          const format = (value: bigint) =>
            value.toLocaleString("ja-JP") + "円";
          el(
            cell,
            "small",
            (event.kind === "draw"
              ? "借入元本 " + format(event.principal)
              : "設定 " +
                format(event.configured) +
                "、元本充当 " +
                format(event.principal) +
                "、利息 " +
                format(event.interest) +
                "、未使用 " +
                format(event.unused)) +
              "、行後元本 " +
              format(event.balance) +
              "、未払利息 " +
              format(event.unpaidInterest),
          );
        }
        if (rule) {
          const rev = origin(rule, m.month);
          const snapshot = s.overrides.find(
            (o) => o.ruleId === rule.id && o.month === m.month,
          );
          if (snapshot) el(cell, "small", "月別");
          const a = (
            snapshot?.schedule ?? (rev?.isActive ? rev.schedule : undefined)
          )?.amount;
          if (a?.mode === "breakdown") {
            const details = el(cell, "details");
            el(details, "summary", "内訳");
            for (const part of a.items)
              el(details, "div", part.label + " " + money(part.yen));
          }
        }
        el(
          tr,
          "td",
          (row.direction === "income" ? "+" : "−") +
            row.yen.toLocaleString("ja-JP"),
          row.direction,
        );
        el(
          tr,
          "td",
          m.unknownBalance ? "—" : row.balance.toLocaleString("ja-JP"),
        );
      }
      if (!m.rows.length)
        el(
          panel,
          "p",
          "previewIncome" in m
            ? "手取り・生活費の月額試算（日付付きの明細なし）"
            : "収支なし",
        );
      if (commit) {
        const list = el(panel, "details");
        el(list, "summary", "この月のルールを管理");
        for (const r of s.rules) {
          const rev = origin(r, m.month);
          if (!rev) continue;
          const previous = r.revisions
            .filter((v) => v.isActive && v.effectiveFrom <= m.month)
            .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
          action(
            list,
            (rev.isActive ? "" : "停止中：") +
              (previous?.isActive ? previous.schedule.label : r.id),
            () => edit({ kind: "rule", rule: r, month: m.month }),
            "quiet",
          );
        }
        action(
          list,
          "単発を追加（" + m.month + "）",
          () => edit({ kind: "single", month: m.month }),
          "quiet",
        );
      }
    }
  }
  if (period) period.oninput = draw;
  draw();
}

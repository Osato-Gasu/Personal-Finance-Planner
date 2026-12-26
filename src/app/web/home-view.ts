import {
  activeCashflow,
  fold,
  household,
  modelDebt,
  modelNotice,
  savingsModel,
  owner,
  yen,
} from "./plan-display";
import { nisaModel } from "./nisa-simulator-view";
import {
  projectNisaScenario,
  type NisaScenarioInput,
} from "../../domain/nisa-scenario";
import { projectNisaCash } from "../../domain/nisa-cashflow";
import { latestActual } from "../../domain/savings-actuals";
import {
  linkedNisaPlan,
  projectRepayment,
  type RepaymentTerms,
} from "../../domain/cashflow";
import { linkedPlan } from "../../domain/cashflow-projection";
import { resolveStart } from "../../domain/savings-import";
import { savingsFor, type AppState } from "../../domain/state";

export function showHome(
  details: HTMLElement,
  state: AppState,
  nisaDraft: Partial<NisaScenarioInput> = {},
  debtDraft: { preview?: RepaymentTerms; edited?: Set<string> } = {},
) {
  function add<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
    const item = document.createElement(tag);
    item.textContent = text;
    details.append(item);
    return item;
  }
  const flow = add("div");
  flow.className = "home-flow";
  function tile(route: string, title: string, amount: string, example = false) {
    const link = document.createElement("a");
    link.href = "#/" + route;
    const number = document.createElement("strong");
    number.textContent = amount;
    link.append(title + (example ? " ・仮" : ""), number);
    flow.append(link);
  }
  try {
    const budget = household(state);
    const { visible, nisa, repayment, hidden } = activeCashflow(state);
    const approvedNisa = linkedNisaPlan(visible);
    const approvedDebt = linkedPlan(visible);
    const [scenario] = savingsFor(state);
    const self = owner(state);
    const anchor = latestActual(
      state.savingsActuals?.find((a) => a.memberId === self.id),
    );
    const approvedOpening = visible.link?.opening ?? visible.nisaLink?.opening;
    const start =
      scenario.memberId !== self.id
        ? null
        : approvedOpening
          ? { mode: "manual" as const, ...approvedOpening }
          : resolveStart(state, scenario);
    const provisionalNisa = !nisa && Object.keys(nisaDraft).length < 4;
    const provisionalDebt = !repayment && (debtDraft.edited?.size ?? 0) < 4;
    if (
      budget.provisional ||
      provisionalNisa ||
      provisionalDebt ||
      (!anchor && start?.mode === "auto")
    )
      add("p", modelNotice);
    tile(
      "take-home",
      "手取り",
      yen(budget.incomeYen),
      budget.provisionalIncome,
    );
    tile("budget", "生活費", yen(budget.expenseYen), budget.provisionalExpense);
    tile("budget", "余り", yen(budget.remainingYen), budget.provisional);
    const investment = approvedNisa ?? nisa;
    tile(
      "nisa-plans",
      "NISA 評価額" + (approvedNisa ? "（採用済み）" : "（未採用）"),
      yen(
        investment
          ? (projectNisaCash(investment).points.at(-1)?.marketYen ?? null)
          : (projectNisaScenario({ ...nisaModel, ...nisaDraft })?.valueYen ??
              null),
      ),
      provisionalNisa,
    );
    const debt =
      approvedDebt ?? repayment ?? debtDraft.preview ?? modelDebt(self.id);
    tile(
      "repayment-plans",
      "初月返済" + (approvedDebt ? "（採用済み）" : "（未採用）"),
      yen(projectRepayment(debt).months[0]?.paid ?? 0n),
      provisionalDebt,
    );
    tile(
      "savings",
      "貯金" + (anchor ? "（実績）" : "（開始残高）"),
      yen(
        anchor?.yen ??
          (start?.mode === "manual"
            ? start.yen
            : start
              ? savingsModel.opening
              : null),
      ),
      !anchor && start?.mode === "auto",
    );
    if (hidden) add("p", "選定外の計画との連携は現行には未反映です。");
  } catch {
    add("p", "計算条件と連携を確認してください。");
  }
  return fold(details, "履歴・復元");
}

export function showDevice(
  enabled: boolean,
  online: boolean,
  paragraph: (text: string) => void,
  button: (label: string, action: () => Promise<void>) => void,
  enable: () => Promise<void>,
  disable: () => Promise<void>,
) {
  paragraph("オフライン閲覧 " + (enabled ? "オン" : "オフ"));
  if (enabled) button("無効化して副本を消去", disable);
  else if (online) {
    paragraph("本人専用端末のみ。切断中は遠隔消去できません。");
    button("この端末で有効化", enable);
  }
}

import type { RationalAmount } from "../../domain/checked-arithmetic";
import {
  emptyCashflow,
  latestNisaPlans,
  latestRepaymentPlans,
  type CashflowState,
  type RepaymentTerms,
} from "../../domain/cashflow";
import { calculateBudgetSummary } from "../../domain/budget";
import {
  canPreviewSimple,
  initialSimpleExpenseYen,
  initialBudget,
  resolveProjectedBudgetIncome,
} from "../../modules/initial-projection";
import { jstDate, monthEndDate } from "../../domain/month-end";
import type { AppState } from "../../domain/state";
import type { CurrentTakeHomeOptions } from "../../domain/take-home-current-context";
import { shiftMonth } from "./savings-edit";
import { visibleEditorState } from "./editor";

export const savingsModel = { opening: 200000, warning: 100000 };
export const today = () => jstDate(new Date().toISOString());
export function owner(state: AppState) {
  const member = state.members.find((m) => m.role === "self" && m.active);
  if (!member) throw Error("本人を確認できません。");
  return member;
}
// Resolve versions before ranking IDs. Neither a link nor a cutoff is a formal flag.
export function single<
  T extends { id: string; formal?: boolean; updatedAt?: string },
>(plans: readonly T[]) {
  const time = (p: T) => {
    const date = p.updatedAt;
    if (
      typeof date !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
        date,
      ) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date.slice(0, 10)).toISOString().slice(0, 10) !==
        date.slice(0, 10)
    )
      return -Infinity;
    return Date.parse(date);
  };
  return [...plans]
    .sort(
      (a, b) =>
        Number(b.formal === true) - Number(a.formal === true) ||
        time(b) - time(a) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, 1);
}

export function activeCashflow(state: AppState) {
  const data = state.cashflow ?? emptyCashflow;
  const id = owner(state).id;
  const nisa = single(latestNisaPlans(data, id))[0];
  const repayment = single(latestRepaymentPlans(data, id))[0];
  const hiddenNisa = !!data.nisaLink && data.nisaLink.planId !== nisa?.id;
  const hiddenDebt = !!data.link?.planId && data.link.planId !== repayment?.id;
  const visible: CashflowState = {
    ...data,
    ...(hiddenNisa ? { nisaLink: null } : {}),
  };
  if (hiddenDebt) delete visible.link;
  return { visible, nisa, repayment, hidden: hiddenNisa || hiddenDebt };
}

export function readLiveBudget(
  state: AppState,
  date = today(),
  options?: CurrentTakeHomeOptions,
) {
  const current = visibleEditorState(state);
  const simple = current.budget.mode === "simple" && canPreviewSimple(current);
  const projected = initialBudget(
    simple
      ? {
          ...current,
          budget: {
            ...current.budget,
            simpleMonthlyExpenseYen: initialSimpleExpenseYen,
          },
        }
      : current,
  );
  const portions = new Map<string, RationalAmount>();
  const summary = calculateBudgetSummary(
    projected,
    date,
    (item, amount) => portions.set(item.id, amount),
    resolveProjectedBudgetIncome(state, options),
  );
  const provisionalExpense =
    simple ||
    (projected.budget.mode === "detailed" &&
      projected.budget.items.some(
        (i) => i.origin === "provisional" && i.active && !i.archived,
      ));
  return {
    summary,
    portions: projected.budget.mode === "detailed" ? portions : null,
    provisionalExpense,
  };
}
export function household(
  state: AppState,
  date = today(),
  options?: CurrentTakeHomeOptions,
) {
  const { summary, ...display } = readLiveBudget(state, date, options);
  return { ...summary.self, ...display };
}
export function modelDebt(
  memberId: string,
  month = today().slice(0, 7),
): RepaymentTerms {
  return {
    id: "preview",
    version: "preview",
    name: "返済計画",
    memberId,
    cutoff: monthEndDate(shiftMonth(month, -1)),
    extras: [],
    loans: [
      {
        id: "preview",
        name: "借入先",
        principal: 0,
        monthly: 0,
        rateBasisPoints: 0,
        day: 1,
        firstDate: month + "-01",
        confirmedInterest: 0,
        accruedInterest: 0,
        overrides: {},
      },
    ],
  };
}
export function fold(parent: HTMLElement, title: string) {
  const detail = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = title;
  detail.append(summary);
  parent.append(detail);
  return detail;
}
export function yen(value: number | bigint | null) {
  return value === null ? "未計算" : value.toLocaleString("ja-JP") + "円";
}
export function band(parent: HTMLElement) {
  const box = document.createElement("div");
  box.className = "plan-band";
  box.setAttribute("role", "status");
  parent.append(box);
  return (...entries: [string, string][]) => {
    box.replaceChildren();
    for (const [title, value] of entries) {
      const item = document.createElement("span");
      const number = document.createElement("strong");
      number.textContent = value;
      const label = document.createElement("span");
      label.textContent = title;
      item.append(label, number);
      box.append(item);
    }
  };
}

// Native date segments and number steppers can emit change on every keystroke.
// Keep the editor mounted until focus leaves the edited field.
export function onPlanChange(
  area: HTMLElement,
  publish: (event: Event) => void,
) {
  const pending = new WeakSet<EventTarget>();
  area.addEventListener("change", (event) => {
    const field = event.target as HTMLInputElement | null;
    if (field && ["date", "month", "number"].includes(field.type))
      pending.add(field);
    else publish(event);
  });
  area.addEventListener("focusout", (event) => {
    if (event.target && pending.delete(event.target)) publish(event);
  });
}

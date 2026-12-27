import { activeCashflow, fold, household, today, yen } from "./plan-display";
import { projectNisaCash } from "../../domain/nisa-cashflow";
import { linkedNisaPlan, projectRepayment } from "../../domain/cashflow";
import { nisaOffsetEvents } from "../../domain/cashflow-nisa-projection";
import {
  linkedPlan,
  projectedSchedules,
} from "../../domain/cashflow-projection";
import { verifySourceBasis } from "../../domain/cashflow-sources";
import { savingsFor, type AppState } from "../../domain/state";

export function monthlyHomeAllocation(state: AppState, date = today()) {
  const budget = household(state, date);
  const { visible } = activeCashflow(state);
  const month = date.slice(0, 7);
  const nisa = linkedNisaPlan(visible);
  const repayment = linkedPlan(visible);
  const current = ({ date }: { date: string }) => date.startsWith(month);
  const monthlyOrders = new Set(
    nisa?.orders.flatMap((order) =>
      order.kind === "buy" && order.cadence === "monthly" ? [order.id] : [],
    ),
  );
  const events = nisa ? projectNisaCash(nisa).events : [];
  const contributions = events.filter(
    (item) =>
      item.kind === "nisa-contribution" &&
      current(item) &&
      monthlyOrders.has(item.orderId),
  );
  const payments = repayment
    ? projectRepayment(repayment).events.filter(
        (item) => item.kind === "regular" && current(item),
      )
    : [];

  const schedules = visible.link
    ? projectedSchedules(visible, visible.link)
    : [];
  function included(sourceId: string, entryId: string) {
    const schedule = schedules.find(({ id }) => id === sourceId);
    if (!schedule || schedule.kind !== "budget") return false;
    verifySourceBasis(state, schedule);
    return schedule.entries.some(
      (item) => item.id === entryId && current(item),
    );
  }
  const allocatedDebt = payments.reduce((total, payment) => {
    const match = visible.link?.includedPayments?.find(
      ({ repaymentId }) => repaymentId === payment.id,
    );
    return (
      total +
      (match && included(match.sourceId, match.entryId) ? 0n : payment.paid)
    );
  }, 0n);
  const [scenario] = savingsFor(state);
  const activeExpenseIds = budget.portions;
  let unresolvedOverlap = false;
  let allocatedNisa = contributions.reduce(
    (sum, item) => sum + BigInt(item.yen),
    0n,
  );
  const trades = nisaOffsetEvents(visible, events);
  let includedYen = 0;
  for (const match of visible.nisaLink?.offsets ?? []) {
    if (match.direction !== "expense" || !current(match)) continue;
    if (
      !match.sourceVersion &&
      !contributions.some(({ id }) => id === match.eventId)
    )
      continue;
    const trade = trades.get(match.eventId);
    if (!trade || trade.kind !== "nisa-contribution" || !current(trade)) {
      unresolvedOverlap = true;
      continue;
    }
    const accountForIncluded = () => {
      if (match.sourceVersion) includedYen += trade.yen;
      else allocatedNisa -= BigInt(trade.yen);
    };
    if (
      match.source === "linked" &&
      schedules.some(({ id, memberId, entries }) =>
        entries.some(
          ({ id: entryId }) =>
            match.rowId === JSON.stringify([memberId, id, entryId]) &&
            included(id, entryId),
        ),
      )
    ) {
      accountForIncluded();
      continue;
    }
    if (scenario.memberId === budget.memberId && match.source !== "linked") {
      const revision = scenario.rules
        .find(({ id }) => id === match.rowId)
        ?.revisions.filter(({ effectiveFrom }) => effectiveFrom <= month)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
      const expenseId =
        match.source === "rule"
          ? revision?.isActive
            ? revision.budgetExpenseId
            : undefined
          : scenario.singles.find(
              ({ id, date }) => id === match.rowId && date === match.date,
            )?.budgetExpenseId;
      if (expenseId && activeExpenseIds?.has(expenseId)) {
        accountForIncluded();
        continue;
      }
      if (expenseId) unresolvedOverlap = true;
    } else {
      unresolvedOverlap = true;
    }
  }
  // Split the original embedded amount out of living costs before allocating
  // the edited monthly contribution, including when it has become zero.
  if (includedYen > budget.expenseYen) unresolvedOverlap = true;
  if (includedYen && !unresolvedOverlap) {
    budget.expenseYen -= includedYen;
    if (budget.remainingYen !== null) budget.remainingYen += includedYen;
  }
  const remaining =
    budget.remainingYen === null || budget.provisional || unresolvedOverlap
      ? null
      : BigInt(budget.remainingYen) - allocatedNisa - allocatedDebt;
  return { budget, allocatedNisa, allocatedDebt, remaining };
}

export function showHome(details: HTMLElement, state: AppState) {
  function add<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
    const item = document.createElement(tag);
    item.textContent = text;
    details.append(item);
    return item;
  }
  function tile(
    parent: HTMLElement,
    route: string,
    title: string,
    amount: string,
    highlight = false,
    provisional = false,
  ) {
    const link = document.createElement("a");
    link.href = "#/" + route;
    if (highlight) link.className = "home-highlight";
    const number = document.createElement("strong");
    number.textContent = amount;
    link.append(title, number);
    if (provisional) {
      const badge = document.createElement("small");
      badge.textContent = "仮";
      badge.title = "未入力の項目は仮の目安値で計算中";
      link.append(badge);
    }
    parent.append(link);
  }
  function operator(parent: HTMLElement, text: string) {
    const line = document.createElement("span");
    line.textContent = text;
    parent.append(line);
  }

  try {
    const { budget, allocatedNisa, allocatedDebt, remaining } =
      monthlyHomeAllocation(state);
    const flow = add("div");
    flow.className = "home-flow";
    tile(flow, "take-home", "月手取り", yen(budget.incomeYen));
    operator(flow, "−");
    tile(
      flow,
      "budget",
      "生活費",
      yen(budget.expenseYen),
      false,
      budget.provisionalExpense,
    );
    operator(flow, "＝");
    tile(flow, "budget", "月の余り", yen(budget.remainingYen), true);

    const section = add("section");
    section.className = "home-allocation";
    const heading = document.createElement("h2");
    heading.textContent = "余りの配分";
    section.append(heading);
    const parts = [
      ["nisa-plans", "NISA積立月額", allocatedNisa],
      ["repayment-plans", "定例返済月額", allocatedDebt],
      ["savings", "配分後の貯金額", remaining],
    ] as const;
    if (
      remaining !== null &&
      remaining >= 0n &&
      (budget.remainingYen ?? 0) > 0
    ) {
      const bar = document.createElement("div");
      bar.className = "home-allocation-bar";
      bar.setAttribute("aria-hidden", "true");
      for (const [, , amount] of parts) {
        const segment = document.createElement("span");
        segment.style.flexBasis =
          String((100 * Number(amount)) / Number(budget.remainingYen)) + "%";
        bar.append(segment);
      }
      section.append(bar);
    }
    const tiles = document.createElement("div");
    tiles.className = "home-flow home-allocation-tiles";
    for (const [route, label, amount] of parts)
      tile(tiles, route, label, yen(amount), route === "savings");
    section.append(tiles);
  } catch {
    add("p", "当月の収支と連携を確認してください。");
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

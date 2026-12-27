import { single } from "./plan-display";
import {
  latestNisaPlans,
  linkedNisaPlan,
  type CashflowState,
  type NisaOffset,
} from "../../domain/cashflow";
import {
  calculateNisaSavings,
  nisaNeedsReview,
  nisaOffsetChoices,
  nisaOffsetEvents,
  nisaOffsetKey,
  ordinaryProjection,
  validateNisaLink,
} from "../../domain/cashflow-nisa-projection";
import {
  nisaBucketLabels,
  projectNisaCash,
  type NisaCashChange,
  type NisaCashEvent,
} from "../../domain/nisa-cashflow";
import type { Opening, SavingsScenario } from "../../domain/savings";
import type { AppState } from "../../domain/state";
import type { Table } from "./savings-edit";

type Projection = ReturnType<typeof calculateNisaSavings>;
type MonthView = Projection["netAssets"][number];

function element<K extends keyof HTMLElementTagNameMap>(
  root: HTMLElement,
  tag: K,
  text = "",
) {
  const el = document.createElement(tag);
  el.textContent = text;
  root.append(el);
  return el;
}

function action(root: HTMLElement, title: string, run: () => void) {
  const button = element(root, "button", title);
  button.type = "button";
  button.onclick = run;
}

function choose(root: HTMLElement, title: string) {
  const control = element(element(root, "label", title), "select");
  control.setAttribute("aria-label", title);
  return control;
}

function field(root: HTMLElement, title: string, type: string) {
  const input = element(element(root, "label", title), "input");
  input.type = type;
  return input;
}

function yen(amount: number | null | undefined) {
  return amount === null || amount === undefined
    ? "不明"
    : amount.toLocaleString("ja-JP") + "円";
}

function showChange(
  root: HTMLElement,
  before: Projection | undefined,
  after: Projection,
  base: Projection["cash"]["months"],
  through: string,
  offsets: readonly NisaOffset[] = [],
) {
  const months = new Map(base.map((month) => [month.month, month]));
  const adjusted = new Set(
    offsets.map((offset) =>
      JSON.stringify([offset.date.slice(0, 7), offset.source, offset.rowId]),
    ),
  );
  const oldPoints = new Map(
    before?.netAssets.map((month) => [month.month, month]),
  );
  const newPoints = new Map(
    after.netAssets.map((month) => [month.month, month]),
  );
  const table = element(root, "table");
  table.setAttribute("aria-label", "NISA連携の前後比較");
  const headings = element(element(table, "thead"), "tr");
  for (const title of [
    "月",
    "日付・枠と入出金",
    "最低現金",
    "月末現金",
    "名目NISA",
    "名目純資産",
  ])
    element(headings, "th", title);
  const body = element(table, "tbody");
  for (const month of after.cash.months) {
    if (month.month > through) continue;
    const previous = months.get(month.month);
    const oldPoint = oldPoints.get(month.month);
    const newPoint = newPoints.get(month.month);
    const row = element(body, "tr");
    element(row, "th", month.month).scope = "row";
    const transactions = element(row, "td");
    const isNisa = (entry: (typeof month.rows)[number]) =>
      entry.linked?.kind === "nisa-contribution" ||
      entry.linked?.kind === "nisa-withdrawal" ||
      adjusted.has(nisaOffsetKey(entry));
    for (const [label, events] of [
      ["前", previous?.rows.filter(isNisa)],
      ["後", month.rows.filter(isNisa)],
    ] as const) {
      const detail = events?.map(
        (event) =>
          event.date +
          " " +
          event.label +
          " " +
          (event.direction === "income" ? "+" : "−") +
          yen(event.yen),
      );
      element(
        transactions,
        "div",
        label + " " + (detail?.join("、") || "該当なし"),
      );
    }
    const pairs = [
      [previous?.minimum, month.minimum],
      [previous?.closing, month.closing],
      [oldPoint?.nisa?.marketYen, newPoint?.nisa?.marketYen],
      [oldPoint?.netYen, newPoint?.netYen],
    ];
    for (const [index, [old, next]] of pairs.entries()) {
      const days =
        index === 0 && previous
          ? "（" + previous.minimumDate + " → " + month.minimumDate + "）"
          : "";
      element(row, "td", yen(old) + " → " + yen(next) + days);
    }
  }
}

function eventLabel(event: NisaCashEvent) {
  return (
    event.date +
    " " +
    nisaBucketLabels[event.bucket] +
    " " +
    (event.kind === "nisa-contribution" ? "積立 " : "取り崩し ") +
    yen(event.yen)
  );
}

export function showNisaMonth(root: HTMLElement, point: MonthView | undefined) {
  if (!point) return;
  const section = element(root, "section");
  section.setAttribute("aria-label", point.month + " の名目純資産");
  element(section, "p", "月末純資産 " + yen(point.netYen));
  element(
    section,
    "p",
    "現金 " +
      yen(point.cashYen) +
      " ＋ NISA名目評価 " +
      yen(point.nisa?.marketYen) +
      " − 借金残高（未払利息込み） " +
      yen(point.debtYen),
  );
  if (point.nisa) {
    const list = element(section, "ul");
    for (const bucket of ["tsumitate", "growth"] as const) {
      const part = point.nisa.buckets[bucket];
      element(
        list,
        "li",
        nisaBucketLabels[bucket] +
          " 評価 " +
          yen(part.marketYen) +
          " ／ 簿価 " +
          yen(part.bookYen) +
          " ／ 当月の残り売却可能額 " +
          yen(part.sellableYen),
      );
    }
  }
}

export function showNisaSavingsControls(
  root: HTMLElement,
  state: AppState,
  scenario: SavingsScenario,
  current: Opening | undefined,
  approved: Opening | undefined,
  data: CashflowState,
  projectCash: (months: Table) => Table,
  through: () => string,
  save: ((next: CashflowState) => void) | null,
  trial: (change: NisaCashChange | undefined) => void,
  otherBasisChanged: boolean,
) {
  const link = data.nisaLink;
  const plan = linkedNisaPlan(data);
  const setup = element(root, "details");
  element(setup, "summary", "NISAと純資産");
  const canonical = element(setup, "a", "NISA計画を開く");
  canonical.href = "#/nisa-plans";
  if (plan)
    element(root, "p", "連携中：" + plan.name + " ／ 入力版 " + plan.version);
  if (plan && (nisaNeedsReview(state, data) || otherBasisChanged))
    element(
      root,
      "p",
      "元の計画や基準が更新されました。連携の変更前までは承認済みの版を表示します。",
    );
  if (!save) return;
  if (link)
    action(setup, "NISA連携を解除", () => {
      if (confirm("NISAの出入金と月末評価の連携を同時に解除しますか？"))
        save({ ...data, nisaLink: null });
    });
  const choices = single(latestNisaPlans(data, scenario.memberId));
  if (!choices.length) return;
  const selection = choose(setup, "連携するNISA案");
  selection.add(new Option("選択", ""));
  for (const candidate of choices)
    selection.add(new Option(candidate.name, candidate.id));
  selection.value = plan?.id ?? "";
  const detail = element(setup, "div");
  selection.onchange = prepare;
  prepare();
  function prepare() {
    detail.replaceChildren();
    const message = element(detail, "p");
    message.setAttribute("role", "status");
    const chosen = choices.find(({ id }) => id === selection.value);
    if (!chosen || !current) return;
    if (!save) return;
    const commit = save;
    if (
      chosen.cutoff !== current.date ||
      (link && link.opening.date !== current.date)
    ) {
      message.textContent =
        "NISAと収支表で同じ基準月末を確認してください。基準月を変える場合は旧連携を解除し、確認した開始残高を選び直してください。";
      return;
    }
    try {
      const projected = projectNisaCash(chosen);
      const events = projected.events;
      const originalTrades = nisaOffsetEvents(data);
      const overlap = element(detail, "details");
      element(overlap, "summary", "計上済みの積立・取り崩しを対応付ける");
      element(
        overlap,
        "p",
        "給与や生活費に含まれる積立、収入に計上済みの取り崩しは、元の行と対応付けてください。内訳が不明な場合は連携を保留してください。",
      );
      const originals = nisaOffsetChoices(
        scenario,
        current,
        data,
        link?.offsets.reduce(
          (last, offset) =>
            offset.date.slice(0, 7) > last ? offset.date.slice(0, 7) : last,
          chosen.targetMonth,
        ) ?? chosen.targetMonth,
      );
      const mappings = new Map<HTMLElement, () => NisaOffset>();
      function addMapping(old?: NisaOffset) {
        const entry = element(overlap, "fieldset");
        element(entry, "legend", "計上済みのNISA売買");
        const event = choose(entry, "NISA売買予定");
        const source = choose(entry, "元の収支行");
        event.add(new Option("選択", ""));
        const previous = old?.sourceVersion
          ? originalTrades.get(old.eventId)
          : undefined;
        const choices = previous
          ? [previous, ...events.filter(({ id }) => id !== previous.id)]
          : events;
        for (const candidate of choices)
          event.add(new Option(eventLabel(candidate), candidate.id));
        event.value = old?.eventId ?? "";
        function sources() {
          source.replaceChildren(new Option("選択", ""));
          const selected = choices.find(({ id }) => id === event.value);
          const month = selected?.date.slice(0, 7);
          for (const row of originals)
            if (
              row.date.slice(0, 7) === month &&
              (selected?.kind !== "nisa-withdrawal" ||
                row.direction === "income")
            )
              source.add(
                new Option(
                  row.date + " " + row.label + " " + yen(row.yen),
                  nisaOffsetKey(row),
                ),
              );
        }
        event.onchange = sources;
        sources();
        if (old)
          source.value = JSON.stringify([
            old.date.slice(0, 7),
            old.source,
            old.rowId,
          ]);
        mappings.set(entry, () => {
          const row = originals.find(
            (candidate) => nisaOffsetKey(candidate) === source.value,
          );
          if (!event.value || !row)
            throw Error("NISAの売買予定と元の収支行を選択してください。");
          return {
            eventId: event.value,
            ...(previous && event.value === previous.id
              ? { sourceVersion: previous.sourceVersion }
              : {}),
            rowId: row.id,
            source: row.source,
            date: row.date,
            direction: row.direction,
            yen: row.yen,
          };
        });
        action(entry, "この対応を外す", () => {
          mappings.delete(entry);
          entry.remove();
          invalidateComparison();
        });
      }
      if (link?.planId === chosen.id)
        for (const offset of link.offsets) addMapping(offset);
      action(overlap, "対応を追加", () => {
        addMapping();
        invalidateComparison();
      });
      const reviewed = field(
        detail,
        "既存の収支・給与控除・生活費との重複と内訳を確認しました",
        "checkbox",
      );
      const noDebt = !data.link?.planId
        ? field(
            detail,
            "この基準時点の対象借入・返済予定はないと確認",
            "checkbox",
          )
        : undefined;
      if (noDebt) noDebt.checked = link?.noDebtConfirmed ?? false;
      const comparison = element(detail, "div");
      action(detail, "NISA連携を比較", () => {
        comparison.replaceChildren();
        message.textContent = "";
        try {
          if (!reviewed.checked)
            throw Error("重複と計上済みの内訳を確認してください。");
          const proposed: CashflowState = {
            ...data,
            nisaLink: {
              memberId: chosen.memberId,
              planId: chosen.id,
              version: chosen.version,
              opening: { date: current.date, yen: current.yen },
              noDebtConfirmed: !!noDebt?.checked,
              offsets: Array.from(mappings.values(), (read) => read()),
            },
          };
          validateNisaLink(state, scenario, current, proposed, true);
          const end =
            through() < chosen.cutoff.slice(0, 7)
              ? chosen.targetMonth
              : through();
          const after = calculateNisaSavings(scenario, end, current, proposed, {
            projectCash,
          });
          const before =
            approved && link
              ? calculateNisaSavings(scenario, end, approved, data, {
                  projectCash,
                })
              : undefined;
          const base =
            before?.cash.months ??
            projectCash(
              ordinaryProjection(scenario, end, approved ?? current, data).cash
                .months,
            );
          showChange(comparison, before, after, base, end, [
            ...(link?.offsets ?? []),
            ...(proposed.nisaLink?.offsets ?? []),
          ]);
          for (const mapped of proposed.nisaLink?.offsets ?? []) {
            const row = originals.find(
              (item) =>
                item.id === mapped.rowId &&
                item.source === mapped.source &&
                item.date === mapped.date,
            );
            if (row)
              element(
                comparison,
                "p",
                "内訳を調整する行 " +
                  mapped.date +
                  " " +
                  row.label +
                  " " +
                  yen(mapped.yen),
              );
          }
          action(comparison, "表示したNISA連携を保存", () => {
            if (confirm("NISAの出入金と月末評価をこの版で連携しますか？"))
              commit(proposed);
          });
        } catch (error) {
          message.textContent =
            error instanceof Error
              ? error.message
              : "NISA連携を確認してください。";
        }
      });
      function invalidateComparison() {
        comparison.replaceChildren();
        message.textContent = "";
      }
      detail.addEventListener("input", invalidateComparison);
    } catch (error) {
      message.textContent =
        error instanceof Error ? error.message : "NISA計画を確認してください。";
    }
  }

  if (!plan || !approved) return;
  const test = element(setup, "details");
  element(test, "summary", "NISAの積立・取り崩しを試す");
  const orderSelect = choose(test, "試算するNISA予定");
  orderSelect.add(new Option("選択", ""));
  for (const order of plan.orders)
    orderSelect.add(
      new Option(
        order.date +
          " " +
          nisaBucketLabels[order.bucket] +
          " " +
          (order.kind === "buy" ? "積立" : "取り崩し") +
          " " +
          yen(order.yen),
        order.id,
      ),
    );
  const month = field(test, "NISA試算の対象月", "month");
  const amount = field(test, "NISA試算の金額（円）", "number");
  const scope = choose(test, "NISA試算の範囲");
  scope.add(new Option("この月だけ", "month"));
  scope.add(new Option("この月以降の定例に適用", "following"));
  const comparison = element(test, "div");
  const status = element(test, "p");
  status.setAttribute("role", "status");
  action(test, "NISA試算を表示", () => {
    comparison.replaceChildren();
    status.textContent = "";
    try {
      if (nisaNeedsReview(state, data) || otherBasisChanged)
        throw Error("承認済みのNISA計画・基準を更新してから試算してください。");
      const candidate: NisaCashChange = {
        version: plan.version,
        orderId: orderSelect.value,
        month: month.value,
        yen: amount.valueAsNumber,
        scope: scope.value === "following" ? "following" : "month",
      };
      const end = month.value > through() ? month.value : through();
      const before = calculateNisaSavings(scenario, end, approved, data, {
        projectCash,
      });
      const after = calculateNisaSavings(scenario, end, approved, data, {
        projectCash,
        nisa: candidate,
      });
      showChange(comparison, before, after, before.cash.months, end);
      trial(candidate);
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : "NISA試算を確認してください。";
    }
  });
  action(test, "NISA試算を破棄", () => {
    comparison.replaceChildren();
    status.textContent = "";
    trial(undefined);
  });
}

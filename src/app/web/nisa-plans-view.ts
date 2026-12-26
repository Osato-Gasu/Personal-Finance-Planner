import {
  activeCashflow,
  onPlanChange,
  owner,
  band,
  fold,
  single,
  today,
} from "./plan-display";
import { drawChart, showNisaSimulator } from "./nisa-simulator-view";
import { shiftMonth } from "./savings-edit";
import type { NisaScenarioInput } from "../../domain/nisa-scenario";
import { emptyCashflow, storeNisaPlan } from "../../domain/cashflow";
import {
  nisaBucketLabels,
  nisaBuckets,
  nisaMonthEnd,
  projectNisaCash,
  type NisaCashOrder,
  type NisaCashPlan,
} from "../../domain/nisa-cashflow";
import type { InvestmentScenario, NisaPlan } from "../../domain/nisa";
import type { AppState } from "../../domain/state";
import { resolveAdultNisaRule } from "../../rules/jp/nisa/rules-2024";

function element<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  text = "",
) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function input(
  parent: HTMLElement,
  label: string,
  type: string,
  value: string | number = "",
) {
  const field = element(element(parent, "label", label), "input");
  field.type = type;
  if (type === "number") field.step = "1";
  field.defaultValue = String(value);
  field.value = String(value);
  return field;
}

function select<T extends string>(
  parent: HTMLElement,
  label: string,
  choices: readonly (readonly [T, string])[],
  value?: T,
) {
  const control = element(element(parent, "label", label), "select");
  control.setAttribute("aria-label", label);
  for (const [key, title] of choices) control.add(new Option(title, key));
  if (value !== undefined) control.value = value;
  return control;
}

function button(parent: HTMLElement, title: string, run: () => void) {
  const control = element(parent, "button", title);
  control.type = "button";
  control.onclick = run;
  return control;
}

function integer(field: HTMLInputElement) {
  const value = field.valueAsNumber;
  if (!Number.isSafeInteger(value))
    throw Error("金額と率は空欄にせず整数を入力してください。");
  return value;
}

function yen(value: number | null) {
  return value === null ? "対象期間前" : value.toLocaleString("ja-JP") + "円";
}

function legacyOrders(plan: NisaPlan): NisaCashOrder[] {
  const timing = plan.contributionTiming;
  const dateFor = (month: string) =>
    timing === "beginning" ? month + "-01" : nisaMonthEnd(month);
  const regular = nisaBuckets.flatMap((bucket) => {
    const amount =
      bucket === "tsumitate" ? plan.monthlyTsumitateYen : plan.monthlyGrowthYen;
    return amount === 0
      ? []
      : [
          {
            id: "legacy-monthly-" + bucket,
            kind: "buy" as const,
            bucket,
            date: dateFor(plan.startMonth),
            yen: amount ?? -1,
            cadence: "monthly" as const,
            timing,
            trialDate: timing,
          },
        ];
  });
  return [
    ...regular,
    ...plan.additionalPurchases.map(({ id, bucket, month, amountYen }) => ({
      id: "legacy-additional-" + id,
      kind: "buy" as const,
      bucket,
      date: dateFor(month),
      yen: amountYen ?? -1,
      cadence: "once" as const,
      timing,
      trialDate: timing,
    })),
  ];
}

function showNisaPoints(
  panel: HTMLElement,
  model: ReturnType<typeof projectNisaCash>,
) {
  panel.replaceChildren();
  const table = element(panel, "table");
  table.setAttribute("aria-label", "NISA評価と使用中の枠");
  const headings = element(element(table, "thead"), "tr");
  for (const label of [
    "月末",
    "名目評価",
    "実質評価",
    "枠別の時価・簿価・売却可能額",
    "利用可能な枠",
  ])
    element(headings, "th", label);
  const body = element(table, "tbody");
  for (const point of model.points) {
    const row = element(body, "tr");
    element(row, "th", point.month).scope = "row";
    element(row, "td", yen(point.marketYen));
    element(row, "td", yen(point.realYen));
    const detail = element(row, "td");
    for (const bucket of nisaBuckets) {
      const amount = point.buckets[bucket];
      element(
        detail,
        "div",
        nisaBucketLabels[bucket] +
          " " +
          yen(amount.marketYen) +
          "／簿価 " +
          yen(amount.bookYen) +
          "／当月の残り売却可能額 " +
          yen(amount.sellableYen),
      );
      element(
        detail,
        "small",
        "年内買付 " +
          yen(amount.boughtYen) +
          "／再利用待ち " +
          yen(amount.waitingYen) +
          "／年間残り " +
          yen(point.annualRemainingYen[bucket]),
      );
    }
    element(
      row,
      "td",
      "総枠 " +
        yen(point.remainingYen.total) +
        "／成長内数 " +
        yen(point.remainingYen.growth) +
        "／年間合計残り " +
        yen(point.annualRemainingYen.combined),
    );
  }
}

export function showNisaPlans(
  root: HTMLElement,
  state: AppState,
  commit: ((next: AppState) => void) | null,
  draft: Partial<NisaScenarioInput> = {},
) {
  const data = state.cashflow ?? emptyCashflow;
  const box = element(root, "section");
  box.className = "savings";

  const member = owner(state);
  const { nisa } = activeCashflow(state);
  const legacy = single(
    state.nisaPlans.filter((p) => p.memberId === member.id),
  )[0];
  const form = element(box, "div");
  form.className = "nisa-simulator";
  edit(nisa, nisa ? undefined : legacy);
  if (!nisa && !legacy)
    showNisaSimulator(fold(box, "NISAを試算する"), null, draft);

  function edit(old?: NisaCashPlan, legacy?: NisaPlan) {
    form.replaceChildren();
    const summary = band(form);
    const showUnused = () =>
      summary(["毎月の積立額", "0円"], ["NISA計画", "未利用"]);
    if (!old) showUnused();
    const chart = element(form, "div");
    chart.className = "nisa-simulator-chart";
    const message = element(form, "p");
    message.setAttribute("role", "alert");
    const primary = element(form, "fieldset");
    primary.className = "plan-fields";
    primary.disabled = !commit;
    const panel = element(fold(form, "基準日・枠・注文の詳細"), "fieldset");
    panel.disabled = !commit;
    const planId = old?.id ?? crypto.randomUUID();
    const from = nisaMonthEnd(shiftMonth(today().slice(0, 7), -1));
    const name = input(panel, "NISA計画名", "text", old?.name ?? "NISA計画");
    const birth = input(
      panel,
      "生年月日",
      "date",
      old?.birthDate ?? member.birthDate ?? "",
    );
    birth.readOnly = true;
    const resident = input(
      panel,
      "日本国内の居住者であることを確認",
      "checkbox",
    );
    resident.checked = old?.resident ?? legacy?.japanResidentConfirmed ?? false;
    const cutoff = input(
      panel,
      "NISA基準日（月末・JST）",
      "date",
      old?.cutoff ?? from,
    );
    const target = input(
      panel,
      "NISA試算終了月",
      "month",
      old?.targetMonth ??
        legacy?.targetMonth ??
        shiftMonth(from.slice(0, 7), 12),
    );
    const legacyScenario = state.investmentScenarios.find(
      ({ id }) => id === legacy?.activeScenarioId,
    );
    const rates: {
      key: keyof Pick<
        InvestmentScenario,
        | "annualReturnBasisPoints"
        | "annualFeeBasisPoints"
        | "annualInflationBasisPoints"
      >;
      label: string;
    }[] = [
      { key: "annualReturnBasisPoints", label: "年率リターン（bp）" },
      { key: "annualFeeBasisPoints", label: "年率費用（bp）" },
      { key: "annualInflationBasisPoints", label: "年率インフレ（bp）" },
    ];
    const [rate, fee, inflation] = rates.map(({ key, label }) =>
      input(
        panel,
        label,
        "number",
        old?.rates[key] ?? legacyScenario?.[key] ?? 0,
      ),
    ) as [HTMLInputElement, HTMLInputElement, HTMLInputElement];
    element(
      panel,
      "p",
      "100bpは1％。基準日までに反映済みの取引を含めた数値を枠別に入れてください。確認済みの0円は0と入力します。",
    );
    if (legacy)
      element(
        panel,
        "p",
        "旧案の月単位の積立は月初または月末の試算日として表示します。既存案の合計時価と簿価は枠別に配分していません。",
      );
    const markets = new Map<string, HTMLInputElement>();
    const [tsumitate, growth] = nisaBuckets.map((bucket) => {
      const group = element(panel, "fieldset");
      element(group, "legend", nisaBucketLabels[bucket]);
      const opening = old?.opening[bucket];
      const market = input(
        group,
        "基準日時価（円）",
        "number",
        opening?.marketYen ?? (legacy ? "" : 0),
      );
      markets.set(bucket, market);
      const book = input(
        group,
        "基準日簿価（円）",
        "number",
        opening?.bookYen ?? (legacy ? "" : 0),
      );
      const annual = input(
        group,
        "基準年の買付使用額（円）",
        "number",
        opening?.boughtYen ?? (legacy ? "" : 0),
      );
      const reuse = input(
        group,
        "翌年再利用待ち簿価（円）",
        "number",
        opening?.waitingYen ?? (legacy ? "" : 0),
      );
      return () => ({
        marketYen: integer(market),
        bookYen: integer(book),
        boughtYen: integer(annual),
        waitingYen: integer(reuse),
      });
    }) as [
      () => NisaCashPlan["opening"]["tsumitate"],
      () => NisaCashPlan["opening"]["growth"],
    ];
    const orders = element(panel, "div");
    const readers = new Map<string, () => NisaCashOrder>();
    const amounts = new Map<
      string,
      { field: HTMLInputElement; group: HTMLFieldSetElement; label: string }
    >();
    for (const order of old?.orders ?? (legacy ? legacyOrders(legacy) : []))
      addOrder(order.kind, order);
    if (!old && !legacy)
      addOrder("buy", {
        id: crypto.randomUUID(),
        kind: "buy",
        cadence: "monthly",
        bucket: "tsumitate",
        timing: "end",
        date: nisaMonthEnd(today().slice(0, 7)),
        yen: 0,
      });
    if (commit) {
      button(panel, "積立予定を追加", () => {
        addOrder("buy");
        invalidatePreview();
      });
      button(panel, "月末取り崩しを追加", () => {
        addOrder("sell");
        invalidatePreview();
      });
    }
    function addOrder(kind: NisaCashOrder["kind"], source?: NisaCashOrder) {
      const id = source?.id ?? crypto.randomUUID();
      const group = element(orders, "fieldset");
      const buy = kind === "buy";
      element(group, "legend", buy ? "NISA積立予定" : "NISA月末取り崩し");
      const bucket = select(
        group,
        buy ? "積立する枠" : "取り崩す枠",
        nisaBuckets.map((key) => [key, nisaBucketLabels[key]]),
        source?.bucket,
      );
      const date = input(
        group,
        buy ? "積立初回日" : "月末受取日",
        "date",
        source?.date ?? "",
      );
      const amount = input(
        group,
        buy ? "積立額（円）" : "受取額（円）",
        "number",
        source && source.yen >= 0 ? source.yen : "",
      );
      if (buy)
        amounts.set(id, {
          field: amount,
          group,
          label:
            source?.kind === "buy"
              ? [
                  source.date,
                  nisaBucketLabels[source.bucket],
                  source.cadence === "monthly" ? "毎月" : "単発",
                  id,
                ].join(" ")
              : "追加した積立 " + id,
        });
      const cadence = buy
        ? select(
            group,
            "積立の繰返し",
            [
              ["once", "この日だけ"],
              ["monthly", "毎月"],
            ],
            source?.kind === "buy" ? source.cadence : undefined,
          )
        : undefined;
      const timing = buy
        ? select(
            group,
            "運用区分",
            [
              ["", "選択"],
              ["beginning", "月初相当"],
              ["end", "月末相当"],
            ],
            source?.kind === "buy" ? source.timing : "",
          )
        : undefined;
      if (source?.kind === "buy" && source.trialDate) {
        element(
          group,
          "p",
          "旧案の試算日です。日付・運用区分・繰返しを変更すると明示日程に切り替わります。",
        );
      }
      readers.set(id, () => {
        if (old && source?.kind === "buy" && amount.disabled) return source;
        const common = {
          id,
          bucket: bucket.value as NisaCashOrder["bucket"],
          date: date.value,
          yen: integer(amount),
        };
        if (!cadence || !timing) return { ...source, ...common, kind: "sell" };
        const phase = timing.value;
        if (phase !== "beginning" && phase !== "end")
          throw Error("積立の運用区分を選択してください。");
        const frequency = cadence.value === "monthly" ? "monthly" : "once";
        const useTrial =
          source?.kind === "buy" &&
          source.trialDate === phase &&
          source.date === common.date &&
          source.cadence === frequency;
        if (
          source?.kind === "buy" &&
          source.bucket === common.bucket &&
          source.date === common.date &&
          phase === source.timing &&
          frequency === source.cadence
        )
          return { ...source, yen: common.yen };
        return {
          ...common,
          kind: "buy",
          cadence: frequency,
          timing: phase,
          ...(useTrial ? { trialDate: phase } : {}),
        };
      });
      if (commit)
        button(group, "この予定を削除", () => {
          if (!confirm("この予定を削除しますか？")) return;
          readers.delete(id);
          amounts.delete(id);
          group.remove();
          invalidatePreview();
        });
    }

    const pick = select(
      primary,
      "編集する積立",
      [
        ["", "明細を選択"],
        ...[...amounts].map(([id, a]) => [id, a.label] as const),
      ],
      amounts.size === 1 ? [...amounts.keys()][0] : "",
    );
    const slot = element(primary, "div");
    const bucket = select(
      primary,
      "開始評価額の枠",
      nisaBuckets.map((b) => [b, nisaBucketLabels[b]]),
      "tsumitate",
    );
    const openingSlot = element(primary, "div");
    const homes = new Map<HTMLInputElement, HTMLElement>();
    for (const field of markets.values())
      if (field.parentElement?.parentElement)
        homes.set(field, field.parentElement.parentElement);
    function place() {
      for (const [id, { field, group }] of amounts) {
        field.disabled = id !== pick.value;
        group.disabled = id !== pick.value;
        if (field.parentElement)
          (id === pick.value ? slot : group).append(field.parentElement);
      }
      for (const [key, field] of markets) {
        field.disabled = key !== bucket.value;
        if (field.parentElement)
          (key === bucket.value ? openingSlot : homes.get(field))?.append(
            field.parentElement,
          );
      }
    }
    pick.onchange = bucket.onchange = place;
    place();
    if (rate.parentElement && target.parentElement)
      primary.append(rate.parentElement, target.parentElement);
    const results = fold(form, "月末の評価と利用枠");
    const output = element(results, "div");
    const version = crypto.randomUUID();
    function render(plan: NisaCashPlan) {
      const projected = projectNisaCash(plan);
      const points = projected.points.map((p, month) => ({
        month,
        valueYen: p.marketYen,
        principalYen: p.buckets.tsumitate.bookYen + p.buckets.growth.bookYen,
      }));
      const end = points.at(-1);
      if (!end) throw Error("期間を確認してください。");
      const gainYen = end.valueYen - end.principalYen;
      const monthly = plan.orders.reduce(
        (sum, order) =>
          order.kind === "buy" && order.cadence === "monthly"
            ? sum + order.yen
            : sum,
        0,
      );
      summary(
        ["毎月の積立額", yen(monthly)],
        ["積立元本", yen(end.principalYen)],
        ["将来の評価額", yen(end.valueYen)],
      );
      drawChart(chart, { ...end, gainYen, points }, "簿価", end.month / 12);
      showNisaPoints(output, projected);
    }
    function update(publish: boolean) {
      message.textContent = "";
      try {
        if (!old && !member.birthDate)
          throw Error("手取り計算で本人の生年月日を登録してください。");
        if (!resident.checked)
          throw Error("日本国内の居住者であることを確認してください。");
        const startYear =
          Number(cutoff.value.slice(0, 4)) +
          (cutoff.value.slice(5, 7) === "12" ? 1 : 0);
        const rule = resolveAdultNisaRule(String(startYear) + "-01-01");
        if (!rule) throw Error("対象年のNISA制度の版を確認してください。");
        const plan: NisaCashPlan = {
          ...old,
          id: planId,
          version,
          name: old && name.value === old.name ? old.name : name.value.trim(),
          memberId: member.id,
          birthDate: old?.birthDate ?? member.birthDate ?? "",
          resident: true,
          cutoff: cutoff.value,
          targetMonth: target.value,
          ruleId:
            old && old.cutoff === cutoff.value ? old.ruleId : rule.metadata.id,
          rates: {
            annualReturnBasisPoints: integer(rate),
            annualFeeBasisPoints: integer(fee),
            annualInflationBasisPoints: integer(inflation),
          },
          opening: { tsumitate: tsumitate(), growth: growth() },
          orders: Array.from(readers.values(), (read) => read()),
        };
        if (old || publish) render(plan);
        if (publish && commit) {
          if (
            old &&
            JSON.stringify({ ...plan, version: old.version }) ===
              JSON.stringify(old)
          )
            return;
          const saved = storeNisaPlan(data, plan);
          commit({
            ...state,
            cashflow: {
              ...saved,
              nisaPlans: [...(data.nisaPlans ?? []), plan],
            },
          });
        }
      } catch (error) {
        chart.replaceChildren();
        if (old) summary();
        else showUnused();
        output.replaceChildren();
        message.textContent =
          error instanceof Error ? error.message : "計画を確認してください。";
      }
    }
    function invalidatePreview() {
      for (const option of Array.from(pick.options))
        if (option.value && !amounts.has(option.value)) option.remove();
      for (const [id, a] of amounts)
        if (!Array.from(pick.options).some((o) => o.value === id))
          pick.add(new Option(a.label, id));
      if (!amounts.has(pick.value)) {
        slot.replaceChildren();
        if (amounts.size === 1) pick.value = [...amounts.keys()][0] ?? "";
      }
      place();
      update(!!old);
    }
    for (const area of [primary, panel]) {
      area.addEventListener("input", (e) => {
        if (e.target !== pick && e.target !== bucket) update(false);
      });
      onPlanChange(area, (e) => {
        const field = e.target as HTMLInputElement | null;
        if (!field || e.target === pick || e.target === bucket) return;
        if (!old && !legacy && field.type === "number") {
          if (!member.birthDate || !resident.checked)
            field.value = field.defaultValue;
          update(true);
        } else if (field !== resident || old) {
          update(!!old);
        } else {
          update(false);
        }
      });
    }
    if (old) {
      try {
        render(old);
      } catch (error) {
        message.textContent =
          error instanceof Error ? error.message : "計画を確認してください。";
      }
    } else if (commit) {
      button(
        form,
        legacy ? "入力した条件で正式計画を確定" : "NISAをオンにする",
        () => update(true),
      );
      update(false);
    }
  }
}

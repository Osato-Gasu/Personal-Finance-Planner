import {
  emptyCashflow,
  latestNisaPlans,
  storeNisaPlan,
} from "../../domain/cashflow";
import {
  nisaBucketLabels,
  nisaBuckets,
  nisaMonthEnd,
  projectNisaCash,
  type NisaCashOrder,
  type NisaCashPlan,
} from "../../domain/nisa-cashflow";
import type { InvestmentScenario, NisaPlan } from "../../domain/nisa";
import { reduceState, type AppState } from "../../domain/state";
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
) {
  const data = state.cashflow ?? emptyCashflow;
  const box = element(root, "section");
  box.className = "savings";
  const person = select(
    box,
    "対象メンバー",
    state.members
      .filter(({ active }) => active)
      .map((member) => [member.id, member.displayName] as const),
    state.savingsScenarios?.[0].memberId,
  );
  const choices = element(box, "div");
  choices.className = "actions";
  const form = element(box, "div");
  person.onchange = choose;
  choose();

  function choose() {
    choices.replaceChildren();
    form.replaceChildren();
    for (const plan of latestNisaPlans(data, person.value))
      button(choices, plan.name, () => edit(plan));
    if (!commit) return;
    button(choices, "NISA案を作る", () => edit());
    for (const legacy of state.nisaPlans.filter(
      ({ memberId }) => memberId === person.value,
    ))
      button(choices, "既存NISA案の前提と積立予定を読み込む", () =>
        edit(undefined, legacy),
      );
  }

  function edit(old?: NisaCashPlan, legacy?: NisaPlan) {
    const member = state.members.find(({ id }) => id === person.value);
    if (!member) return;
    form.replaceChildren();
    const panel = element(form, "fieldset");
    panel.disabled = !commit;
    element(panel, "legend", old?.name ?? "新しいNISA計画");
    const name = input(panel, "NISA計画名", "text", old?.name ?? "");
    const birth = input(
      panel,
      "対象メンバーの生年月日",
      "date",
      member.birthDate ?? "",
    );
    birth.readOnly = !!member.birthDate;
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
      old?.cutoff ?? "",
    );
    const target = input(
      panel,
      "NISA試算終了月",
      "month",
      old?.targetMonth ?? legacy?.targetMonth ?? "",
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
        old?.rates[key] ?? legacyScenario?.[key] ?? "",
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
    const [tsumitate, growth] = nisaBuckets.map((bucket) => {
      const group = element(panel, "fieldset");
      element(group, "legend", nisaBucketLabels[bucket]);
      const opening = old?.opening[bucket];
      const market = input(
        group,
        "基準日時価（円）",
        "number",
        opening?.marketYen ?? "",
      );
      const book = input(
        group,
        "基準日簿価（円）",
        "number",
        opening?.bookYen ?? "",
      );
      const annual = input(
        group,
        "基準年の買付使用額（円）",
        "number",
        opening?.boughtYen ?? "",
      );
      const reuse = input(
        group,
        "翌年再利用待ち簿価（円）",
        "number",
        opening?.waitingYen ?? "",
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
    for (const order of old?.orders ?? (legacy ? legacyOrders(legacy) : []))
      addOrder(order.kind, order);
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
        const common = {
          id,
          bucket: bucket.value as NisaCashOrder["bucket"],
          date: date.value,
          yen: integer(amount),
        };
        if (!cadence || !timing) return { ...common, kind: "sell" };
        const phase = timing.value;
        if (phase !== "beginning" && phase !== "end")
          throw Error("積立の運用区分を選択してください。");
        const frequency = cadence.value === "monthly" ? "monthly" : "once";
        const useTrial =
          source?.kind === "buy" &&
          source.trialDate === phase &&
          source.date === common.date &&
          source.cadence === frequency;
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
          readers.delete(id);
          group.remove();
          invalidatePreview();
        });
    }

    const message = element(form, "p");
    message.setAttribute("role", "alert");
    const results = element(form, "div");
    const controls = element(form, "div");
    controls.className = "actions";
    let pending: AppState | undefined;
    const save = commit
      ? button(controls, "NISA計画を保存", () => {
          if (
            !pending ||
            !confirm("表示した内容をNISA計画の新しい版として保存しますか？")
          )
            return;
          commit(pending);
        })
      : null;
    if (save) save.hidden = true;
    button(controls, "NISA計画を試算", () => {
      pending = undefined;
      message.textContent = "";
      results.replaceChildren();
      if (save) save.hidden = true;
      try {
        if (!resident.checked)
          throw Error("日本国内の居住者であることを確認してください。");
        const startYear =
          Number(cutoff.value.slice(0, 4)) +
          (cutoff.value.slice(5, 7) === "12" ? 1 : 0);
        const rule = resolveAdultNisaRule(String(startYear) + "-01-01");
        if (!rule) throw Error("対象年のNISA制度の版を確認してください。");
        const plan: NisaCashPlan = {
          id: old?.id ?? crypto.randomUUID(),
          version: crypto.randomUUID(),
          name: name.value.trim(),
          memberId: member.id,
          birthDate: birth.value,
          resident: true,
          cutoff: cutoff.value,
          targetMonth: target.value,
          ruleId: rule.metadata.id,
          rates: {
            annualReturnBasisPoints: integer(rate),
            annualFeeBasisPoints: integer(fee),
            annualInflationBasisPoints: integer(inflation),
          },
          opening: { tsumitate: tsumitate(), growth: growth() },
          orders: Array.from(readers.values(), (read) => read()),
        };
        const projected = projectNisaCash(plan);
        showNisaPoints(results, projected);
        if (commit) {
          const withMember = member.birthDate
            ? state
            : reduceState(state, {
                type: "update-member-profile",
                memberId: member.id,
                birthDate: birth.value,
                residencePrefecture: member.residencePrefecture,
              });
          pending = { ...withMember, cashflow: storeNisaPlan(data, plan) };
          if (save) save.hidden = false;
        }
      } catch (error) {
        message.textContent =
          error instanceof Error
            ? error.message
            : "NISA計画を確認してください。";
      }
    });
    function invalidatePreview() {
      pending = undefined;
      message.textContent = "";
      results.replaceChildren();
      if (save) save.hidden = true;
    }
    panel.addEventListener("input", invalidatePreview);
    if (old) {
      try {
        showNisaPoints(results, projectNisaCash(old));
      } catch (error) {
        message.textContent =
          error instanceof Error
            ? error.message
            : "NISA計画を確認してください。";
      }
    }
  }
}

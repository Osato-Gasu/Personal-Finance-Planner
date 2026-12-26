import { band, fold, onPlanChange, owner, single, today } from "./plan-display";
import { drawChart, showNisaSimulator } from "./nisa-simulator-view";
import { shiftMonth } from "./savings-edit";
import type { NisaScenarioInput } from "../../domain/nisa-scenario";
import {
  emptyCashflow,
  latestNisaPlans,
  linkedNisaPlan,
  storeNisaPlan,
} from "../../domain/cashflow";
import { nisaMonthEnd, projectNisaCash } from "../../domain/nisa-cashflow";
import {
  buildNisaCashPlanFromSimpleInput,
  defaultSimpleNisaInput,
  simpleInputFromLegacyNisaPlan,
  simpleInputFromNisaCashPlan,
  type SimpleNisaInput,
} from "../../domain/nisa-simple-plan";
import type { NisaPlan } from "../../domain/nisa";
import type { AppState } from "../../domain/state";
import { exactStorageInteger, formatStepValue } from "../numeric-input";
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

function yen(value: number | null) {
  return value === null ? "対象期間前" : value.toLocaleString("ja-JP") + "円";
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
  const linked = linkedNisaPlan(data);
  const draftPlan = single(latestNisaPlans(data, member.id))[0];
  // TASK-210 判断B: the once-linked version is the single source of truth on
  // first display; a diverging unlinked draft never silently replaces it.
  const old = linked && linked.memberId === member.id ? linked : draftPlan;
  const legacy = single(
    state.nisaPlans.filter((p) => p.memberId === member.id),
  )[0];
  const legacyScenario = state.investmentScenarios.find(
    ({ id }) => id === legacy?.activeScenarioId,
  );

  const form = element(box, "div");
  form.className = "nisa-simulator";
  edit(old, old ? undefined : legacy);
  if (!old && !legacy)
    showNisaSimulator(fold(box, "NISAを試算する"), null, draft);

  function edit(current?: typeof old, legacyPlan?: NisaPlan) {
    form.replaceChildren();
    const summary = band(form);
    const showUnused = () =>
      summary(
        ["毎月の積立額", "0円"],
        ["積立元本", "0円"],
        ["将来の評価額", "0円"],
      );
    if (!current) showUnused();
    const chart = element(form, "div");
    chart.className = "nisa-simulator-chart";
    const message = element(form, "p");
    message.setAttribute("role", "alert");
    const panel = element(form, "fieldset");
    panel.className = "nisa-plan-fields";
    panel.disabled = !commit;

    const initial: SimpleNisaInput = current
      ? simpleInputFromNisaCashPlan(current)
      : legacyPlan
        ? simpleInputFromLegacyNisaPlan(legacyPlan, legacyScenario)
        : defaultSimpleNisaInput;

    const monthly = input(
      panel,
      "毎月積立額（円）",
      "number",
      initial.monthlyContributionYen,
    );
    const opening = input(
      panel,
      "開始時評価額（円）",
      "number",
      initial.openingValueYen,
    );
    const rate = input(
      panel,
      "仮定利回り%",
      "text",
      formatStepValue(initial.assumedAnnualReturnBasisPoints, 100),
    );
    rate.inputMode = "decimal";
    const period = input(panel, "積立期間年", "number", initial.periodYears);

    const version = crypto.randomUUID();
    const planId = current?.id ?? crypto.randomUUID();
    const cutoff =
      current?.cutoff ?? nisaMonthEnd(shiftMonth(today().slice(0, 7), -1));

    function readInput(): SimpleNisaInput {
      const monthlyValue = monthly.valueAsNumber;
      const openingValue = opening.valueAsNumber;
      const periodValue = period.valueAsNumber;
      const rateBasisPoints = /^-?\d+(?:\.\d{1,2})?$/.test(rate.value)
        ? exactStorageInteger(rate.value, 100)
        : null;
      if (
        !Number.isSafeInteger(monthlyValue) ||
        monthlyValue < 0 ||
        !Number.isSafeInteger(openingValue) ||
        openingValue < 0 ||
        rateBasisPoints === null ||
        !Number.isSafeInteger(periodValue) ||
        periodValue < 1 ||
        periodValue > 100
      )
        throw Error(
          "毎月積立額・開始時評価額は0以上の整数、仮定利回りは小数第2位まで、積立期間年は1〜100の整数で入力してください。",
        );
      return {
        monthlyContributionYen: monthlyValue,
        openingValueYen: openingValue,
        assumedAnnualReturnBasisPoints: rateBasisPoints,
        periodYears: periodValue,
      };
    }

    function render(plan: ReturnType<typeof buildNisaCashPlanFromSimpleInput>) {
      const projected = projectNisaCash(plan);
      const points = projected.points.map((p, month) => ({
        month,
        valueYen: p.marketYen,
        principalYen: p.buckets.tsumitate.bookYen + p.buckets.growth.bookYen,
      }));
      const end = points.at(-1);
      if (!end) throw Error("積立期間を確認してください。");
      const gainYen = end.valueYen - end.principalYen;
      const monthlyTotal = plan.orders.reduce(
        (sum, order) =>
          order.kind === "buy" && order.cadence === "monthly"
            ? sum + order.yen
            : sum,
        0,
      );
      summary(
        ["毎月の積立額", yen(monthlyTotal)],
        ["積立元本", yen(end.principalYen)],
        ["将来の評価額", yen(end.valueYen)],
      );
      drawChart(chart, { ...end, gainYen, points }, "積立元本", end.month / 12);
    }

    function update(publish: boolean) {
      message.textContent = "";
      try {
        if (!current && !member.birthDate)
          throw Error("手取り計算で本人の生年月日を登録してください。");
        if (!current && !member.residencePrefecture)
          throw Error("手取り計算で居住都道府県を登録してください。");
        const simple = readInput();
        const startYear =
          Number(cutoff.slice(0, 4)) + (cutoff.slice(5, 7) === "12" ? 1 : 0);
        const rule = resolveAdultNisaRule(String(startYear) + "-01-01");
        if (!rule) throw Error("対象年のNISA制度の版を確認してください。");
        const plan = buildNisaCashPlanFromSimpleInput(simple, {
          id: planId,
          version,
          memberId: member.id,
          birthDate: current?.birthDate ?? member.birthDate ?? "",
          resident: current
            ? current.resident
            : Boolean(member.residencePrefecture),
          cutoff,
          ruleId:
            current && current.cutoff === cutoff
              ? current.ruleId
              : rule.metadata.id,
          name: current?.name,
        });
        render(plan);
        if (publish && commit) {
          if (
            current &&
            JSON.stringify({ ...plan, version: current.version }) ===
              JSON.stringify(current)
          )
            return;
          const saved = storeNisaPlan(data, plan);
          commit({
            ...state,
            cashflow: {
              ...saved,
              nisaLink:
                data.nisaLink && data.nisaLink.planId === plan.id
                  ? { ...data.nisaLink, version: plan.version }
                  : (data.nisaLink ?? null),
            },
          });
        }
      } catch (error) {
        chart.replaceChildren();
        if (current) summary();
        else showUnused();
        message.textContent =
          error instanceof Error ? error.message : "計画を確認してください。";
      }
    }

    panel.addEventListener("input", () => update(false));
    onPlanChange(panel, () => update(true));

    if (current) {
      try {
        render(
          buildNisaCashPlanFromSimpleInput(initial, {
            id: planId,
            version,
            memberId: member.id,
            birthDate: current.birthDate,
            resident: current.resident,
            cutoff,
            ruleId: current.ruleId,
            name: current.name,
          }),
        );
      } catch (error) {
        message.textContent =
          error instanceof Error ? error.message : "計画を確認してください。";
      }
    } else {
      // Render-only preview; never autosaves until a real edit happens.
      try {
        update(false);
      } catch {
        /* handled inside update() */
      }
    }
  }
}

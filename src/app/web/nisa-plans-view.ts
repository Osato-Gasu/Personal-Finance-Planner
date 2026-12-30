import { appendLabeledNumericInput } from "../numeric-input";
import { band, onPlanChange, owner, single, today } from "./plan-display";
import { drawChart } from "./nisa-simulator-view";
import { shiftMonth } from "./savings-edit";
import {
  emptyCashflow,
  latestNisaPlans,
  linkedNisaPlan,
  storeNisaPlan,
} from "../../domain/cashflow";
import {
  nisaBuckets,
  nisaMonthEnd,
  projectNisaCash,
  type NisaCashPlan,
} from "../../domain/nisa-cashflow";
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
  unit?: string,
) {
  const wrapper = element(parent, "label", label);
  const field = document.createElement("input");
  field.type = type;
  if (type === "number") field.step = "1";
  field.defaultValue = String(value);
  field.value = String(value);
  if (unit) appendLabeledNumericInput(document, wrapper, field, unit);
  else wrapper.append(field);
  return field;
}

function yen(value: number | null) {
  return value === null ? "対象期間前" : value.toLocaleString("ja-JP") + "円";
}

export function showNisaPlans(
  root: HTMLElement,
  state: AppState,
  commit: ((next: AppState) => void) | null,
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
    const assumption = document.createElement("small");
    assumption.className = "nisa-adult-note";
    assumption.hidden = true;
    const message = element(form, "p");
    message.setAttribute("role", "alert");
    const panel = element(form, "fieldset");
    panel.className = "nisa-plan-fields";
    panel.disabled = !commit;

    const initial: SimpleNisaInput = current
      ? simpleInputFromNisaCashPlan(current)
      : legacyPlan
        ? simpleInputFromLegacyNisaPlan(legacyPlan, legacyScenario)
        : member.birthDate
          ? defaultSimpleNisaInput
          : {
              ...defaultSimpleNisaInput,
              monthlyContributionYen: 20_000,
              assumedAnnualReturnBasisPoints: 400,
              periodYears: 20,
            };

    const monthly = input(
      panel,
      "毎月積立額（円）",
      "number",
      initial.monthlyContributionYen,
      "円",
    );
    const opening = input(
      panel,
      "開始時評価額（円）",
      "number",
      initial.openingValueYen,
      "円",
    );
    const rate = input(
      panel,
      "仮定利回り%",
      "text",
      formatStepValue(initial.assumedAnnualReturnBasisPoints, 100),
      "%",
    );
    rate.inputMode = "decimal";
    const period = input(
      panel,
      "積立期間年",
      "number",
      initial.periodYears,
      "年",
    );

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

    const birthDate = current?.birthDate || member.birthDate || "";
    const startYear =
      Number(cutoff.slice(0, 4)) + (cutoff.slice(5, 7) === "12" ? 1 : 0);
    const assumedAdult = !birthDate;

    function render(plan: NisaCashPlan) {
      const projected = projectNisaCash(
        assumedAdult
          ? { ...plan, birthDate: String(startYear - 40) + "-01-01" }
          : plan,
      );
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
      chart.append(assumption);
      assumption.hidden = !assumedAdult;
      assumption.textContent = assumedAdult
        ? "成人を想定した表示（計画に反映しません）"
        : "";
    }

    function simplePlan(simple: SimpleNisaInput) {
      const rule = resolveAdultNisaRule(String(startYear) + "-01-01");
      if (!rule) throw Error("対象年のNISA制度の版を確認してください。");
      const plan = buildNisaCashPlanFromSimpleInput(simple, {
        id: planId,
        version,
        memberId: member.id,
        birthDate,
        resident:
          current?.resident ?? legacyPlan?.japanResidentConfirmed ?? false,
        cutoff,
        ruleId: current?.ruleId ?? rule.metadata.id,
        name: current?.name,
      });
      // An existing order ID can be referenced by the adopted plan's offsets.
      const order = plan.orders[0];
      if (order && current?.orders.length === 1 && current.orders[0])
        order.id = current.orders[0].id;
      return plan;
    }

    function matchesSimple(plan: NisaCashPlan) {
      const rebuilt = simplePlan(initial);
      return (
        initial.periodYears <= 100 &&
        rebuilt.targetMonth === plan.targetMonth &&
        rebuilt.rates.annualReturnBasisPoints ===
          plan.rates.annualReturnBasisPoints &&
        plan.rates.annualFeeBasisPoints === 0 &&
        plan.rates.annualInflationBasisPoints === 0 &&
        nisaBuckets.every((bucket) =>
          (["marketYen", "bookYen", "boughtYen", "waitingYen"] as const).every(
            (field) =>
              plan.opening[bucket][field] === rebuilt.opening[bucket][field],
          ),
        ) &&
        plan.orders.length === rebuilt.orders.length &&
        plan.orders.every((order, index) => {
          const other = rebuilt.orders[index];
          return (
            other?.kind === "buy" &&
            order.kind === "buy" &&
            order.bucket === other.bucket &&
            order.cadence === other.cadence &&
            order.timing === other.timing &&
            order.date === other.date &&
            order.yen === other.yen
          );
        })
      );
    }

    function update(publish: boolean) {
      message.textContent = "";
      try {
        const plan = simplePlan(readInput());
        render(plan);
        if (publish && commit && !assumedAdult) {
          if (
            current &&
            JSON.stringify({ ...plan, version: current.version }) ===
              JSON.stringify(current)
          )
            return;
          const link = data.nisaLink;
          const saved = storeNisaPlan(data, plan);
          if (link?.planId === plan.id) {
            saved.nisaLink = {
              ...link,
              version: plan.version,
              offsets: link.offsets.map((offset) => ({
                ...offset,
                sourceVersion: offset.sourceVersion ?? link.version,
              })),
            };
          }
          commit({ ...state, cashflow: saved });
        }
      } catch (error) {
        chart.replaceChildren();
        assumption.hidden = true;
        if (current) summary();
        else showUnused();
        message.textContent =
          error instanceof Error ? error.message : "計画を確認してください。";
      }
    }

    if (current) {
      try {
        render(current.birthDate ? current : { ...current, birthDate });
        if (linked === current && !matchesSimple(current)) {
          panel.disabled = true;
          panel.hidden = true;
          message.textContent =
            "採用中の計画は、現在の4項目では編集できません。";
          return;
        }
      } catch (error) {
        message.textContent =
          error instanceof Error ? error.message : "計画を確認してください。";
        if (linked === current) {
          panel.disabled = true;
          return;
        }
      }
    } else {
      update(false);
    }
    panel.addEventListener("input", () => update(false));
    onPlanChange(panel, () => update(true));
  }
}

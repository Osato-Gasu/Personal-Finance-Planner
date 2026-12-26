import { modelNotice } from "./plan-display";
import {
  nisaScenarioLimits,
  parseNisaScenarioInteger,
  parseNisaScenarioRate,
  projectNisaScenario,
  type NisaScenarioInput,
  type NisaScenarioResult,
} from "../../domain/nisa-scenario";

export const nisaModel: NisaScenarioInput = {
  openingYen: 0,
  monthlyYen: 30000,
  annualRateTenths: 30,
  years: 10,
};

function element<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  className = "",
  text = "",
) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

const svgNamespace = "http://www.w3.org/2000/svg";
function shape(parent: Element, tag: string, attributes: object) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, String(value));
  parent.append(node);
  return node;
}

function yen(value: number) {
  return value.toLocaleString("ja-JP") + "円";
}
function signedYen(value: number) {
  return (value > 0 ? "+" : "") + yen(value);
}
const compact = new Intl.NumberFormat("ja-JP", {
  notation: "compact",
  maximumFractionDigits: 2,
});

/** Round steps from 0 to at or above the largest amount. */
function yenTicks(largest: number) {
  const rough = Math.max(largest, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    1,
    ([1, 2, 2.5, 5, 10].find((unit) => unit * power >= rough) ?? 10) * power,
  );
  const count = Math.max(1, Math.ceil(largest / step));
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

function yearTicks(years: number) {
  const step = [1, 2, 5, 10].find((unit) => years / unit <= 5) ?? 10;
  const ticks = [];
  for (let year = 0; year < years; year += step)
    if (years - year >= step * 0.75) ticks.push(year);
  return [...ticks, years];
}

type FieldKey = keyof NisaScenarioInput;
const fieldDefinitions: readonly {
  key: FieldKey;
  label: string;
  message: string;
  parse: (text: string) => number | null;
  text: (value: number) => string;
}[] = [
  {
    key: "openingYen",
    label: "開始時評価額（円）",
    message: "0以上の整数（円）を入力してください。",
    parse: parseNisaScenarioInteger,
    text: String,
  },
  {
    key: "monthlyYen",
    label: "毎月の積立額（円）",
    message: "0以上の整数（円）を入力してください。",
    parse: parseNisaScenarioInteger,
    text: String,
  },
  {
    key: "annualRateTenths",
    label: "仮定利回り（年率・%）",
    message: "-30〜30の範囲を0.1刻みで入力してください。",
    parse: (text) => {
      const value = parseNisaScenarioRate(text);
      const { min, max } = nisaScenarioLimits.annualRateTenths;
      return value !== null && value >= min && value <= max ? value : null;
    },
    text: (value) => String(value / 10),
  },
  {
    key: "years",
    label: "積立期間（年）",
    message: "1〜50の整数（年）を入力してください。",
    parse: (text) => {
      const value = parseNisaScenarioInteger(text);
      const { min, max } = nisaScenarioLimits.years;
      return value !== null && value >= min && value <= max ? value : null;
    },
    text: String,
  },
];

/**
 * Empty-plan preview. Only explicitly edited valid values can prefill the
 * formal editor. The preview itself has no writer.
 */
export function showNisaSimulator(
  root: HTMLElement,
  openFormal: (() => void) | null,
  draft: Partial<NisaScenarioInput> = {},
) {
  const box = element(root, "div", "nisa-simulator");
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "積立の試算");
  const model = element(box, "p", "model-note");
  const band = element(box, "div", "nisa-simulator-band");
  band.setAttribute("role", "group");
  band.setAttribute("aria-label", "試算結果");
  const figure = (label: string) => {
    const node = element(band, "div", "nisa-simulator-figure");
    return {
      label: element(node, "span", "", label),
      value: element(node, "strong"),
    };
  };
  const principal = figure("積立元本");
  const gain = figure("運用益");
  const value = figure("将来の評価額");
  const notice = element(band, "p", "nisa-simulator-notice");
  notice.setAttribute("role", "status");

  const chart = element(box, "div", "nisa-simulator-chart");
  const inputs = element(box, "div", "nisa-simulator-inputs");
  inputs.setAttribute("role", "group");
  inputs.setAttribute("aria-label", "試算の条件");
  const fields = fieldDefinitions.map((definition) => {
    const cell = element(inputs, "div", "nisa-simulator-field");
    const id = "nisa-simulator-" + definition.key;
    const label = element(cell, "label", "", definition.label);
    label.htmlFor = id;
    const input = element(cell, "input");
    input.id = id;
    input.autocomplete = "off";
    // The numeric keypads of phones have no minus sign, so the rate keeps
    // the ordinary keyboard.
    input.type = "text";
    if (definition.key !== "annualRateTenths") input.inputMode = "numeric";
    const error = element(cell, "p", "nisa-simulator-error");
    error.id = id + "-error";
    error.hidden = true;
    input.setAttribute("aria-describedby", error.id);
    const mark = element(cell, "small", "", "仮・未編集（初期値）");
    input.oninput = () => {
      const value = definition.parse(input.value);
      if (value !== null) {
        Object.assign(draft, { [definition.key]: value });
      }
      update();
    };
    return { ...definition, input, error, mark };
  });
  const tooLarge = element(
    box,
    "p",
    "nisa-simulator-error",
    "結果が大きすぎて1円単位で表示できません。金額・利回り・期間を小さくしてください。",
  );
  tooLarge.hidden = true;
  if (openFormal) {
    const start = element(box, "button", "quiet", "正式計画の条件を入力");
    start.type = "button";
    start.onclick = openFormal;
  }
  const help = element(box, "details");
  element(help, "summary", "", "入力の範囲と計算の前提");
  const list = element(help, "ul");
  for (const text of [
    "仮の試算は正式な取引や連携には反映しません。",
    "金額は0以上の整数、仮定利回りは年率-30〜30%（0.1%刻み）、積立期間は1〜50年です。",
    "毎月末に同じ額を積み立て、年率を月あたりに換算した率（12か月で入力した年率になる率）で増減させます。",
    "開始時評価額を入れると、開始時評価額と積立額の合計を「比較元本」として運用益を計算します。開始前の取得費や損益は含みません。",
    "税金・費用・インフレ・NISAの年間枠と総枠は考慮していません。",
    "金額は表示するときに1円単位へ丸めます。",
  ])
    element(list, "li", "", text);

  let shown = "";
  fill();
  update();
  // The focused field must stay clear of the fixed band, whose height
  // depends on the amounts, the width and the text size.
  const scroller = root.closest("main") ?? root;
  new ResizeObserver(() => {
    scroller.style.setProperty(
      "--nisa-simulator-band",
      String(Math.ceil(band.getBoundingClientRect().height)) + "px",
    );
  }).observe(band);

  function fill() {
    for (const field of fields)
      field.input.value = field.text(draft[field.key] ?? nisaModel[field.key]);
  }

  function update() {
    const read: Record<FieldKey, number> = { ...nisaModel };
    let valid = true;
    for (const { key, input, mark } of fields) {
      mark.hidden = draft[key] !== undefined;
      input.classList.toggle("model-value", !mark.hidden);
    }
    model.textContent = fields.some((f) => !f.mark.hidden)
      ? modelNotice
      : "試算・未採用";
    for (const { key, parse, input, error, message } of fields) {
      const parsed = parse(input.value);
      if (parsed === null) valid = false;
      else read[key] = parsed;
      input.setAttribute("aria-invalid", String(parsed === null));
      error.textContent = parsed === null ? message : "";
      error.hidden = parsed !== null;
    }
    const result = valid ? projectNisaScenario(read) : null;
    tooLarge.hidden = !valid || result !== null;
    band.classList.toggle("is-previous", !result);
    chart.classList.toggle("is-previous", !result);
    notice.textContent =
      result || !shown
        ? ""
        : "入力を確認してください。前回の有効な条件（" +
          shown +
          "）の結果です。";
    if (!result) return;
    shown =
      "開始時" +
      yen(read.openingYen) +
      "・毎月" +
      yen(read.monthlyYen) +
      "・年率" +
      String(read.annualRateTenths / 10) +
      "%・" +
      String(read.years) +
      "年";
    const principalLabel = read.openingYen === 0 ? "積立元本" : "比較元本";
    principal.label.textContent = principalLabel;
    principal.value.textContent = yen(result.principalYen);
    gain.value.textContent = signedYen(result.gainYen);
    value.value.textContent = yen(result.valueYen);
    drawChart(chart, result, principalLabel, read.years);
  }
}

export function drawChart(
  chart: HTMLElement,
  result: NisaScenarioResult,
  principalLabel: string,
  years: number,
) {
  chart.replaceChildren();
  const ticks = yenTicks(
    result.points.reduce(
      (most, point) => Math.max(most, point.valueYen, point.principalYen),
      0,
    ),
  );
  const top = ticks.at(-1) ?? 1;
  const months = result.points.at(-1)?.month || 1;
  const x = (month: number) => (month / months) * 1000;
  const y = (amount: number) => (1 - amount / top) * 1000;

  const plot = element(chart, "div", "nisa-simulator-plot");
  const yAxis = element(plot, "div", "nisa-simulator-y");
  const graph = shape(plot, "svg", {
    viewBox: "0 0 1000 1000",
    preserveAspectRatio: "none",
    role: "img",
    "aria-label":
      "0年から" +
      String(months) +
      "か月後までの推移。評価額は" +
      yen(result.points[0]?.valueYen ?? 0) +
      "から" +
      yen(result.valueYen) +
      "、" +
      principalLabel +
      "は" +
      yen(result.principalYen) +
      "になります。",
    "data-top-yen": top,
  });
  const xAxis = element(plot, "div", "nisa-simulator-x");
  for (const amount of ticks) {
    const label = element(yAxis, "span", "", compact.format(amount) + "円");
    label.style.top = String(y(amount) / 10) + "%";
    shape(graph, "path", {
      d: "M0 " + String(y(amount)) + "H1000",
      class: "nisa-simulator-grid",
    });
  }
  for (const year of yearTicks(years)) {
    const label = element(
      xAxis,
      "span",
      "",
      year === 0
        ? "開始"
        : Number.isInteger(year)
          ? String(year) + "年"
          : String(months) + "か月",
    );
    label.style.left = String(x(year * 12) / 10) + "%";
  }
  for (const [kind, key] of [
    ["value", "valueYen"],
    ["principal", "principalYen"],
  ] as const)
    shape(graph, "path", {
      d: result.points
        .map(
          (point, index) =>
            (index ? "L" : "M") +
            x(point.month).toFixed(3) +
            " " +
            y(point[key]).toFixed(3),
        )
        .join(""),
      class: "nisa-simulator-" + kind,
    });

  const legend = element(chart, "ul", "nisa-simulator-legend");
  for (const [kind, text] of [
    ["value", "将来の評価額（実線） " + yen(result.valueYen)],
    ["principal", principalLabel + "（破線） " + yen(result.principalYen)],
  ] as const) {
    const item = element(legend, "li");
    const key = shape(item, "svg", {
      viewBox: "0 0 28 8",
      width: 28,
      height: 8,
      "aria-hidden": true,
    });
    shape(key, "path", { d: "M0 4H28", class: "nisa-simulator-" + kind });
    element(item, "span", "", text);
  }
}

import {
  exactStorageInteger,
  formatBasisPoints,
  numericControl,
  type NumericKey,
} from "../../app/numeric-input";
import type { Store } from "../../app/store";
import {
  adaptAnnualBonuses,
  annualBonusYen,
  calculatePayroll,
  calculatePayrollPracticalResult,
  EMPTY_COMMUTING_FUEL_ESTIMATE,
  requiresAnnualBonusReplacementConfirmation,
  selectPayrollPlanForContext,
  validatePayrollPlan,
  type CommutingAllowanceMode,
  type CommutingFuelEstimateInput,
  type PayrollPlan,
} from "../../domain/payroll";
import {
  DEFAULT_TAKE_HOME_SUPPORTED_YEAR,
  isTakeHomeSupportedYear,
} from "../../domain/take-home-support";
import { fuelMissingGuidance } from "./fuel-guidance";

interface Options {
  document: Document;
  store: Store;
  createId: () => string;
  getReferenceDate: () => string;
  requestRender: () => void;
  confirmBonusReplacement?: (message: string) => boolean;
  /** Returns the plan as now held, or null when the edit was not taken. */
  onPayrollDraft?: ((plan: PayrollPlan) => PayrollPlan | null) | undefined;
  /** Hides the manual save button in Local-First auto-saving web mode. */
  hideSaveButton?: boolean | undefined;
  /** The synced web screen also explains the car-commute choice. */
  carCommuteHelp?: boolean | undefined;
}

function node<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  return result;
}

function input(
  document: Document,
  type: string,
  value: string,
): HTMLInputElement {
  const result = node(document, "input");
  result.type = type;
  result.value = value;
  return result;
}

function bindHelpInteractions(
  document: Document,
  trigger: HTMLButtonElement,
  panel: HTMLElement,
): void {
  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };
  let pointerFocus = false;
  let hoverOpened = false;
  let pinned = false;
  trigger.addEventListener("pointerdown", () => {
    pointerFocus = true;
  });
  trigger.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") {
      if (panel.hidden) {
        hoverOpened = true;
        setOpen(true);
      }
    }
  });
  trigger.addEventListener("pointerleave", (event) => {
    if (
      event.pointerType === "mouse" &&
      !pinned &&
      document.activeElement !== trigger
    ) {
      hoverOpened = false;
      setOpen(false);
    }
  });
  trigger.addEventListener("focus", () => {
    if (!pointerFocus) setOpen(true);
  });
  trigger.addEventListener("blur", () => {
    pointerFocus = false;
    hoverOpened = false;
    pinned = false;
    setOpen(false);
  });
  trigger.addEventListener("click", () => {
    if (hoverOpened && !pinned) {
      pinned = true;
      hoverOpened = false;
      setOpen(true);
    } else {
      const next = panel.hidden !== false;
      pinned = next;
      hoverOpened = false;
      setOpen(next);
    }
    pointerFocus = false;
  });
  trigger.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    hoverOpened = false;
    pinned = false;
    setOpen(false);
  });
}

function help(
  document: Document,
  id: string,
  label: string,
  description: string,
): HTMLSpanElement {
  const wrapper = node(document, "span");
  wrapper.className = "payroll-help";
  const trigger = node(document, "button", "?");
  trigger.type = "button";
  trigger.className = "payroll-help-trigger";
  trigger.setAttribute("aria-label", `${label}の説明`);
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", id);
  trigger.setAttribute("aria-describedby", id);
  const panel = node(document, "span", description);
  panel.id = id;
  panel.className = "payroll-help-panel";
  panel.setAttribute("role", "tooltip");
  panel.hidden = true;
  bindHelpInteractions(document, trigger, panel);
  wrapper.append(trigger, panel);
  return wrapper;
}

function resultHelp(options: {
  document: Document;
  id: string;
  label: string;
  description: string;
  breakdown: readonly [string, string][];
}): HTMLDivElement {
  const wrapper = node(options.document, "div");
  wrapper.className = "payroll-help payroll-result-help";
  const trigger = node(options.document, "button", options.label);
  trigger.type = "button";
  trigger.className = "payroll-help-trigger payroll-result-label-trigger";
  trigger.setAttribute("aria-label", `${options.label}の詳細`);
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", options.id);
  trigger.setAttribute("aria-describedby", options.id);
  const panel = node(options.document, "div");
  panel.id = options.id;
  panel.className = "payroll-help-panel payroll-result-help-panel";
  panel.setAttribute("role", "tooltip");
  panel.hidden = true;
  const description = node(options.document, "p", options.description);
  description.className = "payroll-result-description";
  const breakdown = node(options.document, "dl");
  breakdown.className = "payroll-result-breakdown";
  for (const [label, value] of options.breakdown) {
    breakdown.append(
      node(options.document, "dt", label),
      node(options.document, "dd", value),
    );
  }
  panel.append(description, breakdown);
  bindHelpInteractions(options.document, trigger, panel);
  wrapper.append(trigger, panel);
  return wrapper;
}

function field(
  document: Document,
  id: string,
  labelText: string,
  description: string,
  control: HTMLInputElement,
  decorate: (
    control: HTMLInputElement,
    label: string,
    id: string,
  ) => HTMLElement,
): HTMLDivElement {
  const result = node(document, "div");
  result.className = "payroll-field";
  const heading = node(document, "div");
  heading.className = "payroll-field-heading";
  const label = node(document, "label", labelText);
  label.htmlFor = id;
  control.id = id;
  heading.append(label, help(document, `${id}-help`, labelText, description));
  result.append(heading, decorate(control, labelText, id));
  return result;
}

function nonNegativeInteger(value: string, label: string): number {
  if (!/^\d+$/u.test(value))
    throw new Error(`${label}は0以上の整数で入力してください。`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed))
    throw new Error(`${label}が入力範囲を超えています。`);
  return parsed;
}

function nullableNonNegativeInteger(
  value: string,
  label: string,
): number | null {
  return value === "" ? null : nonNegativeInteger(value, label);
}

function decimalTenths(value: string, label: string): number | null {
  if (value === "") return null;
  const match = /^(\d+)(?:\.(\d))?$/u.exec(value);
  if (!match) throw new Error(`${label}は0.1単位で入力してください。`);
  const whole = BigInt(match[1] ?? "0");
  const fraction = BigInt(match[2] ?? "0");
  const tenths = whole * 10n + fraction;
  if (tenths > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error(`${label}が入力範囲を超えています。`);
  return Number(tenths);
}

function tenthsInput(value: number | null): string {
  if (value === null) return "";
  return `${String(Math.floor(value / 10))}.${String(value % 10)}`;
}

function hoursToMinutes(value: string, label: string): number {
  const minutes = value === "" ? 0 : exactStorageInteger(value, 60);
  if (minutes === null || minutes < 0)
    throw new Error(`${label}は分に換算できる0以上の時間で入力してください。`);
  return minutes;
}

function basisPoints(value: string, label: string): number {
  if (!/^\d+(?:\.\d{1,4})?$/u.test(value))
    throw new Error(`${label}は0以上、小数4桁以内で入力してください。`);
  const result = exactStorageInteger(value, 10_000);
  if (result === null) throw new Error(`${label}が入力範囲を超えています。`);
  return result;
}

function yen(value: number): string {
  return `${value.toLocaleString("ja-JP")}円`;
}

function displayYen(value: number | null): string {
  return value === null ? "未計算" : yen(value);
}

function resultContents(plan: Readonly<PayrollPlan>) {
  const statutory = calculatePayroll(plan);
  const practical = calculatePayrollPracticalResult(plan);
  const cards: {
    id: string;
    label: string;
    value: number | null;
    description: string;
    breakdown: [string, string][];
  }[] = [
    {
      id: "monthly-income",
      label: "月収",
      value: practical.monthlyIncomeYen,
      description:
        "基本給 + 手当 + 残業代 + 通勤手当。賞与、税、社会保険控除前です。手当は残業単価の基礎に含めません。",
      breakdown: [
        ["基本給", yen(plan.baseMonthlyYen)],
        ["手当", yen(plan.taxableAllowanceMonthlyYen)],
        ["残業代", yen(statutory.overtimeMonthlyYen)],
        ["通勤手当", yen(statutory.monthlyNonTaxableCommutingYen)],
      ],
    },
    {
      id: "practical-monthly-income",
      label: "実質月収",
      value: practical.practicalMonthlyIncomeYen,
      description:
        "月収から推定ガソリン代を差し引いた生活試算です。税引後手取りではなく、税・社会保険計算値も変更しません。",
      breakdown: [
        ["月収", yen(practical.monthlyIncomeYen)],
        ["通勤手当", yen(statutory.monthlyNonTaxableCommutingYen)],
        ["推定ガソリン代", displayYen(practical.estimatedGasolineYen)],
        ["通勤収支", displayYen(practical.commutingBalanceYen)],
        ["実質月収", displayYen(practical.practicalMonthlyIncomeYen)],
      ],
    },
    {
      id: "practical-annual-income",
      label: "年収",
      value: practical.practicalAnnualIncomeYen,
      description:
        "実質月収 × 12 + 賞与（年）。ガソリン代見積を差し引く税引前の生活試算で、税務上の年収・年間総支給ではありません。",
      breakdown: [
        [
          "実質月収 × 12",
          practical.practicalMonthlyIncomeYen === null
            ? "未計算"
            : yen(practical.practicalMonthlyIncomeYen * 12),
        ],
        ["賞与（年）", yen(practical.annualBonusYen)],
        ["年収", displayYen(practical.practicalAnnualIncomeYen)],
      ],
    },
  ];
  return { cards, practical };
}

/**
 * Synthetic sample for a synced screen with no plan. It only feeds the result
 * figures: never the form, the steppers, a draft or a save.
 */
function samplePlan(memberId: string, year: number): PayrollPlan {
  return {
    id: "payroll-sample",
    memberId,
    targetYear: year,
    active: true,
    baseMonthlyYen: 240_000,
    taxableAllowanceMonthlyYen: 10_000,
    averageMonthlyOvertimeMinutes: 960,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: EMPTY_COMMUTING_FUEL_ESTIMATE,
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 800,
    bonuses: [
      {
        id: "payroll-sample-bonus",
        paymentDate: `${String(year).padStart(4, "0")}-01-01`,
        grossYen: 400_000,
        socialInsuranceEligible: true,
        employmentInsuranceEligible: true,
      },
    ],
  };
}

function bonusRows(
  document: Document,
  bonuses: PayrollPlan["bonuses"],
): HTMLElement[] {
  return bonuses.map((bonus) => {
    const row = node(document, "dl");
    row.className = "payroll-legacy-bonus-row";
    for (const [label, value] of [
      ["支給日", bonus.paymentDate],
      ["金額", yen(bonus.grossYen)],
      ["社会保険", bonus.socialInsuranceEligible ? "対象" : "対象外"],
      ["雇用保険", bonus.employmentInsuranceEligible ? "対象" : "対象外"],
    ]) {
      row.append(node(document, "dt", label), node(document, "dd", value));
    }
    return row;
  });
}

function resultCard(options: {
  document: Document;
  id: string;
  label: string;
  value: number | null;
  description: string;
  breakdown: readonly [string, string][];
}): HTMLElement {
  const card = node(options.document, "article");
  card.className = "summary-card payroll-primary-result";
  card.dataset.testid = "payroll-primary-result";
  card.dataset.resultKind = options.id;
  const heading = node(options.document, "div");
  heading.className = "payroll-result-heading";
  heading.append(
    resultHelp({
      document: options.document,
      id: `payroll-result-${options.id}-help`,
      label: options.label,
      description: options.description,
      breakdown: options.breakdown,
    }),
  );
  card.append(
    heading,
    node(options.document, "strong", displayYen(options.value)),
  );
  return card;
}

function fuelInput(
  selected: Readonly<PayrollPlan> | undefined,
): Readonly<CommutingFuelEstimateInput> {
  return selected?.commutingFuelEstimate ?? EMPTY_COMMUTING_FUEL_ESTIMATE;
}

/** Scrolling to a focused field stops below the fixed results, at any size. */
function keepFocusBelowResults(
  document: Document,
  layout: HTMLElement,
  results: HTMLElement,
): void {
  const Observer = document.defaultView?.ResizeObserver;
  if (!Observer) return;
  new Observer(() => {
    if (results.offsetHeight > 0)
      layout
        .closest("main")
        ?.style.setProperty(
          "--payroll-results-height",
          `${String(results.offsetHeight)}px`,
        );
  }).observe(results);
}

/**
 * Keeps every typed digit readable: when a value does not fit half the form,
 * both grids fall back to one column in the same order. A value too long even
 * for that pushes its unit and steppers onto a second line of the same frame.
 */
function keepValuesVisible(document: Document, form: HTMLFormElement): void {
  const view = document.defaultView;
  if (!view?.ResizeObserver) return;
  const fit = () => {
    const gap = parseFloat(view.getComputedStyle(form).columnGap) || 0;
    const half = (form.clientWidth - gap) / 2;
    let narrow = false;
    for (const input of form.querySelectorAll<HTMLInputElement>(
      ".numeric-control > .numeric-control-row > input",
    )) {
      const row = input.parentElement;
      // A closed or hidden field has no width to judge.
      if (!row || input.clientWidth === 0) continue;
      const style = view.getComputedStyle(input);
      const probe = node(document, "span", input.value);
      probe.style.cssText =
        "position:absolute;visibility:hidden;white-space:pre";
      probe.style.fontFamily = style.fontFamily;
      probe.style.fontSize = style.fontSize;
      probe.style.fontWeight = style.fontWeight;
      probe.style.fontVariantNumeric = style.fontVariantNumeric;
      form.append(probe);
      const needed = Math.ceil(
        probe.getBoundingClientRect().width +
          parseFloat(style.paddingLeft) +
          parseFloat(style.paddingRight) +
          1,
      );
      probe.remove();
      // In em so that the width follows a text-size change at once, without
      // waiting for the next measurement.
      const em = needed / parseFloat(style.fontSize);
      input.style.minWidth = `min(100%, ${em.toFixed(3)}em)`;
      if (input.closest(".payroll-bonus-block")) continue;
      // Unit, buttons and border: the same in one column or two.
      let rest = row.offsetWidth - row.clientWidth;
      for (const part of row.children)
        if (part !== input) rest += (part as HTMLElement).offsetWidth;
      if (needed + rest > half) narrow = true;
    }
    form.classList.toggle("payroll-long-values", narrow);
  };
  // Bubbling reaches the form after the control's own handler changed a value.
  for (const type of ["input", "change", "click"])
    form.addEventListener(type, fit);
  form.addEventListener("toggle", fit, true);
  new view.ResizeObserver(fit).observe(form);
}

export function resolveCommutingAllowanceModeForSave(options: {
  selectedMode: CommutingAllowanceMode | null;
  checkboxChecked: boolean;
  checkboxTouched: boolean;
}): CommutingAllowanceMode {
  if (options.selectedMode === "legacy-monthly" && !options.checkboxTouched)
    return "legacy-monthly";
  return options.checkboxChecked ? "car-daily" : "none";
}

export function createPayrollRenderer(
  options: Options,
): (container: HTMLElement) => void {
  let selectedPlanId: string | null = null;
  return (container) => {
    const { document, store } = options;
    const state = store.getState();
    const selfMembers = state.members.filter(
      (member) => member.role === "self",
    );
    const self = selfMembers[0];
    const layout = node(document, "div");
    layout.className = "work-tab-layout payroll-layout";
    if (selfMembers.length !== 1 || !self) {
      const alert = node(document, "p", "本人情報を一意に解決できません。");
      alert.setAttribute("role", "alert");
      layout.append(alert);
      container.append(layout);
      return;
    }
    const referenceDate = options.getReferenceDate();
    const currentYear = Number(referenceDate.slice(0, 4));
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(referenceDate) || currentYear < 1) {
      const alert = node(document, "p", "基準日を解決できません。");
      alert.setAttribute("role", "alert");
      layout.append(alert);
      container.append(layout);
      return;
    }
    const selected = selectPayrollPlanForContext(
      state.payrollPlans,
      self.id,
      currentYear,
      selectedPlanId,
    );
    selectedPlanId = selected?.id ?? null;

    const inputCard = node(document, "section");
    inputCard.className = "dashboard-card input-card";
    inputCard.dataset.area = "input";
    inputCard.append(node(document, "h3", "給与条件を入力"));
    const context = node(
      document,
      "p",
      `${self.displayName} / ${String(currentYear)}年（自動）`,
    );
    context.className = "payroll-context";
    context.dataset.testid = "payroll-context";
    inputCard.append(context);

    // The synced screen (it saves as you type) uses the compact arrangement.
    // The single-HTML screen keeps its own order and controls.
    const compact = Boolean(options.onPayrollDraft);
    if (compact) layout.classList.add("payroll-compact");
    let showFormal: (plan: PayrollPlan) => void = () => {};

    const form = node(document, "form");
    form.className = "form-grid payroll-form";
    let commutingModeTouched = false;
    let saving = false;
    const storedFields = new Map<string, () => number | undefined>();
    // Only the payroll's own value controls count as edits. Help, step settings,
    // the activate button and untouched fields must not create or save a plan.
    const valueControls = new Set<EventTarget>();
    const unconfirmedControls = new Set<EventTarget>();
    let emitDraft = () => {};
    const editDraft = (control: EventTarget | null) => {
      if (!control || !valueControls.has(control)) return;
      unconfirmedControls.add(control);
      emitDraft();
    };
    const decorate = (control: HTMLInputElement, label: string, id: string) => {
      const minutes =
        id === "payroll-overtime"
          ? (selected?.averageMonthlyOvertimeMinutes ?? 0)
          : id === "payroll-scheduled"
            ? (selected?.scheduledMonthlyMinutes ?? 9600)
            : undefined;
      const quantity = numericControl({
        document,
        input: control,
        key: id as NumericKey,
        label,
        instance: JSON.stringify([self.id, currentYear, selected?.id ?? null]),
        initialStored: minutes,
        showHourlyStep: id === "payroll-overtime",
        displayPrecision:
          minutes === undefined
            ? undefined
            : (stored) =>
                exactStorageInteger(String(stored / 60), 60) === stored
                  ? ""
                  : String(stored) + "分（正確な値）",
        isLocked: () => saving,
        // A step button changes the value without any input event.
        onLocalStep: () => {
          editDraft(control);
        },
      });
      valueControls.add(control);
      storedFields.set(id, quantity.currentStored);
      return quantity.group;
    };
    const initialCommutingMode = selected?.commutingAllowanceMode ?? "none";
    const base = input(
      document,
      "number",
      String(selected?.baseMonthlyYen ?? 0),
    );
    const allowance = input(
      document,
      "number",
      String(selected?.taxableAllowanceMonthlyYen ?? 0),
    );
    const overtime = input(
      document,
      "number",
      String((selected?.averageMonthlyOvertimeMinutes ?? 0) / 60),
    );
    const carCommute = input(document, "checkbox", "car-daily");
    carCommute.id = "payroll-car-commute";
    valueControls.add(carCommute);
    carCommute.checked = initialCommutingMode === "car-daily";
    if (initialCommutingMode === "legacy-monthly") {
      carCommute.indeterminate = true;
      carCommute.setAttribute("aria-checked", "mixed");
    }
    const workdays = input(
      document,
      "number",
      tenthsInput(fuelInput(selected).averageWorkdaysPerMonthTenths),
    );
    const annualBonus = input(
      document,
      "number",
      String(selected ? annualBonusYen(selected.bonuses) : 0),
    );
    const commutingToggle = node(document, "div");
    commutingToggle.className = "payroll-field payroll-commuting-toggle";
    const commutingToggleHeading = node(document, "div");
    commutingToggleHeading.className = "payroll-commuting-toggle-heading";
    const commutingToggleLabel = node(document, "label", "車で通勤");
    commutingToggleLabel.htmlFor = carCommute.id;
    commutingToggleHeading.append(carCommute, commutingToggleLabel);
    if (options.carCommuteHelp) {
      const carCommuteHelp = help(
        document,
        "payroll-car-commute-help",
        "車通勤",
        "車で通勤し、出勤日数×日額の通勤手当で計算するならオンにします。オフは通勤手当0円で、電車・バスなどの手当もこの画面では計算しません（入力値は残ります）。\n「旧月額を使用中」の表示がある場合、旧の月額を使い続けるならチェックを操作しないでください。",
      );
      // The form saves a draft on any button click or focusout inside it;
      // opening this help must not create or save a plan.
      for (const type of ["click", "focusout"])
        carCommuteHelp.addEventListener(type, (event) =>
          event.stopPropagation(),
        );
      commutingToggleHeading.append(carCommuteHelp);
    }
    const commutingModeStatus = node(document, "small");
    commutingModeStatus.id = "payroll-commuting-mode-status";
    commutingModeStatus.className = "payroll-commuting-mode-status";
    carCommute.setAttribute("aria-describedby", commutingModeStatus.id);
    const updateCommutingModePresentation = () => {
      if (initialCommutingMode === "legacy-monthly" && !commutingModeTouched) {
        commutingModeStatus.textContent =
          "旧月額を使用中（チェック操作で新方式へ切替）";
        return;
      }
      commutingModeStatus.textContent = carCommute.checked
        ? "計算対象（出勤日数×日額）"
        : "0円（入力値保持）";
    };
    updateCommutingModePresentation();
    commutingToggle.append(commutingToggleHeading, commutingModeStatus);
    const annualBonusField = field(
      document,
      "payroll-annual-bonus",
      "賞与（年）",
      "賞与明細の税引前の額の1年分。新しく入れると現在日の概算1行になります。既存の1行は金額を変えても支給日が残りますが、0円にすると行が消えます。\n明細が複数ある場合、自動保存の画面では合計を直接変更できず、既存の明細を保持します。保存ボタンのある画面では、確認のうえ現在日の1件に置き換わります（0円なら明細は消えます）。\n区分は回数だけで決めず勤務先に確認します。毎月の保険料の基準に入らないと確認でき支給月・金額が分かれば「通常の賞与のみ（確認済み）」、同種が年4回以上で基準に入れば「標準報酬月額に入る賞与等がある」です。性質の違う2回＋2回は同種4回と数えません。\n給与連携の賞与が1行だけだと、確認済みでも手取りの社会保険料は自動計算できません。年額の手入力を使います。",
      annualBonus,
      decorate,
    );
    // The sync screen saves as you type and cannot confirm a replacement, so
    // several existing rows are kept as they are and the total is read-only.
    const keptBonuses =
      options.onPayrollDraft && selected && selected.bonuses.length > 1
        ? selected.bonuses
        : null;
    if (keptBonuses) {
      annualBonus.readOnly = true;
      const lock = node(
        document,
        "small",
        "複数の賞与明細を保持するため、ここでは直接変更できません。",
      );
      lock.id = "payroll-annual-bonus-lock";
      annualBonus.setAttribute(
        "aria-describedby",
        `${annualBonus.getAttribute("aria-describedby") ?? ""} ${lock.id}`,
      );
      annualBonus.parentElement?.after(lock);
    }
    const baseField = field(
      document,
      "payroll-base",
      "基本給（月）",
      "1か月の基本給（税引前）。給与明細の「基本給」の額です。残業単価の基礎です。",
      base,
      decorate,
    );
    const allowanceField = field(
      document,
      "payroll-allowance",
      "手当（月）",
      "毎月決まって出る課税の手当の合計（役職手当・住宅手当など）。給与明細で確かめます。通勤手当と残業代は入れません。残業単価の基礎には含めません。",
      allowance,
      decorate,
    );
    const overtimeField = field(
      document,
      "payroll-overtime",
      "残業（月平均）",
      "1か月あたりの平均残業時間。給与明細や勤怠記録の数か月分をならします。固定残業代を「手当（月）」に入れる場合は、その分の時間を二重に数えないよう勤務先の規定を確認します。",
      overtime,
      decorate,
    );
    const workdaysField = field(
      document,
      "payroll-workdays",
      "出勤日数（月平均）",
      "車で出勤する日数の月平均（在宅の日は除きます）。勤務予定や勤怠の実績で確かめます。通勤手当（日額×日数）と推定ガソリン代に使います。",
      workdays,
      decorate,
    );
    // Read-only reference of the stored bonus rows, opened from the bonus block.
    let showBonusRows: (bonuses: PayrollPlan["bonuses"]) => void = () => {};
    if (compact) {
      const block = node(document, "div");
      block.className = "payroll-bonus-block";
      const toggle = node(document, "button", "明細を表示");
      toggle.type = "button";
      toggle.className = "payroll-bonus-toggle";
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", "payroll-bonus-rows");
      const rows = node(document, "div");
      rows.id = "payroll-bonus-rows";
      rows.className = "payroll-legacy-bonus-list";
      rows.hidden = true;
      const setOpen = (open: boolean) => {
        rows.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.textContent = open ? "明細を閉じる" : "明細を表示";
      };
      toggle.addEventListener("click", () => setOpen(rows.hidden !== false));
      showBonusRows = (bonuses) => {
        toggle.hidden = bonuses.length === 0;
        if (bonuses.length === 0) setOpen(false);
        rows.replaceChildren(...bonusRows(document, bonuses));
      };
      showBonusRows(selected?.bonuses ?? []);
      annualBonusField.firstElementChild?.append(toggle);
      block.append(annualBonusField, rows);
      form.append(
        baseField,
        allowanceField,
        overtimeField,
        commutingToggle,
        workdaysField,
        block,
      );
    } else {
      form.append(
        baseField,
        allowanceField,
        overtimeField,
        annualBonusField,
        commutingToggle,
        workdaysField,
      );
    }

    const advanced = node(document, "details");
    advanced.className = "payroll-details";
    advanced.append(node(document, "summary", "詳細"));
    const advancedGrid = node(document, "div");
    advancedGrid.className = "payroll-details-grid";
    const scheduled = input(
      document,
      "number",
      String((selected?.scheduledMonthlyMinutes ?? 9_600) / 60),
    );
    const rate = input(
      document,
      "number",
      formatBasisPoints(selected?.overtimeRateBasisPoints ?? 12_500),
    );
    const dailyCommutingAllowance = input(
      document,
      "number",
      String(selected?.nonTaxableCommutingAllowanceYenPerWorkday ?? 800),
    );
    const price = input(
      document,
      "number",
      fuelInput(selected).gasolinePriceYenPerLiter?.toString() ?? "",
    );
    const distance = input(
      document,
      "number",
      tenthsInput(fuelInput(selected).roundTripDistanceKmTenths),
    );
    const efficiency = input(
      document,
      "number",
      tenthsInput(fuelInput(selected).fuelEfficiencyKmPerLiterTenths),
    );
    advancedGrid.append(
      field(
        document,
        "payroll-scheduled",
        "所定労働時間（月）",
        "残業単価の算定に使う月平均の所定労働時間。雇用契約書や就業規則で確かめます。初期値は仮の値です。",
        scheduled,
        decorate,
      ),
      field(
        document,
        "payroll-rate",
        "時間外倍率",
        "残業代へ掛ける倍率（25%増なら1.25）。就業規則や給与規程で確かめます。初期値は仮の値で、深夜・休日などの区分は自動で分けません。",
        rate,
        decorate,
      ),
      field(
        document,
        "payroll-daily-commuting-allowance",
        "通勤手当（日）",
        "1出勤日あたりの通勤手当。給与明細や通勤手当の規定で確かめます（初期値は勤務先の金額ではありません）。入力した日額を現行モデルでは非課税通勤手当として計算します。法定の距離別非課税限度額や課税超過分は自動判定しません。",
        dailyCommutingAllowance,
        decorate,
      ),
      field(
        document,
        "payroll-gasoline-price",
        "ガソリン単価（1L）",
        "1リットルあたりの想定価格。\n最近のレシートなどで確かめます。\n推定ガソリン代（実質月収）だけに使います。\n税・社会保険の計算には使いません。",
        price,
        decorate,
      ),
      field(
        document,
        "payroll-distance",
        "往復距離（日）",
        "1出勤日の自宅と勤務先の往復距離。地図や車の距離計で確かめます。推定ガソリン代だけに使います。",
        distance,
        decorate,
      ),
      field(
        document,
        "payroll-efficiency",
        "燃費",
        "1リットルで走れる距離。給油記録や車の表示の実燃費、分からなければカタログ値が目安です。推定ガソリン代だけに使います。",
        efficiency,
        decorate,
      ),
    );
    const carOnlyInputs = [
      workdays,
      dailyCommutingAllowance,
      price,
      distance,
      efficiency,
    ];
    const updateCarOnlyInputs = () => {
      const enabled =
        initialCommutingMode === "legacy-monthly" && !commutingModeTouched
          ? true
          : carCommute.checked;
      for (const control of carOnlyInputs) control.disabled = !enabled;
      // Hidden only: the value stays in the input and is saved as before.
      if (compact) workdaysField.hidden = !enabled;
    };
    carCommute.addEventListener("change", () => {
      commutingModeTouched = true;
      carCommute.indeterminate = false;
      carCommute.setAttribute("aria-checked", String(carCommute.checked));
      updateCommutingModePresentation();
      updateCarOnlyInputs();
    });
    updateCarOnlyInputs();
    advanced.append(advancedGrid);
    if (selected?.commutingAllowanceMode === "legacy-monthly") {
      const legacyCommuting = node(document, "div");
      legacyCommuting.className = "payroll-legacy-commuting";
      legacyCommuting.dataset.testid = "payroll-legacy-commuting";
      const legacyValue = node(document, "dl");
      legacyValue.append(
        node(document, "dt", "旧通勤手当（月）"),
        node(document, "dd", yen(selected.monthlyNonTaxableCommutingYen)),
      );
      legacyCommuting.append(
        node(
          document,
          "p",
          "旧方式の月額を使用中です。車通勤チェックを操作して新方式へ切り替えます。",
        ),
        legacyValue,
      );
      advanced.append(legacyCommuting);
    }
    form.append(advanced);

    const showLegacyBonusDetails =
      !compact &&
      selected !== undefined &&
      (selected.bonuses.length > 1 ||
        selected.bonuses.some(
          (bonus) =>
            !bonus.socialInsuranceEligible ||
            !bonus.employmentInsuranceEligible,
        ));
    if (showLegacyBonusDetails) {
      const details = node(document, "details");
      details.className = "payroll-legacy-bonuses";
      details.append(node(document, "summary", "賞与明細（既存データ）"));
      const list = node(document, "div");
      list.className = "payroll-legacy-bonus-list";
      list.append(...bonusRows(document, selected.bonuses));
      details.append(list);
      form.append(details);
    }

    const status = node(document, "p");
    status.className = "operation-status";
    let planManagement: HTMLDivElement | undefined;
    if (selected && !selected.active) {
      const activate = node(document, "button", "有効化");
      activate.type = "button";
      activate.className = "payroll-activate";
      activate.addEventListener("click", () => {
        void (async () => {
          try {
            await store.dispatchFromUi({
              type: "set-payroll-plan-active",
              planId: selected.id,
              active: true,
            });
          } catch (error) {
            status.textContent =
              error instanceof Error ? error.message : "有効化できません。";
            status.setAttribute("role", "alert");
          }
        })();
      });
      if (compact) {
        planManagement = node(document, "div");
        planManagement.className = "payroll-plan-management";
        planManagement.setAttribute("role", "group");
        planManagement.setAttribute("aria-label", "給与計画の管理");
        planManagement.append(activate);
      } else form.append(activate);
    }
    const draftPlanId = selected?.id ?? options.createId();
    emitDraft = () => {
      if (!options.onPayrollDraft || saving) return;
      try {
        // Kept rows never read the input: a stale or empty value there must
        // not stop the other fields from being saved.
        const bonuses = keptBonuses
          ? keptBonuses.map((bonus) => ({ ...bonus }))
          : adaptAnnualBonuses({
              bonuses: selected?.bonuses ?? [],
              annualBonusYen: nonNegativeInteger(
                annualBonus.value,
                "賞与（年）",
              ),
              referenceDate,
              createId: options.createId,
              allowMultipleReplacement: false,
            });
        const commutingFuelEstimate: CommutingFuelEstimateInput = {
          averageWorkdaysPerMonthTenths:
            storedFields.get("payroll-workdays")?.() ??
            decimalTenths(workdays.value, "出勤日数（月平均）"),
          roundTripDistanceKmTenths:
            storedFields.get("payroll-distance")?.() ??
            decimalTenths(distance.value, "往復距離（日）"),
          fuelEfficiencyKmPerLiterTenths:
            storedFields.get("payroll-efficiency")?.() ??
            decimalTenths(efficiency.value, "燃費"),
          gasolinePriceYenPerLiter: nullableNonNegativeInteger(
            price.value,
            "ガソリン単価（1L）",
          ),
        };
        const draftPlan: PayrollPlan = {
          id: draftPlanId,
          memberId: self.id,
          targetYear: currentYear,
          active: selected?.active ?? true,
          baseMonthlyYen: nonNegativeInteger(base.value, "基本給（月）"),
          taxableAllowanceMonthlyYen: nonNegativeInteger(
            allowance.value,
            "手当（月）",
          ),
          averageMonthlyOvertimeMinutes:
            storedFields.get("payroll-overtime")?.() ??
            hoursToMinutes(overtime.value, "残業（月平均）"),
          scheduledMonthlyMinutes:
            storedFields.get("payroll-scheduled")?.() ??
            hoursToMinutes(scheduled.value, "所定労働時間（月）"),
          overtimeRateBasisPoints:
            storedFields.get("payroll-rate")?.() ??
            basisPoints(rate.value, "時間外倍率"),
          monthlyNonTaxableCommutingYen:
            selected?.monthlyNonTaxableCommutingYen ?? 0,
          commutingFuelEstimate,
          commutingAllowanceMode: resolveCommutingAllowanceModeForSave({
            selectedMode: selected?.commutingAllowanceMode ?? null,
            checkboxChecked: carCommute.checked,
            checkboxTouched: commutingModeTouched,
          }),
          nonTaxableCommutingAllowanceYenPerWorkday: nonNegativeInteger(
            dailyCommutingAllowance.value,
            "通勤手当（日）",
          ),
          bonuses,
        };
        const held = options.onPayrollDraft(draftPlan);
        // The figures follow what was taken, never the input alone, and only
        // a plan that can be stored replaces them.
        if (held) {
          validatePayrollPlan(held);
          showFormal(held);
        }
      } catch {
        // Incomplete or invalid raw input stays local in the input element;
        // never emit NaN or partial invalid state into the shared Draft.
      }
    };
    if (options.onPayrollDraft) {
      form.addEventListener("input", (event) => {
        editDraft(event.target);
      });
      form.addEventListener("change", (event) => {
        editDraft(event.target);
      });
      // Leaving an edited field commits it once; leaving any other does nothing.
      form.addEventListener("focusout", (event) => {
        if (event.target && unconfirmedControls.delete(event.target))
          emitDraft();
      });
    }
    if (!options.hideSaveButton) {
      const submit = node(
        document,
        "button",
        selected ? "給与計画を更新" : "給与計画を保存",
      );
      submit.type = "submit";
      submit.className = "payroll-submit";
      form.append(submit);
    }
    form.addEventListener("submit", (event) => {
      void (async () => {
        event.preventDefault();
        if (saving) return;
        saving = true;
        try {
          const nextAnnualBonus = nonNegativeInteger(
            annualBonus.value,
            "賞与（年）",
          );
          const needsConfirmation =
            selected !== undefined &&
            requiresAnnualBonusReplacementConfirmation(
              selected.bonuses,
              nextAnnualBonus,
            );
          let allowMultipleReplacement = false;
          if (needsConfirmation) {
            const confirm =
              options.confirmBonusReplacement ??
              ((message: string) =>
                document.defaultView?.confirm(message) ?? false);
            allowMultipleReplacement = confirm(
              "賞与（年）を変更すると、既存の複数明細を現在日の1件へ置換し、支給日・保険対象区分を失います。置換しますか？",
            );
            if (!allowMultipleReplacement) {
              status.textContent =
                "賞与明細の置換を取り消しました。保存内容は変更していません。";
              status.removeAttribute("role");
              return;
            }
          }
          const bonuses = adaptAnnualBonuses({
            bonuses: selected?.bonuses ?? [],
            annualBonusYen: nextAnnualBonus,
            referenceDate,
            createId: options.createId,
            allowMultipleReplacement,
          });
          const commutingFuelEstimate: CommutingFuelEstimateInput = {
            averageWorkdaysPerMonthTenths:
              storedFields.get("payroll-workdays")?.() ??
              decimalTenths(workdays.value, "出勤日数（月平均）"),
            roundTripDistanceKmTenths:
              storedFields.get("payroll-distance")?.() ??
              decimalTenths(distance.value, "往復距離（日）"),
            fuelEfficiencyKmPerLiterTenths:
              storedFields.get("payroll-efficiency")?.() ??
              decimalTenths(efficiency.value, "燃費"),
            gasolinePriceYenPerLiter: nullableNonNegativeInteger(
              price.value,
              "ガソリン単価（1L）",
            ),
          };
          const plan: PayrollPlan = {
            id: selected?.id ?? options.createId(),
            memberId: self.id,
            targetYear: currentYear,
            active: selected?.active ?? true,
            baseMonthlyYen: nonNegativeInteger(base.value, "基本給（月）"),
            taxableAllowanceMonthlyYen: nonNegativeInteger(
              allowance.value,
              "手当（月）",
            ),
            averageMonthlyOvertimeMinutes:
              storedFields.get("payroll-overtime")?.() ??
              hoursToMinutes(overtime.value, "残業（月平均）"),
            scheduledMonthlyMinutes:
              storedFields.get("payroll-scheduled")?.() ??
              hoursToMinutes(scheduled.value, "所定労働時間（月）"),
            overtimeRateBasisPoints:
              storedFields.get("payroll-rate")?.() ??
              basisPoints(rate.value, "時間外倍率"),
            monthlyNonTaxableCommutingYen:
              selected?.monthlyNonTaxableCommutingYen ?? 0,
            commutingFuelEstimate,
            commutingAllowanceMode: resolveCommutingAllowanceModeForSave({
              selectedMode: selected?.commutingAllowanceMode ?? null,
              checkboxChecked: carCommute.checked,
              checkboxTouched: commutingModeTouched,
            }),
            nonTaxableCommutingAllowanceYenPerWorkday: nonNegativeInteger(
              dailyCommutingAllowance.value,
              "通勤手当（日）",
            ),
            bonuses,
          };
          await store.dispatchFromUi(
            selected
              ? { type: "update-payroll-plan", planId: selected.id, plan }
              : { type: "add-payroll-plan", plan },
          );
          selectedPlanId = plan.id;
        } catch (error) {
          status.textContent =
            error instanceof Error
              ? error.message
              : "給与計画を保存できません。";
          status.setAttribute("role", "alert");
        } finally {
          saving = false;
        }
      })();
    });
    inputCard.append(form);
    if (compact) keepValuesVisible(document, form);
    (planManagement ?? inputCard).append(status);

    const output = node(document, "section");
    output.className = "dashboard-card result-card";
    output.dataset.area = "result";
    output.append(node(document, "h3", "給与計算結果"));
    const linkability = (year: number) => {
      const supported = isTakeHomeSupportedYear(year);
      const result = node(
        document,
        "p",
        supported
          ? `${String(year)}年 手取り連携可`
          : `この年は給与総支給のみ計算できます。手取り自動連携は${String(DEFAULT_TAKE_HOME_SUPPORTED_YEAR)}年のみ対応しています。`,
      );
      result.setAttribute("role", "status");
      result.dataset.testid = "payroll-take-home-linkability";
      result.dataset.linkability = supported ? "supported" : "gross-only";
      return result;
    };
    const fuelMissingNote = (
      fields: Parameters<typeof fuelMissingGuidance>[0],
    ) => {
      const result = node(document, "p", fuelMissingGuidance(fields));
      result.setAttribute("role", "status");
      result.dataset.testid = "payroll-fuel-missing";
      return result;
    };
    const practicalNote = () => {
      const result = node(
        document,
        "p",
        "すべて税・社会保険控除前です。実質月収・年収はガソリン代を反映した生活試算です。税・社会保険の計算には使いません。",
      );
      result.className = "payroll-practical-note";
      result.dataset.testid = "payroll-practical-note";
      return result;
    };
    const resultGrid = (contents: ReturnType<typeof resultContents>) => {
      const grid = node(document, "div");
      grid.className = "kpi-grid payroll-primary-results";
      grid.append(
        ...contents.cards.map((card) => resultCard({ document, ...card })),
      );
      return grid;
    };
    const calculationError = (error: unknown) => {
      const alert = node(
        document,
        "p",
        error instanceof Error ? error.message : "計算できません。",
      );
      alert.setAttribute("role", "alert");
      return alert;
    };
    if (!selected && !compact) {
      output.append(
        node(document, "p", "給与条件を保存すると結果を表示します。"),
      );
    } else {
      const shown = selected ?? samplePlan(self.id, currentYear);
      const link = linkability(shown.targetYear);
      // The sample is not a plan, so it says nothing about linking.
      link.hidden = !selected;
      output.append(link);
      try {
        const contents = resultContents(shown);
        const grid = resultGrid(contents);
        output.append(grid);
        const missing = contents.practical.fuelEstimateMissingFields ?? [];
        let guidance =
          missing.length > 0 ? fuelMissingNote(missing) : undefined;
        if (guidance) output.append(guidance);
        const note = practicalNote();
        output.append(note);
        if (compact) {
          const sample = node(document, "p", "入力例・税引前");
          sample.className = "payroll-sample-label";
          sample.dataset.testid = "payroll-sample-label";
          if (!selected) grid.prepend(sample);
          // Figures are updated in place: replacing the cards would drop a
          // focus or a click that is on its way to a result's help.
          showFormal = (plan) => {
            const next = resultContents(plan);
            sample.remove();
            link.hidden = false;
            next.cards.forEach((card) => {
              const element = grid.querySelector(
                `[data-result-kind="${card.id}"]`,
              );
              const value = element?.querySelector("strong");
              if (value) value.textContent = displayYen(card.value);
              element?.querySelectorAll("dd").forEach((entry, index) => {
                entry.textContent = card.breakdown[index]?.[1] ?? "";
              });
            });
            const fields = next.practical.fuelEstimateMissingFields ?? [];
            guidance?.remove();
            guidance = fields.length > 0 ? fuelMissingNote(fields) : undefined;
            if (guidance) note.before(guidance);
            showBonusRows(plan.bonuses);
          };
          keepFocusBelowResults(document, layout, grid);
        }
      } catch (error) {
        output.append(calculationError(error));
      }
    }
    const disclosure = node(document, "details");
    disclosure.className = "calculation-disclosure";
    disclosure.append(node(document, "summary", "給与計算の前提"));
    const list = node(document, "ul");
    [
      "平均残業時間を12か月すべてに繰り返す概算です。",
      "残業単価の基礎は基本給のみで、課税手当を含めません。",
      "所定労働時間と時間外倍率は編集可能な便宜上の初期値で、法的な保証ではありません。",
      "深夜・法定休日・月60時間超の割増区分は自動計算しません。",
      "通勤手当（日）は現行モデルで非課税通勤手当として扱い、法定の距離別非課税限度額や課税超過分は自動判定しません。",
      "実際の勤務先の給与計算規程と異なる場合があります。",
    ].forEach((text) => list.append(node(document, "li", text)));
    disclosure.append(list);
    output.append(disclosure);
    layout.append(output, inputCard);
    if (planManagement) layout.append(planManagement);
    container.append(layout);
  };
}

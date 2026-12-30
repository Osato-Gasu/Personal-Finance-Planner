import { createSocialInsuranceRepairForm } from "./social-insurance-repair";
import { takeHomeResultHeading } from "./take-home-disclosure";
import {
  exactStorageInteger,
  appendLabeledNumericInput,
  numericControl,
  numericFields,
  type NumericKey,
} from "../../app/numeric-input";
import type { Store } from "../../app/store";
import type { AppAction, AppState } from "../../domain/state";
import {
  createTakeHomePreviewPersistenceAction,
  invalidateTakeHomeConfirmations,
  type CurrentTakeHomeOptions,
  resolveCurrentTakeHomeContext,
  usablePlanBirthDate,
  type CurrentTakeHomeContextResolution,
} from "../../domain/take-home-current-context";
import {
  bonusInsuranceBlockReason,
  bonusInsuranceInputFromState,
  withDefaultBonusInsuranceTreatment,
  confirmedBonusInsuranceTreatment,
  needsActualBonusPayment,
  estimateSinglePayrollBonus,
  singleBonusState,
} from "../../domain/take-home-bonus-insurance";
import { calculateTakeHomeFromState } from "../../domain/take-home-linked-calculator";
import {
  resolveTakeHomeDisplay,
  type DisplayBonusQuestion,
  type DisplayConfirmations,
  type TakeHomeDisplayResolution,
} from "../../domain/take-home-display-estimate";
import {
  needsSocialInsuranceRepair,
  usesAutomaticInsurance,
  type BonusInsuranceConfirmation,
  type BonusInsuranceTreatment,
  type CalculatedTakeHomePlan,
  type TakeHomeResult,
} from "../../domain/take-home-plan";
import { calculatePayroll, type PayrollPlan } from "../../domain/payroll";
import { isTakeHomeSupportedYear } from "../../domain/take-home-support";
import type { PrefectureCode } from "../../rules/jp/take-home/social-insurance/rules-2026";
import {
  getTakeHomeYearPreset,
  JAPAN_PREFECTURES,
} from "../../rules/jp/take-home/year-presets";

/** What a replacement layout receives: existing controls, not copies. */
export interface TakeHomeLayoutParts {
  main: HTMLElement;
  state: Readonly<AppState>;
  referenceDate: string;
  member: Readonly<AppState["members"][number]> | null;
  context: CurrentTakeHomeContextResolution;
  result: TakeHomeResult | null;
  /** What may be shown while there is no formal result. Never stored. */
  display: TakeHomeDisplayResolution;
  /** Details and basis of the result, as shown by the standard layout. */
  resultDetails: HTMLElement | null;
  controls: ReadonlyMap<string, HTMLElement>;
  payrollLinked: boolean;
  openDetails: ReadonlySet<string> | undefined;
}

export interface TakeHomeLayout {
  render: (parts: TakeHomeLayoutParts) => void;
  /** Called on every payroll sync change without redrawing any input. Null
   * starts a redraw: no payroll is known yet. */
  payrollStatus: (status: PayrollSyncStatus | null) => void;
}

/**
 * Confirmations of the display-only estimate. The synced screen redraws its
 * whole editor after each save, so the owner of the screen keeps them. They are
 * never stored.
 */
export interface TakeHomeDisplayMemory {
  confirmations: DisplayConfirmations;
}

export function createTakeHomeDisplayMemory(): TakeHomeDisplayMemory {
  return { confirmations: {} };
}

interface Options {
  browserWindow: Window;
  document: Document;
  store: Store;
  createId: () => string;
  requestRender: () => void;
  announceNumeric: (message: string) => void;
  getReferenceDate: () => string;
  requiresLegacyTakeHomeRepair?: () => boolean;
  payrollSync?: PayrollSyncSource;
  layout?: TakeHomeLayout;
  displayMemory?: TakeHomeDisplayMemory;
  calculationOptions?: CurrentTakeHomeOptions;
}

/** "stale": a different payroll was confirmed after this screen was drawn. */
export type PayrollSyncStatus = "synced" | "pending" | "stale";

export interface PayrollSyncSource {
  status: (payrollPlanId: string) => PayrollSyncStatus;
  subscribe: (listener: () => void) => void;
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

function yen(value: number | null): string {
  return value === null ? "未計算" : `${value.toLocaleString("ja-JP")}円`;
}

function percent(value: number | null): string {
  return value === null ? "未計算" : `${value.toLocaleString("ja-JP")}%`;
}

function checkInput(
  document: Document,
  labelText: string,
  checked: boolean,
  onChange: (value: boolean) => void,
): HTMLLabelElement {
  const label = node(document, "label");
  const input = node(document, "input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  label.append(input, document.createTextNode(labelText));
  return label;
}

function currentYear(referenceDate: string): number | null {
  const year = Number(referenceDate.slice(0, 4));
  return Number.isSafeInteger(year) && year >= 1 ? year : null;
}

function taxAndInsuranceTotal(result: TakeHomeResult): number | null {
  return result.statutoryDeductionsYen;
}

function prefecturesForYear(targetYear: number | null) {
  const preset = targetYear !== null ? getTakeHomeYearPreset(targetYear) : null;
  return preset?.socialInsurance.prefectures ?? JAPAN_PREFECTURES;
}

function payrollSourceSummary(
  document: Document,
  payrollPlan: Readonly<PayrollPlan>,
  inheritedOnly = false,
  singleConfirmed = false,
): HTMLElement {
  const payroll = calculatePayroll(payrollPlan);
  const positiveBonuses = payrollPlan.bonuses.filter((b) => b.grossYen > 0);
  const bonusTotal = positiveBonuses.reduce((sum, b) => sum + b.grossYen, 0);
  const bonusStatus =
    positiveBonuses.length === 0
      ? "なし"
      : positiveBonuses.some((b) => b.paymentDetails === "unverified") ||
          (positiveBonuses.length === 1 && !singleConfirmed)
        ? `${yen(bonusTotal)}（明細確認が必要）`
        : `${yen(bonusTotal)}（${String(positiveBonuses.length)}回）`;
  const summary = node(document, "dl");
  summary.className = "take-home-payroll-summary";
  for (const [label, text] of [
    ["課税月額（給与から）", yen(payroll.monthlyTaxableSalaryYen)],
    ["通勤手当（月）", yen(payroll.monthlyNonTaxableCommutingYen)],
    ["賞与（給与から）", bonusStatus],
    ...(inheritedOnly
      ? []
      : ([
          ["月収（給与計算から）", yen(payroll.monthlyGrossYen)],
          ["年間総支給（賞与込）", yen(payroll.annualGrossYen)],
        ] as const)),
  ] as const)
    summary.append(node(document, "dt", label), node(document, "dd", text));
  return summary;
}

const compactPayrollNotice = {
  pending: "給与を編集中（未同期・暫定表示）：確定済み収支表には未反映です。",
  stale: "以前の給与で表示中（暫定表示）：入力を終えてから再読込してください。",
} as const;

function compactPayrollSource(
  year: number,
  synced: string,
): Record<PayrollSyncStatus, string> {
  const name = `給与計算 ${String(year)}年`;
  return {
    synced: `${name}（${synced}）`,
    stale: `${name}（以前の給与・再読込待ち）`,
    pending: `${name}（反映待ちの給与・暫定）`,
  };
}

function residentTaxSettingLabel(
  plan: CalculatedTakeHomePlan | null,
  year: number | null,
): string {
  if (!plan || year === null || plan.residentTax.mode !== "manual-annual") {
    return `${String(year ?? "")}年支払額の概算設定`;
  }
  if (plan.residentTax.assessmentYear !== year) {
    return `${String(plan.residentTax.assessmentYear)}年度の手入力（${String(year)}年には未使用・保持中）`;
  }
  if (
    plan.residentTax.annualResidentTaxYen === null &&
    !plan.residentTax.zeroYenConfirmed
  ) {
    return `${String(year)}年度・空欄（概算候補）`;
  }
  if (
    plan.residentTax.annualResidentTaxYen === null &&
    plan.residentTax.zeroYenConfirmed
  ) {
    return `${String(year)}年度・0円確認済み`;
  }
  if (plan.residentTax.annualResidentTaxYen === 0) {
    return `${String(year)}年度・明示0円（手入力）`;
  }
  return `${String(year)}年度・手入力（${yen(plan.residentTax.annualResidentTaxYen)}）`;
}

function residentTaxStatusLabel(
  plan: CalculatedTakeHomePlan | null,
  year: number | null,
  residentTaxProvenance: string,
  result: TakeHomeResult | null,
  bonusBlock: string | null,
): string {
  const setting = residentTaxSettingLabel(plan, year);
  if (bonusBlock) return `住民税: 未計算（賞与区分確認待ち／設定: ${setting}）`;
  if (
    !result ||
    result.status !== "complete" ||
    result.residentTaxYen === null
  ) {
    return `住民税: 未計算（基礎計算未完了／設定: ${setting}）`;
  }
  if (plan && year !== null && plan.residentTax.mode === "manual-annual") {
    if (plan.residentTax.assessmentYear !== year) {
      return `住民税: ${String(year)}年概算（${String(plan.residentTax.assessmentYear)}年度の手入力は未使用・保持中）`;
    }
    if (
      plan.residentTax.annualResidentTaxYen === null &&
      !plan.residentTax.zeroYenConfirmed
    ) {
      return `住民税: ${String(year)}年概算（手入力欄が空欄のため概算を使用）`;
    }
    if (
      plan.residentTax.annualResidentTaxYen === null &&
      plan.residentTax.zeroYenConfirmed
    ) {
      return `住民税: ${String(year)}年度 0円（0円確認済み）`;
    }
    if (plan.residentTax.annualResidentTaxYen === 0) {
      return `住民税: ${String(year)}年度 0円（明示手入力）`;
    }
    return `住民税: ${String(year)}年度 手入力（${yen(plan.residentTax.annualResidentTaxYen)}）`;
  }
  if (residentTaxProvenance === "current-year-manual")
    return `住民税: 手入力（${String(year)}年度）`;
  if (
    residentTaxProvenance === "current-year-estimate" ||
    residentTaxProvenance === "stale-manual-estimate"
  )
    return `住民税: ${String(year)}年支払額を概算（前年相当）`;
  return "住民税: 未解決";
}

function bonusTreatmentSelect(
  document: Document,
  value: string,
  placeholderText: string,
  onSelect: (value: BonusInsuranceTreatment) => void,
): HTMLSelectElement {
  const select = node(document, "select");
  select.className = "take-home-bonus-insurance";
  const placeholder = new Option(placeholderText, "");
  placeholder.disabled = true;
  select.append(
    placeholder,
    new Option("通常の社会保険対象の賞与", "ordinary"),
    new Option("標準報酬月額に入る賞与等がある", "included-in-monthly"),
    new Option("未確認・混在・年度途中で扱いが異なる", "unknown-or-mixed"),
  );
  select.value = value;
  select.addEventListener("change", () => {
    const treatment = select.value;
    if (
      treatment === "ordinary" ||
      treatment === "included-in-monthly" ||
      treatment === "unknown-or-mixed"
    )
      onSelect(treatment);
  });
  return select;
}

function priorBonusConfirmation(
  document: Document,
  amount: number | null,
  zeroConfirmed: boolean,
  onAmount: (value: number | null) => void,
  onZero: (checked: boolean) => void,
): HTMLElement {
  const section = node(document, "div");
  section.className = "take-home-prior-bonus-confirm";
  const label = node(
    document,
    "label",
    "前年4〜12月の健康保険標準賞与累計（1〜3月の賞与計算に確認が必要）",
  );
  const input = node(document, "input");
  input.type = "number";
  input.min = "0";
  input.step = "1";
  input.value = amount === null ? "" : String(amount);
  input.addEventListener("change", () => {
    const parsed = exactStorageInteger(input.value, 1);
    onAmount(
      input.value === "" || parsed === null || parsed < 0 ? null : parsed,
    );
  });
  appendLabeledNumericInput(document, label, input, "円");
  section.append(
    label,
    checkInput(
      document,
      "前年4〜12月の標準賞与累計なし（0円）を確認済み",
      zeroConfirmed,
      onZero,
    ),
  );
  return section;
}

function resultTable(
  document: Document,
  result: TakeHomeResult,
  residentTaxBadge?: string,
): HTMLElement {
  const section = node(document, "section");
  section.className = `take-home-result status-${result.status}`;
  section.dataset.area = "result";
  section.append(node(document, "h4", takeHomeResultHeading(result.status)));
  const primary = node(document, "div");
  primary.className = "take-home-primary-results";
  for (const [label, value, testid] of [
    [
      "平均月間手取り（概算）",
      result.averageMonthlyTakeHomeYen,
      "average-monthly",
    ],
    ["年間手取り（概算）", result.annualTakeHomeYen, "annual"],
    ["税・社会保険合計", taxAndInsuranceTotal(result), "tax-insurance-total"],
  ] as const) {
    const item = node(document, "div");
    item.className = "take-home-primary-result";
    item.dataset.testid = `take-home-result-${testid}`;
    item.append(
      node(document, "span", label),
      node(document, "strong", yen(value)),
    );
    primary.append(item);
  }
  section.append(primary);
  if (residentTaxBadge) {
    const badge = node(document, "p", residentTaxBadge);
    badge.className = "take-home-resident-tax-badge";
    badge.dataset.testid = "take-home-resident-tax-badge";
    section.append(badge);
  }
  section.append(
    node(
      document,
      "p",
      "平均月間手取りは年間手取りを12分割した平均です。賞与や年額の税・社会保険を均等化した値で、実際の各月の振込額ではありません。",
    ),
  );
  section.append(
    node(
      document,
      "p",
      "配偶者・扶養控除はモデル化していません。該当する場合は実際の税額と異なります。",
    ),
  );
  const breakdown = node(document, "details");
  breakdown.className = "take-home-result-details";
  breakdown.append(node(document, "summary", "税・社会保険の内訳と計算根拠"));
  const dl = node(document, "dl");
  const rows: [string, number | null, "yen" | "percent"][] = [
    ["年間総支給", result.annualGrossYen, "yen"],
    ["給与所得", result.salaryIncomeYen, "yen"],
    ["課税所得", result.taxableIncomeYen, "yen"],
    ["所得税", result.nationalIncomeTaxYen, "yen"],
    ["復興特別所得税", result.reconstructionIncomeTaxYen, "yen"],
    ["住民税", result.residentTaxYen, "yen"],
    ["健康保険", result.healthInsuranceYen, "yen"],
    ["介護保険", result.careInsuranceYen, "yen"],
    ["子ども・子育て支援金", result.additionalInsuranceYen, "yen"],
    ["厚生年金", result.pensionYen, "yen"],
    ["雇用保険", result.employmentInsuranceYen, "yen"],
    ["その他法定控除", result.otherStatutoryDeductionYen, "yen"],
    ["法定控除合計", result.statutoryDeductionsYen, "yen"],
    ["控除率", result.deductionRatePercent, "percent"],
    ["年間手取り", result.annualTakeHomeYen, "yen"],
    ["平均月間手取り", result.averageMonthlyTakeHomeYen, "yen"],
    ["iDeCoによる所得税等差額", result.incomeTaxBenefitFromIdecoYen, "yen"],
    ["iDeCo控除なし課税所得", result.taxableIncomeBeforeIdecoYen, "yen"],
    ["iDeCo控除あり課税所得", result.taxableIncomeAfterIdecoYen, "yen"],
    ["iDeCo控除なし基準所得税", result.nationalIncomeTaxBeforeIdecoYen, "yen"],
    ["iDeCo控除あり基準所得税", result.nationalIncomeTaxAfterIdecoYen, "yen"],
    [
      "iDeCo控除なし復興特別所得税",
      result.reconstructionIncomeTaxBeforeIdecoYen,
      "yen",
    ],
    [
      "iDeCo控除あり復興特別所得税",
      result.reconstructionIncomeTaxAfterIdecoYen,
      "yen",
    ],
    [
      "iDeCo控除なし所得税等（100円未満切捨て前）",
      result.incomeTaxBeforeIdecoPreRoundedYen,
      "yen",
    ],
    [
      "iDeCo控除あり所得税等（100円未満切捨て前）",
      result.incomeTaxAfterIdecoPreRoundedYen,
      "yen",
    ],
    ["iDeCo控除なし所得税等総額", result.incomeTaxBeforeIdecoYen, "yen"],
    ["iDeCo控除あり所得税等総額", result.incomeTaxAfterIdecoYen, "yen"],
  ];
  for (const [label, value, format] of rows)
    dl.append(
      node(document, "dt", label),
      node(document, "dd", format === "percent" ? percent(value) : yen(value)),
    );
  breakdown.append(dl);
  const basis = result.socialInsuranceBasis;
  if (
    basis.healthStandardMonthlyRemunerationYen !== null ||
    basis.bonuses.length
  ) {
    const prefectureName = prefecturesForYear(result.targetYear).find(
      ([code]) => code === basis.employerPrefecture,
    )?.[1];
    const evidence = node(document, "section");
    evidence.className = "calculation-evidence";
    evidence.append(node(document, "h5", "社会保険の計算根拠"));
    evidence.append(
      node(
        document,
        "p",
        `事業所都道府県: ${prefectureName ?? basis.employerPrefecture ?? "全国平均"}`,
      ),
      node(
        document,
        "p",
        `健康保険標準報酬月額: ${yen(basis.healthStandardMonthlyRemunerationYen)}`,
      ),
      node(
        document,
        "p",
        `厚生年金標準報酬月額: ${yen(basis.pensionStandardMonthlyRemunerationYen)}`,
      ),
    );
    for (const bonus of basis.bonuses) {
      evidence.append(
        node(
          document,
          "p",
          `標準賞与額 ${result.estimatedPayrollBonus?.grossYen === bonus.grossYen ? "6月（概算用）" : bonus.paymentDate}: 健康保険 ${yen(bonus.healthStandardBonusYen)}／厚生年金 ${yen(bonus.pensionStandardBonusYen)}`,
        ),
      );
    }
    breakdown.append(evidence);
  }
  if (result.warnings.length > 0) {
    const alert = node(document, "ul");
    alert.setAttribute("role", "alert");
    for (const warning of result.warnings)
      alert.append(node(document, "li", warning));
    section.append(alert);
  }
  if (result.unsupportedConditions.length > 0) {
    const unsupported = node(document, "section");
    unsupported.className = "unsupported-conditions";
    unsupported.append(node(document, "h5", "未対応条件"));
    const list = node(document, "ul");
    for (const condition of result.unsupportedConditions) {
      list.append(node(document, "li", condition));
    }
    unsupported.append(list);
    section.append(unsupported);
  }
  if (result.appliedRules.length > 0) {
    const details = node(document, "details");
    details.append(node(document, "summary", "適用ルールと公式根拠"));
    for (const rule of result.appliedRules) {
      const paragraph = node(
        document,
        "p",
        `${rule.sourceTitle} [${rule.id}] (${rule.effectiveFrom}〜${rule.effectiveTo}; ${rule.effectiveBasis}; 確認日 ${rule.verifiedAt}; ${rule.sourcePublisher}) `,
      );
      for (const url of rule.sourceUrls) {
        const link = node(document, "a", "公式資料");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        paragraph.append(link, document.createTextNode(" "));
      }
      details.append(paragraph);
    }
    breakdown.append(details);
  }
  section.append(breakdown);
  if (result.assumptions.length > 0) {
    const assumptions = node(document, "aside");
    assumptions.className = "take-home-assumptions";
    assumptions.append(node(document, "h5", "この概算の前提"));
    const list = node(document, "ul");
    for (const assumption of result.assumptions)
      list.append(node(document, "li", assumption));
    assumptions.append(list);
    section.append(assumptions);
  }
  return section;
}

export function createTakeHomeRenderer(
  options: Options,
): (main: HTMLElement, openAdvancedPlanIds?: ReadonlySet<string>) => void {
  const { document, store } = options;
  const { layout: replacement } = options;
  let lastError: string | null = null;
  const calculation = options.calculationOptions ?? {};

  // Confirmations for the display-only estimate of a saved plan.
  const memory = options.displayMemory ?? createTakeHomeDisplayMemory();

  /** A confirmation lasts only while the conditions it was given for do. */
  function resolveDisplay(
    state: Readonly<AppState>,
    context: CurrentTakeHomeContextResolution,
    referenceDate: string,
  ): TakeHomeDisplayResolution {
    const display = resolveTakeHomeDisplay(
      state,
      context,
      referenceDate,
      memory.confirmations,
    );
    const question = "question" in display ? display.question : null;
    const { prior, treatment } = memory.confirmations;
    if (
      (prior && prior.key !== question?.priorKey) ||
      (treatment && treatment.key !== question?.treatmentKey)
    ) {
      memory.confirmations = {
        ...(prior && prior.key === question?.priorKey ? { prior } : {}),
      };
      return resolveDisplay(state, context, referenceDate);
    }
    return display;
  }

  /** Controls of the conditions that only the estimate of a saved plan asks. */
  function displayControls(
    question: DisplayBonusQuestion,
    askTreatment: boolean,
    mark: <T extends HTMLElement>(key: string, element: T) => T,
    savePrior: (yen: number | null) => void,
  ): void {
    if (question.priorRequired && question.savedPrior) {
      const { yen: saved } = question.savedPrior;
      mark(
        "prior-bonus",
        priorBonusConfirmation(
          document,
          saved === 0 ? null : saved,
          saved === 0,
          savePrior,
          (checked) => savePrior(checked ? 0 : null),
        ),
      );
    } else if (question.priorRequired) {
      const priorKey = JSON.stringify([
        question.planId,
        question.bonusInput.scope,
      ]);
      const prior = calculation.confirmedPriorHealthBonus;
      const selected = prior?.key === priorKey ? prior.yen : null;
      const amount = selected === 0 ? null : selected;
      const confirm = (yenValue: number | null) => {
        if (yenValue === null) delete calculation.confirmedPriorHealthBonus;
        else
          calculation.confirmedPriorHealthBonus = {
            key: priorKey,
            yen: yenValue,
          };
        options.requestRender();
      };
      mark(
        "prior-bonus",
        priorBonusConfirmation(
          document,
          amount,
          selected === 0,
          confirm,
          (checked) => confirm(checked ? 0 : null),
        ),
      );
    }
    if (!askTreatment) return;
    const label = node(document, "label", "賞与の社会保険区分");
    label.append(
      bonusTreatmentSelect(
        document,
        question.treatment ?? "ordinary",
        "選択してください",
        (value) => {
          memory.confirmations.treatment = {
            key: question.treatmentKey,
            value,
          };
          options.requestRender();
        },
      ),
    );
    mark("bonus-treatment", label);
    const rows = question.bonusInput.bonuses.filter((b) => b.grossYen > 0);
    if (rows.length === 0) return;
    const list = node(document, "ul");
    for (const row of rows)
      list.append(
        node(document, "li", `${row.paymentDate} / ${yen(row.grossYen)}`),
      );
    // A linked single row may be the annual figure: its date is not a fact.
    if (question.bonusInput.payrollLinked && rows.length === 1)
      list.replaceChildren(
        node(document, "li", `実支給日未確認 / ${yen(rows[0]?.grossYen ?? 0)}`),
      );
    mark("bonus-rows", list);
  }

  let refreshPayrollSync: (() => void) | null = null;
  options.payrollSync?.subscribe(() => refreshPayrollSync?.());

  /** Keeps the badge and source text live without redrawing any input. */
  function bindPayrollSync(
    payrollPlanId: string,
    layer: HTMLElement,
    sourceSummary: HTMLElement,
    text: Record<PayrollSyncStatus, string>,
  ): HTMLElement {
    const slot = node(document, "div");
    slot.setAttribute("role", "status");
    layer.append(slot);
    refreshPayrollSync = () => {
      const status = options.payrollSync?.status(payrollPlanId) ?? "synced";
      sourceSummary.textContent = text[status];
      slot.hidden = status === "synced";
      replacement?.payrollStatus(status);
      if (status === "synced") {
        slot.replaceChildren();
        return;
      }
      const badge = node(
        document,
        "p",
        replacement
          ? compactPayrollNotice[status]
          : status === "pending"
            ? "給与を編集中（未同期・暫定表示）：反映待ちの給与で暫定計算しています。確定済み収支表には未反映です。"
            : "給与が別の内容で確定しました（暫定表示）：表示中の金額は以前の給与によるものです。入力を終えてから再読込してください。",
      );
      badge.className = "take-home-pending-badge";
      badge.dataset.testid = "take-home-payroll-pending-badge";
      slot.replaceChildren(badge);
    };
    refreshPayrollSync();
    return slot;
  }

  function resolvePreviewContext(
    state: Readonly<AppState>,
    referenceDate: string,
  ) {
    invalidateTakeHomeConfirmations(state, referenceDate, calculation);
    const context = resolveCurrentTakeHomeContext(
      state,
      referenceDate,
      calculation,
    );
    if (context.status === "transient-preview")
      calculation.transientPayrollScope = context.payrollScope;
    return context;
  }

  // This Store belongs to the mounted app. Observe committed changes even
  // while another tab within the app is rendered, before an edit can be undone.
  store.subscribe((state) => {
    invalidateTakeHomeConfirmations(
      state,
      options.getReferenceDate(),
      calculation,
    );
    if (memory.confirmations.prior || memory.confirmations.treatment) {
      const referenceDate = options.getReferenceDate();
      const context = resolvePreviewContext(state, referenceDate);
      resolveDisplay(state, context, referenceDate);
    }
  });

  let pendingWrites = 0;
  const dispatchQuantity = (
    action: Parameters<Store["dispatch"]>[0],
    immediate = false,
  ): Promise<boolean> => {
    if (immediate && pendingWrites > 0) return Promise.resolve(false);
    pendingWrites += 1;
    return store.dispatchFromUi(action, undefined, immediate).then(
      () => {
        pendingWrites -= 1;
        lastError = null;
        options.requestRender();
        return true;
      },
      (error: unknown) => {
        pendingWrites -= 1;
        lastError =
          error instanceof Error ? error.message : "保存できませんでした";
        options.requestRender();
        return false;
      },
    );
  };

  function dispatch(action: Parameters<Store["dispatch"]>[0]): void {
    void dispatchQuantity(action);
  }

  function update(
    plan: CalculatedTakeHomePlan,
    mutate: (draft: CalculatedTakeHomePlan) => void,
  ): void {
    void updateQuantity(plan, mutate);
  }

  function updateQuantity(
    plan: CalculatedTakeHomePlan,
    mutate: (draft: CalculatedTakeHomePlan) => void,
    immediate = false,
  ): Promise<boolean> {
    const draft = structuredClone(plan);
    mutate(draft);
    return dispatchQuantity(
      {
        type: "update-take-home-plan",
        planId: plan.id,
        plan: draft,
      },
      immediate,
    );
  }

  return (main, openAdvancedPlanIds): void => {
    refreshPayrollSync = null;
    replacement?.payrollStatus(null);
    const state = store.getState();
    if (lastError) {
      const error = node(document, "p", `保存できませんでした: ${lastError}`);
      error.setAttribute("role", "alert");
      error.className = "form-error";
      main.append(error);
    }
    const referenceDate = options.getReferenceDate();
    const year = currentYear(referenceDate);
    const intro = node(
      document,
      "p",
      year === null
        ? "手取りは給与計算を正本にした概算です。基準日から対象年を判定できないため、保存や自動連携は行いません。"
        : `${String(year)}年の手取りを、給与計算の正式給与から概算します。表示・再表示だけでは保存データを変更しません。`,
    );
    intro.className = "take-home-intro";
    if (!replacement) main.append(intro);
    const controls = new Map<string, HTMLElement>();
    /** Names an existing control so that a replacement layout can place it. */
    const mark = <T extends HTMLElement>(key: string, element: T): T => {
      controls.set(key, element);
      return element;
    };
    const repairPlans = state.takeHomePlans.filter(needsSocialInsuranceRepair);
    const legacyRepair = options.requiresLegacyTakeHomeRepair?.() ?? false;
    if (repairPlans.length) {
      const section = node(document, "section");
      section.className = "dashboard-card";
      section.append(node(document, "h3", "社会保険の組合せの修復"));
      if (legacyRepair)
        section.append(
          node(
            document,
            "p",
            "旧保存は変更していません。全プランの組合せを選んで修復すると、現在の保存先へ移せます。",
          ),
        );
      const memberName = (id: string) =>
        state.members.find((candidate) => candidate.id === id)?.displayName ??
        id;
      for (const group of legacyRepair
        ? [repairPlans]
        : repairPlans.map((plan) => [plan])) {
        const { form, read } = createSocialInsuranceRepairForm(
          document,
          group,
          memberName,
        );
        const save = node(document, "button", "選択した組合せを保存して修復");
        save.type = "submit";
        form.append(save);
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          if (!form.reportValidity()) return;
          dispatch({
            type: "repair-take-home-social-insurance",
            repairs: read(),
          });
        });
        section.append(form);
      }
      mark("repair", section);
      if (!replacement) main.append(section);
    }
    const member = state.members.find(
      (item) => item.active && item.role === "self",
    );
    if (!member) {
      if (replacement) {
        replacement.render({
          main,
          state: store.select((ledger) => ledger),
          referenceDate,
          member: null,
          context: resolvePreviewContext(state, referenceDate),
          result: null,
          display: { kind: "unavailable" },
          resultDetails: null,
          controls,
          payrollLinked: false,
          openDetails: openAdvancedPlanIds,
        });
        return;
      }
      main.append(
        node(
          document,
          "p",
          "本人プロフィールが見つかりません。設定で本人を有効にしてください。",
        ),
      );
      return;
    }
    const layout = node(document, "div");
    layout.className = "work-tab-layout take-home-layout";
    const card = node(document, "section");
    card.className = "dashboard-card input-card take-home-card";
    card.dataset.wideFirst = "";
    const output = node(document, "section");
    output.className = "dashboard-card output-card take-home-output";
    output.dataset.area = "result";
    card.append(node(document, "h3", "計算条件"));
    output.append(node(document, "h3", "概算結果"));
    const prefectures = prefecturesForYear(year);
    const inheritedLayer = node(document, "section");
    inheritedLayer.className = "take-home-layer take-home-layer-inherited";
    inheritedLayer.dataset.takeHomeLayer = "inherited";
    inheritedLayer.append(node(document, "h4", "1. 給与計算からの引き継ぎ"));

    const primaryLayer = node(document, "section");
    primaryLayer.className = "take-home-layer take-home-layer-primary";
    primaryLayer.dataset.takeHomeLayer = "primary";
    primaryLayer.append(
      node(document, "h4", "2. 主要項目（必要なときだけ設定）"),
    );

    const heading = node(document, "div");
    heading.className = "take-home-heading";
    heading.append(
      node(document, "p", member.displayName),
      node(
        document,
        "span",
        year === null ? "対象年未確定" : `本人 / ${String(year)}年（自動）`,
      ),
    );
    inheritedLayer.append(heading);
    const profile = node(document, "div");
    profile.className = "take-home-profile-summary";
    profile.dataset.area = "input";
    const age = member.birthDate
      ? (() => {
          if (year === null) return "年齢は基準日待ち";
          const birthYear = Number(member.birthDate.slice(0, 4));
          const birthMonth = Number(member.birthDate.slice(5, 7));
          const birthDay = Number(member.birthDate.slice(8, 10));
          const refYear = Number(referenceDate.slice(0, 4));
          const refMonth = Number(referenceDate.slice(5, 7));
          const refDay = Number(referenceDate.slice(8, 10));
          return `${String(refYear - birthYear - (refMonth * 100 + refDay < birthMonth * 100 + birthDay ? 1 : 0))}歳`;
        })()
      : "生年月日未登録";
    profile.append(
      node(document, "span", `プロフィール: ${age}`),
      node(
        document,
        "span",
        member.residencePrefecture
          ? `居住地: ${member.residencePrefecture}`
          : "居住地未登録",
      ),
    );
    inheritedLayer.append(profile);
    if (!member.birthDate) {
      const correction = node(
        document,
        "label",
        replacement
          ? "生年月日を登録"
          : "生年月日を登録（計算に必要・プロフィールに一度だけ保存）",
      );
      correction.className = "take-home-identity-correction";
      const correctionInput = node(document, "input");
      correctionInput.type = "date";
      correctionInput.addEventListener("change", () =>
        dispatch({
          type: "update-member-profile",
          memberId: member.id,
          birthDate: correctionInput.value || undefined,
          residencePrefecture: member.residencePrefecture,
        }),
      );
      correction.append(correctionInput);
      primaryLayer.append(mark("birth", correction));
    }
    const context = resolvePreviewContext(state, referenceDate);
    let shownResult = context.result;
    const plans =
      context.status !== "transient-preview" && context.plan
        ? [context.plan]
        : [];
    const otherPlans = state.takeHomePlans.filter(
      (plan) =>
        plan.memberId === member.id &&
        !plans.some((item) => item.id === plan.id),
    );
    const calculatedContextPlan =
      context.plan?.mode === "calculated" ? context.plan : null;

    const bonusInput =
      context.status === "transient-preview"
        ? context.bonusInput
        : context.status === "persisted" && calculatedContextPlan
          ? bonusInsuranceInputFromState(state, calculatedContextPlan, member)
          : null;
    const bonusBlock =
      !context.result?.estimatedPayrollBonus &&
      calculatedContextPlan &&
      bonusInput
        ? bonusInsuranceBlockReason(
            withDefaultBonusInsuranceTreatment(
              calculatedContextPlan,
              bonusInput,
            ),
            bonusInput,
          )
        : null;
    if (context.eligibility) {
      const eligibility = context.eligibility;
      const confirmation = (
        field: "oneEmployerFullYear" | "salaryIncomeOnly" | "coveredByModel",
        text: string,
      ) =>
        checkInput(document, text, eligibility[field], (value) => {
          calculation.eligibility = { ...eligibility, [field]: value };
          options.requestRender();
        });
      const employment = node(document, "div");
      if (
        calculatedContextPlan?.employment.oneEmployerFullYearConfirmed &&
        calculatedContextPlan.employment.salaryIncomeOnlyConfirmed
      )
        mark("eligibility-employment", employment);
      employment.className = "take-home-employment-checks";
      employment.append(
        confirmation("oneEmployerFullYear", "単一勤務先・通年在籍を確認"),
        confirmation("salaryIncomeOnly", "給与所得のみを確認"),
      );
      if (
        !replacement &&
        (!eligibility.oneEmployerFullYear || !eligibility.salaryIncomeOnly)
      ) {
        const assumptions = node(document, "small");
        assumptions.className = "take-home-field-note";
        assumptions.textContent =
          [
            !eligibility.oneEmployerFullYear ? "単一勤務先・通年在籍" : "",
            !eligibility.salaryIncomeOnly ? "給与所得のみ" : "",
          ]
            .filter(Boolean)
            .join("・") + "を仮定しています。";
        employment.append(assumptions);
      }
      const coverage = mark(
        "eligibility-insurance",
        confirmation(
          "coveredByModel",
          "対象年を通じて協会けんぽの健康保険・厚生年金・雇用保険の加入資格があり、この計算条件に当てはまることを確認",
        ),
      );
      if (!replacement && !eligibility.coveredByModel) {
        const note = node(
          document,
          "small",
          "加入条件を満たすと仮定しています。",
        );
        note.className = "take-home-field-note";
        mark("eligibility-insurance-note", note);
        primaryLayer.append(note);
      }
      if (!replacement) {
        if (controls.has("eligibility-employment"))
          primaryLayer.append(employment);
        primaryLayer.append(coverage);
      }
    }
    const positiveContextBonuses =
      bonusInput?.bonuses.filter((item) => item.grossYen > 0) ?? [];
    // TASK-191: only a saved plan can hold these confirmations.
    const singleBonus =
      context.status === "persisted" && calculatedContextPlan && bonusInput
        ? singleBonusState(calculatedContextPlan, bonusInput)
        : null;
    const confirmSingleBonus = (
      change: Pick<
        Extract<AppAction, { type: "confirm-single-payroll-bonus" }>,
        "paymentConfirmed" | "yearConfirmed" | "priorTotalYen"
      >,
    ) => {
      if (calculatedContextPlan && bonusInput)
        dispatch({
          type: "confirm-single-payroll-bonus",
          planId: calculatedContextPlan.id,
          scope: bonusInput.scope,
          ...change,
        });
    };
    let bonusInsuranceLabel: HTMLElement | null = null;
    if (
      calculatedContextPlan &&
      usesAutomaticInsurance(calculatedContextPlan) &&
      bonusInput !== null
    ) {
      const bonusLabel = node(
        document,
        "label",
        replacement
          ? "賞与の社会保険区分"
          : "賞与の社会保険区分（勤務先に確認）",
      );
      bonusInsuranceLabel = mark("bonus-treatment", bonusLabel);
      const bonusSelect = bonusTreatmentSelect(
        document,
        confirmedBonusInsuranceTreatment(calculatedContextPlan, bonusInput) ??
          calculatedContextPlan.bonusInsuranceConfirmation?.treatment ??
          "ordinary",
        replacement ? "選択してください" : "選択してください（未確認）",
        (treatment) => {
          const confirmation: BonusInsuranceConfirmation = {
            treatment,
            scope: bonusInput.scope,
          };
          if (context.status === "transient-preview") {
            calculation.transientBonusInsuranceConfirmation = confirmation;
            options.requestRender();
          } else {
            dispatch({
              type: "confirm-bonus-insurance",
              planId: calculatedContextPlan.id,
              confirmation,
            });
          }
        },
      );
      bonusLabel.append(bonusSelect);
      // Without a bonus row only an exception needs declaring: keep it folded.
      let bonusLayer: HTMLElement = primaryLayer;
      if (positiveContextBonuses.length === 0 && bonusBlock === null) {
        bonusLayer = node(document, "details");
        bonusLayer.className = "take-home-bonus-exception";
        bonusLayer.append(
          node(
            document,
            "summary",
            "賞与の扱いに例外があるとき（賞与の入力なし）",
          ),
        );
        primaryLayer.append(bonusLayer);
      }
      bonusLayer.append(
        bonusLabel,
        node(
          document,
          "p",
          "支給行数では判定しません。「通常の賞与のみ」は、実際の支給月・金額を確認でき、標準報酬月額への組入れもない場合に選んでください。通常の月例通勤手当や慶弔金などの対象外支給は賞与入力に混ぜないでください。",
        ),
      );
      if (positiveContextBonuses.length > 0) {
        const statedRows = node(document, "ul");
        for (const row of positiveContextBonuses) {
          const missingDetails = bonusInput.payrollLinked
            ? positiveContextBonuses.length === 1 &&
              !singleBonus?.paymentConfirmed &&
              row.paymentDetails !== "entered"
            : needsActualBonusPayment(row, positiveContextBonuses);
          statedRows.append(
            node(
              document,
              "li",
              `${missingDetails ? "実支給日未確認" : row.paymentDate} / ${yen(row.grossYen)}${row.socialInsuranceEligible ? "" : "（標準賞与額の自動計算に含めない）"}`,
            ),
          );
        }
        primaryLayer.append(mark("bonus-rows", statedRows));
      }
    }
    const residentBadge = residentTaxStatusLabel(
      calculatedContextPlan,
      year,
      context.provenance.residentTax,
      context.result,
      bonusBlock,
    );
    const provenance = node(document, "ul");
    provenance.className = "take-home-provenance";
    provenance.append(
      node(
        document,
        "li",
        context.provenance.salary === "payroll-statutory"
          ? "給与: 給与計算から取得"
          : context.provenance.salary === "persisted-direct"
            ? "給与: 既存の手取り計算入力"
            : "給与: 未解決",
      ),
      node(
        document,
        "li",
        context.provenance.employment === "assumed"
          ? "就業前提: 概算のため仮定"
          : context.provenance.employment === "confirmed"
            ? "就業前提: この計算で確認済み"
            : context.provenance.employment === "persisted"
              ? "就業前提: 保存済み"
              : "就業前提: 対象外",
      ),
      node(
        document,
        "li",
        calculatedContextPlan?.socialInsurance.mode === "manual"
          ? "社会保険: 保存済み手入力"
          : bonusBlock ||
              (context.status === "disabled" && context.plan === null) ||
              calculatedContextPlan?.socialInsurance.mode ===
                "unsupported-uncomputed"
            ? "社会保険: 未計算"
            : "社会保険: 自動概算",
      ),
      node(document, "li", residentBadge),
    );
    inheritedLayer.append(provenance);
    if (context.provenance.employerPrefecture === "member-residence-estimate") {
      const prefectureName = prefectures.find(
        ([code]) => code === member.residencePrefecture,
      )?.[1];
      const estimate = node(
        document,
        "p",
        `勤務先都道府県（健康保険用）: ${prefectureName ?? member.residencePrefecture ?? "未設定"}（居住地から仮設定・勤務先と異なる場合は詳細で変更／保存されません）`,
      );
      estimate.className = "take-home-prefecture-estimate";
      primaryLayer.append(estimate);
    } else if (
      context.provenance.employerPrefecture === "transient-explicit" &&
      calculatedContextPlan?.socialInsurance.employerPrefecture
    ) {
      const prefectureName = prefectures.find(
        ([code]) =>
          code === calculatedContextPlan.socialInsurance.employerPrefecture,
      )?.[1];
      primaryLayer.append(
        node(
          document,
          "p",
          `勤務先都道府県（健康保険用）: ${prefectureName ?? calculatedContextPlan.socialInsurance.employerPrefecture}（今回の入力・保存前）`,
        ),
      );
    } else if (
      context.provenance.employerPrefecture === "persisted" &&
      calculatedContextPlan?.socialInsurance.employerPrefecture
    ) {
      const prefectureName = prefectures.find(
        ([code]) =>
          code === calculatedContextPlan.socialInsurance.employerPrefecture,
      )?.[1];
      primaryLayer.append(
        node(
          document,
          "p",
          `勤務先都道府県（健康保険用）: ${prefectureName ?? calculatedContextPlan.socialInsurance.employerPrefecture}（保存済み）`,
        ),
      );
    }
    if (
      (context.status === "transient-preview" || calculatedContextPlan) &&
      context.provenance.employerPrefecture === "none"
    ) {
      const prefectureCorrection = node(
        document,
        "label",
        replacement ? "事業所都道府県" : "事業所都道府県（計算に必要）",
      );
      prefectureCorrection.className = "take-home-prefecture-correction";
      const prefectureSelect = node(document, "select");
      prefectureSelect.append(new Option("選択してください", ""));
      for (const [code, name] of prefectures)
        prefectureSelect.append(new Option(name, code));
      prefectureSelect.value =
        calculatedContextPlan?.socialInsurance.employerPrefecture ??
        calculation.transientEmployerPrefecture ??
        "";
      prefectureSelect.addEventListener("change", () => {
        const selected = prefectureSelect.value
          ? (prefectureSelect.value as PrefectureCode)
          : null;
        if (context.status === "transient-preview") {
          calculation.transientEmployerPrefecture = selected;
          options.requestRender();
          return;
        }
        if (calculatedContextPlan)
          update(calculatedContextPlan, (draft) => {
            draft.socialInsurance.employerPrefecture = selected;
          });
      });
      prefectureCorrection.append(prefectureSelect);
      primaryLayer.append(mark("prefecture-correction", prefectureCorrection));
    }
    if (context.status === "transient-preview") {
      const sourceSummary = node(document, "p");
      sourceSummary.className = "take-home-source-summary";
      const payroll = state.payrollPlans.find(
        (candidate) => candidate.id === context.payrollPlanId,
      );
      mark("source-summary", sourceSummary);
      const compactSource =
        replacement && compactPayrollSource(context.currentYear, "正式給与");
      const slot = bindPayrollSync(
        context.payrollPlanId,
        inheritedLayer,
        sourceSummary,
        compactSource ?? {
          synced: `給与計算 ${String(context.currentYear)}年（正式給与）を一時的なプレビュー入力元として表示中。ガソリン差引後の実質月収は税・社会保険計算に使用しません。`,
          stale: `給与計算 ${String(context.currentYear)}年（確定前に表示した給与・再読込待ち）を一時的なプレビュー入力元として表示中。`,
          pending: `給与計算 ${String(context.currentYear)}年（反映待ちの給与・暫定）を一時的なプレビュー入力元として表示中。ガソリン差引後の実質月収は税・社会保険計算に使用しません。`,
        },
      );
      mark("payroll-status", slot);
      output.append(sourceSummary);
      if (payroll) {
        const payrollSummary = payrollSourceSummary(
          document,
          payroll,
          Boolean(replacement),
        );
        inheritedLayer.append(mark("payroll-summary", payrollSummary));
        const editPayroll = node(document, "a", "給与計算で変更");
        editPayroll.href = "#/payroll";
        editPayroll.className = "take-home-link-action";
        inheritedLayer.append(mark("payroll-edit", editPayroll));
      }
      const needsPriorBonusConfirmation = context.priorHealthBonusUnconfirmed;
      if (context.priorHealthBonusRequired) {
        const prior = calculation.transientPriorHealthBonusYen;
        const setPrior = (yen: number | null) => {
          calculation.transientPriorHealthBonusYen = yen;
          options.requestRender();
        };
        const priorSection = priorBonusConfirmation(
          document,
          prior === 0 ? null : (prior ?? null),
          prior === 0,
          setPrior,
          (checked) => setPrior(checked ? 0 : null),
        );
        mark("prior-bonus", priorSection);
        if (needsPriorBonusConfirmation && !replacement) {
          const warn = node(
            document,
            "p",
            "1〜3月の社保対象賞与があるため、前年4〜12月の累計額を入力するか「累計なし（0円）を確認済み」を選んでから自動社保を確定保存してください。",
          );
          warn.setAttribute("role", "alert");
          warn.className = "form-error";
          priorSection.append(warn);
        }
        // The total is part of what the bonus confirmation covers: ask it first.
        primaryLayer.insertBefore(priorSection, bonusInsuranceLabel);
      }
      mark("resident-status", node(document, "p", residentBadge));
      output.append(resultTable(document, context.result, residentBadge));
      if (
        context.result.status === "complete" ||
        bonusBlock ||
        needsPriorBonusConfirmation
      ) {
        const saveForManualInsurance = bonusBlock !== null;
        const persist = node(
          document,
          "button",
          saveForManualInsurance
            ? "給与連携を保存して社会保険料を手入力"
            : "この給与連携を保存",
        );
        persist.type = "button";
        persist.className = "take-home-primary-action";
        if (!saveForManualInsurance && needsPriorBonusConfirmation) {
          persist.disabled = true;
        }
        persist.addEventListener("click", () => {
          if (!saveForManualInsurance && needsPriorBonusConfirmation) return;
          const confirmed =
            options.browserWindow.confirm("給与連携と計算設定を保存しますか？");
          if (!confirmed) return;
          const plan = structuredClone(context.plan);
          plan.id = options.createId();
          if (saveForManualInsurance) {
            plan.socialInsurance.mode = "manual";
            plan.socialInsurance.standardRemunerationMode = "manual-total";
          }
          dispatch(
            createTakeHomePreviewPersistenceAction({ ...context, plan }),
          );
        });
        const persistence = node(document, "div");
        persistence.className = "take-home-persist";
        persistence.append(persist);
        mark("persist", persistence);
        primaryLayer.append(persistence);
      }
    } else if (context.status !== "persisted" && plans.length === 0) {
      const message = node(document, "p", context.message);
      message.setAttribute("role", "alert");
      output.append(message);
      if (
        context.status === "blocked" &&
        context.message.includes("給与計算タブで作成")
      ) {
        const createPayroll = node(document, "a", "給与計算で作成");
        createPayroll.href = "#/payroll";
        createPayroll.className = "take-home-link-action";
        inheritedLayer.append(createPayroll);
      }
    }
    card.append(inheritedLayer, primaryLayer);
    for (const plan of plans) {
      if (plan.mode === "legacy-manual") {
        const legacy = node(
          document,
          "p",
          `移行済み手入力値: ${yen(plan.manualAverageMonthlyTakeHomeYen)}`,
        );
        output.append(
          legacy,
          resultTable(
            document,
            calculateTakeHomeFromState(
              state,
              plan,
              member,
              options.getReferenceDate(),
            ),
          ),
        );
        const legacyDetails = node(document, "details");
        legacyDetails.className = "take-home-details";
        legacyDetails.append(
          node(document, "summary", "既存データ / 上級者"),
          node(
            document,
            "p",
            "移行済み手入力値を保持しています。閲覧だけで給与計算へ置換しません。",
          ),
        );
        const disableLegacy = node(
          document,
          "button",
          plan.active ? "手入力値を無効化" : "手入力値を有効化",
        );
        disableLegacy.type = "button";
        disableLegacy.addEventListener("click", () =>
          dispatch({
            type: "set-take-home-plan-active",
            planId: plan.id,
            active: !plan.active,
          }),
        );
        legacyDetails.append(disableLegacy);
        card.append(mark("legacy-data", legacyDetails));
        continue;
      }
      if (needsSocialInsuranceRepair(plan)) {
        output.append(
          resultTable(
            document,
            calculateTakeHomeFromState(state, plan, member, referenceDate),
          ),
        );
        continue;
      }
      if ("message" in context) {
        const message = node(document, "p", context.message);
        message.setAttribute("role", "alert");
        output.append(message);
      }
      const advanced = node(document, "details");
      advanced.className = "take-home-details";
      advanced.dataset.takeHomeLayer = "details";
      advanced.dataset.takeHomeAdvancedPlanId = plan.id;
      advanced.open = openAdvancedPlanIds?.has(plan.id) ?? false;
      advanced.append(
        node(document, "summary", "詳細計算設定（保存済みの値・例外設定）"),
      );
      const planActions = node(document, "div");
      planActions.className = "button-row";
      const togglePlan = node(
        document,
        "button",
        plan.active ? "計算プランを無効化" : "計算プランを有効化",
      );
      togglePlan.type = "button";
      togglePlan.addEventListener("click", () =>
        dispatch({
          type: "set-take-home-plan-active",
          planId: plan.id,
          active: !plan.active,
        }),
      );
      const deletePlan = node(document, "button", "計算プランを削除");
      deletePlan.type = "button";
      deletePlan.addEventListener("click", () =>
        dispatch({ type: "delete-take-home-plan", planId: plan.id }),
      );
      planActions.append(mark("toggle-plan", togglePlan), deletePlan);
      mark("plan-actions", planActions);
      advanced.append(planActions);
      const payrollBinding = node(document, "label", "給与情報の入力元");
      const payrollBindingSelect = node(document, "select");
      payrollBindingSelect.append(new Option("手取り画面で直接入力", ""));
      for (const payroll of state.payrollPlans.filter(
        (candidate) =>
          candidate.active &&
          candidate.memberId === plan.memberId &&
          candidate.targetYear === plan.targetYear &&
          isTakeHomeSupportedYear(plan.targetYear),
      ))
        payrollBindingSelect.append(
          new Option(`給与計算 ${String(payroll.targetYear)}年`, payroll.id),
        );
      const activePayrollBinding = state.takeHomeCompensationBindings.find(
        (binding) => binding.active && binding.takeHomePlanId === plan.id,
      );
      payrollBindingSelect.value = activePayrollBinding?.payrollPlanId ?? "";
      payrollBindingSelect.addEventListener("change", () =>
        dispatch({
          type: "set-take-home-compensation-binding",
          takeHomePlanId: plan.id,
          payrollPlanId: payrollBindingSelect.value || null,
        }),
      );
      payrollBinding.append(payrollBindingSelect);
      advanced.append(mark("payroll-binding", payrollBinding));
      const form = node(document, "div");
      form.className = "form-grid take-home-form";
      form.dataset.area = "input";
      function quantity<T extends number | null>(
        key: NumericKey,
        labelText: string,
        value: T,
        commit: ((value: T, immediate?: boolean) => Promise<boolean>) | null,
        rowId = "",
        inherited = false,
        emptyAsNull = false,
        emptyError: string | null = null,
        direct = false,
      ): HTMLElement {
        const definition = numericFields[key];
        const field = node(document, "div");
        field.className = "take-home-quantity";
        const label = node(document, "label", labelText);
        const input = node(document, "input");
        const instance = JSON.stringify([plan.id, plan.targetYear, rowId]);
        input.id = key + "-" + encodeURIComponent(instance);
        label.htmlFor = input.id;
        input.type = "number";
        input.value = value === null ? "" : String(value);
        const stepper = numericControl({
          document,
          input,
          key,
          instance,
          hideStepEditor: true,
          hideSteppers: direct,
          label: labelText,
          inherited: definition.storedNull === "inherit" && inherited,
          isLocked: () => pendingWrites > 0,
          ...(commit
            ? { onStep: (next: number) => commit(next as T, true) }
            : {}),
          announce: options.announceNumeric,
        });
        const error = node(document, "span");
        error.className = "form-error";
        error.setAttribute("role", "alert");
        input.addEventListener("change", () => {
          if (!commit || stepper.isComposing()) return;
          const next = exactStorageInteger(input.value, definition.scale);
          if (
            input.validity.badInput ||
            (input.value !== "" && next === null)
          ) {
            error.textContent = `${labelText}は保存できる範囲の整数で入力してください。`;
            field.append(error);
            return;
          }
          if (input.value === "" && emptyError !== null) {
            error.textContent = emptyError;
            field.append(error);
            return;
          }
          error.remove();
          void commit(
            (next ??
              (emptyAsNull || definition.empty === "null" ? null : 0)) as T,
          );
        });
        field.append(label, stepper.group);
        return field;
      }
      const planBirth = node(document, "label", "計算プランの生年月日");
      const planBirthInput = node(document, "input");
      planBirthInput.type = "date";
      planBirthInput.value =
        (plan.targetYear === context.currentYear
          ? usablePlanBirthDate(plan.birthDate, referenceDate)
          : plan.birthDate) ?? "";
      if (!planBirthInput.value) {
        const hint = node(
          document,
          "small",
          `対象年の30歳相当（${String(plan.targetYear - 30)}/01/15）は参考表示です。`,
        );
        hint.id = "take-home-plan-birth-reference";
        planBirthInput.setAttribute("aria-describedby", hint.id);
        planBirth.append(planBirthInput, hint);
      } else planBirth.append(planBirthInput);
      planBirthInput.addEventListener("change", () =>
        update(plan, (draft) => {
          draft.birthDate = planBirthInput.value || null;
        }),
      );
      const planResidence = node(document, "label", "計算プランの居住都道府県");
      const planResidenceSelect = node(document, "select");
      planResidenceSelect.append(new Option("選択してください", ""));
      for (const [code, name] of prefectures)
        planResidenceSelect.append(new Option(name, code));
      planResidenceSelect.value = plan.residencePrefecture ?? "";
      planResidenceSelect.addEventListener("change", () =>
        update(plan, (draft) => {
          draft.residencePrefecture = planResidenceSelect.value
            ? (planResidenceSelect.value as typeof draft.residencePrefecture)
            : null;
        }),
      );
      planResidence.append(planResidenceSelect);
      form.append(
        mark("plan-birth", planBirth),
        mark("plan-residence", planResidence),
      );
      const targetYear = node(
        document,
        "p",
        `対象年: ${String(plan.targetYear)}年`,
      );
      targetYear.className = "take-home-readonly-context";
      form.append(mark("plan-year", targetYear));
      const annualMode = checkInput(
        document,
        "年収入力を使用",
        plan.inputMode === "annual",
        (checked) =>
          update(plan, (draft) => {
            draft.inputMode = checked ? "annual" : "monthly";
          }),
      );
      // A direct-input plan edits its salary in the normal layer. A linked plan
      // does not use these saved values, so they stay under the details.
      const salaryForm = activePayrollBinding ? form : node(document, "div");
      if (!activePayrollBinding) {
        salaryForm.className = "form-grid take-home-form take-home-direct-form";
        salaryForm.dataset.area = "input";
      }
      salaryForm.append(mark("annual-mode", annualMode));
      const markSalary = (key: string, field: HTMLElement) =>
        mark(activePayrollBinding ? `saved-${key}` : key, field);
      if (plan.inputMode === "annual") {
        salaryForm.append(
          markSalary(
            "salary",
            quantity(
              "take-home-annual-salary",
              "年間課税給与（賞与を含む）",
              plan.compensation.annualTaxableSalaryYen,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.compensation.annualTaxableSalaryYen = value;
                  },
                  immediate,
                ),
            ),
          ),
        );
        salaryForm.append(
          markSalary(
            "commute",
            quantity(
              "take-home-annual-commute",
              "年間非課税通勤手当",
              plan.compensation.annualNonTaxableCommutingYen,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.compensation.annualNonTaxableCommutingYen = value;
                  },
                  immediate,
                ),
            ),
          ),
        );
      } else {
        salaryForm.append(
          markSalary(
            "salary",
            quantity(
              "take-home-monthly-salary",
              "月額課税給与",
              plan.compensation.monthlyTaxableSalaryYen,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.compensation.monthlyTaxableSalaryYen = value;
                  },
                  immediate,
                ),
            ),
          ),
        );
        salaryForm.append(
          markSalary(
            "commute",
            quantity(
              "take-home-monthly-commute",
              "月額非課税通勤手当",
              plan.compensation.monthlyNonTaxableCommutingYen,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.compensation.monthlyNonTaxableCommutingYen = value;
                  },
                  immediate,
                ),
            ),
          ),
        );
      }
      if (
        !context.eligibility ||
        !plan.employment.oneEmployerFullYearConfirmed ||
        !plan.employment.salaryIncomeOnlyConfirmed
      )
        form.append(
          mark(
            "employment-one-employer",
            checkInput(
              document,
              "単一勤務先・通年在籍を確認",
              plan.employment.oneEmployerFullYearConfirmed,
              (value) =>
                update(plan, (draft) => {
                  draft.employment.oneEmployerFullYearConfirmed = value;
                }),
            ),
          ),
          mark(
            "employment-salary-only",
            checkInput(
              document,
              "給与所得のみを確認",
              plan.employment.salaryIncomeOnlyConfirmed,
              (value) =>
                update(plan, (draft) => {
                  draft.employment.salaryIncomeOnlyConfirmed = value;
                }),
            ),
          ),
        );
      const employmentCategory = node(document, "label", "雇用保険事業区分");
      const employmentCategorySelect = node(document, "select");
      employmentCategorySelect.append(
        new Option("一般", "general"),
        new Option("農林水産・清酒製造", "agriculture-forestry-fishery-sake"),
        new Option("建設", "construction"),
      );
      employmentCategorySelect.value =
        plan.employment.employmentInsuranceCategory;
      employmentCategorySelect.addEventListener("change", () =>
        update(plan, (draft) => {
          draft.employment.employmentInsuranceCategory =
            employmentCategorySelect.value as typeof draft.employment.employmentInsuranceCategory;
        }),
      );
      employmentCategory.append(employmentCategorySelect);
      form.append(mark("employment-category", employmentCategory));
      const hasSavedMonthlyEmploymentWages =
        !activePayrollBinding &&
        plan.compensation.monthlyEmploymentInsuranceWagesYen !== null;
      if (
        plan.inputMode === "annual" ||
        plan.compensation.annualOtherTaxableSalaryYen > 0 ||
        hasSavedMonthlyEmploymentWages
      ) {
        if (
          hasSavedMonthlyEmploymentWages &&
          plan.inputMode === "monthly" &&
          plan.compensation.annualOtherTaxableSalaryYen === 0
        ) {
          form.append(
            mark(
              "wage-note",
              node(
                document,
                "p",
                "保存済みの月別雇用保険対象賃金（12か月）が計算に優先適用されています。",
              ),
            ),
          );
        }
        for (let month = 1; month <= 12; month += 1) {
          form.append(
            mark(
              `wage-${String(month)}`,
              quantity(
                "take-home-employment-wage",
                `${String(month)}月の雇用保険対象賃金（賞与除く）`,
                plan.compensation.monthlyEmploymentInsuranceWagesYen?.[
                  month - 1
                ] ?? null,
                (value, immediate) =>
                  updateQuantity(
                    plan,
                    (draft) => {
                      const wages =
                        draft.compensation.monthlyEmploymentInsuranceWagesYen ??
                        Array.from({ length: 12 }, () => null as number | null);
                      wages[month - 1] = value;
                      draft.compensation.monthlyEmploymentInsuranceWagesYen =
                        wages;
                    },
                    immediate,
                  ),
                String(month),
              ),
            ),
          );
        }
      }
      const insuranceMode = node(document, "label", "社会保険計算方法");
      const insuranceModeSelect = node(document, "select");
      insuranceModeSelect.setAttribute("aria-label", "社会保険計算方法");
      insuranceModeSelect.append(
        new Option("協会けんぽ自動計算", "kyokai-auto"),
        new Option("年額を手入力", "manual"),
        new Option("未計算", "unsupported-uncomputed"),
      );
      insuranceModeSelect.value = plan.socialInsurance.mode;
      const hasJanToMarBonus =
        !(
          bonusInput &&
          estimateSinglePayrollBonus(plan, bonusInput, plan.targetYear)
        ) &&
        (activePayrollBinding
          ? (state.payrollPlans.find(
              (item) => item.id === activePayrollBinding.payrollPlanId,
            )?.bonuses ?? [])
          : plan.compensation.bonuses
        ).some(
          (bonus) =>
            bonus.socialInsuranceEligible &&
            bonus.grossYen > 0 &&
            Number(bonus.paymentDate.slice(5, 7)) <= 3,
        );
      insuranceModeSelect.addEventListener("change", () => {
        // The saved total may never have been confirmed (saved for manual
        // insurance), so automatic calculation starts only after confirming it.
        if (
          insuranceModeSelect.value === "kyokai-auto" &&
          hasJanToMarBonus &&
          !options.browserWindow.confirm(
            `1〜3月に社保対象の賞与があります。前年4〜12月の健康保険標準賞与累計は ${yen(plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen)} として自動計算します。この累計額で正しいことを確認済みですか？異なる場合は取り消して、先に累計額を修正してください。`,
          )
        ) {
          insuranceModeSelect.value = plan.socialInsurance.mode;
          return;
        }
        update(plan, (draft) => {
          draft.socialInsurance.mode =
            insuranceModeSelect.value as typeof draft.socialInsurance.mode;
          draft.socialInsurance.standardRemunerationMode =
            insuranceModeSelect.value === "manual"
              ? "manual-total"
              : insuranceModeSelect.value === "kyokai-auto"
                ? "estimate-from-remuneration"
                : "unsupported-uncomputed";
          if (
            draft.socialInsurance.mode === "kyokai-auto" &&
            hasJanToMarBonus
          ) {
            const input = bonusInsuranceInputFromState(state, draft, member);
            if (input?.payrollLinked)
              calculation.confirmedPriorHealthBonus = {
                key: JSON.stringify([draft.id, input.scope]),
                yen: draft.socialInsurance
                  .healthBonusPriorFiscalYearCumulativeYen,
              };
          }
        });
      });
      insuranceMode.append(insuranceModeSelect);
      form.append(mark("insurance-mode", insuranceMode));
      if (plan.socialInsurance.mode === "kyokai-auto") {
        const standardMode = node(document, "label", "標準報酬の入力方法");
        const standardModeSelect = node(document, "select");
        standardModeSelect.append(
          new Option("報酬月額から概算", "estimate-from-remuneration"),
          new Option("標準報酬月額を直接入力", "exact-standard-remuneration"),
        );
        standardModeSelect.value =
          plan.socialInsurance.standardRemunerationMode;
        standardModeSelect.addEventListener("change", () =>
          update(plan, (draft) => {
            draft.socialInsurance.standardRemunerationMode =
              standardModeSelect.value as typeof draft.socialInsurance.standardRemunerationMode;
          }),
        );
        standardMode.append(standardModeSelect);
        form.append(mark("standard-mode", standardMode));
      }
      if (hasJanToMarBonus && (!singleBonus || !usesAutomaticInsurance(plan))) {
        const priorBonusNote = node(
          document,
          "p",
          "1〜3月の賞与があるため、前年4〜12月の累計なし（0円）か実際の累計額かを確認してください。",
        );
        priorBonusNote.className = "take-home-field-note";
        form.append(
          mark(
            "prior-health",
            quantity(
              "take-home-prior-health-bonus",
              "前年4〜12月の健康保険標準賞与累計",
              plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.socialInsurance.healthBonusPriorFiscalYearCumulativeYen =
                      value;
                  },
                  immediate,
                ),
              "",
              false,
              false,
              "未確認のままでは保存できません。累計がない場合は0を入力してください。",
            ),
          ),
          mark("prior-health-note", priorBonusNote),
        );
      }
      const prefecture = node(document, "label", "事業所都道府県");
      const select = node(document, "select");
      select.append(new Option("選択してください", ""));
      for (const [code, name] of prefectures)
        select.append(new Option(name, code));
      select.value = plan.socialInsurance.employerPrefecture ?? "";
      select.addEventListener("change", () =>
        update(plan, (draft) => {
          draft.socialInsurance.employerPrefecture = select.value
            ? (select.value as typeof draft.socialInsurance.employerPrefecture)
            : null;
        }),
      );
      prefecture.append(select);
      form.append(mark("prefecture", prefecture));
      const isExactStandard =
        plan.socialInsurance.standardRemunerationMode ===
        "exact-standard-remuneration";
      const remunerationValue = isExactStandard
        ? plan.socialInsurance.standardMonthlyRemunerationYen
        : plan.socialInsurance.monthlyRemunerationYen;
      form.append(
        mark(
          "remuneration",
          quantity<number | null>(
            isExactStandard
              ? "take-home-standard-remuneration"
              : "take-home-monthly-remuneration",
            isExactStandard ? "標準報酬月額" : "月額報酬（標準報酬推定用）",
            remunerationValue,
            (value, immediate) =>
              updateQuantity(
                plan,
                (draft) => {
                  if (
                    draft.socialInsurance.standardRemunerationMode ===
                    "exact-standard-remuneration"
                  )
                    draft.socialInsurance.standardMonthlyRemunerationYen =
                      value;
                  else draft.socialInsurance.monthlyRemunerationYen = value;
                },
                immediate,
              ),
            "",
            remunerationValue === null,
            true,
          ),
        ),
      );
      if (
        remunerationValue !== null &&
        plan.socialInsurance.mode === "kyokai-auto"
      ) {
        const canFallbackToMonthlySalary =
          Boolean(activePayrollBinding) || plan.inputMode === "monthly";
        const remunerationOriginNote = node(
          document,
          "p",
          isExactStandard
            ? `保存済みの標準報酬月額（${yen(remunerationValue)}）を使用しています。`
            : canFallbackToMonthlySalary
              ? `保存済みの月額報酬（${yen(remunerationValue)}）を使用しています（空欄にすると月額給与から概算）。`
              : `保存済みの月額報酬（${yen(remunerationValue)}）を使用しています（年額入力では空欄にできません）。`,
        );
        remunerationOriginNote.className = "take-home-field-note";
        form.append(mark("remuneration-note", remunerationOriginNote));
      }
      if (plan.socialInsurance.mode === "manual") {
        for (const [label, field] of [
          ["健康保険年額", "annualHealthInsuranceYen"],
          ["介護保険年額", "annualCareInsuranceYen"],
          ["子ども・子育て支援金年額", "annualAdditionalInsuranceYen"],
          ["厚生年金年額", "annualPensionYen"],
          ["雇用保険年額", "annualEmploymentInsuranceYen"],
        ] as const) {
          form.append(
            mark(
              `manual-${field}`,
              quantity<number | null>(
                ("take-home-" + field) as NumericKey,
                label,
                plan.socialInsurance.manual[field],
                (value, immediate) =>
                  updateQuantity(
                    plan,
                    (draft) => {
                      draft.socialInsurance.manual[field] = value;
                    },
                    immediate,
                  ),
                "",
                plan.socialInsurance.manual[field] === null,
                true,
                null,
                true,
              ),
            ),
          );
        }
      }
      form.append(
        mark(
          "other-statutory",
          quantity(
            "take-home-other-statutory",
            "その他法定控除年額",
            plan.socialInsurance.manual.annualOtherStatutoryDeductionYen,
            (value, immediate) =>
              updateQuantity(
                plan,
                (draft) => {
                  draft.socialInsurance.manual.annualOtherStatutoryDeductionYen =
                    value;
                },
                immediate,
              ),
            "",
            false,
            false,
            null,
            true,
          ),
        ),
      );
      if (
        plan.socialInsurance.mode === "kyokai-auto" &&
        plan.socialInsurance.manual.annualOtherStatutoryDeductionYen > 0
      ) {
        const otherStatNote = node(
          document,
          "p",
          `その他法定控除年額（${yen(plan.socialInsurance.manual.annualOtherStatutoryDeductionYen)}）は自動計算方式でも控除に含まれます。`,
        );
        otherStatNote.className = "take-home-field-note";
        form.append(mark("other-statutory-note", otherStatNote));
      }
      const residentMode = node(document, "div");
      residentMode.className = "take-home-resident-mode";
      residentMode.setAttribute("role", "group");
      residentMode.setAttribute("aria-label", "住民税の入力方法");
      for (const [mode, text] of [
        ["unsupported-uncomputed", "自動概算"],
        ["manual-annual", "通知書で上書き"],
      ] as const) {
        const label = node(document, "label");
        const radio = node(document, "input");
        radio.type = "radio";
        radio.name = "take-home-resident-" + plan.id;
        radio.checked = plan.residentTax.mode === mode;
        radio.addEventListener("change", () => {
          if (radio.checked)
            update(plan, (draft) => {
              draft.residentTax.mode = mode;
            });
        });
        label.append(radio, document.createTextNode(text));
        residentMode.append(label);
      }
      form.append(mark("resident-mode", residentMode));
      if (plan.residentTax.mode === "manual-annual") {
        form.append(
          mark(
            "resident-year",
            quantity(
              "take-home-assessment-year",
              "住民税の年度",
              plan.residentTax.assessmentYear,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.residentTax.assessmentYear = value;
                  },
                  immediate,
                ),
            ),
          ),
        );
        form.append(
          mark(
            "resident-tax",
            quantity<number | null>(
              "take-home-resident-tax",
              "住民税年額",
              plan.residentTax.annualResidentTaxYen ??
                (plan.residentTax.zeroYenConfirmed ? 0 : null),
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.residentTax.annualResidentTaxYen = value;
                    draft.residentTax.zeroYenConfirmed = false;
                  },
                  immediate,
                ),
              "",
              plan.residentTax.annualResidentTaxYen === null &&
                !plan.residentTax.zeroYenConfirmed,
              true,
            ),
          ),
        );
      }
      const idecoMode = node(document, "label", "iDeCo控除の入力方法");
      const idecoModeSelect = node(document, "select");
      idecoModeSelect.append(
        new Option("手入力", "manual"),
        new Option("iDeCo計画から連携", "linked"),
      );
      idecoModeSelect.value = plan.deductions.idecoContributionMode;
      idecoModeSelect.dataset.testid = "take-home-ideco-mode";
      idecoModeSelect.addEventListener("change", () =>
        update(plan, (draft) => {
          draft.deductions.idecoContributionMode =
            idecoModeSelect.value as typeof draft.deductions.idecoContributionMode;
          draft.deductions.linkedIdecoPlanId =
            idecoModeSelect.value === "linked"
              ? (state.idecoPlans.find(
                  (candidate) =>
                    candidate.memberId === plan.memberId && candidate.active,
                )?.id ?? null)
              : null;
        }),
      );
      idecoMode.append(idecoModeSelect);
      form.append(mark("ideco-mode", idecoMode));
      if (plan.deductions.idecoContributionMode === "manual") {
        form.append(
          mark(
            "ideco",
            quantity(
              "take-home-ideco",
              "年間iDeCo掛金（手入力）",
              plan.deductions.annualIdecoContributionYen,
              (value, immediate) =>
                updateQuantity(
                  plan,
                  (draft) => {
                    draft.deductions.annualIdecoContributionYen = value;
                  },
                  immediate,
                ),
            ),
          ),
        );
      } else {
        const linkedPlan = node(document, "label", "連携するiDeCo計画");
        const linkedPlanSelect = node(document, "select");
        linkedPlanSelect.dataset.testid = "take-home-linked-ideco-plan";
        linkedPlanSelect.append(new Option("選択してください", ""));
        for (const candidate of state.idecoPlans.filter(
          (item) => item.memberId === plan.memberId && item.active,
        ))
          linkedPlanSelect.append(new Option(candidate.id, candidate.id));
        linkedPlanSelect.value = plan.deductions.linkedIdecoPlanId ?? "";
        linkedPlanSelect.addEventListener("change", () =>
          update(plan, (draft) => {
            draft.deductions.linkedIdecoPlanId = linkedPlanSelect.value || null;
          }),
        );
        linkedPlan.append(linkedPlanSelect);
        form.append(mark("linked-ideco", linkedPlan));
      }
      form.append(
        mark(
          "other-income",
          quantity(
            "take-home-other-income",
            "その他所得控除年額",
            plan.deductions.annualOtherIncomeDeductionsYen,
            (value, immediate) =>
              updateQuantity(
                plan,
                (draft) => {
                  draft.deductions.annualOtherIncomeDeductionsYen = value;
                },
                immediate,
              ),
          ),
        ),
      );
      advanced.append(form);
      const bonuses = node(document, "section");
      bonuses.append(node(document, "h4", "賞与"));
      if (activePayrollBinding) {
        bonuses.append(
          node(
            document,
            "p",
            "給与連携中は、下の直接入力の賞与は概算に使いません。",
          ),
        );
      }
      for (const bonus of plan.compensation.bonuses) {
        const row = node(document, "div");
        row.className = "inline-form";
        const reenter =
          !activePayrollBinding &&
          plan.socialInsurance.mode === "kyokai-auto" &&
          needsActualBonusPayment(bonus, plan.compensation.bonuses);
        const dateLabel = node(
          document,
          "label",
          reenter ? "実際の賞与支給日" : "賞与支給日",
        );
        const dateInput = node(document, "input");
        dateInput.type = "date";
        dateInput.value = reenter ? "" : bonus.paymentDate;
        dateLabel.append(dateInput);
        const amount = quantity<number | null>(
          "take-home-bonus",
          reenter ? "実際の賞与額" : "賞与額",
          reenter ? null : bonus.grossYen,
          reenter
            ? null
            : (value, immediate) =>
                dispatchQuantity(
                  {
                    type: "update-bonus",
                    planId: plan.id,
                    bonusId: bonus.id,
                    bonus: { ...bonus, grossYen: value ?? 0 },
                  },
                  immediate,
                ),
          bonus.id,
        );
        if (reenter) {
          const details = node(document, "form");
          details.className = "inline-form take-home-bonus-payment-details";
          const year = String(plan.targetYear);
          dateInput.required = true;
          dateInput.min = `${year}-01-01`;
          dateInput.max = `${year}-12-31`;
          const actualAmount = amount.querySelector("input");
          if (!actualAmount) throw new Error("bonus amount input is missing");
          actualAmount.required = true;
          actualAmount.min = "1";
          actualAmount.max = String(Number.MAX_SAFE_INTEGER);
          const amountError = node(document, "span");
          amountError.className = "form-error";
          amountError.setAttribute("role", "alert");
          actualAmount.addEventListener("input", () => amountError.remove());
          const save = node(document, "button", "実支給明細を保存");
          save.type = "submit";
          details.addEventListener("submit", (event) => {
            event.preventDefault();
            if (!details.reportValidity()) return;
            const grossYen = exactStorageInteger(actualAmount.value, 1);
            if (grossYen === null || grossYen < 1) {
              amountError.textContent =
                "実際の賞与額は1円以上の整数で入力してください。";
              amount.append(amountError);
              actualAmount.focus();
              return;
            }
            dispatch({
              type: "update-bonus",
              planId: plan.id,
              bonusId: bonus.id,
              bonus: {
                ...bonus,
                paymentDate: dateInput.value,
                grossYen,
                paymentDetails: "entered",
              },
            });
          });
          details.append(
            node(
              document,
              "p",
              `保存済みの賞与額 ${yen(bonus.grossYen)}。実際の支給日と金額を入力してください。`,
            ),
            dateLabel,
            amount,
            save,
          );
          // The first row that still blocks the calculation.
          if (bonus.grossYen > 0 && !controls.has("bonus-details"))
            mark("bonus-details", details);
          row.append(details);
        } else {
          dateInput.addEventListener("change", () =>
            dispatch({
              type: "update-bonus",
              planId: plan.id,
              bonusId: bonus.id,
              bonus: { ...bonus, paymentDate: dateInput.value },
            }),
          );
          row.append(dateLabel, amount);
        }
        row.append(
          checkInput(
            document,
            "標準賞与額の自動計算に含める",
            bonus.socialInsuranceEligible,
            (value) =>
              dispatch({
                type: "update-bonus",
                planId: plan.id,
                bonusId: bonus.id,
                bonus: { ...bonus, socialInsuranceEligible: value },
              }),
          ),
        );
        const remove = node(document, "button", "削除");
        remove.type = "button";
        remove.addEventListener("click", () =>
          dispatch({
            type: "delete-bonus",
            planId: plan.id,
            bonusId: bonus.id,
          }),
        );
        row.append(remove);
        bonuses.append(row);
      }
      const bonusPresetForPlan = getTakeHomeYearPreset(plan.targetYear)
        ?.defaults.bonusDraft;
      const addBonus = node(document, "button", "賞与を追加");
      addBonus.type = "button";
      if (!bonusPresetForPlan) {
        addBonus.disabled = true;
        addBonus.title = `${String(plan.targetYear)}年の適用年度プリセットが未登録のため追加できません`;
      }
      addBonus.addEventListener("click", () => {
        if (!bonusPresetForPlan) return;
        dispatch({
          type: "add-bonus",
          planId: plan.id,
          bonus: {
            id: options.createId(),
            paymentDate: bonusPresetForPlan.defaultPaymentDate,
            grossYen: bonusPresetForPlan.grossYen,
            paymentDetails: bonusPresetForPlan.paymentDetails,
            socialInsuranceEligible: bonusPresetForPlan.socialInsuranceEligible,
            employmentInsuranceEligible:
              bonusPresetForPlan.employmentInsuranceEligible,
          },
        });
      });
      bonuses.append(addBonus);
      advanced.append(mark("bonuses", bonuses));
      const linkedBonus = positiveContextBonuses[0];
      if (
        replacement &&
        singleBonus &&
        linkedBonus &&
        plan.id === calculatedContextPlan?.id
      ) {
        const confirm = node(document, "fieldset");
        confirm.className = "take-home-single-bonus";
        confirm.append(
          node(document, "legend", "給与連携の賞与1件の確認"),
          node(
            document,
            "p",
            `給与計算の賞与：支給日 ${linkedBonus.paymentDate} / ${yen(linkedBonus.grossYen)}`,
          ),
          checkInput(
            document,
            "この明細の実際の支給日と金額を確認した",
            singleBonus.paymentConfirmed,
            (paymentConfirmed) => confirmSingleBonus({ paymentConfirmed }),
          ),
          checkInput(
            document,
            `${String(plan.targetYear)}年の社保対象の賞与は、この実支給1件だけで揃っていると確認した`,
            singleBonus.yearConfirmed,
            (yearConfirmed) => confirmSingleBonus({ yearConfirmed }),
          ),
        );
        advanced.append(mark("bonus-actual", confirm));
      }
      const result =
        context.plan?.id === plan.id && context.result
          ? context.result
          : calculateTakeHomeFromState(state, plan, member, referenceDate);
      shownResult = result;
      const planResidentBadge = residentTaxStatusLabel(
        plan,
        year,
        context.provenance.residentTax,
        result,
        bonusBlock,
      );
      const sourceSummary = node(document, "p");
      sourceSummary.className = "take-home-source-summary";
      const sourcePayroll = activePayrollBinding
        ? state.payrollPlans.find(
            (candidate) => candidate.id === activePayrollBinding.payrollPlanId,
          )
        : undefined;
      const sourceIsValid =
        sourcePayroll?.active === true &&
        sourcePayroll.memberId === plan.memberId &&
        sourcePayroll.targetYear === plan.targetYear;
      mark("source-summary", sourceSummary);
      if (sourceIsValid) {
        const compactSource =
          replacement &&
          compactPayrollSource(sourcePayroll.targetYear, "入力元");
        const slot = bindPayrollSync(
          sourcePayroll.id,
          inheritedLayer,
          sourceSummary,
          compactSource ?? {
            synced: `給与計算 ${String(sourcePayroll.targetYear)}年を入力元として使用しています。税計算は正式給与のみを参照し、実質月収は使用しません。`,
            stale: `給与計算 ${String(sourcePayroll.targetYear)}年（確定前に表示した給与・再読込待ち）を入力元として表示しています。`,
            pending: `給与計算 ${String(sourcePayroll.targetYear)}年（反映待ちの給与・暫定）を入力元として使用しています。確定済み収支表には未反映です。`,
          },
        );
        mark("payroll-status", slot);
      } else if (replacement)
        sourceSummary.textContent = activePayrollBinding
          ? "給与の連携元を確認できません"
          : "手取り画面で直接入力（保存済み）";
      else
        sourceSummary.textContent = activePayrollBinding
          ? "保存済みの給与連携元を解決できません。既存の連携状態を変更せず、詳細で確認してください。"
          : "手取り画面で直接入力（保存済み）を入力元として使用しています。表示だけでは給与連携へ変更しません。";
      output.append(sourceSummary);
      if (sourceIsValid) {
        inheritedLayer.append(
          mark(
            "payroll-summary",
            payrollSourceSummary(
              document,
              sourcePayroll,
              Boolean(replacement),
              singleBonus?.complete,
            ),
          ),
        );
      } else if (!activePayrollBinding) {
        const directSummary = node(document, "dl");
        directSummary.className = "take-home-payroll-summary";
        const directRows: readonly [string, string][] = [
          [
            "入力方式",
            plan.inputMode === "annual" ? "年額入力（賞与込）" : "月額入力",
          ],
          [
            "その他課税給与（年額・保存値を加算）",
            yen(plan.compensation.annualOtherTaxableSalaryYen),
          ],
        ];
        for (const [label, text] of directRows)
          directSummary.append(
            node(document, "dt", label),
            node(document, "dd", text),
          );
        inheritedLayer.append(
          mark("direct-summary", directSummary),
          mark("direct-salary", salaryForm),
        );
      }
      const primaryResidentRow = node(document, "div");
      primaryResidentRow.className = "take-home-primary-resident";
      primaryResidentRow.append(
        mark("resident-status", node(document, "p", planResidentBadge)),
      );
      const openResidentAction = node(
        document,
        "button",
        plan.residentTax.mode === "manual-annual"
          ? "住民税の手入力設定を開く"
          : "通知書等の金額で住民税を上書き",
      );
      openResidentAction.type = "button";
      openResidentAction.className = "take-home-secondary-action";
      openResidentAction.addEventListener("click", () => {
        advanced.setAttribute("open", "");
        residentMode.querySelector("input")?.focus();
      });
      primaryResidentRow.append(mark("resident-open", openResidentAction));
      primaryLayer.append(primaryResidentRow);
      output.append(resultTable(document, result, planResidentBadge));
      card.append(mark("advanced", advanced));
      const target = state.incomeTargets.find(
        (item) => item.memberId === member.id,
      );
      const activeLink = target
        ? state.links.find((link) => link.targetId === target.id && link.active)
        : undefined;
      const autoIncome =
        target &&
        state.budgetIncomePolicies.some(
          (policy) =>
            policy.targetId === target.id && policy.mode === "auto-take-home",
        );
      if (
        target &&
        !autoIncome &&
        plan.active &&
        result.status === "complete" &&
        result.averageMonthlyTakeHomeYen !== null &&
        !activeLink
      ) {
        const link = node(document, "button", "連携元の指定");
        link.type = "button";
        link.addEventListener("click", () =>
          dispatch({
            type: "link-budget-income-to-take-home-plan",
            link: {
              id: options.createId(),
              targetId: target.id,
              sourceType: "take-home-result",
              sourceId: plan.id,
              field: "averageMonthlyTakeHomeYen",
              active: true,
            },
            referenceDate,
          }),
        );
        advanced.append(mark("budget-link", link));
      } else if (
        target &&
        activeLink?.sourceId === plan.id &&
        result.averageMonthlyTakeHomeYen !== null
      ) {
        const unlink = node(document, "button", "家計連携を解除");
        unlink.type = "button";
        unlink.addEventListener("click", () =>
          dispatch({
            type: "unlink-income",
            targetId: target.id,
            manualYen: result.averageMonthlyTakeHomeYen ?? 0,
            referenceDate,
          }),
        );
        advanced.append(mark("budget-link", unlink));
      }
    }
    if (otherPlans.length > 0) {
      const existing = node(document, "details");
      existing.className = "take-home-details take-home-existing-data";
      existing.append(node(document, "summary", "既存データ / 上級者"));
      const list = node(document, "ul");
      for (const plan of otherPlans) {
        const item = node(
          document,
          "li",
          `${plan.mode === "legacy-manual" ? "移行済み手入力" : "計算プラン"} / 対象年 ${plan.targetYear === null ? "未設定" : String(plan.targetYear)} / ${plan.active ? "有効" : "無効"}（保持中） `,
        );
        if (needsSocialInsuranceRepair(plan)) {
          item.append(
            node(document, "span", "要修復（このプランの手取りは未計算）"),
          );
          list.append(item);
          continue;
        }
        const toggle = node(
          document,
          "button",
          plan.active ? "無効化" : "有効化",
        );
        toggle.type = "button";
        toggle.addEventListener("click", () =>
          dispatch({
            type: "set-take-home-plan-active",
            planId: plan.id,
            active: !plan.active,
          }),
        );
        const remove = node(document, "button", "削除");
        remove.type = "button";
        remove.addEventListener("click", () =>
          dispatch({ type: "delete-take-home-plan", planId: plan.id }),
        );
        item.append(toggle, remove);
        list.append(item);
      }
      existing.append(
        list,
        node(
          document,
          "p",
          "現在年の通常結果には混在させません。保存済みデータは削除・変更していません。",
        ),
      );
      card.append(mark("existing-data", existing));
    }
    if (replacement) {
      const resolvedDisplay = resolveDisplay(state, context, referenceDate);
      // In the synced chain an incomplete calculation stays unresolved.
      // Keep the existing controls that can resolve a saved bonus question.
      const display: TakeHomeDisplayResolution =
        resolvedDisplay.kind === "estimate"
          ? { kind: "unavailable" }
          : resolvedDisplay;
      // The preview has its own controls for the same conditions.
      if (
        context.status === "persisted" &&
        "question" in resolvedDisplay &&
        resolvedDisplay.question
      )
        displayControls(
          resolvedDisplay.question,
          !controls.has("bonus-treatment"),
          mark,
          (priorTotalYen) => confirmSingleBonus({ priorTotalYen }),
        );
      const shown = shownResult;
      const details = shown
        ? resultTable(document, shown).querySelector<HTMLElement>(
            ".take-home-result-details",
          )
        : null;
      replacement.render({
        main,
        state: store.select((ledger) => ledger),
        referenceDate,
        member,
        context,
        result: shownResult,
        display,
        resultDetails: details,
        controls,
        payrollLinked: controls.has("payroll-summary"),
        openDetails: openAdvancedPlanIds,
      });
      return;
    }
    layout.append(output, card);
    main.append(layout);
  };
}

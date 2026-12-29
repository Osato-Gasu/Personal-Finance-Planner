import { initialTakeHome } from "../initial-projection";
import { samplePayrollPlan } from "../payroll/payroll-compact";
import { calculatePayroll } from "../../domain/payroll";
import { JAPAN_PREFECTURES } from "../../rules/jp/take-home/year-presets";
import {
  MANUAL_INSURANCE_FIELDS,
  takeHomeGuidance,
  type GuidanceTarget,
  type TakeHomeGuidance,
} from "./take-home-guidance";
import { type RemunerationSource } from "../../domain/take-home-display-estimate";
import { takeHomeHelp, type HelpTopic } from "./take-home-help";
import { takeHomeAssumptionButtonLabel } from "./take-home-disclosure";
import {
  takeHomeAssumptionNotes,
  takeHomeBirthDateNote,
  takeHomeFormula,
  takeHomeSettingCounts,
} from "./take-home-summary";
import type {
  PayrollSyncStatus,
  TakeHomeLayout,
  TakeHomeLayoutParts,
} from "./take-home-view";

const breakdownId = "take-home-breakdown";

const remunerationNotes: Record<RemunerationSource, string> = {
  record: "報酬月額：保存済みの値を使用",
  salary: "報酬月額：給与の定例月額（賞与を除く課税給与と通勤手当）を使用",
  "annual-split": "報酬月額：年額から賞与を除いた12分の1と通勤手当で仮定",
};
const field = "input, select, textarea";
const actionable = `${field}, button, a[href], summary`;

const yen = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "未計算"
    : `${value.toLocaleString("ja-JP")}円`;

/**
 * What the user asked for while leaving an edited field. That edit is saved
 * and the whole screen is redrawn, so the new screen has to finish the move.
 */
let intent:
  { kind: "help"; topic: HelpTopic } | { kind: "guide"; key: string } | null =
  null;
const watched = new WeakSet<Document>();
function watchIntent(document: Document): void {
  if (watched.has(document)) return;
  watched.add(document);
  // Leaving an edited field saves it on press, before any click: the pressed
  // button is gone by then.
  let pressed: Element | null = null;
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Element;
      if (target.closest("dialog")) return;
      // Only a plain press can become the click this stands in for.
      if (event.button !== 0 || !event.isPrimary) {
        pressed = null;
        intent = null;
        return;
      }
      pressed = target.closest("[data-help-topic], [data-guide-key]");
      const { helpTopic, guideKey } =
        pressed instanceof HTMLElement ? pressed.dataset : {};
      intent = helpTopic
        ? { kind: "help", topic: helpTopic as HelpTopic }
        : guideKey
          ? { kind: "guide", key: guideKey }
          : null;
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel"] as const)
    document.addEventListener(
      type,
      () => {
        // Gone, or shown inert while saving: the press started the redraw and
        // no click follows. Otherwise the click itself opens what was asked.
        if (pressed?.isConnected && !pressed.closest("[inert]")) intent = null;
        pressed = null;
      },
      true,
    );
  document.addEventListener(
    "keydown",
    (event) => {
      // Keys inside the open help belong to it; any other key moves on.
      if (!(event.target as Element).closest("dialog")) intent = null;
    },
    true,
  );
  document.defaultView?.addEventListener("hashchange", () => {
    intent = null;
  });
}

/** Result, input and help layout of the synced take-home screen. */
export function createTakeHomeSyncLayout(document: Document): TakeHomeLayout {
  let payrollStatus: PayrollSyncStatus | null = null;
  let refreshStatus: (() => void) | null = null;
  watchIntent(document);

  function node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function button(className: string, text: string): HTMLButtonElement {
    const element = node("button", className, text);
    element.type = "button";
    return element;
  }

  function render(parts: TakeHomeLayoutParts): void {
    const { controls, context, state, result, member, display } = parts;
    const estimate = display.kind === "estimate" ? display : null;
    const example = display.kind === "example" ? display : null;
    /** The numbers on the screen: formal, or a stand-in that says so. */
    const initial = initialTakeHome(state, parts.referenceDate);
    const shown =
      estimate?.figures ??
      initial ??
      (result?.status === "complete" ? result : null);
    const year = context.currentYear;
    const yearLabel = year === null ? "対象年未確定" : `${String(year)}年`;
    const plan = context.plan;
    const calculated = plan?.mode === "calculated" ? plan : null;
    const calculationPlan =
      estimate?.plan ?? example?.shortage?.plan ?? calculated;
    const provenance = estimate?.provenance ?? context.provenance;
    const layout = node("div", "take-home-layout take-home-sync-layout");
    const take = (key: string): HTMLElement[] => {
      const element = controls.get(key);
      if (!element) return [];
      element.dataset.takeHomeControl = key;
      return [element];
    };

    // Help: one modal panel whose content is replaced.
    const dialog = node("dialog", "take-home-help");
    const helpTitle = node("h3");
    helpTitle.id = "take-home-help-title";
    helpTitle.tabIndex = -1;
    dialog.setAttribute("aria-labelledby", helpTitle.id);
    const helpBody = node("div");
    const closeHelp = button("take-home-help-close", "閉じる");
    dialog.append(helpTitle, helpBody, closeHelp);
    let topicShown: HelpTopic = "all";
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      // The only control is the close button: keep Tab inside the panel.
      event.preventDefault();
      closeHelp.focus();
    });
    // Not on "close": it arrives later, when the focus may have moved on.
    const leaveHelp = () => {
      dialog.close();
      intent = null;
      const entries = Array.from(
        layout.querySelectorAll<HTMLElement>(
          `[data-help-topic="${topicShown}"]`,
        ),
      );
      const back =
        entries.find((entry) => entry.offsetParent !== null) ??
        layout.querySelector<HTMLElement>("h4[tabindex]");
      back?.focus();
    };
    closeHelp.addEventListener("click", leaveHelp);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      leaveHelp();
    });
    const openHelp = (topic: HelpTopic) => {
      const text = takeHomeHelp(
        topic,
        `${yearLabel}の${initial ? "仮の目安" : "概算"}です`,
        shown,
        plan?.mode === "legacy-manual",
        estimate ? { status: "persisted", plan: estimate.plan } : context,
      );
      topicShown = topic;
      intent = { kind: "help", topic };
      helpTitle.textContent = text.title;
      const listOf = (points: readonly string[]) => {
        const list = node("ul");
        for (const point of points) list.append(node("li", "", point));
        return list;
      };
      const now = node("div", "take-home-help-now");
      const points = current(topic);
      if (points.length > 0)
        now.append(node("h4", "", "いまの状態"), listOf(points));
      helpBody.replaceChildren(
        node("p", "", text.lead),
        listOf(text.points),
        ...(points.length > 0 ? [now] : []),
        node("p", "take-home-help-source", `参照元：${text.source}`),
      );
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
      helpTitle.focus();
    };
    const helpEntry = (topic: HelpTopic, element: HTMLButtonElement) => {
      element.dataset.helpTopic = topic;
      element.setAttribute("aria-haspopup", "dialog");
      element.addEventListener("click", () => {
        openHelp(topic);
      });
      return element;
    };
    const heading = (
      level: "h4" | "h5",
      text: string,
      topic: HelpTopic,
      count?: number,
    ) => {
      const row = node("div", "take-home-heading-row");
      const title = node(level, "", text);
      title.tabIndex = -1;
      const help = helpEntry(topic, button("take-home-help-button", "?"));
      help.setAttribute("aria-label", `${text}の説明`);
      row.append(title);
      if (count !== undefined)
        row.append(node("span", "take-home-count", `${String(count)}件設定中`));
      row.append(help);
      return row;
    };
    const note = (text: string) => node("p", "take-home-field-note", text);
    /** A closed block that keeps its opened state across redraws. */
    const fold = (
      id: string,
      title: string,
      ...contents: HTMLElement[]
    ): HTMLDetailsElement => {
      const details = node("details", "take-home-fold");
      details.dataset.takeHomeAdvancedPlanId = id;
      details.open = parts.openDetails?.has(id) ?? false;
      details.append(node("summary", "", title), ...contents);
      return details;
    };

    /** Why the person's own result is missing; a full estimate misses none. */
    const missing = (): TakeHomeGuidance | null => {
      if (estimate || initial) return null;
      const shortage = example?.shortage;
      if (!shortage)
        return takeHomeGuidance(state, context, parts.referenceDate);
      // Ask about the saved plan as it would be estimated, so that blank
      // annual premiums are not named as what keeps a result away.
      const asked = takeHomeGuidance(
        {
          ...state,
          takeHomePlans: state.takeHomePlans.map((item) =>
            item.id === shortage.plan.id ? shortage.plan : item,
          ),
        },
        { ...context, plan: shortage.plan, result: shortage.result },
        parts.referenceDate,
      );
      if (!asked || !example.question?.priorUnconfirmed) return asked;
      const reason = "前年4〜12月の標準賞与累計が未確認です";
      const after = asked.targets.findIndex((item) =>
        item.key.startsWith("bonus"),
      );
      const targets = [...asked.targets];
      targets.splice(after < 0 ? targets.length : after, 0, {
        key: "prior-bonus",
        reason,
        action: "累計の確認へ移動",
      });
      return { reason: targets[0]?.reason ?? reason, targets };
    };
    const guidance = missing();
    const card = node("section", "dashboard-card input-card take-home-card");
    /** Targets that are on the screen: only those can be moved to. */
    const locate = () =>
      (guidance?.targets ?? []).flatMap<{
        target: GuidanceTarget;
        element: HTMLElement | null;
      }>((target) => {
        if (target.key === "bonus-treatment") return [];
        if (target.href) return [{ target, element: null }];
        const element = controls.get(target.key);
        return element && card.contains(element) ? [{ target, element }] : [];
      });
    const birthNote = takeHomeBirthDateNote(
      estimate ? { ...context, plan: estimate.plan } : context,
    );
    const residence = member
      ? JAPAN_PREFECTURES.find(
          ([code]) => code === member.residencePrefecture,
        )?.[1]
      : undefined;
    const prefectureSource = provenance.employerPrefecture;
    const prefectureName =
      calculationPlan?.socialInsurance.mode === "kyokai-auto"
        ? (JAPAN_PREFECTURES.find(
            ([code]) =>
              code === calculationPlan.socialInsurance.employerPrefecture,
          )?.[1] ?? residence)
        : undefined;
    const prefectureNote =
      member && prefectureSource !== "none" && prefectureName
        ? `勤務先の都道府県：${prefectureName}（${
            prefectureSource === "persisted"
              ? "保存済み"
              : prefectureSource === "transient-explicit"
                ? "保存前の入力"
                : "居住地から仮設定"
          }）`
        : null;
    /** What the screen no longer says by itself, read in the help panel. */
    const current = (topic: HelpTopic): string[] => {
      if (topic !== "all" && topic !== "primary") return [];
      const origins = [birthNote, prefectureNote].filter(
        (text): text is string => text !== null,
      );
      if (topic === "primary") return origins;
      const synced = document.querySelector(".nav-sync-meta")?.textContent;
      const meta = synced ? [`同期の日時と版：${synced}`] : [];
      const reason = guidance
        ? (locate()[0]?.target.reason ?? guidance.reason)
        : null;
      if (example)
        return [
          initial
            ? "未入力の項目は仮の目安値で計算中（40歳・東京都・扶養なし）"
            : "手取りは未計算です",
          ...(reason ? [`あなたの手取りは未計算です：${reason}`] : []),
          ...meta,
        ];
      if (estimate)
        return [
          estimate.manualIgnored
            ? "手入力の社会保険料は未反映です。社会保険料全体を自動で概算しています（入力した値は保持します）"
            : "社会保険料は自動で概算しています",
          remunerationNotes[estimate.remunerationSource],
          "この表示は保存せず、家計と確定済み収支表には反映しません",
          ...origins,
          ...meta,
        ];
      const notes = takeHomeAssumptionNotes(state, context, payrollStatus);
      return [
        ...(reason ? [`手取りは未計算です：${reason}`] : []),
        ...(notes?.length ? [`前提：${notes.join("、")}`] : []),
        ...origins,
        ...meta,
      ];
    };

    // Fixed summary.
    const summary = node("section", "take-home-summary");
    summary.setAttribute("aria-label", "手取りの概算");
    const figure = (label: string, value: number | null, key: string) => {
      const item = node("div", "take-home-figure");
      item.dataset.testid = `take-home-result-${key}`;
      item.append(node("span", "", label), node("strong", "", yen(value)));
      return item;
    };
    const annualYen = shown?.annualTakeHomeYen ?? null;
    const monthlyYen = shown?.averageMonthlyTakeHomeYen ?? null;
    const annualLabel = "年手取り";
    const monthlyLabel = "月平均手取り";
    const assumption = helpEntry("all", button("take-home-assumption", ""));
    const assumptionLow = helpEntry(
      "all",
      button("take-home-assumption take-home-low-only", ""),
    );
    // In place before its text changes: a later payroll change is announced
    // while the details stay closed.
    const tags = node("div", "take-home-tags");
    tags.setAttribute("role", "status");
    const showResult = button("take-home-show-result", "結果を見る");
    const meta = node("div", "take-home-meta");
    meta.append(tags);
    summary.append(
      figure(monthlyLabel, monthlyYen, "average-monthly"),
      figure(annualLabel, annualYen, "annual"),
      figure(
        "控除合計（年）",
        shown?.statutoryDeductionsYen ?? null,
        "deductions",
      ),
      meta,
    );
    refreshStatus = () => {
      const label = example
        ? "計算の前提"
        : estimate
          ? `${yearLabel}・前提を見る`
          : takeHomeAssumptionButtonLabel(state, context, payrollStatus);
      for (const entry of [assumption, assumptionLow]) {
        entry.textContent = label;
        entry.setAttribute("aria-label", `${label}（計算の前提の説明）`);
      }
      const texts = [
        ...(estimate
          ? [
              estimate.manualIgnored
                ? "手入力は未反映・自動概算"
                : `${yearLabel}・概算`,
            ]
          : []),
        ...(payrollStatus === "pending"
          ? ["給与は暫定", "確定済み収支表には未反映"]
          : []),
        ...(payrollStatus === "stale" ? ["以前の給与", "再読込が必要"] : []),
        ...(plan?.mode === "legacy-manual" ? ["移行済み手入力"] : []),
      ];
      tags.replaceChildren(
        ...texts.map((text) => node("span", "take-home-tag", text)),
        // A low screen drops the premises button, the only other place that
        // tells an unsupported year from a result not yet calculated.
        ...(context.status === "unsupported-year"
          ? [node("span", "take-home-tag take-home-low-only", label)]
          : []),
      );
    };
    refreshStatus();

    // Breakdown: the existing result, only grouped.
    const breakdown = node("details", "take-home-breakdown");
    breakdown.dataset.takeHomeAdvancedPlanId = breakdownId;
    breakdown.open = parts.openDetails?.has(breakdownId) ?? false;
    const figures = node("dl", "take-home-payroll-summary");
    for (const [label, value] of [
      [annualLabel, annualYen],
      [monthlyLabel, monthlyYen],
    ] as const)
      figures.append(node("dt", "", label), node("dd", "", yen(value)));
    const total = node("p", "take-home-tax-total", "税・社会保険等の合計 ");
    total.dataset.testid = "take-home-result-tax-insurance-total";
    total.append(node("strong", "", yen(shown?.statutoryDeductionsYen)));
    breakdown.append(
      node("summary", "", "内訳"),
      assumptionLow,
      figures,
      total,
    );
    const formula = shown ? takeHomeFormula(shown) : null;
    if (formula) {
      const line = node("p", "take-home-formula");
      line.dataset.testid = "take-home-formula";
      for (const [sign, label, value] of [
        ["", "年間総支給", formula.grossYen],
        [
          "−",
          "社会保険等（健康・介護・支援金・年金・雇用保険・その他法定控除）",
          formula.socialYen,
        ],
        ["−", "所得税等（復興特別所得税を含む）", formula.incomeTaxYen],
        ["−", "住民税", formula.residentTaxYen],
        ["＝", "年間手取り", formula.takeHomeYen],
      ] as const) {
        const term = node("span", "take-home-term");
        if (sign) term.append(node("b", "", sign), " ");
        term.append(label, " ", node("strong", "", yen(value)));
        line.append(term, " ");
      }
      breakdown.append(line);
    } else
      breakdown.append(
        note(
          plan?.mode === "legacy-manual"
            ? "内訳なし（移行済みの月平均の手入力値から表示）"
            : "内訳なし",
        ),
      );
    if (shown?.status === "complete" && parts.resultDetails)
      breakdown.append(parts.resultDetails);
    const reveal = (target: HTMLElement, block: ScrollLogicalPosition) => {
      for (
        let details = target.closest("details");
        details;
        details = details.parentElement?.closest("details") ?? null
      )
        details.open = true;
      const focusable = target.matches(actionable)
        ? target
        : (target.querySelector<HTMLElement>(field) ??
          target.querySelector<HTMLElement>(actionable));
      (focusable ?? target).scrollIntoView({ block });
      focusable?.focus({ preventScroll: true });
    };
    showResult.addEventListener("click", () => {
      breakdown.open = true;
      reveal(breakdown.querySelector("summary") ?? breakdown, "start");
    });

    // Inputs, in the order in which they are needed.
    card.append(...take("repair"));
    // The whole bonus list moves up while one of its rows is unconfirmed.
    const unconfirmedBonus = take("bonus-details").length > 0;
    const primary = node("section", "take-home-layer");
    primary.dataset.takeHomeLayer = "primary";
    const nationalRate =
      prefectureSource === "national-average" ||
      initial?.socialInsuranceBasis.employerPrefecture === null;
    const rateNote = nationalRate
      ? [node("p", "", "健康保険料は協会けんぽの全国平均で推定しています。")]
      : [];
    if (member) {
      const inherited = node("section", "take-home-layer");
      inherited.dataset.takeHomeLayer = "inherited";
      if (!parts.payrollLinked && !initial) {
        inherited.append(
          heading("h4", "給与・通勤手当", "payroll"),
          ...take("source-summary"),
          ...take("direct-summary"),
          ...take("direct-salary"),
        );
      }
      for (const key of ["salary", "commute"]) take(key);

      primary.append(...take("birth"));
      // Only an origin that could be misread is named, the rest is in help.
      if (birthNote)
        primary.append(
          fold(
            "take-home-birth-origin",
            member.birthDate
              ? "生年月日：プロフィールを使用"
              : "生年月日：保存済みプランを使用",
            node("p", "take-home-origin", birthNote),
          ),
        );
      const auto = calculationPlan?.socialInsurance.mode === "kyokai-auto";
      if (auto) {
        if (prefectureSource === "none")
          primary.append(...take("prefecture-correction"));
        else if (
          prefectureSource === "member-residence-estimate" &&
          prefectureNote
        )
          primary.append(
            fold(
              "take-home-prefecture-origin",
              "勤務先の県は仮設定",
              node("p", "take-home-origin", prefectureNote),
            ),
          );
      }
      primary.append(...take("prior-bonus"));
      if (unconfirmedBonus) primary.append(...take("bonuses"));
      const treatment = take("bonus-treatment");
      if (treatment.length > 0) {
        const rows = take("bonus-rows");
        const needed =
          rows.length > 0 ||
          calculated?.bonusInsuranceConfirmation !== undefined;
        if (needed)
          primary.append(
            ...(rows.length > 0
              ? [fold("take-home-bonus-rows", "賞与の明細", ...rows)]
              : []),
            ...treatment,
          );
        else {
          // Without a bonus only an exception needs declaring.
          const exception = node("details", "take-home-bonus-exception");
          exception.append(
            node("summary", "", "賞与の扱いに例外があるとき"),
            ...treatment,
          );
          primary.append(exception);
        }
      }
      primary.append(...take("persist"));
      if (!parts.payrollLinked && !initial) card.append(inherited);
    }

    // The resident tax line lives with its settings. A preview has none, so it
    // is read in the breakdown.
    const advanced = controls.get("advanced") as HTMLDetailsElement | undefined;
    const residentRow: HTMLElement[] = [];
    const resident = member ? take("resident-status")[0] : undefined;
    if (resident) {
      const row = node("div", "take-home-primary-resident");
      resident.className = "take-home-resident-tax-badge";
      resident.dataset.testid = "take-home-resident-tax-badge";
      row.append(resident, ...take("resident-open"));
      if (advanced && calculated) residentRow.push(row);
      else breakdown.append(row);
    }
    if (advanced && calculated) {
      const counts = takeHomeSettingCounts(state, calculated);
      const social = calculated.socialInsurance;
      const auto = social.mode === "kyokai-auto";
      const unused = (applies: boolean, keys: string[]) => {
        const elements = keys.flatMap(take);
        return applies ? elements : [];
      };
      const group = (
        title: string,
        topic: HelpTopic,
        count: number | undefined,
        ...contents: HTMLElement[]
      ) => {
        const section = node("section", "take-home-group");
        const grid = node("div", "form-grid take-home-form");
        grid.dataset.area = "input";
        grid.append(...contents);
        section.append(
          heading("h5", title, topic, calculated.active ? count : undefined),
          grid,
        );
        return section;
      };
      const top = node("summary", "", "詳細計算設定 ");
      top.append(
        node(
          "span",
          "take-home-count",
          calculated.active ? `${String(counts.total)}件設定中` : "プラン無効",
        ),
      );
      const linked = parts.payrollLinked;
      const months = Array.from({ length: 12 }, (_, index) =>
        String(index + 1),
      );
      advanced.replaceChildren(
        top,
        ...rateNote,
        assumption,
        primary,
        showResult,
        breakdown,
        group(
          "雇用",
          "employment",
          counts.employment,
          ...take("employment-one-employer"),
          ...take("employment-salary-only"),
          ...unused(auto, ["employment-category"]),
          // The linked payroll replaces the monthly wages entered here.
          ...unused(auto && !linked, [
            "wage-note",
            ...months.map((month) => `wage-${month}`),
          ]),
        ),
        group(
          "社会保険",
          "socialInsurance",
          counts.socialInsurance,
          ...take("insurance-mode"),
          ...take("standard-mode"),
          // An estimate that stands in for blank premiums uses these too.
          ...unused(auto || estimate !== null, [
            "remuneration",
            "remuneration-note",
            "prefecture",
          ]),
          ...take("prior-health"),
          ...take("prior-health-note"),
          ...(auto
            ? []
            : MANUAL_INSURANCE_FIELDS.flatMap(([key]) =>
                take(`manual-${key}`),
              )),
          ...unused(!auto, ["other-statutory", "other-statutory-note"]),
        ),
        group(
          "住民税",
          "residentTax",
          counts.residentTax,
          ...residentRow,
          ...take("resident-mode"),
          ...take("resident-detail"),
          ...take("resident-year"),
          ...take("resident-tax"),
          ...take("resident-zero"),
        ),
        group(
          "控除",
          "deductions",
          counts.deductions,
          ...take("ideco-mode"),
          ...take("ideco"),
          ...take("linked-ideco"),
          ...take("other-income"),
          ...(calculated.deductions.annualOtherIncomeDeductionsYen > 0 &&
          context.provenance.residentTax !== "current-year-manual"
            ? [note("その他所得控除は住民税の概算には未反映です。")]
            : []),
        ),
        group(
          "入力源・基本前提",
          "source",
          undefined,
          ...take("payroll-binding"),
          ...(linked ? take("source-summary") : []),
          ...take("payroll-status"),
          ...take("payroll-edit"),
          ...take("plan-birth"),
          ...take("plan-residence"),
          ...take("plan-year"),
          ...(!linked && controls.has("saved-salary")
            ? [
                ...take("annual-mode"),
                ...take("saved-salary"),
                ...take("saved-commute"),
              ]
            : []),
          ...(unconfirmedBonus || linked ? [] : take("bonuses")),
          ...take("bonus-actual"),
          ...take("budget-link"),
        ),
      );
      take("toggle-plan");
      card.append(advanced);
    } else {
      card.append(
        fold(
          "take-home-initial-settings",
          "詳細計算設定",
          ...rateNote,
          assumption,
          primary,
          showResult,
          breakdown,
          ...(parts.payrollLinked
            ? [...take("source-summary"), ...take("payroll-status")]
            : []),
        ),
      );
    }
    card.append(...take("legacy-data"));
    // Only the way to what is missing, placed right below the summary. Why it
    // is missing is read in the help panel, unless that way cannot lift it.
    layout.append(summary);
    const payrollSummary = controls.get("payroll-summary");
    const linkedAmounts = Array.from(
      payrollSummary?.querySelectorAll("dd") ?? [],
    ).map((entry) => entry.textContent);
    if (initial && member && year !== null && !linkedAmounts.length) {
      const source =
        state.payrollPlans.find(
          (plan) =>
            plan.memberId === member.id &&
            plan.targetYear === year &&
            plan.active &&
            !plan.archived,
        ) ?? samplePayrollPlan(member.id, year);
      const pay = calculatePayroll(source);
      linkedAmounts.push(
        yen(pay.monthlyTaxableSalaryYen),
        yen(pay.monthlyNonTaxableCommutingYen),
        yen(source.bonuses.reduce((sum, bonus) => sum + bonus.grossYen, 0)),
      );
    }
    const [salaryLabel, commuteLabel, bonusLabel] = linkedAmounts;
    if (salaryLabel && commuteLabel && bonusLabel) {
      const banner = node("div", "take-home-payroll-link-summary");
      banner.dataset.testid = "take-home-payroll-link-summary";
      banner.append(
        node(
          "span",
          "",
          [
            "給与計算から自動連携",
            "課税月額 " + salaryLabel,
            "通勤手当 " + commuteLabel,
            "賞与 " + bonusLabel,
          ].join(" / "),
        ),
      );
      const change = node(
        "a",
        "take-home-payroll-link-change",
        "給与計算で変更 →",
      );
      change.href = "#/payroll";
      banner.append(change);
      layout.append(banner);
    }
    let goToMissing: ((key?: string) => void) | null = null;
    const located = locate();
    const first = initial ? undefined : located[0];
    if (first) {
      const line = node("p", "take-home-guide");
      line.dataset.testid = "take-home-guide";
      if (guidance?.reasonFirst)
        line.append(node("span", "take-home-guide-reason", guidance.reason));
      else if (first.target.sayReason)
        line.append(
          node("span", "take-home-guide-reason", first.target.reason),
        );
      if (first.target.href) {
        const link = node("a", "take-home-link-action", first.target.action);
        link.href = first.target.href;
        line.append(link);
      } else if (first.element) {
        const go = button("take-home-guide-action", first.target.action);
        goToMissing = (key) => {
          const chosen =
            located.find((item) => item.target.key === key)?.element ??
            first.element;
          if (chosen) reveal(chosen, "center");
        };
        go.dataset.guideKey = first.target.key;
        go.addEventListener("click", () => {
          intent = { kind: "guide", key: first.target.key };
          goToMissing?.();
        });
        line.append(go);
      }
      layout.append(line);
    }
    if (formula && formula.grossYen > 0) {
      const parts = [
        ["手取り", formula.takeHomeYen, "net"],
        ["社会保険等", formula.socialYen, "social"],
        ["所得税", formula.incomeTaxYen, "income-tax"],
        ["住民税", formula.residentTaxYen, "resident-tax"],
      ] as const;
      if (
        formula.incomeTaxYen >= 0 &&
        formula.residentTaxYen >= 0 &&
        parts.every(([, amount]) => amount >= 0) &&
        parts.reduce((sum, [, amount]) => sum + amount, 0) === formula.grossYen
      ) {
        const composition = node("section", "take-home-composition");
        const heading = node("h3", "", "年間総支給の内訳構成比");
        const bar = node("div", "take-home-composition-bar");
        bar.setAttribute("aria-hidden", "true");
        const labels = node("ul", "take-home-composition-labels");
        for (const [label, amount, type] of parts) {
          const segment = node("span", type);
          segment.style.flexBasis =
            String((100 * amount) / formula.grossYen) + "%";
          bar.append(segment);
          labels.append(node("li", type, label + " " + yen(amount)));
        }
        const total = node(
          "span",
          "take-home-composition-total",
          "総支給 " + yen(formula.grossYen),
        );
        composition.append(heading, total, bar, labels);
        layout.append(composition);
      }
    }
    layout.append(card, dialog);
    parts.main.append(layout);

    if (!layout.isConnected || !intent) return;
    if (intent.kind === "help") openHelp(intent.topic);
    else goToMissing?.(intent.key);
  }

  return {
    render,
    payrollStatus(status) {
      payrollStatus = status;
      if (status === null) refreshStatus = null;
      else refreshStatus?.();
    },
  };
}

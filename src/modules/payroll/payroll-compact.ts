import {
  EMPTY_COMMUTING_FUEL_ESTIMATE,
  type PayrollPlan,
} from "../../domain/payroll";

/** At or below this visible height the results scroll away with the page. */
const LOW_SCREEN_PX = 440;
/** Room a focused field, its steppers and an error need below fixed results. */
const FIELD_ROOM_REM = 10;

/**
 * Synthetic sample for a synced screen with no plan. It only feeds the result
 * figures: never the form, the steppers, a draft or a save.
 */
export function samplePayrollPlan(memberId: string, year: number): PayrollPlan {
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

/**
 * Keeps the value with its unit, and "−" with "+", when the steppers have to
 * move below the value.
 */
export function groupQuantityRow(document: Document, group: HTMLElement): void {
  const row = group.querySelector(":scope > .numeric-control-row");
  if (!row) return;
  const value = document.createElement("span");
  value.className = "payroll-value";
  const steppers = document.createElement("span");
  steppers.className = "payroll-steppers";
  for (const part of Array.from(row.children))
    (part instanceof HTMLButtonElement ? steppers : value).append(part);
  row.append(value, steppers);
}

/**
 * A browser moves a finger's tap to the nearest control, so a tap between "−"
 * and "+" would still step. Only a tap that began on the control counts. The
 * pointer events are already moved; the touch keeps the real position. Mouse,
 * keyboard and assistive technology are not affected.
 */
export function ignoreNearbyTaps(layout: HTMLElement): void {
  const selector =
    "[data-numeric-direction], [data-step-direction], input[type=checkbox]";
  let began: Element | null = null;
  layout.addEventListener(
    "touchstart",
    (event) => {
      const touch = event.changedTouches[0];
      began = touch
        ? layout.ownerDocument.elementFromPoint(touch.clientX, touch.clientY)
        : null;
    },
    { capture: true, passive: true },
  );
  layout.addEventListener(
    "click",
    (event) => {
      const control =
        event.target instanceof Element ? event.target.closest(selector) : null;
      if (!control) return;
      const start = began;
      began = null;
      if (
        event.pointerType !== "touch" ||
        !start ||
        control.contains(start) ||
        (control instanceof HTMLInputElement &&
          Array.from(control.labels ?? []).some((label) =>
            label.contains(start),
          ))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}

/**
 * Tells the style sheet how many characters each value has, so that a long one
 * takes a wider column, or the whole width, rather than losing digits.
 */
export function followValueLength(
  form: HTMLFormElement,
  inputs: readonly HTMLInputElement[],
  fullWidth: HTMLInputElement,
): void {
  const update = () => {
    let longest = 1;
    for (const input of inputs) {
      const length = Math.max(1, input.value.length);
      input.style.setProperty("--digits", String(length));
      if (input !== fullWidth) longest = Math.max(longest, length);
    }
    form.style.setProperty("--digits", String(longest));
  };
  update();
  // Bubbling reaches the form after the control's own handler changed a value.
  for (const type of ["input", "change", "click"])
    form.addEventListener(type, update);
}

/** The three results share one column width: that of the longest figure. */
export function followResultLength(results: HTMLElement): void {
  const lengths = Array.from(
    results.querySelectorAll(".payroll-primary-result > strong"),
    (value) => value.textContent.length,
  );
  results.style.setProperty("--digits", String(Math.max(1, ...lengths)));
}

/**
 * The results stay fixed while a field fits below them. On a low screen, or
 * when a software keyboard, zoom or large text takes that room, they return to
 * the top of the page instead of covering or dropping anything.
 */
export function fixResultsWhileRoomy(
  document: Document,
  layout: HTMLElement,
  results: HTMLElement,
): void {
  const view = document.defaultView;
  if (!view?.ResizeObserver) return;
  const viewport = view.visualViewport;
  let observed: HTMLElement | null = null;
  const update = () => {
    const main = layout.closest("main");
    if (!main || !layout.isConnected) {
      observer.disconnect();
      viewport?.removeEventListener("resize", update);
      return;
    }
    if (observed !== main) {
      observed = main;
      observer.observe(main);
    }
    const band = results.offsetHeight;
    if (band === 0) return;
    main.style.setProperty("--payroll-results-height", `${String(band)}px`);
    const height = viewport?.height ?? view.innerHeight;
    const box = main.getBoundingClientRect();
    const room = Math.min(box.bottom, height) - box.top - band;
    const rem = parseFloat(
      view.getComputedStyle(document.documentElement).fontSize,
    );
    const flow = height <= LOW_SCREEN_PX || room < FIELD_ROOM_REM * rem;
    if (flow === layout.classList.contains("payroll-results-flow")) return;
    layout.classList.toggle("payroll-results-flow", flow);
    // The focus stays where it is; only its position is brought into view.
    const active = document.activeElement;
    if (active && layout.contains(active) && !results.contains(active))
      active.scrollIntoView({ block: "nearest" });
  };
  const observer = new view.ResizeObserver(update);
  observer.observe(results);
  viewport?.addEventListener("resize", update);
}

/* global structuredClone, window */
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { URL } from "node:url";
import { chromium } from "playwright-core";
import { businessState } from "../dist/test-only/sync-state.mjs";
import { task215History } from "../dist/test-only/migration.mjs";
import { appStateToLocalFirstDocument } from "../dist/test-only/local-first-projection.mjs";

const reference = new Date("2026-12-29T03:00:00Z");
const variant = process.env.TASK_215_VARIANT ?? "candidate2";
const exclusionReasons = {
  employer: /単一勤務先/u,
  income: /給与所得のみ/u,
  insurer: /保険者・加入条件/u,
  ceiling: /給与収入2000万円超/u,
  prior: /前年4〜12月/u,
  age: /年齢|歳/u,
  bonus: /同じ月に対象賞与が複数/u,
};
const assets = resolve(process.env.TASK_215_VARIANT_DIR ?? ".", "dist/sync");
const routes = [
  ["take-home", '[data-testid="take-home-result-average-monthly"] strong'],
  ["budget", '[data-testid="household-income"] strong'],
  ["savings", ".month-grid tbody tr"],
  ["", ".home-flow a[href='#/take-home'] strong"],
];

function fixture({ birthDate, saved, bonus, excluded }) {
  const state = task215History();
  const [member] = state.members;
  const [payroll] = state.payrollPlans;
  const [plan] = state.takeHomePlans;
  if (birthDate) member.birthDate = "1980-01-01";
  else delete member.birthDate;
  plan.birthDate = null;
  payroll.baseMonthlyYen = 285_000;
  payroll.taxableAllowanceMonthlyYen = 10_000;
  payroll.origin = { baseMonthlyYen: "actual" };
  payroll.bonuses = bonus
    ? [
        {
          id: "annual-bonus",
          paymentDate: "2026-01-15",
          grossYen: bonus,
          employmentInsuranceEligible: true,
          socialInsuranceEligible: true,
        },
      ]
    : [];
  plan.socialInsurance.manual = {
    annualHealthInsuranceYen: null,
    annualCareInsuranceYen: null,
    annualAdditionalInsuranceYen: null,
    annualPensionYen: null,
    annualEmploymentInsuranceYen: null,
    annualOtherStatutoryDeductionYen: 123,
  };
  if (!saved) {
    state.takeHomePlans = [];
    state.takeHomeCompensationBindings = [];
  }
  if (excluded === "employer")
    plan.employment.oneEmployerFullYearConfirmed = false;
  if (excluded === "income") plan.employment.salaryIncomeOnlyConfirmed = false;
  if (excluded === "insurer") {
    plan.socialInsurance.mode = "unsupported-uncomputed";
    plan.socialInsurance.standardRemunerationMode = "unsupported-uncomputed";
  }
  if (excluded === "ceiling") payroll.baseMonthlyYen = 1_900_000;
  if (excluded === "duplicate") {
    state.payrollPlans.push({
      ...structuredClone(payroll),
      id: "another-employer",
    });
  }
  if (excluded === "age") member.birthDate = "1950-01-01";
  if (excluded === "prior" || excluded === "bonus") {
    payroll.bonuses = [
      { ...payroll.bonuses[0] },
      {
        ...payroll.bonuses[0],
        id: "second-bonus",
        paymentDate: excluded === "prior" ? "2026-06-15" : "2026-01-25",
      },
    ];
  }
  return state;
}

async function measure(page, origin, phase) {
  const texts = {};
  const reasons = {};
  for (const [route, selector] of routes) {
    if (route === "take-home") await page.goto(origin + "/#/take-home");
    else
      await page.evaluate((name) => {
        window.location.hash = "#/" + name;
      }, route);
    const locator =
      route === "savings"
        ? page
            .locator(selector)
            .filter({
              has: page.getByRole("rowheader", {
                name: "2026-12",
                exact: true,
              }),
            })
            .locator("td")
            .first()
        : page.locator(selector);
    await locator.waitFor();
    if (route === "take-home" && phase === "reload") {
      await page.reload();
      await locator.waitFor();
    }
    texts[route || "home"] = await locator.innerText();
    reasons[route || "home"] =
      (await page.locator("main").innerText()).match(
        /^.*(?:対象外|未確認|設定に対応しない|対応しない保険者|前年4〜12月|給与計画が一致しません|複数あ|2000万円超|年齢|同じ月に対象賞与).*$/gmu,
      ) ?? [];
  }
  return { texts, reasons };
}

async function run(context, scenario, index, reopened) {
  const origin = "https://case-" + index + ".task215-startup.invalid";
  const state = fixture(scenario);
  businessState(JSON.stringify(state));
  const page = await context.newPage();
  let writes = 0;
  try {
    page.setDefaultTimeout(12000);
    await page.clock.setFixedTime(reference);
    await page.route(origin + "/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET") {
        writes += 1;
        return route.fulfill({ status: 405 });
      }
      if (path === "/api/state")
        return route.fulfill({
          json: {
            revision: 1,
            history: [],
            savedAt: reference.toISOString(),
            payload: JSON.stringify(state),
          },
        });
      if (path === "/api/diff-state")
        return route.fulfill({
          json: {
            revision: 1,
            tombstones: [],
            updatedAt: reference.toISOString(),
            state: appStateToLocalFirstDocument(state),
          },
        });
      if (path.startsWith("/api/")) return route.fulfill({ status: 404 });
      return route.fulfill({
        path: resolve(assets, "." + (path === "/" ? "/index.html" : path)),
      });
    });
    for (const phase of reopened ? ["restart"] : ["first", "reload"]) {
      const captured = await measure(page, origin, phase);
      const { birthDate, saved, bonus, excluded } = scenario;
      console.log(
        JSON.stringify({
          variant,
          birthDate,
          saved,
          bonus,
          excluded,
          phase,
          ...captured,
          writes,
        }),
      );
      assert.equal(writes, 0);
      if (scenario.excluded) {
        for (const [screen, value] of Object.entries(captured.texts)) {
          assert.doesNotMatch(value, /[0-9]/u, screen);
          assert.match(
            captured.reasons[screen].join(" "),
            exclusionReasons[scenario.excluded],
            screen + " must show the specific reason",
          );
        }
      }
      if (phase === "first") scenario.first = captured.texts;
      else assert.deepEqual(captured.texts, scenario.first);
    }
  } finally {
    await page.close();
  }
}

const scenarios = [];
for (const birthDate of process.env.TASK_215_NEGATIVES_ONLY
  ? []
  : [true, false])
  for (const saved of [true, false])
    for (const bonus of [0, 499_999])
      scenarios.push({ birthDate, saved, bonus });

const exclusions =
  variant === "candidate2" ? Object.keys(exclusionReasons) : [];
for (const excluded of exclusions)
  scenarios.push({ birthDate: true, saved: true, bonus: 499_999, excluded });

const profile = await mkdtemp(join(tmpdir(), "task215-startup-"));
try {
  // A separate origin keeps each fixture's data isolated in the same real
  // browser profile. Exit Edge once, then use the same profile and origins.
  for (const reopened of [false, true]) {
    const context = await chromium.launchPersistentContext(profile, {
      channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
      headless: true,
      serviceWorkers: "block",
      viewport: { width: 1440, height: 900 },
    });
    try {
      for (const [index, scenario] of scenarios.entries())
        await run(context, scenario, index, reopened);
    } finally {
      await context.close();
    }
  }
} finally {
  assert.equal(dirname(await realpath(profile)), await realpath(tmpdir()));
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}

const passed = scenarios.filter((scenario) => {
  if (scenario.excluded) return false;
  const values = Object.values(scenario.first);
  return (
    values.every((value) => /^[0-9,]+円?$/u.test(value)) &&
    new Set(values.map((value) => value.replace(/円$/u, ""))).size === 1
  );
}).length;
console.log(
  JSON.stringify({ variant, positiveCasesPassing: passed, total: 8 }),
);
const expected = { main: 3, candidate1: 0, candidate2: 8 };
if (!process.env.TASK_215_NEGATIVES_ONLY)
  assert.equal(passed, expected[variant]);

if (exclusions.length > 0) {
  assert.throws(
    () =>
      businessState(
        JSON.stringify(
          fixture({
            birthDate: true,
            saved: false,
            bonus: 499_999,
            excluded: "duplicate",
          }),
        ),
      ),
    /only one active payroll plan/u,
  );
  console.log(
    JSON.stringify({
      variant,
      negativeCasesPassing: exclusions.length,
      duplicatePayrollRejected: true,
    }),
  );
}

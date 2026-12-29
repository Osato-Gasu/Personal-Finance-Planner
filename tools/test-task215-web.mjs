/* global document, getComputedStyle, window, state, localStorage, structuredClone */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { URL, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { task215History } from "../dist/test-only/migration.mjs";
import { businessState } from "../dist/test-only/sync-state.mjs";
import { applyDomainDiffsToAppState } from "../dist/test-only/diff-api.mjs";
import { appStateToLocalFirstDocument } from "../dist/test-only/local-first-projection.mjs";

const evidence = process.env.TASK_215_SCREENSHOTS;
const mock = process.env.TASK_215_MOCK;
const basedate = new Date("2026-12-29T03:00:00Z");
const origin = "https://task215.invalid";
const checks = [
  "単一勤務先・通年在籍を確認",
  "給与所得のみを確認",
  /^対象年を通じて協会けんぽ/,
];
const number = (text) => Number(text.replace(/[^0-9]/gu, ""));
const fixture = (bonus, saved) => {
  const state = task215History();
  const payroll = state.payrollPlans[0];
  const plan = state.takeHomePlans[0];
  delete state.members[0].birthDate;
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
    annualHealthInsuranceYen: 0,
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
  return state;
};

const browser = await chromium.launch({
  channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
  headless: true,
});
let completed = 0;
async function candidate(width, bonus, saved, screenshots) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.clock.setFixedTime(basedate);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    let state = fixture(bonus, saved);
    let revision = 1;
    let writes = 0;
    const operations = new Map();
    await page.route(origin + "/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/state") {
        return route.fulfill({
          json: {
            revision,
            history: [],
            savedAt: basedate.toISOString(),
            payload: JSON.stringify(state),
          },
        });
      }
      if (path === "/api/diff-state")
        return route.fulfill({
          json: {
            revision,
            state: appStateToLocalFirstDocument(state),
            tombstones: [],
            updatedAt: basedate.toISOString(),
          },
        });
      if (path.startsWith("/api/ops/")) {
        const operationId = path.split("/").at(-1);
        const newRevision = operations.get(operationId);
        return route.fulfill({
          json: {
            found: newRevision !== undefined,
            operationId,
            ...(newRevision === undefined ? {} : { newRevision }),
          },
        });
      }
      if (path === "/api/diff") {
        writes += 1;
        const { operationId, diffs, baseRevision } = request.postDataJSON();
        const applied = applyDomainDiffsToAppState(state, diffs, []);
        if (!applied.ok || baseRevision !== revision)
          return route.fulfill({ status: 422, json: { operationId } });
        state = businessState(applied.nextPayload);
        operations.set(operationId, ++revision);
        return route.fulfill({
          json: { operationId, applied: true, newRevision: revision },
        });
      }
      if (path === "/api/save") {
        writes += 1;
        state = businessState(request.postData());
        const operationId = request.headers()["x-pfp-operation-id"];
        operations.set(operationId, ++revision);
        return route.fulfill({ json: { revision } });
      }
      if (path.startsWith("/api/")) return route.fulfill({ status: 404 });
      return route.fulfill({
        path: resolve("dist/sync", "." + (path === "/" ? "/index.html" : path)),
      });
    });
    const route = async (name, selector) => {
      await page.evaluate((next) => {
        window.location.hash = next;
      }, "#/" + name);
      await page.locator(selector).first().waitFor();
    };
    const take = page.getByTestId("take-home-result-average-monthly");
    const settings = page.getByTestId("take-home-settings-summary");
    const photo = async (name, scrollToTop = true) => {
      if (!screenshots) return;
      if (scrollToTop)
        await page.locator("main").evaluate((item) => {
          item.scrollTop = 0;
          window.scrollTo(0, 0);
        });
      await page.screenshot({
        path: resolve(evidence, "candidate-" + width + "-" + name + ".png"),
        fullPage: true,
      });
    };
    const original = structuredClone(state);
    await page.goto(origin + "/#/take-home");
    await take.getByText("未計算", { exact: true }).waitFor();
    await route("budget", ".budget-figures");
    await page
      .getByTestId("household-income")
      .getByText("未計算", { exact: true })
      .waitFor();
    await page
      .getByText(/雇用条件が未確認/u)
      .first()
      .waitFor();
    await route("savings", ".month-grid");
    await page
      .getByText(/雇用条件が未確認/u)
      .first()
      .waitFor();
    await route("", ".home-flow");
    await page
      .getByText(/雇用条件が未確認/u)
      .first()
      .waitFor();
    await route("take-home", ".take-home-summary");
    await settings.click();
    for (const check of checks) await page.getByLabel(check).check();
    const annual = number(
      await page
        .getByTestId("take-home-result-annual")
        .locator("strong")
        .innerText(),
    );
    const monthly = number(await take.locator("strong").innerText());
    assert.ok(annual > 0 && monthly === Math.floor(annual / 12));
    assert.equal(
      await page.locator(".take-home-layout .step-panel").count(),
      0,
    );
    await page
      .locator(".take-home-composition")
      .getByText(/手取り /u)
      .waitFor();
    assert.equal(
      await page
        .locator(".take-home-payroll-link-summary + .take-home-composition")
        .count(),
      1,
    );
    if (saved) {
      assert.match(
        await page.locator(".take-home-premium-origins").innerText(),
        /0円（手入力）/u,
      );
      assert.match(
        await page.locator(".take-home-premium-origins").innerText(),
        /0円（生年月日なし・介護非該当の仮定）/u,
      );
      assert.equal(
        await page
          .locator(".take-home-manual-premiums .take-home-quantity")
          .count(),
        6,
      );
    }
    if (screenshots) {
      await photo("takehome-open");
      await page
        .locator(".take-home-manual-premiums")
        .locator("input")
        .first()
        .scrollIntoViewIfNeeded();
      await photo("takehome-fields", false);
      await settings.click();
      await photo("takehome-closed");
    }
    await route("budget", ".budget-figures");
    const budget = number(
      await page.getByTestId("household-income").locator("strong").innerText(),
    );
    await route("savings", ".month-grid");
    const currentRow = page.locator(".month-grid tbody tr").filter({
      has: page.getByRole("rowheader", { name: "2026-12", exact: true }),
    });
    const savings = number(await currentRow.locator("td").first().innerText());
    await route("", ".home-flow");
    const home = number(
      await page.locator(".home-flow a[href='#/take-home'] strong").innerText(),
    );
    assert.equal(budget, monthly);
    assert.equal(savings, monthly);
    assert.equal(home, monthly);
    assert.equal(writes, 0);
    assert.deepEqual(state, original);
    if (screenshots) {
      await route("payroll", ".payroll-primary-results");
      const folds = page.locator(".payroll-disclosures > details");
      assert.equal(await folds.count(), 3);
      await photo("payroll-closed");
      for (const summary of await folds.locator(":scope > summary").all())
        await summary.click();
      const style = await folds
        .locator(":scope > summary")
        .evaluateAll((nodes) =>
          nodes.map((item) => {
            const style = getComputedStyle(item);
            return [
              style.color,
              style.fontWeight,
              getComputedStyle(item, "::after").content,
              item.getBoundingClientRect().width,
              item.getBoundingClientRect().height,
            ];
          }),
        );
      assert.deepEqual(style, [style[0], style[0], style[0]]);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      await photo("payroll-open");
      await page
        .locator(".payroll-calculation-detail > summary")
        .scrollIntoViewIfNeeded();
      await photo("payroll-posting-open", false);
      if (width === 390)
        await page
          .getByRole("button", { name: "画面一覧を開く" })
          .first()
          .click();
      const nav = page
        .locator(width === 390 ? ".screen-drawer nav" : "nav:visible")
        .locator("a[aria-current='page'][href='#/payroll']")
        .first();
      await nav.waitFor();
      assert.equal(
        await nav.evaluate(
          (item) => getComputedStyle(item).borderInlineStartWidth,
        ),
        "3px",
      );
      await page.keyboard.press("Tab");
      await nav.focus();
      assert.equal(
        await nav.evaluate((item) => item.matches(":focus-visible")),
        true,
      );
      await photo("common-open", false);
      if (width === 390) await page.keyboard.press("Escape");
      else await nav.blur();
      await photo("common-closed");
    }
    if (screenshots && width === 390 && saved) {
      await route("device", ".device-theme-options");
      for (const theme of ["slate", "navy", "mono", "forest"]) {
        await page
          .locator(".device-theme-options button[data-theme='" + theme + "']")
          .click();
        assert.equal(
          await page.locator("body").getAttribute("data-theme"),
          theme,
        );
      }
      state.payrollPlans[0].baseMonthlyYen = 99_999_999_999;
      await route("payroll", ".payroll-primary-results");
      await page.reload();
      const longSalary = page.locator("#payroll-base");
      await longSalary.waitFor();
      assert.equal(await longSalary.inputValue(), "99999999999");
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      assert.ok(
        await longSalary.evaluate((item) => {
          const value = item.getBoundingClientRect();
          const unit = item.nextElementSibling.getBoundingClientRect();
          const frame = item.parentElement.getBoundingClientRect();
          return value.right <= unit.left && unit.right <= frame.right;
        }),
      );
      await photo("common-long");
      console.log(
        "TASK-215 browser: four themes and a long amount inside its input frame",
      );
    }
    assert.deepEqual(pageErrors, []);
    completed += 1;
    return { annual, monthly, budget, savings, home };
  } finally {
    await context.close();
  }
}

async function portableRoundTrip() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  });
  const legacyKey = "personal-finance-planner:state:v10";
  const storageKey = "personal-finance-planner:monthly:v1";
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.clock.setFixedTime(basedate);
    const messages = [];
    page.on("dialog", async (popup) => {
      messages.push(popup.message());
      await popup.dismiss();
    });
    const original = fixture(499_999, true);
    await page.route(origin + "/portable.html", (route) =>
      route.fulfill({ path: resolve("Personal-Finance-Planner.html") }),
    );
    await page.addInitScript(
      ({ key, initial }) => {
        if (!localStorage.getItem(key))
          localStorage.setItem(key, JSON.stringify(initial));
      },
      { key: legacyKey, initial: original },
    );
    await page.goto(origin + "/portable.html#/take-home");
    const stored = () =>
      page.evaluate(
        (key) => JSON.parse(JSON.parse(localStorage.getItem(key)).state),
        storageKey,
      );
    const advanced = page.locator("details.take-home-details").first();
    const reveal = async () => {
      if ((await advanced.getAttribute("open")) === null)
        await advanced.locator(":scope > summary").click();
    };
    const mode = page.getByRole("combobox", { name: /社会保険計算方法/u });
    const care = page.getByLabel("介護保険年額", { exact: true });
    await reveal();
    await care.waitFor();
    await mode.selectOption("kyokai-auto");
    try {
      await page.waitForFunction(
        (key) =>
          JSON.parse(JSON.parse(localStorage.getItem(key)).state)
            .takeHomePlans[0].socialInsurance.mode === "kyokai-auto",
        storageKey,
      );
    } catch (error) {
      throw new Error(
        JSON.stringify({
          messages,
          mode: await mode.inputValue(),
          errors: await page.locator(".form-error").allTextContents(),
          keys: await page.evaluate(() => Object.keys(localStorage)),
        }),
        { cause: error },
      );
    }
    await reveal();
    assert.equal(await care.count(), 0);
    assert.deepEqual(
      (await stored()).takeHomePlans[0].socialInsurance.manual,
      original.takeHomePlans[0].socialInsurance.manual,
    );
    await mode.selectOption("manual");
    await page.waitForFunction(
      (key) =>
        JSON.parse(JSON.parse(localStorage.getItem(key)).state).takeHomePlans[0]
          .socialInsurance.mode === "manual",
      storageKey,
    );
    await reveal();
    await care.waitFor();
    const entered = page.getByLabel("その他法定控除年額", { exact: true });
    await entered.fill("124");
    await entered.press("Tab");
    await page.waitForFunction(
      (key) =>
        JSON.parse(JSON.parse(localStorage.getItem(key)).state).takeHomePlans[0]
          .socialInsurance.manual.annualOtherStatutoryDeductionYen === 124,
      storageKey,
    );
    await page.reload();
    const reloaded = await stored();
    assert.deepEqual(reloaded.takeHomePlans[0].socialInsurance, {
      ...original.takeHomePlans[0].socialInsurance,
      manual: {
        ...original.takeHomePlans[0].socialInsurance.manual,
        annualOtherStatutoryDeductionYen: 124,
      },
    });
    assert.deepEqual(reloaded.payrollPlans, original.payrollPlans);
    console.log(
      "TASK-215 portable HTML: mode round trip, saved nulls and reload checked",
    );
  } finally {
    await context.close();
  }
}

async function prototype(width) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
  });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(mock).href);
    // Use the same gross inputs and insurance selection in both screenshots.
    await page.evaluate(() => {
      Object.assign(state.salary, {
        base: 285_000,
        allowance: 10_000,
        overtimeHours: 0,
        bonusYear: 499_999,
        carCommute: false,
        commuteAllowance: 0,
        gasCost: 0,
      });
      state.takehome.siMethod = "manual";
      state.takehome.siManual.health = 0;
      state.takehome.siManual.other = 123;
    });
    for (const [screen, filename] of [
      ["salary", "payroll"],
      ["takehome", "takehome"],
    ]) {
      await page.evaluate((id) => window.navigate(id), screen);
      await page.locator("main details.accordion").first().waitFor();
      await page.screenshot({
        path: resolve(
          evidence,
          "mock-" + width + "-" + filename + "-closed.png",
        ),
        fullPage: true,
      });
      for (const summary of await page
        .locator("main details.accordion > summary")
        .all())
        await summary.click();
      await page.screenshot({
        path: resolve(evidence, "mock-" + width + "-" + filename + "-open.png"),
        fullPage: true,
      });
      if (screen === "salary") {
        await page
          .locator("main details.accordion > summary")
          .last()
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: resolve(
            evidence,
            "mock-" + width + "-payroll-posting-open.png",
          ),
          fullPage: true,
        });
      }
    }
    await page.evaluate(() => window.navigate("salary"));
    await page.screenshot({
      path: resolve(evidence, "mock-" + width + "-common-closed.png"),
      fullPage: true,
    });
    if (width === 390) await page.evaluate(() => window.openMobileDrawer());
    await page.screenshot({
      path: resolve(evidence, "mock-" + width + "-common-open.png"),
      fullPage: true,
    });
  } finally {
    await context.close();
  }
}

try {
  if (evidence && mock) await mkdir(evidence, { recursive: true });
  for (const saved of [true, false]) {
    const withBonus = await candidate(
      1440,
      499_999,
      saved,
      Boolean(evidence && mock && saved),
    );
    const without = await candidate(1440, 0, saved, false);
    const delta = withBonus.monthly - without.monthly;
    assert.ok(delta > 0);
    for (const key of ["budget", "savings", "home"])
      assert.equal(withBonus[key] - without[key], delta);
    console.log(JSON.stringify({ saved, withBonus, without, delta }));
  }
  if (evidence && mock) {
    await candidate(390, 499_999, true, true);
    await portableRoundTrip();
    for (const width of [1440, 390]) await prototype(width);
  }
  console.log("TASK-215 headless scenarios passed: " + completed);
} finally {
  await browser.close();
}

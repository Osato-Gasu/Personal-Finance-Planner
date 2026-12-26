/* global document, getComputedStyle */
import { URL } from "node:url";
// Run after build:sync and node tools/build-web.mjs --synthetic.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { syntheticHistory } from "../dist/test-only/migration.mjs";
import { businessState } from "../dist/test-only/sync-state.mjs";
import { applyDomainDiffsToAppState } from "../dist/test-only/diff-api.mjs";

const browser = await chromium.launch({
  channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
  headless: true,
});
const failures = [];
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      serviceWorkers: "block",
      viewport: { width, height: 844 },
    });
    await page.clock.setFixedTime(new Date("2026-12-26T03:00:00Z"));
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let state = syntheticHistory(),
      revision = 1;
    const writes = [];
    if (width === 390) state.budget.burdenRatioBps = 5000;
    await page.route("**/*", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (["/api/save", "/api/diff"].includes(path)) writes.push(path);
      if (path === "/api/state")
        return route.fulfill({
          json: {
            revision,
            history: [],
            savedAt: new Date().toISOString(),
            payload: JSON.stringify(state),
          },
        });
      if (path === "/api/diff") {
        const { operationId, diffs, baseRevision } = request.postDataJSON();
        const applied = applyDomainDiffsToAppState(state, diffs, []);
        if (!applied.ok || baseRevision !== revision)
          return route.fulfill({ status: 422, json: { operationId } });
        state = businessState(applied.nextPayload);
        return route.fulfill({
          json: { operationId, applied: true, newRevision: ++revision },
        });
      }
      if (path === "/api/save") {
        state = businessState(request.postData());
        return route.fulfill({ json: { revision: ++revision } });
      }
      if (path.startsWith("/api/")) return route.fulfill({ status: 404 });
      return route.fulfill({
        path: "dist/sync" + (path === "/" ? "/index.html" : path),
      });
    });

    for (const [route, selector] of [
      ["payroll", ".payroll-primary-results"],
      ["take-home", ".take-home-summary"],
      ["budget", ".budget-figures"],
    ]) {
      await page.goto("https://task203.invalid/#/" + route);
      const box = page.locator(selector);
      await box.waitFor();
      console.log(
        width,
        route,
        await box.innerText(),
        await page.evaluate(() => document.documentElement.scrollWidth),
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      assert.equal(revision, 1);
      const text = await box.innerText();
      if (route === "payroll") {
        assert.ok(text.includes("3,600,000円"));
        const columns = await page
          .locator(".payroll-form")
          .evaluate(
            (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
          );
        assert.equal(columns, width === 390 ? 1 : 2);
        assert.equal(
          await page
            .locator(".payroll-form .step-panel,.payroll-details[open]")
            .count(),
          0,
        );
      }
      if (route === "take-home") {
        assert.match(text, /月平均手取り[\s\S]*年手取り[\s\S]*控除合計（年）/u);
        assert.equal(
          await page
            .getByText(/入力例|賞与の区分へ移動|計算プランを削除/u)
            .count(),
          0,
        );
      }
      if (route === "budget") assert.ok(text.includes("130,000円"));
    }
    const saved = () =>
      page.waitForResponse((r) =>
        ["/api/diff", "/api/save"].includes(new URL(r.url()).pathname),
      );
    await page.getByText("簡易集計", { exact: true }).click();
    await page.locator("[name=simple-expense]").waitFor();
    console.log(
      "simple",
      await page.locator("[name=simple-expense]").inputValue(),
    );
    assert.equal(
      await page.locator("[name=simple-expense]").inputValue(),
      "130000",
    );
    await page.getByText("詳細集計", { exact: true }).click();
    assert.equal(revision, 1);
    const confirmed = saved();
    await page.getByRole("button", { name: "折半50%" }).click();
    await page.waitForFunction(() =>
      document.querySelector(".budget-figures")?.textContent.includes("65,000"),
    );
    assert.equal((await confirmed).status(), 200);
    assert.equal(state.budget.burdenRatioBps, 5000);
    assert.equal(state.budget.burdenRatioAdopted, true);
    await page.reload();
    await page.getByText("65,000円", { exact: true }).first().waitFor();
    console.log("first adoption", { writes, revision });
    assert.deepEqual(writes, ["/api/diff"]);
    if (width === 390) {
      const field = page.locator("[name=global-share]");
      assert.equal(await field.inputValue(), "50");
      await field.fill("51");
      await field.fill("50");
      await field.press("Tab");
      // Observe the full autosave window, including a delayed flush.
      await page.waitForTimeout(1500);
      console.log("50 -> 51 -> 50, blur", { writes, revision });
      if (writes.length !== 1 || revision !== 2)
        failures.push("repeat adoption posted a write");
    }
    const rent = page.locator("[name=initial-expense-0]");
    const edited = saved();
    await rent.fill("80000");
    await rent.press("Tab");
    assert.equal((await edited).status(), 200);
    console.log("items", state.budget.items);
    assert.equal(state.budget.items.length, 1);
    await page.reload();
    await page.getByText("75,000円", { exact: true }).first().waitFor();
    const beforeMode = revision;
    await page.getByText("簡易集計", { exact: true }).click();
    const simple = await page.locator("[name=simple-expense]").inputValue();
    const figures = await page.locator(".budget-figures").innerText();
    console.log("rent=80000, reload, simple", {
      simple,
      figures,
      beforeMode,
      revision,
      writes,
      mode: state.budget.mode,
      lastSave: state.backup.lastSuccessfulSaveAt,
    });
    if (
      simple !== "130000" ||
      !figures.includes("65,000円") ||
      beforeMode !== revision ||
      state.budget.mode !== "detailed"
    )
      failures.push("lost simple preview at " + width);
    await page.getByText("詳細集計", { exact: true }).click();
    await page.getByText("75,000円", { exact: true }).first().waitFor();
    await page.goto("https://task203.invalid/#/payroll");
    const base = page.locator(".payroll-form input:visible").first();
    const paid = saved();
    await base.fill("400000");
    await base.press("Tab");
    assert.equal((await paid).status(), 200);
    console.log("payroll", state.payrollPlans[0]);
    assert.equal(state.payrollPlans[0].origin.baseMonthlyYen, "actual");
    assert.equal(
      state.payrollPlans[0].origin.taxableAllowanceMonthlyYen,
      "provisional",
    );
    await page.goto("https://task203.invalid/#/take-home");
    const updated = await page.locator(".take-home-summary").innerText();
    console.log(updated);
    assert.ok(updated.includes("311,366円"));
    await page.goto("https://task203.invalid/#/budget");
    const budget = await page.locator(".budget-figures").innerText();
    console.log(budget);
    assert.ok(budget.includes("311,366円") && budget.includes("75,000円"));
    for (const percent of ["30", "100", "0", "50.55"]) {
      const sent = saved();
      const field = page.locator("[name=global-share]");
      await field.fill(percent);
      await field.press("Tab");
      assert.equal((await sent).status(), 200);
      assert.equal(
        state.budget.burdenRatioBps,
        Math.round(Number(percent) * 100),
      );
      console.log("saved bps", state.budget.burdenRatioBps);
      await page.reload();
      await page.locator(".budget-figures").waitFor();
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}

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
const cases = [
  ["memo only", undefined, 60000, "provisional"],
  ["same amount", "60000", 60000, "actual"],
  ["clear", "", null, "provisional"],
  ["zero", "0", 0, "actual"],
];
const failed = [];
try {
  for (const [name, input, expected, origin] of cases) {
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(5000);
    try {
      let state = syntheticHistory();
      state.budget.categories = [
        {
          id: "housing",
          name: "住居",
          description: "",
          sortOrder: 0,
          active: true,
          shareMode: "inherit",
        },
      ];
      state.budget.items = [
        {
          id: "rent",
          categoryId: "housing",
          purpose: "家賃",
          kind: "living-expense",
          scope: "self",
          amountYen: 60000,
          origin: "provisional",
          cycleValue: 1,
          cycleUnit: "month",
          occurrencesPerCycle: 1,
          shareMode: "inherit",
          source: { type: "manual" },
          memo: "",
          active: true,
        },
      ];
      let revision = 1;
      await page.route("**/*", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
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
      const open = async () => {
        await page.goto("https://task202.invalid/#/budget");
        for (const label of ["住居", "家賃"])
          await page
            .locator(".budget-row > summary")
            .filter({ hasText: label })
            .click();
      };
      await open();
      const amount = page.locator('[name="expense-amount"]:visible');
      assert.equal(await amount.inputValue(), "60000");
      await amount.focus();
      if (input === undefined)
        await page.locator('[name="expense-memo"]:visible').fill("更新");
      else {
        await amount.fill("");
        if (input !== "") await amount.pressSequentially(input);
      }
      const saved = page.waitForResponse((r) =>
        ["/api/diff", "/api/save"].includes(new URL(r.url()).pathname),
      );
      await page.getByRole("button", { name: "費目編集を保存" }).click();
      assert.equal((await saved).status(), 200);
      await page.goto("about:blank");
      await open();
      const item = state.budget.items[0];
      console.log(name, {
        revision,
        amount: item.amountYen,
        origin: item.origin,
        memo: item.memo,
      });
      assert.equal(revision, 2);
      assert.equal(item.amountYen, expected);
      assert.equal(item.origin, origin);
      assert.equal(item.memo, input === undefined ? "更新" : "");
      assert.equal(
        await amount.inputValue(),
        expected === null ? "" : String(expected),
      );
    } catch (error) {
      console.error(name, error);
      failed.push(name);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
assert.deepEqual(failed, []);

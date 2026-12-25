/* global document, Event, getComputedStyle, window */
/**
 * TASK-192: compact layout of the synced household screen. Synthetic values
 * only. The layout must not save by itself, hide a value or change an amount.
 */
import assert from "node:assert/strict";

const fixed = new Date("2026-12-21T03:00:00.000Z");
const views = [
  ["fhd", 1920, 1080],
  ["phone", 390, 844],
  ["landscape", 844, 390],
  ["phone-low", 390, 500],
  // 200% zoom of a 1280×800 window.
  ["zoom", 640, 400],
];

export async function checkBudgetLayout(browser, origin, writeState, read) {
  const { upstreamHistory } = await import("../dist/test-only/migration.mjs");
  const build = (change = () => {}) => {
    const state = upstreamHistory();
    state.members[1].active = true;
    state.budgetIncomePolicies = [];
    state.incomeTargets[0].manualYen = 300_000;
    state.incomeTargets[1].manualYen = 200_000;
    const item = (id, categoryId, purpose, amountYen, more = {}) => ({
      id,
      categoryId,
      purpose,
      kind: "living-expense",
      scope: "shared",
      amountYen,
      cycleValue: 1,
      cycleUnit: "month",
      occurrencesPerCycle: 1,
      shareMode: "inherit",
      source: { type: "manual" },
      memo: "",
      active: true,
      ...more,
    });
    state.budget.categories = ["住居", "食費", "保険"].map((name, index) => ({
      id: `category-${index}`,
      name,
      description: "",
      shareMode: "inherit",
      sortOrder: index,
      active: true,
    }));
    state.budget.items = [
      item("rent", "category-0", "家賃", 90_000),
      item("food", "category-1", "食材", 40_000),
      item("insurance", "category-2", "年払い", 120_000, {
        cycleUnit: "year",
      }),
    ];
    change(state);
    return state;
  };
  const open = async (state, [width, height] = [1280, 800]) => {
    writeState(state);
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(fixed);
    const posts = [];
    page.on("request", (request) => {
      if (request.method() === "POST") posts.push(request.url());
    });
    await page.goto(origin + "/#/budget");
    await page.locator(".budget-bar").waitFor();
    return { context, page, posts };
  };
  const figures = (page) =>
    page.locator(".budget-figures strong").allTextContents();
  const row = (page, name) =>
    page.locator(".budget-row > summary").filter({ hasText: name });

  for (const [name, width, height] of views) {
    const { context, page, posts } = await open(build(), [width, height]);
    assert.deepEqual(await figures(page), [
      "500,000円",
      "140,000円",
      "360,000円",
    ]);
    assert.deepEqual(
      await page.locator(".budget-row-amount").allTextContents(),
      ["90,000円", "90,000円", "40,000円", "40,000円", "10,000円", "10,000円"],
    );
    // Only the category rows show at first.
    assert.equal(await page.locator(".budget-expense:visible").count(), 0);
    const layout = await page.evaluate(() => {
      const box = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const self = box('[name="self-income"]');
      const partner = box('[name="partner-income"]');
      return {
        side: [document.documentElement, document.querySelector("main")].some(
          (element) => element.scrollWidth > element.clientWidth,
        ),
        amount: self.width / box(".budget-person").width,
        sameRow: Math.abs(self.top - partner.top) < 1,
      };
    });
    assert.equal(layout.side, false, name);
    assert.ok(layout.amount < 0.7, JSON.stringify({ name, layout }));
    if (name === "fhd") assert.equal(layout.sameRow, true);

    // Opening everything saves nothing and hides nothing.
    await page.evaluate(() => {
      for (let round = 0; round < 4; round += 1)
        for (const item of document.querySelectorAll(
          ".budget-page details:not([open]) > summary",
        ))
          item.click();
    });
    const opened = await page.evaluate((touch) => {
      const main = document.querySelector("main");
      main.scrollTop = main.scrollHeight;
      const area = main.getBoundingClientRect();
      const small = Array.from(
        document.querySelectorAll(
          ".budget-page :is(input, select, textarea, button, summary)",
        ),
        (element) => {
          const target = element.matches("[type=checkbox], [type=radio]")
            ? element.closest("label")
            : element;
          const { width, height } = target.getBoundingClientRect();
          const text = parseFloat(getComputedStyle(element).fontSize);
          const typed = element.matches("input, select, textarea");
          return height > 0 &&
            (width < 44 || height < 43.9 || (typed && text < 16))
            ? `${element.name || element.textContent} ${width}×${height} ${text}`
            : "";
        },
      ).filter(Boolean);
      return {
        side: main.scrollWidth > main.clientWidth,
        small: touch ? small : [],
        fixed: Array.from(
          document.querySelectorAll(".budget-figures strong"),
          (element) => element.getBoundingClientRect(),
        ).every(({ top, bottom }) => top >= area.top && bottom <= area.bottom),
      };
    }, name !== "fhd");
    assert.deepEqual(opened, { side: false, small: [], fixed: true }, name);
    await page.waitForTimeout(300);
    assert.deepEqual(posts, [], name);
    await context.close();
  }

  {
    // Off folds the partner without losing the saved values, and a refused
    // value inside a fold is shown.
    const { context, page, posts } = await open(build());
    const before = read().payload;
    const partner = page.locator('[name="partner-income"]');
    await partner.fill("1.5");
    await page.getByLabel("同棲モード").uncheck();
    assert.equal(await partner.isVisible(), false);
    await page.getByRole("button", { name: "世帯設定を保存" }).click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute("name") === "partner-income",
    );
    assert.equal(await partner.isVisible(), true);
    assert.deepEqual(posts, []);
    assert.equal(read().payload, before);
    await partner.fill("200000");
    await page.getByRole("button", { name: "世帯設定を保存" }).click();
    await page.getByText("相手（同棲モードOFF・内容は保持）").waitFor();
    const saved = JSON.parse(read().payload);
    assert.equal(saved.members[1].active, false);
    assert.equal(saved.incomeTargets[1].manualYen, 200_000);
    assert.equal(posts.length, 1);
    await context.close();
  }

  {
    // Opened rows stay open across a redraw and a save; a filter lists the
    // matches in its own order and saves nothing.
    const { context, page, posts } = await open(build());
    await row(page, "食費").click();
    await row(page, "食材").click();
    await page.getByText("費目の検索・絞り込み・並び替え").click();
    await page.locator('[name="expense-sort"]').selectOption("monthly");
    assert.deepEqual(
      await page.locator(".budget-matches h5").allTextContents(),
      ["年払い", "食材", "家賃"],
    );
    await page.locator('[name="expense-sort"]').selectOption("purpose");
    assert.equal(await page.locator(".budget-matches").count(), 0);
    assert.deepEqual(posts, []);
    await row(page, "住居").click();
    await row(page, "家賃").click();
    const rentRow = page
      .locator(".budget-row")
      .filter({ has: row(page, "家賃") });
    await rentRow.locator('[name="expense-memo"]').fill("未保存のメモ");
    const amount = page
      .locator(".budget-row")
      .filter({ has: row(page, "食材") })
      .locator('[name="expense-amount"]');
    await amount.fill("41000");
    await page
      .locator(".budget-row")
      .filter({ has: row(page, "食材") })
      .getByRole("button", { name: "費目編集を保存" })
      .click();
    await page
      .getByTestId("household-expense")
      .getByText("141,000円")
      .waitFor();
    assert.equal(await amount.inputValue(), "41000");
    assert.equal(
      await rentRow.locator('[name="expense-memo"]').inputValue(),
      "未保存のメモ",
    );
    const deadline = Date.now() + 5000;
    while (posts.length === 0 && Date.now() < deadline)
      await page.waitForTimeout(50);
    assert.equal(posts.length, 1);
    await context.close();
  }

  {
    // The simple total comes first only while it is in use; the other side
    // keeps what was saved.
    const { context, page } = await open(build());
    const simple = page.getByLabel("月間世帯生活費", { exact: true });
    assert.equal(await simple.isVisible(), false);
    await page.getByRole("radio", { name: "簡易集計" }).check();
    await simple.waitFor();
    assert.equal(await row(page, "住居").isVisible(), false);
    assert.equal(JSON.parse(read().payload).budget.items.length, 3);
    await context.close();
  }

  {
    // A3a: a linked income that appears, then changes, while the screen stays.
    const plan = (change = 0) => ({
      id: "plan",
      memberId: build().members[0].id,
      targetYear: 2026,
      mode: "legacy-manual",
      manualAverageMonthlyTakeHomeYen: 250_000 + change,
      active: true,
    });
    const linked = (plans) =>
      build((state) => {
        state.takeHomePlans = plans;
        state.links = plans.map(({ id }) => ({
          id: "link",
          targetId: "budget-income-self",
          sourceType: "take-home-result",
          sourceId: id,
          field: "averageMonthlyTakeHomeYen",
          active: true,
        }));
      });
    const { context, page, posts } = await open(linked([plan()]));
    assert.deepEqual(await figures(page), [
      "450,000円",
      "140,000円",
      "310,000円",
    ]);
    writeState(linked([plan(-400_000 + 160_000)]));
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await page.getByTestId("household-income").getByText("210,000円").waitFor();
    assert.deepEqual(await figures(page), [
      "210,000円",
      "140,000円",
      "70,000円",
    ]);
    assert.deepEqual(posts, []);
    await context.close();
  }

  {
    // An automatic income without a source is never shown as 0.
    const { context, page } = await open(
      build((state) => {
        state.budgetIncomePolicies = [
          { targetId: "budget-income-self", mode: "auto-take-home" },
        ];
      }),
    );
    assert.deepEqual(await figures(page), ["未計算", "140,000円", "未計算"]);
    await page.getByText("本人：連携を解決できず未計算").waitFor();
    await context.close();
  }
  console.log("TASK-192 compact household screen: PASS");
}

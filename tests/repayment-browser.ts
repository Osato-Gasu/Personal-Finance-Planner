import { chromium, type Locator } from "playwright-core";

function check(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
}

function match(actual: string, expected: RegExp) {
  if (!expected.test(actual))
    throw new Error(`Expected ${String(expected)} in ${actual}`);
}

// Automated synthetic viewport check. It is not the formal Edge or phone test.
const launcher = new URL("../Personal-Finance-Planner.html", import.meta.url);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [320, 375]) {
    const context = await browser.newContext({
      viewport: { width, height: 812 },
    });
    const page = await context.newPage();
    const requests: string[] = [];
    const errors: string[] = [];
    page.on("request", (request) => {
      if (/^https?:/i.test(request.url())) requests.push(request.url());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(launcher.href + "#/overview");
    const fit = async () =>
      check(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
    await fit();
    const nav = page.getByRole("navigation", { name: "主要画面" });
    check(await nav.getByRole("link").count(), 6);
    const storage = () => page.evaluate(() => Object.entries(localStorage));
    const before = await storage();
    await page.getByRole("link", { name: "返済計画", exact: true }).click();
    await fit();
    const fields = async (
      root: Locator,
      values: Record<string, string | number>,
    ) => {
      for (const [name, value] of Object.entries(values))
        await root.locator(`input[name="${name}"]`).fill(String(value));
    };
    await fields(page.getByRole("group", { name: "両案の開始条件" }), {
      cutoff: "2026-02-28",
      cash: 100000,
    });
    const base = page
      .locator("details")
      .filter({ has: page.locator("summary", { hasText: "基準案の入力" }) });
    await fields(base.getByRole("group", { name: /通常月の既定値/ }), {
      income: 250000,
      living: 180000,
      nisa: 30000,
      ideco: 0,
      regularBudget: 40000,
      extraBudget: 60000,
    });
    await fields(base.getByRole("group", { name: "借入先", exact: true }), {
      name: "合成借入先".repeat(30),
      principal: 300000,
      rate: 0,
      confirmed: 0,
      accrued: 0,
      monthly: 40000,
      first: "2026-03-01",
      day: 31,
    });
    await base.getByRole("button", { name: "税引後賞与を追加" }).click();
    await fields(base.getByRole("group", { name: "税引後賞与" }), {
      date: "2026-03-05",
      amount: 100000,
    });
    await base.getByRole("button", { name: "追加返済配分を追加" }).click();
    await fields(base.getByRole("group", { name: "追加返済配分" }), {
      date: "2026-03-09",
      amount: 60000,
      loan: 1,
    });
    await page
      .getByRole("button", { name: "基準案をコピーして比較案を作る" })
      .click();
    const alternative = page
      .locator("details")
      .filter({ has: page.locator("summary", { hasText: "比較案の入力" }) });
    for (const group of ["税引後賞与", "追加返済配分"])
      await alternative
        .getByRole("group", { name: group })
        .getByRole("button", { name: "末尾の行を削除" })
        .click();
    await page.getByRole("button", { name: "月別に試算する" }).click();
    const results = page.locator(".repayment-results");
    match(await results.locator("article").nth(0).innerText(), /140,000円/);
    match(await results.locator("article").nth(1).innerText(), /100,000円/);
    match(await results.innerText(), /NISA月末残高の概算\s+未計算/);
    await page.getByLabel("表示する年月").selectOption("2026-04");
    await page.getByLabel("表示する借入先").selectOption("0");
    await fit();
    check(await storage(), before);
    const comparisonLoan = alternative.getByRole("group", {
      name: "借入先",
      exact: true,
    });
    const run = page.getByRole("button", { name: "月別に試算する" });
    const reason = page.locator(".repayment-view > [role=status]");
    for (const [field, changed, original, expected] of [
      ["principal", 299_999, 300_000, /開始元本/],
      ["confirmed", 1, 0, /確定未払利息/],
      ["accrued", 1, 0, /経過利息/],
      ["name", "別の合成借入先", "合成借入先".repeat(30), /借入先名/],
    ] as const) {
      await fields(comparisonLoan, { [field]: changed });
      await run.click();
      check(await results.count(), 0);
      match(await reason.innerText(), expected);
      await fit();
      await fields(comparisonLoan, { [field]: original });
    }
    await run.click();
    check(await results.locator("article").count(), 2);
    await comparisonLoan
      .getByRole("button", { name: "末尾の行を削除" })
      .click();
    await run.click();
    check(await results.count(), 0);
    match(await reason.innerText(), /借入先の件数/);
    check(await storage(), before);
    await page.getByRole("button", { name: "総合サマリーへ戻る" }).click();
    await page.getByRole("link", { name: "返済計画", exact: true }).click();
    check(await page.getByLabel("前月末の現預金").inputValue(), "");
    check(await storage(), before);
    check(requests, []);
    check(errors, []);
    await context.close();
    console.log(
      `TASK-051 ${String(width)}px: entry, compare, month/lender filters, no overflow, transient only, no external requests`,
    );
  }
} finally {
  await browser.close();
}

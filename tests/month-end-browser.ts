// Optional synthetic smoke test. No real origin, browser profile, or personal data.
import { readFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";

const html = readFileSync(
  new URL("../Personal-Finance-Planner.html", import.meta.url),
  "utf8",
);
const origin = "https://task-052.invalid/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const unexpected: string[] = [];
  const errors: string[] = [];
  await context.route("**/*", async (route) => {
    if (
      route.request().isNavigationRequest() &&
      route.request().url() === origin
    )
      await route.fulfill({ contentType: "text/html", body: html });
    else {
      unexpected.push(route.request().url());
      await route.abort();
    }
  });
  const tabs = [await context.newPage(), await context.newPage()] as const;
  for (const page of tabs)
    page.on("pageerror", (error) => errors.push(error.message));
  const [a, b] = tabs;
  const open = (page: Page) => page.goto(`${origin}#/overview`);
  const selectMonth = async (page: Page) => {
    await page.getByLabel("対象年月", { exact: true }).fill("2024-02");
  };
  const cash = (page: Page) => page.getByRole("group", { name: "現預金" });
  const setCash = async (page: Page, yen: string) => {
    await cash(page).getByLabel("金額（円）").fill(yen);
    await cash(page).getByLabel("出所").fill("合成明細");
    await cash(page).getByLabel("確認済み").check();
  };
  await open(a);
  await selectMonth(a);
  await setCash(a, "1000");
  await a.getByRole("button", { name: "初版を確定" }).click();
  await a.getByText("有効版 Rev1", { exact: true }).waitFor();
  await open(b);
  await selectMonth(b);
  await b.getByText("有効版 Rev1", { exact: true }).waitFor();
  await Promise.all([setCash(a, "1100"), setCash(b, "1200")]);
  for (const page of tabs) await page.getByLabel("訂正理由").fill("合成訂正");
  await Promise.all(
    tabs.map((page) =>
      page.getByRole("button", { name: "訂正版を確定" }).click(),
    ),
  );
  const expected = await Promise.all(
    tabs.map(async (page) => {
      await page
        .getByText(/有効版 Rev2|別のタブでデータが更新されました/)
        .first()
        .waitFor();
      return await page.getByText("有効版 Rev2", { exact: true }).count();
    }),
  );
  check(
    expected.reduce((sum, value) => sum + value, 0) === 1,
    "Exactly one tab must commit Rev2",
  );
  const winner = expected[0] === 1 ? a : b;
  const winnerYen = expected[0] === 1 ? "1,100" : "1,200";
  await winner
    .getByText(`現預金：${winnerYen} 円／合成明細／確認済み`)
    .waitFor();
  await winner
    .getByLabel("確定版の履歴")
    .selectOption({ label: "Rev1（旧版）" });
  await winner.getByText("現預金：1,000 円／合成明細／確認済み").waitFor();
  await winner
    .getByLabel("確定版の履歴")
    .selectOption({ label: "Rev2（有効）" });
  await winner
    .getByText(`現預金：${winnerYen} 円／合成明細／確認済み`)
    .waitFor();
  check(
    unexpected.length === 0,
    `Unexpected external requests: ${unexpected.join(", ")}`,
  );
  check(errors.length === 0, `Browser errors: ${errors.join(", ")}`);
  console.log(
    "PASS: synthetic Edge browser smoke, two-tab race, history, zero subresource requests",
  );
} finally {
  await browser.close();
}

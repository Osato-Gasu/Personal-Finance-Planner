import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { chromium } from "playwright-core";

const result = await build({
  configFile: false,
  build: {
    write: false,
    lib: {
      entry: "tests/migration-browser.ts",
      name: "migrationTest",
      formats: ["iife"],
    },
  },
});
const code = (Array.isArray(result) ? result[0] : result).output[0].code;
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) errors.push("network");
  });
  const url = pathToFileURL(resolve("Personal-Finance-Planner.html")).href;
  await page.goto(url);
  let shown = false;
  page.on("dialog", async (dialog) => {
    shown = dialog.message().includes("2026-01 有効版 second 履歴 2");
    await dialog.accept();
  });
  await page.addScriptTag({ content: code });
  assert.equal(await page.evaluate("migrationTest.run()"), true);
  assert.ok(shown);
  await page.reload();
  await page.locator("nav").first().waitFor({ timeout: 10000 });
  assert.deepEqual(errors, []);
  console.log(
    "Windows Edge file://",
    browser.version(),
    "選択・照合・二重選択拒否・取消・競合・再読込 合格。外部通信・画面エラー・コンソールエラー 0件",
  );
} finally {
  await browser.close();
}

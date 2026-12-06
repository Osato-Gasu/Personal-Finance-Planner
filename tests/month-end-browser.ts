// Optional synthetic smoke test. No real origin, browser profile, or personal data.
import { readFileSync } from "node:fs";
import { chromium, type BrowserContext, type Page } from "playwright-core";

const html = readFileSync(
  new URL("../Personal-Finance-Planner.html", import.meta.url),
  "utf8",
);
const origin = "https://task-052.invalid/";
const portable = new URL("../Personal-Finance-Planner.html", import.meta.url)
  .href;
const browser = await chromium.launch({ channel: "msedge", headless: true });
function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}
try {
  for (const file of [false, true]) await run(file);
} finally {
  await browser.close();
}

async function run(file: boolean): Promise<void> {
  const documentUrl = file ? portable : origin;
  const oldKey = file
    ? `personal-finance-planner:file-state:v1:${portable}`
    : "personal-finance-planner:state:v10";
  const newKey = file
    ? `personal-finance-planner:monthly:v1:${oldKey}`
    : "personal-finance-planner:monthly:v1";
  const context = await browser.newContext({ serviceWorkers: "block" });
  const unexpected: string[] = [];
  const errors: string[] = [];
  const guardNetwork = async (isolated: BrowserContext) => {
    await isolated.route(/^https?:\/\//, async (route) => {
      if (
        !file &&
        route.request().isNavigationRequest() &&
        route.request().url() === origin
      )
        await route.fulfill({ contentType: "text/html", body: html });
      else {
        unexpected.push(route.request().url());
        await route.abort();
      }
    });
  };
  await guardNetwork(context);
  const tabs = [await context.newPage(), await context.newPage()] as const;
  for (const page of tabs)
    page.on("pageerror", (error) => errors.push(error.message));
  const [a, b] = tabs;
  const open = (page: Page) => page.goto(`${documentUrl}#/overview`);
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
  await setCash(a, "997");
  const rawBefore = await a.evaluate(
    (key) => localStorage.getItem(key),
    newKey,
  );
  const amount = cash(a).getByLabel("金額（円）");
  const step = cash(a).locator('[data-numeric-direction="1"]');
  await amount.press("Tab");
  await step.click({ clickCount: 3 });
  check(
    (await amount.inputValue()) === "1000",
    "Repeated draft stepping must apply three local steps",
  );
  check(
    !(await cash(a).getByLabel("確認済み").isChecked()),
    "Draft amount change must clear confirmation",
  );
  check(
    (await a.evaluate((key) => localStorage.getItem(key), newKey)) ===
      rawBefore,
    "Draft steps must not write or create history",
  );
  await cash(a).getByLabel("確認済み").check();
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
  const existingRecord = await winner.evaluate(
    (key) => localStorage.getItem(key),
    newKey,
  );
  await cash(winner).locator('[data-numeric-direction="1"]').click();
  await cash(winner).locator('[data-numeric-direction="-1"]').click();
  await winner.getByText("有効版 Rev2", { exact: true }).waitFor();
  check(
    (await winner.evaluate((key) => localStorage.getItem(key), newKey)) ===
      existingRecord,
    "Draft steps modified existing history or financial data",
  );
  const failures: string[] = [];
  // Old HTML writes its original key after the new key already exists.
  const legacy = await winner.evaluate(
    ({ newKey, oldKey }) => {
      const bytes = localStorage.getItem(newKey);
      if (!bytes) throw new Error("missing synthetic new save");
      const envelope = JSON.parse(bytes) as { state: string };
      const older = JSON.parse(envelope.state) as Record<string, unknown>;
      delete older.monthEnds;
      older.activeRoute = "budget";
      const oldBytes = JSON.stringify(older);
      localStorage.setItem(oldKey, oldBytes);
      return { newer: bytes, older: oldBytes };
    },
    { newKey, oldKey },
  );
  await winner.reload();
  await selectMonth(winner);
  if (
    !(await winner
      .getByRole("heading", { name: "旧版で変更がありました" })
      .count())
  )
    failures.push("legacy writer was not detected on reload");
  else {
    await winner.getByLabel("訂正理由").fill("再開前は拒否");
    await winner.getByRole("button", { name: "訂正版を確定" }).click();
    await winner
      .getByText("書き込まずに停止しました", { exact: false })
      .waitFor();
    const both = await winner.evaluate(
      ({ newKey, oldKey }) => [
        localStorage.getItem(newKey),
        localStorage.getItem(oldKey),
      ],
      { newKey, oldKey },
    );
    check(
      both[0] === legacy.newer && both[1] === legacy.older,
      "Blocked commit changed storage bytes",
    );
    const saveNew = winner.waitForEvent("download");
    await winner
      .getByRole("button", { name: "新版を別ファイルに退避" })
      .click();
    check(
      (await saveNew).suggestedFilename() === "newer-backup.json",
      "Recovery backup missing",
    );
    await winner.getByLabel("旧版を閉じ、退避と差分確認を済ませました").check();
    await winner
      .getByRole("button", { name: "新版の履歴を保持して再開" })
      .click();
    await winner
      .getByRole("heading", { name: "旧版で変更がありました" })
      .waitFor({ state: "hidden" });
    await selectMonth(winner);
    await winner.getByText("有効版 Rev2", { exact: true }).waitFor();
    check(
      (await winner.evaluate((key) => localStorage.getItem(key), oldKey)) ===
        legacy.older,
      "Recovery changed legacy storage",
    );
    await winner.getByRole("link", { name: "設定", exact: true }).click();
    await winner.getByRole("button", { name: "通知間隔を保存" }).click();
    await winner.getByText("バックアップ通知間隔を保存しました。").waitFor();
    const preview = winner.locator('input[name="backup-import"]');
    const putJson = (json: string) =>
      preview.evaluate((input, contents) => {
        if (!(input instanceof HTMLInputElement))
          throw new Error("Missing JSON picker");
        const files = new DataTransfer();
        files.items.add(
          new File([contents], "synthetic.json", { type: "application/json" }),
        );
        input.files = files.files;
        input.dispatchEvent(new Event("change"));
      }, json);
    const beforeRestore = await winner.evaluate(
      (key) => localStorage.getItem(key),
      newKey,
    );
    const newer = JSON.parse(legacy.newer) as { state: string };
    const restoreState = JSON.parse(newer.state) as Record<string, unknown>;
    restoreState.activeRoute = "settings";
    const restoreJson = JSON.stringify(restoreState);
    await putJson(restoreJson);
    await winner.getByRole("button", { name: "復元をキャンセル" }).click();
    check(
      (await winner.evaluate((key) => localStorage.getItem(key), newKey)) ===
        beforeRestore,
      "Restore cancel changed bytes",
    );
    await putJson(restoreJson);
    await winner.getByRole("button", { name: "確認して復元" }).click();
    await winner.getByText("バックアップを復元しました。").waitFor();
    await winner.getByRole("link", { name: "総合サマリ" }).click();
    await selectMonth(winner);
    await winner.getByText("有効版 Rev2", { exact: true }).waitFor();
  }

  const draftContext = await browser.newContext({ serviceWorkers: "block" });
  await guardNetwork(draftContext);
  const same = await draftContext.newPage();
  await open(same);
  await selectMonth(same);
  await same.evaluate(() => {
    void navigator.locks.request(
      "personal-finance-planner:file-write:v1",
      () =>
        new Promise<void>((resolve) => {
          document.documentElement.dataset.task052Locked = "yes";
          document.addEventListener("task052-release", () => resolve(), {
            once: true,
          });
        }),
    );
  });
  await same.locator("html[data-task052-locked=yes]").waitFor();
  await setCash(same, "2000");
  const draft = same.getByRole("button", { name: "下書きを保存" });
  await draft.click();
  await same.getByLabel("対象年月", { exact: true }).fill("2024-03");
  await selectMonth(same);
  await setCash(same, "3000");
  const resultingDraftYen = await draft.evaluate(async (staleButton, key) => {
    const lock = "personal-finance-planner:file-write:v1";
    const read = () => {
      const raw = localStorage.getItem(key);
      if (!raw) throw new Error("missing saved draft");
      const envelope = JSON.parse(raw) as { state: string };
      const state = JSON.parse(envelope.state) as {
        monthEnds: { draft: { cash: { yen: number } } }[];
      };
      return state.monthEnds[0]?.draft.cash.yen;
    };
    document.dispatchEvent(new Event("task052-release"));
    await navigator.locks.request(lock, () => undefined);
    if (read() !== 2000) throw new Error("A did not save first");
    // Deliver a queued action from the older editor after A published.
    if (!(staleButton instanceof HTMLButtonElement))
      throw new Error("missing stale button");
    staleButton.click();
    await navigator.locks.request(lock, () => undefined);
    return read();
  }, newKey);
  if (resultingDraftYen !== 2000)
    failures.push(
      `stale B overwrote A: stored ${String(resultingDraftYen)} instead of 2000`,
    );
  check(failures.length === 0, failures.join("; "));
  await same
    .getByText("保存内容が変更されました。表示を確認して再操作してください。")
    .waitFor();
  const originalMonthEditor = await draft.elementHandle();
  await same.getByLabel("対象年月", { exact: true }).fill("2024-03");
  const changedMonth = await originalMonthEditor.evaluate(
    async (button, key) => {
      const before = localStorage.getItem(key);
      if (!(button instanceof HTMLButtonElement))
        throw new Error("missing draft button");
      button.click();
      await navigator.locks.request(
        "personal-finance-planner:file-write:v1",
        () => undefined,
      );
      const after = localStorage.getItem(key);
      if (after === before) return null;
      if (!after) throw new Error("missing saved record");
      const envelope = JSON.parse(after) as { state: string };
      const state = JSON.parse(envelope.state) as {
        monthEnds: { month: string }[];
      };
      return state.monthEnds.at(-1)?.month ?? "unexpected empty history";
    },
    newKey,
  );
  if (changedMonth)
    failures.push(`stale February editor wrote to ${changedMonth}`);
  else
    await same
      .getByText("対象年月が変わりました。表示を確認して再操作してください。")
      .waitFor();
  await originalMonthEditor.dispose();

  const recoveryContext = await browser.newContext({ serviceWorkers: "block" });
  await guardNetwork(recoveryContext);
  const latest = await recoveryContext.newPage();
  const stale = await recoveryContext.newPage();
  await open(latest);
  await selectMonth(latest);
  await setCash(latest, "1300");
  await latest.getByRole("button", { name: "初版を確定" }).click();
  await latest.getByText("有効版 Rev1", { exact: true }).waitFor();
  await latest.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({ syntheticOldWriter: true }));
  }, oldKey);
  await open(stale);
  await selectMonth(stale);
  await stale.getByText("有効版 Rev1", { exact: true }).waitFor();
  await stale
    .getByRole("heading", { name: "旧版で変更がありました" })
    .waitFor();
  await latest.reload();
  await latest.getByLabel("旧版を閉じ、退避と差分確認を済ませました").check();
  await latest
    .getByRole("button", { name: "新版の履歴を保持して再開" })
    .click();
  await latest
    .getByRole("heading", { name: "旧版で変更がありました" })
    .waitFor({ state: "hidden" });
  await selectMonth(latest);
  await setCash(latest, "1400");
  await latest.getByLabel("訂正理由").fill("合成更新");
  await latest.getByRole("button", { name: "訂正版を確定" }).click();
  await latest.getByText("有効版 Rev2", { exact: true }).waitFor();
  const outcome = Promise.any([
    stale.waitForEvent("download", { timeout: 5000 }),
    stale
      .getByText("別のタブでデータが更新されました。再読込してください。", {
        exact: true,
      })
      .waitFor({ timeout: 5000 })
      .then(() => null),
  ]);
  await stale.getByRole("button", { name: "新版を別ファイルに退避" }).click();
  const backup = await outcome;
  if (backup) {
    const location = await backup.path();
    const backupUrl = new URL("file:///");
    backupUrl.pathname = location.replaceAll("\\", "/");
    const contents = JSON.parse(readFileSync(backupUrl, "utf8")) as {
      monthEnds: { revisions: unknown[] }[];
    };
    failures.push(
      `stale backup downloaded with ${String(contents.monthEnds[0]?.revisions.length)} revision(s)`,
    );
  }
  check(failures.length === 0, failures.join("; "));
  check(
    unexpected.length === 0,
    `Unexpected external requests: ${unexpected.join(", ")}`,
  );
  check(errors.length === 0, `Browser errors: ${errors.join(", ")}`);
  console.log(
    `PASS: synthetic Edge ${file ? "file://" : "intercepted HTTPS"}, legacy block/recovery, stale draft/month/backup guarded, zero external requests`,
  );
  await draftContext.close();
  await recoveryContext.close();
  await context.close();
}

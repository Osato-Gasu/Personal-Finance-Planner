/* global localStorage */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const fixed = new Date("2026-12-21T03:00:00.000Z");
const displayYen = (value) => value.toLocaleString("ja-JP") + "円";
// The synthetic salary is below the salary-income deduction. The manual
// statutory entries total 15 and the manual resident tax is 11. Monthly
// income floors one twelfth of annual take-home independently of cash dates.
const expected = {
  initial: {
    annual: 599974,
    monthly: 49997,
    expense: 12000,
    difference: 37997,
    low: 38000,
    closing: 637974,
  },
  revised: {
    annual: 611974,
    monthly: 50997,
    expense: 16000,
    difference: 34997,
    low: 34000,
    closing: 633974,
  },
};

function initialArchive(state) {
  const href = "file:///C:/Synthetic/Personal-Finance-Planner.html";
  const entry = "personal-finance-planner:file-state:v1:" + href;
  const payload = JSON.stringify({
    version: 1,
    region: "synthetic-task163",
    entry,
    revision: 1,
    paths: { [entry]: { state: JSON.stringify(state), generation: 1 } },
    receipt: null,
    handoffClosed: false,
    source: {},
    witness: {},
    pathWitness: {},
    retiredWitness: [],
    recovery: null,
  });
  return {
    href,
    bytes: Buffer.from(
      JSON.stringify({
        format: "personal-finance-planner:portable-archive:v1",
        payload,
        sha256: createHash("sha256").update(payload).digest("hex"),
      }),
    ),
  };
}

export async function checkUpstreamChain(browser, origin, readState) {
  const { upstreamHistory } = await import("../dist/test-only/migration.mjs");
  const archive = initialArchive(upstreamHistory());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(fixed);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const getState = () => JSON.parse(readState().payload);
  const navigate = async (name) => {
    await page.getByRole("link", { name, exact: true }).click();
    await page
      .locator("#status")
      .filter({ hasText: /^確定済み$/u })
      .waitFor();
  };
  const confirmedWrite = async (trigger, action = "save") => {
    const base = readState()?.revision ?? 0;
    const request = page.waitForRequest(
      (item) =>
        item.url() === origin + "/api/" + action && item.method() === "POST",
    );
    const retrieved = page.waitForResponse(
      async (response) =>
        response.url() === origin + "/api/state" &&
        response.ok() &&
        (await response.json())?.revision === base + 1,
    );
    const [sent, confirmation] = await Promise.all([
      request,
      retrieved,
      trigger(),
    ]).catch(async (cause) => {
      const alerts = await page
        .locator('#status, [role="alert"]')
        .allTextContents();
      throw Error("保存要求を観測できません。" + alerts.join(" "), { cause });
    });
    assert.equal(sent.headers()["if-match"], '"' + base + '"');
    await page
      .getByText("確定版 " + (base + 1), { exact: false })
      .first()
      .waitFor();
    assert.equal(readState().revision, base + 1);
    if (action === "save") {
      const operation = sent.postDataJSON().cashflow?.operation ?? {
        id: sent.headers()["x-pfp-operation-id"],
        revision: base + 1,
      };
      if (operation.id) {
        assert.deepEqual(
          readState().operation ?? getState().cashflow.operation,
          operation,
        );
        const returned = await confirmation.json();
        assert.deepEqual(
          returned.operation ??
            JSON.parse(returned.payload).cashflow?.operation,
          operation,
        );
      }
    }
  };
  const confirm = async (name) => {
    const opening = page.waitForEvent("dialog");
    const click = button(name).click();
    await (await opening).accept();
    await click;
  };
  const output = async (tab, key, amount) => {
    const row = tab.getByTestId(key);
    await row.getByText(displayYen(amount), { exact: true }).waitFor();
  };
  const takeHome = async (tab, values) => {
    await output(tab, "take-home-result-annual", values.annual);
    await output(tab, "take-home-result-average-monthly", values.monthly);
  };
  const budget = async (values) => {
    await output(page, "household-income", values.monthly);
    await output(page, "household-expense", values.expense);
    await output(page, "household-remaining", values.difference);
  };
  const cash = async (values, day = "2026-12-24") => {
    const table = page.getByRole("table", { name: "2026-12 の収支" });
    const expenses = table.getByRole("row").filter({ hasText: "生活費" });
    assert.equal(await expenses.count(), 1);
    assert.equal(await table.getByRole("row").count(), 3);
    await table
      .getByRole("row")
      .filter({ hasText: "給与" })
      .getByText("+" + expected.initial.annual.toLocaleString("ja-JP"), {
        exact: true,
      })
      .waitFor();
    await expenses
      .getByText("−" + values.expense.toLocaleString("ja-JP"), { exact: true })
      .waitFor();
    await expenses
      .getByText(values.low.toLocaleString("ja-JP"), { exact: true })
      .waitFor();
    await page
      .getByText(`最低 ${displayYen(values.low)}（${day}）`, {
        exact: true,
      })
      .waitFor();
    await page
      .getByText(`月初 50,000円 ／ 月末 ${displayYen(values.closing)}`, {
        exact: true,
      })
      .waitFor();
  };
  try {
    await page.goto(origin + "/");
    await field("移行元").setInputFiles({
      name: "synthetic.json",
      mimeType: "application/json",
      buffer: archive.bytes,
    });
    await button("選択したファイルを確認").click();
    await button(archive.href).click();
    await field("確定履歴の総件数").fill("0");
    await confirmedWrite(
      () => button("件数と履歴を照合済み・一度だけ取り込む").click(),
      "import",
    );
    assert.equal(getState().payrollPlans.length, 0);
    assert.equal(getState().takeHomePlans.length, 0);
    assert.equal(getState().budget.items.length, 0);
    assert.equal(getState().budget.simpleMonthlyExpenseYen, 0);
    assert.equal(getState().cashflow, undefined);

    await navigate("給与計算");
    await page.locator("#payroll-base").fill("50000");
    await confirmedWrite(() => page.locator(".payroll-submit").click());
    const payrollId = getState().payrollPlans[0].id;
    await navigate("手取り計算");
    await confirmedWrite(() => confirm("この給与連携を保存"));
    assert.equal(
      getState().takeHomeCompensationBindings[0].payrollPlanId,
      payrollId,
    );
    const advanced = page.locator("details.take-home-details");
    const openAdvanced = async () => {
      if ((await advanced.getAttribute("open")) === null)
        await advanced.locator(":scope > summary").click();
    };
    await openAdvanced();
    await confirmedWrite(() =>
      advanced
        .getByRole("combobox", { name: /社会保険計算方法/ })
        .selectOption("manual"),
    );
    for (const [name, value] of [
      ["健康保険年額", "1"],
      ["介護保険年額", "2"],
      ["子ども・子育て支援金年額", "3"],
      ["厚生年金年額", "4"],
      ["雇用保険年額", "5"],
    ]) {
      await openAdvanced();
      await field(name).fill(value);
      await confirmedWrite(() => field(name).press("Tab"));
    }
    await openAdvanced();
    await confirmedWrite(() => field("住民税年額を入力する").check());
    await openAdvanced();
    await field("住民税年額").fill("11");
    await confirmedWrite(() => field("住民税年額").press("Tab"));
    await takeHome(page, expected.initial);

    const old = await browser.newPage();
    try {
      const legacyHtml = await readFile(
        process.env.PFP_LEGACY_BASELINE_HTML ?? "Personal-Finance-Planner.html",
      );
      await old.route(origin + "/legacy.html", (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: legacyHtml,
        }),
      );
      await old.clock.setFixedTime(fixed);
      await old.addInitScript(
        (saved) =>
          localStorage.setItem("personal-finance-planner:state:v10", saved),
        readState().payload,
      );
      await old.goto(origin + "/legacy.html#/take-home");
      await takeHome(old, expected.initial);
    } finally {
      await old.close();
    }

    await navigate("家計簿");
    await confirmedWrite(() =>
      page.getByRole("radio", { name: "簡易集計" }).check(),
    );
    const expense = async (value) => {
      await field("月間世帯生活費").fill(String(value));
      await confirmedWrite(() => button("簡易生活費を保存").click());
    };
    await expense(expected.initial.expense);
    await budget(expected.initial);
    await page.getByText("収支表への生活費の計上日", { exact: true }).click();
    await field("生活費を反映する月").fill("2026-12");
    await field("生活費 12,000円の支払日").fill("2026-12-24");
    await confirmedWrite(() => button("生活費の計上予定を保存").click());

    await navigate("給与計算");
    await page
      .getByText("収支表への手取りの計上日と内訳", { exact: true })
      .click();
    await field("計上元の手取り計画").selectOption({ label: "2026年の手取り" });
    await button("支給日を追加").click();
    await field("実際の入金予定日").fill("2026-12-29");
    await field("この支給の手取り（円）").fill(String(expected.initial.annual));
    await confirmedWrite(() => button("手取りの計上予定を保存").click());

    await navigate("貯金表");
    await button("計算条件").click();
    await field("開始残高の参照").selectOption("manual");
    await field("基準日（当日終了時）").fill("2026-11-30");
    await field("開始残高（円）").fill("50000");
    await confirmedWrite(() => confirm("保存内容を確認"));
    await field("給与・手取り 2026").check();
    await field("生活費 2026-12").check();
    await field("既存の収支行との重複を確認しました").check();
    await button("上流の連携内容を確認").click();
    await confirmedWrite(() => confirm("表示した上流の連携内容を保存"));
    const approved = getState().cashflow.link.sources;
    assert.equal(getState().cashflow.repaymentPlans.length, 0);
    assert.equal(getState().cashflow.link.planId, undefined);
    await cash(expected.initial);

    await navigate("給与計算");
    await page.locator("#payroll-base").fill("49000");
    await page.locator("#payroll-annual-bonus").fill("12000");
    await confirmedWrite(() => page.locator(".payroll-submit").click());
    await navigate("手取り計算");
    await takeHome(page, expected.initial);
    await navigate("貯金表");
    await page.getByText(/給与・手取りの計上予定が要確認/).waitFor();
    await cash(expected.initial);
    assert.deepEqual(getState().cashflow.link.sources, approved);

    await navigate("給与計算");
    await page.locator("#payroll-base").fill("50000");
    await confirmedWrite(() => page.locator(".payroll-submit").click());
    await navigate("手取り計算");
    await takeHome(page, expected.revised);
    await navigate("家計簿");
    await expense(expected.revised.expense);
    await budget(expected.revised);
    await navigate("貯金表");
    await page.getByText(/承認済みの版を表示中/).waitFor();
    await cash(expected.revised);
    const latest = getState().cashflow;
    const salary = latest.schedules.find(({ kind }) => kind === "salary");
    assert.deepEqual(
      latest.link.sources.find(({ id }) => id === salary.id),
      approved.find(({ id }) => id === salary.id),
    );
    assert.notDeepEqual(latest.link.sources, approved);

    await navigate("家計簿");
    await page.getByText("収支表への生活費の計上日", { exact: true }).click();
    await field("生活費を反映する月").fill("2026-12");
    await field("生活費 16,000円の支払日").fill("2026-12-25");
    await confirmedWrite(() => button("生活費の計上予定を保存").click());
    assert.deepEqual(getState().cashflow.link.sources, latest.link.sources);
    await navigate("貯金表");
    await page.getByText(/生活費の計上予定が要確認/).waitFor();
    await cash(expected.revised);
    await field("既存の収支行との重複を確認しました").check();
    await button("上流の連携内容を確認").click();
    await confirmedWrite(() => confirm("表示した上流の連携内容を保存"));
    assert.notDeepEqual(getState().cashflow.link.sources, latest.link.sources);
    assert.deepEqual(
      getState().cashflow.link.sources.find(({ id }) => id === salary.id),
      latest.link.sources.find(({ id }) => id === salary.id),
    );
    await cash(expected.revised, "2026-12-25");
    const revision = readState().revision;
    await page.reload();
    await page.getByText("確定版 " + revision).waitFor();
    await cash(expected.revised, "2026-12-25");
    await navigate("手取り計算");
    await takeHome(page, expected.revised);
    await navigate("家計簿");
    await budget(expected.revised);
    assert.equal(
      getState().takeHomeCompensationBindings[0].payrollPlanId,
      payrollId,
    );
    console.log(
      "upstream chain: import, legacy parity, verified saves, approved cashflow and reload OK",
    );
  } finally {
    await page.close();
  }
}

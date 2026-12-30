/* global document, getComputedStyle, localStorage, structuredClone, URL, window */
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

/** Confirm the current calculation in this browser visit, without saving. */
export async function confirmScreenEligibility(page, close = true) {
  const settings = page.getByTestId("take-home-settings-summary");
  const inputs = [
    page.getByLabel("単一勤務先・通年在籍を確認", { exact: true }),
    page.getByLabel("給与所得のみを確認", { exact: true }),
    page.getByLabel(/^対象年を通じて協会けんぽ/u),
  ];
  await settings.waitFor();
  if ((await inputs[2].count()) === 0) return;
  if (!(await inputs[2].isVisible())) await settings.click();
  for (const input of inputs) await input.check();
  if (close) await settings.click();
}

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

export async function checkInitialIncomeChain(
  browser,
  origin,
  readState,
  readLocal,
  scenario,
  monthlyYen,
  needsEligibility = false,
) {
  const before = structuredClone(readState());
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(fixed);
  const writes = [];
  page.on("request", (request) => {
    if (request.method() === "POST") writes.push(request.url());
  });
  const total = (label) =>
    page.locator(".plan-band span").filter({ hasText: label });
  const home = (label) =>
    page.locator(".home-flow a").filter({ hasText: label });
  const navigate = (name) =>
    page.getByRole("link", { name, exact: true }).click();
  try {
    const monthly = displayYen(monthlyYen);
    const expense = displayYen(130000);
    const remaining = displayYen(monthlyYen - 130000);
    await page.goto(origin);
    await navigate("ホーム");
    if (needsEligibility) {
      await home("月手取り").getByText(monthly, { exact: true }).waitFor();
      await navigate("手取り計算");
      await confirmScreenEligibility(page);
      await navigate("ホーム");
    }
    await home("配分後の貯金額")
      .getByText(remaining, { exact: true })
      .waitFor();
    await home("月手取り").getByText(monthly, { exact: true }).waitFor();
    assert.deepEqual((await readLocal(page)).pending, []);
    await navigate("手取り計算");
    await page
      .getByTestId("take-home-result-average-monthly")
      .getByText(monthly, { exact: true })
      .waitFor();
    assert.equal(await page.getByText("給与から", { exact: true }).count(), 0);
    const board = page.locator("#details");
    assert.equal(
      await board.evaluate((item) => getComputedStyle(item).backgroundColor),
      "rgba(0, 0, 0, 0)",
    );
    await navigate("給与計算");
    const label = page.locator(".payroll-result-label-trigger").first();
    assert.equal(
      await label.evaluate((item) => getComputedStyle(item).backgroundColor),
      "rgba(0, 0, 0, 0)",
    );
    await navigate("NISA計画");
    await page.locator(".nisa-simulator-chart svg[role=img]").waitFor();
    const assumption = page.getByText(
      "成人を想定した表示（計画に反映しません）",
    );
    const profileHasBirthDate = Boolean(
      JSON.parse(before.payload).members[0].birthDate,
    );
    assert.equal(await assumption.isVisible(), !profileHasBirthDate);
    assert.equal(
      (await page.locator(".nisa-simulator-chart svg").count()) > 0,
      true,
    );
    assert.equal(
      await page.getByText("NISAを試算する", { exact: true }).count(),
      0,
    );
    await page.reload();
    await page.locator(".nisa-simulator-chart svg[role=img]").waitFor();
    assert.equal(await assumption.isVisible(), !profileHasBirthDate);
    await navigate("家計簿");
    for (const [key, value] of [
      ["household-income", monthly],
      ["household-expense", expense],
      ["household-remaining", remaining],
    ]) {
      await page.getByTestId(key).getByText(value, { exact: true }).waitFor();
    }
    await navigate("貯金表");
    await total("当月の純増額").getByText(remaining, { exact: true }).waitFor();
    assert.deepEqual(writes, []);
    assert.deepEqual((await readLocal(page)).pending, []);
    assert.deepEqual(readState(), before);
    console.log("TASK-213 initial income chain: PASS (" + scenario + ")");
  } finally {
    await context.close();
  }
}

export async function checkMissingPayrollChain(
  browser,
  origin,
  readState,
  readLocal,
) {
  const before = structuredClone(readState());
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(fixed);
    const writes = [];
    page.on("request", (request) => {
      if (request.method() === "POST") writes.push(request.url());
    });
    const navigate = (name) =>
      page.getByRole("link", { name, exact: true }).click();
    await page.goto(origin);
    await navigate("手取り計算");
    await page
      .getByTestId("take-home-result-average-monthly")
      .getByText("未計算", { exact: true })
      .waitFor();
    assert.equal(
      await page.getByTestId("take-home-payroll-link-summary").count(),
      0,
    );
    await navigate("家計簿");
    await page
      .getByTestId("household-expense")
      .getByText("185,000円", { exact: true })
      .waitFor();
    await page
      .getByTestId("household-income")
      .getByText("未計算", { exact: true })
      .waitFor();
    await navigate("貯金表");
    await page
      .getByText(/残高の試算には未計算の手取りを含めていません/)
      .waitFor();
    const homeAmount = page
      .locator(".home-flow a")
      .filter({ hasText: "配分後の貯金額" })
      .getByText("未計算", { exact: true });
    await navigate("ホーム");
    await homeAmount.waitFor();
    await page.reload();
    await navigate("ホーム");
    await homeAmount.waitFor();
    assert.deepEqual(writes, []);
    assert.deepEqual((await readLocal(page)).pending, []);
    assert.deepEqual(readState(), before);
    console.log(
      "TASK-214 existing ledger without payroll: PASS (no income, no writes)",
    );
  } finally {
    await context.close();
  }
}

export async function checkUpstreamChain(browser, origin, readState) {
  const { upstreamHistory } = await import("../dist/test-only/migration.mjs");
  const archive = initialArchive(upstreamHistory());
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(fixed);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const getState = () => JSON.parse(readState().payload);
  const waitConfirmed = () =>
    page.waitForFunction(() => {
      const stateEl = document.querySelector(
        "#nav-sync-status .nav-sync-state",
      );
      const statusEl = document.querySelector("#status");
      const visible = Boolean(
        stateEl &&
        stateEl.getBoundingClientRect().width > 0 &&
        stateEl.getBoundingClientRect().height > 0 &&
        window.getComputedStyle(stateEl).visibility !== "hidden",
      );
      return (
        stateEl?.textContent === "自動同期" &&
        visible &&
        Boolean(statusEl && statusEl.hidden && statusEl.textContent === "")
      );
    });
  const waitVersion = (revision) =>
    page.waitForFunction((expected) => {
      const meta = document.querySelector("#nav-sync-status .nav-sync-meta");
      const visible = Boolean(
        meta &&
        meta.getBoundingClientRect().width > 0 &&
        meta.getBoundingClientRect().height > 0 &&
        window.getComputedStyle(meta).visibility !== "hidden",
      );
      // TASK-176: the take-home screen leaves the date and version hidden.
      const shown = !document.querySelector(".take-home-summary");
      return Boolean(
        meta?.textContent?.endsWith("・ v" + expected) && visible === shown,
      );
    }, revision);
  const navigate = async (name) => {
    await page.getByRole("link", { name, exact: true }).click();
    await waitConfirmed();
  };
  const confirmedDiffWrite = async (
    trigger,
    expectedBaseMonthlyYen,
    { reloadAfter = true, planId, expectedAnnualBonusYen } = {},
  ) => {
    const base = readState()?.revision ?? 0;
    const request = page.waitForRequest(
      (item) => item.url() === origin + "/api/diff" && item.method() === "POST",
    );
    const response = page.waitForResponse(
      (item) =>
        item.url() === origin + "/api/diff" &&
        item.request().method() === "POST" &&
        item.ok(),
    );
    const [sent, replied] = await Promise.all([request, response, trigger()]);
    assert.equal(sent.headers()["if-match"], '"' + base + '"');
    const body = sent.postDataJSON();
    assert.ok(body.operationId);
    assert.equal(body.baseRevision, base);
    assert.ok(Array.isArray(body.diffs) && body.diffs.length > 0);
    const payrollDiffs = body.diffs.filter(
      (d) => d.domain === "payroll" && d.op === "set" && d.value?.id,
    );
    assert.ok(payrollDiffs.length > 0, "expected payroll set diff");
    const targetDiff = planId
      ? payrollDiffs.find((d) => d.value.id === planId)
      : payrollDiffs[0];
    assert.ok(targetDiff, "expected target payroll plan diff");
    assert.equal(targetDiff.value.baseMonthlyYen, expectedBaseMonthlyYen);
    if (expectedAnnualBonusYen !== undefined) {
      const bonusTotal = (targetDiff.value.bonuses ?? []).reduce(
        (sum, b) => sum + (b.grossYen ?? 0),
        0,
      );
      assert.equal(bonusTotal, expectedAnnualBonusYen);
    }
    const data = await replied.json();
    assert.equal(data.newRevision, base + 1);
    assert.equal(readState().revision, base + 1);
    assert.equal(readState().operation?.id, body.operationId);
    for (const diff of payrollDiffs) {
      const stored = getState().payrollPlans.find(
        (p) => p.id === diff.value.id,
      );
      assert.deepEqual(stored, diff.value);
    }
    await waitVersion(base + 1);
    await waitConfirmed();
    if (reloadAfter) {
      await page.reload();
      await waitVersion(base + 1);
      await waitConfirmed();
      assert.equal(
        await page.locator("#payroll-base").inputValue(),
        String(expectedBaseMonthlyYen),
      );
      if (expectedAnnualBonusYen !== undefined) {
        assert.equal(
          await page.locator("#payroll-annual-bonus").inputValue(),
          String(expectedAnnualBonusYen),
        );
      }
    }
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
    await waitVersion(base + 1);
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
  const confirmedTakeHomeDiff = async (trigger, verify) => {
    const base = readState().revision;
    const request = page.waitForRequest(
      (item) => item.url() === origin + "/api/diff" && item.method() === "POST",
    );
    const response = page.waitForResponse(
      (item) => item.url() === origin + "/api/diff" && item.ok(),
    );
    const [sent, replied] = await Promise.all([request, response, trigger()]);
    const body = sent.postDataJSON();
    assert.equal(sent.headers()["if-match"], '"' + base + '"');
    assert.equal(body.baseRevision, base);
    assert.ok(body.operationId);
    assert.ok(body.diffs.some((diff) => diff.domain === "take-home"));
    assert.equal((await replied.json()).newRevision, base + 1);
    await waitVersion(base + 1);
    await waitConfirmed();
    verify(getState().takeHomePlans[0]);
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
  const openSavingsContent = async () => {
    const details = page
      .locator("details")
      .filter({
        has: page.locator("summary", { hasText: "収支の明細・取り込み・連携" }),
      })
      .first();
    if ((await details.getAttribute("open")) === null)
      await details.locator(":scope > summary").click();
  };
  const cash = async (values, day = "2026-12-24") => {
    await openSavingsContent();
    const table = page.getByRole("table", { name: "2026-12 の収支" });
    await table.waitFor();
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
    await confirmedDiffWrite(
      () => page.locator("#payroll-base").fill("50000"),
      50000,
    );
    const payrollId = getState().payrollPlans[0].id;
    await navigate("手取り計算");
    await confirmScreenEligibility(page, false);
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
    const insuranceMode = advanced.getByRole("combobox", {
      name: /社会保険計算方法/,
    });
    await confirmedTakeHomeDiff(
      () => insuranceMode.selectOption("manual"),
      (plan) => assert.equal(plan.socialInsurance.mode, "manual"),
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
      await confirmedTakeHomeDiff(
        () => field(name).press("Tab"),
        (plan) =>
          assert.ok(
            Object.values(plan.socialInsurance.manual).includes(Number(value)),
          ),
      );
    }
    await openAdvanced();
    await confirmedTakeHomeDiff(
      () => field("住民税年額を入力する").check(),
      (plan) => assert.equal(plan.residentTax.mode, "manual-annual"),
    );
    await openAdvanced();
    await field("住民税年額").fill("11");
    await confirmedTakeHomeDiff(
      () => field("住民税年額").press("Tab"),
      (plan) => assert.ok(JSON.stringify(plan).includes("11")),
    );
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
    const modeRevision = readState().revision;
    await page.getByRole("radio", { name: "簡易集計" }).check();
    assert.equal(
      await page.getByRole("radio", { name: "簡易集計" }).isChecked(),
      true,
    );
    assert.equal(readState().revision, modeRevision);
    const expense = async (value) => {
      const input = field("月間生活費（負担割合の適用前）");
      await input.fill(String(value));
      await confirmedWrite(() => input.press("Tab"));
      assert.equal(getState().budget.simpleMonthlyExpenseYen, value);
    };
    await expense(expected.initial.expense);
    await budget(expected.initial);
    await page
      .locator(".budget-section > summary", {
        hasText: "手取り連携・計上日の設定",
      })
      .click();
    await field("生活費を反映する月").fill("2026-12");
    await field("生活費 12,000円の支払日").fill("2026-12-24");
    await confirmedWrite(() => button("生活費の計上予定を保存").click());

    await navigate("給与計算");
    await page.locator(".payroll-calculation-detail > summary").click();
    await field("計上元の手取り計画").selectOption({ label: "2026年の手取り" });
    await button("支給日を追加").click();
    await field("実際の入金予定日").fill("2026-12-29");
    await field("この支給の手取り（円）").fill(String(expected.initial.annual));
    await confirmedWrite(() => button("手取りの計上予定を保存").click());

    await navigate("貯金表");
    const savingsSettings = page
      .locator("details")
      .filter({
        has: page.locator("summary", { hasText: "計算条件" }),
      })
      .first();
    if ((await savingsSettings.getAttribute("open")) === null)
      await savingsSettings.locator(":scope > summary").click();
    await field("開始残高の参照").selectOption("manual");
    if ((await savingsSettings.getAttribute("open")) === null)
      await savingsSettings.locator(":scope > summary").click();
    await savingsSettings
      .locator("label")
      .filter({ hasText: "開始残高（円）" })
      .locator("input")
      .fill("50000");
    await savingsSettings
      .locator("label")
      .filter({ hasText: "警告ライン（円）" })
      .locator("input")
      .fill("0");
    if ((await savingsSettings.getAttribute("open")) === null)
      await savingsSettings.locator(":scope > summary").click();
    await field("基準日（当日終了時）").fill("2026-11-30");
    await confirmedWrite(() => field("基準日（当日終了時）").press("Tab"));
    assert.deepEqual(getState().savingsScenarios[0].opening, {
      mode: "manual",
      date: "2026-11-30",
      yen: 50000,
    });
    await page.getByText("収支の明細・取り込み・連携", { exact: true }).click();
    await page.getByText("予算・給与・返済の取り込み", { exact: true }).click();
    await button(
      "予算（月額支出） " + displayYen(expected.initial.expense) + " を反映",
    ).click();
    await field("適用月").last().fill("2026-12");
    await field("計上日（1〜31）").fill("23");
    await confirmedWrite(() => confirm("保存内容を確認"));
    await page.getByText("収支の明細・取り込み・連携", { exact: true }).click();
    await field("給与・手取り 2026").check();
    await field("生活費 2026-12").check();
    await field("既存の収支行との重複を確認しました").check();
    await button("上流の連携内容を確認").click();
    await confirmedWrite(() => confirm("表示した上流の連携内容を保存"));
    const approved = getState().cashflow.link.sources;
    const oldBudgetRule = getState().savingsScenarios[0].imports[0].ruleId;
    assert.deepEqual(getState().cashflow.link.stops, [
      { month: "2026-12", ruleIds: [oldBudgetRule], singleIds: [] },
    ]);
    assert.equal(getState().cashflow.repaymentPlans.length, 0);
    assert.equal(getState().cashflow.link.planId, undefined);
    await cash(expected.initial);

    await navigate("給与計算");
    await confirmedDiffWrite(
      async () => {
        await page.locator("#payroll-base").fill("49000");
        await page.locator("#payroll-annual-bonus").fill("12000");
      },
      49000,
      { planId: payrollId, expectedAnnualBonusYen: 12000 },
    );
    await navigate("手取り計算");
    await takeHome(page, expected.initial);
    await navigate("貯金表");
    await openSavingsContent();
    await page.getByText(/給与・手取りの計上予定が要確認/).waitFor();
    await cash(expected.initial);
    assert.deepEqual(getState().cashflow.link.sources, approved);

    await navigate("給与計算");
    await confirmedDiffWrite(
      () => page.locator("#payroll-base").fill("50000"),
      50000,
      { planId: payrollId },
    );
    await navigate("手取り計算");
    await takeHome(page, expected.revised);
    await navigate("家計簿");
    await expense(expected.revised.expense);
    await budget(expected.revised);
    await navigate("貯金表");
    await openSavingsContent();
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
    await page
      .locator(".budget-section > summary", {
        hasText: "手取り連携・計上日の設定",
      })
      .click();
    await field("生活費を反映する月").fill("2026-12");
    await field("生活費 16,000円の支払日").fill("2026-12-25");
    await confirmedWrite(() => button("生活費の計上予定を保存").click());
    assert.deepEqual(getState().cashflow.link.sources, latest.link.sources);
    await navigate("貯金表");
    await openSavingsContent();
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
    await waitVersion(revision);
    await cash(expected.revised, "2026-12-25");
    await navigate("手取り計算");
    await takeHome(page, expected.revised);
    await navigate("家計簿");
    await budget(expected.revised);
    assert.equal(
      getState().takeHomeCompensationBindings[0].payrollPlanId,
      payrollId,
    );
    await navigate("給与計算");
    await page.locator(".payroll-calculation-detail > summary").click();
    await field("計上元の手取り計画").selectOption({ label: "2026年の手取り" });
    await field("この支給の手取り（円）").fill(String(expected.revised.annual));
    await confirmedWrite(() => button("手取りの計上予定を保存").click());
    await navigate("返済計画");
    await button("＋ 借入先を追加").click();
    await page.getByText("計算条件", { exact: true }).click();
    await field("計画名").fill("合成返済");
    await field("開始基準日（月末・JST）").fill("2026-11-30");
    await field("借入先の名前").fill("合成借入先");
    await field("開始元本（円）").fill("300");
    await field("開始元本（円）").blur();
    const loanDetails = page
      .locator("details")
      .filter({
        has: page.locator("summary", { hasText: "利息・返済日・月別設定" }),
      })
      .first();
    if ((await loanDetails.getAttribute("open")) === null)
      await loanDetails.locator(":scope > summary").click();
    await field("初回定例返済日").fill("2026-12-28");
    await field("毎月の返済日（1〜31）").fill("28");
    await field("毎月の返済設定額（円）").fill("150");
    await confirmedWrite(() => field("毎月の返済設定額（円）").press("Tab"));
    await navigate("貯金表");
    await cash(expected.revised, "2026-12-25");
    const beforeRepayment = readState();
    const beforeLink = getState().cashflow.link;
    assert.equal(beforeLink.planId, undefined);
    assert.deepEqual(beforeLink.stops, [
      { month: "2026-12", ruleIds: [oldBudgetRule], singleIds: [] },
    ]);
    assert.equal(getState().cashflow.nisaLink, undefined);
    await page.getByText("既存の収支行との対応を確認", { exact: true }).click();
    await field("返済を含む行を確認しました").check();
    await button("連携内容を確認").click();
    await page
      .getByText(
        "2026-12 最低 " +
          displayYen(expected.revised.low) +
          " → " +
          displayYen(expected.revised.low - 150),
        { exact: true },
      )
      .waitFor();
    await page
      .getByText(
        "月末現金 " +
          displayYen(expected.revised.closing) +
          " → " +
          displayYen(
            expected.revised.closing +
              expected.revised.annual -
              expected.initial.annual -
              150,
          ),
        { exact: true },
      )
      .first()
      .waitFor();
    assert.strictEqual(readState(), beforeRepayment);
    await confirmedWrite(() => confirm("表示した連携内容を保存"));
    assert.equal(
      getState().cashflow.link.planId,
      getState().cashflow.repaymentPlans[0].id,
    );
    assert.deepEqual(
      getState().cashflow.link.sources.filter(({ id }) => id !== salary.id),
      beforeLink.sources.filter(({ id }) => id !== salary.id),
    );
    assert.notDeepEqual(
      getState().cashflow.link.sources.find(({ id }) => id === salary.id),
      beforeLink.sources.find(({ id }) => id === salary.id),
    );
    assert.deepEqual(getState().cashflow.link.stops, beforeLink.stops);
    // Same-screen /api/diff -> /api/save regression: editing payroll via /api/diff
    // then saving cashflow source on #/payroll without navigating must NOT roll back payroll.
    await navigate("給与計算");
    const sameScreenSalary = 325000;
    await confirmedDiffWrite(
      async () => {
        const baseInput = page
          .getByRole("spinbutton", { name: /基本給/ })
          .first();
        await baseInput.fill(String(sameScreenSalary));
        await baseInput.blur();
      },
      sameScreenSalary,
      { reloadAfter: false, planId: payrollId },
    );
    await page.locator(".payroll-calculation-detail > summary").click();
    await field("計上元の手取り計画").selectOption({ label: "2026年の手取り" });
    await confirmedWrite(() => button("手取りの計上予定を保存").click());
    assert.equal(
      getState().payrollPlans.find((p) => p.id === payrollId)?.baseMonthlyYen,
      sameScreenSalary,
    );
    await page.reload();
    await waitConfirmed();
    assert.equal(
      await page.locator("#payroll-base").inputValue(),
      String(sameScreenSalary),
    );
    await checkTakeHomePayrollSync({ page, origin, readState, waitConfirmed });
    await checkPriorHealthBonusPreview(browser, origin, getState());
    // Concurrent #/budget save + peer #/payroll /api/diff must refresh approved budget schedule & reference
    // while preserving peer's payroll update in canonical state.
    const beforeConcurrent = getState();
    const beforeBudgetSchedule = beforeConcurrent.cashflow.schedules.find(
      ({ kind }) => kind === "budget",
    );
    assert.ok(beforeBudgetSchedule, "approved budget schedule must exist");
    const beforeBudgetSource = beforeConcurrent.cashflow.link.sources.find(
      ({ id }) => id === beforeBudgetSchedule.id,
    );
    assert.ok(beforeBudgetSource, "approved budget link source must exist");
    await navigate("家計簿");
    assert.equal(
      await page.getByRole("radio", { name: "簡易集計" }).isChecked(),
      true,
    );
    const concurrentExpense = field("月間生活費（負担割合の適用前）");
    await concurrentExpense.fill("17000");
    const peerTab = await context.newPage();
    try {
      await peerTab.clock.setFixedTime(fixed);
      await peerTab.goto(origin + "/#/payroll");
      const peerBase = peerTab.locator("#payroll-base");
      await peerBase.waitFor();
      const concurrentRev = readState().revision;
      await peerBase.fill("330000");
      await peerBase.blur();
      await peerTab
        .locator("#nav-sync-status .nav-sync-meta")
        .filter({ hasText: `v${concurrentRev + 1}` })
        .waitFor();
      await page
        .locator("#nav-sync-status .nav-sync-meta")
        .filter({ hasText: `v${concurrentRev + 1}` })
        .waitFor();
      await confirmedWrite(() => concurrentExpense.press("Tab"));
      const afterConcurrent = getState();
      assert.equal(
        afterConcurrent.payrollPlans.find((p) => p.id === payrollId)
          ?.baseMonthlyYen,
        330000,
      );
      const afterBudgetSource = afterConcurrent.cashflow.link.sources.find(
        ({ id }) => id === beforeBudgetSchedule.id,
      );
      assert.ok(afterBudgetSource, "refreshed budget link source must exist");
      assert.notDeepEqual(afterBudgetSource, beforeBudgetSource);
      const afterBudgetSchedule = afterConcurrent.cashflow.schedules.find(
        ({ id, version }) =>
          id === beforeBudgetSchedule.id &&
          version === afterBudgetSource.version,
      );
      assert.ok(afterBudgetSchedule, "refreshed budget schedule must exist");
      assert.equal(Math.abs(afterBudgetSchedule.entries[0]?.yen), 17000);
      assert.notEqual(
        afterBudgetSchedule.entries[0]?.yen,
        beforeBudgetSchedule.entries[0]?.yen,
      );
    } finally {
      await peerTab.close();
    }
    console.log(
      "upstream chain: same-screen payroll /api/diff followed by cashflow /api/save preserves payroll OK",
    );
    console.log(
      "upstream chain: adding repayment compares the prior approved cashflow OK",
    );
    console.log(
      "upstream chain: import, legacy parity, verified saves, approved cashflow and reload OK",
    );
  } finally {
    await context.close();
  }
}

/**
 * TASK-164: the take-home screen follows a payroll sync that finishes while it
 * is open. Input in progress stays and can still be saved.
 */
async function checkTakeHomePayrollSync({
  page,
  origin,
  readState,
  waitConfirmed,
}) {
  const badge = page.getByTestId("take-home-payroll-pending-badge");
  const advanced = page.locator("details.take-home-details").first();
  const source = page.locator(".take-home-source-summary");
  const openWhilePending = async (baseMonthlyYen) => {
    let release;
    const held = new Promise((done) => {
      release = done;
    });
    await page.getByRole("link", { name: "給与計算", exact: true }).click();
    await waitConfirmed();
    await page.route(origin + "/api/diff", async (route) => {
      await held;
      await route.continue();
    });
    await page.locator("#payroll-base").fill(String(baseMonthlyYen));
    await page.locator("#payroll-base").blur();
    await page.getByRole("link", { name: "手取り計算", exact: true }).click();
    // TASK-176: the notice is folded; the short state is at the top.
    await badge.waitFor({ state: "attached" });
    await page.locator(".take-home-tag", { hasText: "給与は暫定" }).waitFor();
    const notice = page
      .getByRole("status")
      .filter({ hasText: "確定済み収支表には未反映" });
    await notice.waitFor();
    assert.equal(await badge.isVisible(), false);
    assert.match(await badge.textContent(), /未同期・暫定表示/);
    assert.match(await source.textContent(), /反映待ちの給与・暫定/);
    return async () => {
      const base = readState().revision;
      release();
      await badge.waitFor({ state: "detached" });
      await notice.waitFor({ state: "detached" });
      await page.unroute(origin + "/api/diff");
      assert.equal(readState().revision, base + 1);
      assert.match(await source.textContent(), /保存済み連携/);
    };
  };

  // Input in progress: same input element, same text, still saveable.
  const finishTyping = await openWhilePending(326000);
  await advanced.locator(":scope > summary").click();
  const ideco = advanced.locator(
    '[data-numeric-key="take-home-ideco"] input[type="number"]',
  );
  const typed = String(Number(await ideco.inputValue()) + 1200);
  await ideco.fill(typed);
  await ideco.evaluate((input) => {
    input.dataset.kept = "yes";
  });
  await finishTyping();
  assert.equal(await ideco.inputValue(), typed);
  assert.equal(await ideco.getAttribute("data-kept"), "yes");
  const beforeSave = readState().revision;
  await ideco.press("Tab");
  await page
    .locator("#nav-sync-status .nav-sync-meta")
    .filter({ hasText: `v${beforeSave + 1}` })
    .waitFor({ state: "attached" });
  const stored = JSON.parse(readState().payload);
  assert.equal(
    stored.takeHomePlans[0].deductions.annualIdecoContributionYen,
    Number(typed),
  );
  assert.equal(stored.payrollPlans[0].baseMonthlyYen, 326000);

  // Nothing typed: the screen is refreshed by itself.
  const finishIdle = await openWhilePending(325000);
  await finishIdle();
  await waitConfirmed();

  // TASK-176: a payroll confirmed while this screen is open is announced by the
  // region that was already there, with every detail closed.
  {
    const region = page.locator(".take-home-summary").getByRole("status");
    await region.waitFor({ state: "attached" });
    assert.equal(await region.textContent(), "");
    await region.evaluate((element) => {
      element.dataset.kept = "yes";
    });
    // Focus in the editor keeps the screen from being redrawn under the user.
    await advanced.locator(":scope > summary").focus();
    const peer = await page.context().newPage();
    const base = readState().revision;
    await peer.goto(origin + "/#/payroll");
    await peer.locator("#payroll-base").fill("324000");
    await peer.locator("#payroll-base").blur();
    await region.getByText("以前の給与").waitFor({ timeout: 20000 });
    await region.getByText("再読込が必要").waitFor();
    assert.equal(await region.getAttribute("data-kept"), "yes");
    assert.equal(
      await page.locator("details.take-home-details[open]").count(),
      0,
    );
    assert.equal(readState().revision, base + 1);
    await peer.close();
    await page.reload();
    await waitConfirmed();
  }

  // Changed back while the first send is open, then the screen changes: the
  // last value wins.
  let release;
  const held = new Promise((done) => {
    release = done;
  });
  await page.getByRole("link", { name: "給与計算", exact: true }).click();
  await waitConfirmed();
  await page.route(
    origin + "/api/diff",
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  const beforeReturn = readState().revision;
  const opened = page.waitForRequest(origin + "/api/diff");
  await page.locator("#payroll-base").fill("327000");
  await page.locator("#payroll-base").blur();
  await opened;
  await page.locator("#payroll-base").fill("325000");
  await page.locator("#payroll-base").blur();
  await page.getByRole("link", { name: "手取り計算", exact: true }).click();
  await badge.waitFor({ state: "attached" });
  release();
  await page
    .locator("#nav-sync-status .nav-sync-meta")
    .filter({ hasText: `v${beforeReturn + 2}` })
    .waitFor({ state: "attached" });
  await waitConfirmed();
  assert.equal(
    JSON.parse(readState().payload).payrollPlans[0].baseMonthlyYen,
    325000,
  );
  assert.equal(await badge.count(), 0);

  // The screen changes after the commit but before its response, and the first
  // re-read fails: the re-read is repeated without any user action.
  let answer;
  const answered = new Promise((done) => {
    answer = done;
  });
  await page.getByRole("link", { name: "給与計算", exact: true }).click();
  await waitConfirmed();
  const beforeLost = readState().revision;
  await page.route(
    origin + "/api/diff",
    async (route) => {
      const response = await route.fetch();
      await answered;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const committed = page.waitForRequest(origin + "/api/diff");
  await page.locator("#payroll-base").fill("326000");
  await page.locator("#payroll-base").blur();
  await committed;
  while (readState().revision === beforeLost) await page.waitForTimeout(20);
  // While the fate of that edit cannot be read there is nothing to edit, and
  // the reads repeat at a widening interval.
  const checks = [];
  await page.route(origin + "/api/ops/*", (route) => {
    checks.push(Date.now());
    return checks.length <= 4 ? route.abort() : route.continue();
  });
  await page.getByRole("link", { name: "手取り計算", exact: true }).click();
  await page
    .locator("#status")
    .getByText("送信した内容の結果を確認しています。")
    .waitFor();
  assert.equal(await page.locator("#details input").count(), 0);
  await source.waitFor({ state: "attached", timeout: 20000 });
  const gaps = checks.slice(1).map((at, index) => at - checks[index]);
  const slow = gaps.filter((gap) => gap > 1000);
  assert.ok(slow.length >= 2, "checks must wait: " + gaps.join());
  slow.slice(1).forEach((gap, index) => assert.ok(gap > slow[index] * 1.5));
  let failed = 0;
  await page.route(
    origin + "/api/state",
    (route) => {
      failed += 1;
      return route.abort();
    },
    { times: 1 },
  );
  const reread = page.waitForResponse(
    (response) => response.url() === origin + "/api/state" && response.ok(),
  );
  answer();
  await reread;
  // Not earlier: removing the last route would let the held response through.
  await page.unroute(origin + "/api/ops/*");
  assert.equal(failed, 1);
  await waitConfirmed();
  // Once it succeeded, nothing keeps polling.
  let extraReads = 0;
  const countReads = (request) => {
    if (request.url() === origin + "/api/state") extraReads += 1;
  };
  page.on("request", countReads);
  await page.waitForTimeout(3500);
  page.off("request", countReads);
  assert.equal(extraReads, 0);
  assert.equal(await badge.count(), 0);
  assert.equal(readState().revision, beforeLost + 1);

  // Opening and closing the details never saves.
  const beforeToggle = readState().revision;
  for (let index = 0; index < 4; index += 1)
    await advanced.locator(":scope > summary").click();
  await page.reload();
  await waitConfirmed();
  assert.equal(readState().revision, beforeToggle);
  await checkHaltedOperationCheck({ page, origin, readState, waitConfirmed });
  console.log("take-home: payroll sync follow-up and input protection OK");
}

/**
 * TASK-184: a result lookup that cannot recover stops after one try, survives a
 * browser reload and adds no step to the entrance. Only the existing 再読込
 * resumes it: the same id is looked up first and the same request is sent.
 */
async function checkHaltedOperationCheck({
  page,
  origin,
  readState,
  waitConfirmed,
}) {
  const status = page.locator("#nav-sync-status .nav-sync-state");
  const halted = () =>
    status.filter({ hasText: "同期を確認してください。" }).waitFor();
  await page.getByRole("link", { name: "給与計算", exact: true }).click();
  await waitConfirmed();
  let failing = true;
  let checks = 0;
  const posts = [];
  const countPosts = (request) => {
    if (request.url() === origin + "/api/diff") posts.push(request.postData());
  };
  page.on("request", countPosts);
  await page.route(origin + "/api/ops/*", (route) => {
    checks += 1;
    return failing
      ? route.fulfill({
          status: 400,
          contentType: "application/json",
          body: "null",
        })
      : route.continue();
  });
  // The request never reaches the server.
  await page.route(origin + "/api/diff", (route) => route.abort(), {
    times: 1,
  });
  const before = readState().revision;
  await page.locator("#payroll-base").fill("328000");
  await page.locator("#payroll-base").blur();
  await halted();
  await page.waitForTimeout(3500);
  assert.equal(checks, 1);
  assert.equal(posts.length, 1);

  await page.reload();
  await halted();
  await page.waitForTimeout(3500);
  assert.equal(checks, 1);
  assert.equal(posts.length, 1);
  assert.equal(readState().revision, before);

  await page.goto(origin + "/#/");
  const resume = page
    .locator("#details")
    .getByRole("button", { name: "再読込", exact: true });
  await resume.waitFor();
  assert.equal(checks, 1);
  failing = false;
  await resume.click();
  await waitConfirmed();
  assert.equal(checks, 2);
  assert.equal(posts.length, 2);
  assert.equal(posts[1], posts[0]);
  assert.equal(readState().revision, before + 1);
  assert.equal(
    JSON.parse(readState().payload).payrollPlans[0].baseMonthlyYen,
    328000,
  );
  page.off("request", countPosts);
  await page.unroute(origin + "/api/ops/*");
  console.log(
    "TASK-184: halted lookup stays quiet until an explicit reload OK",
  );
}

/**
 * TASK-164: against a read-only copy of the state, the prior Apr-Dec bonus total
 * is one value for the preview, its confirmation and the save. A direct-input
 * plan shows its salary field without opening the details.
 */
async function checkPriorHealthBonusPreview(browser, origin, saved) {
  const { upstreamHistory } = await import("../dist/test-only/migration.mjs");
  const base = upstreamHistory();
  const self = base.members.find(({ role }) => role === "self");
  self.birthDate = "1990-05-10";
  self.residencePrefecture = "JP-13";
  const bonus = (id, paymentDate) => ({
    id,
    paymentDate,
    grossYen: 1000000,
    socialInsuranceEligible: true,
    employmentInsuranceEligible: true,
  });
  const open = async (state) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(fixed);
    const writes = [];
    await page.route(origin + "/api/**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        writes.push(request.postDataJSON());
        return route.abort();
      }
      return new URL(request.url()).pathname === "/api/state"
        ? route.fulfill({
            json: {
              revision: 1,
              savedAt: fixed.toISOString(),
              history: [],
              payload: JSON.stringify(state),
            },
          })
        : route.continue();
    });
    await page.goto(origin + "/#/take-home");
    await page.locator(".take-home-card").waitFor();
    return { context, page, writes };
  };

  const preview = structuredClone(base);
  preview.payrollPlans = [
    {
      ...structuredClone(saved.payrollPlans[0]),
      bonuses: [bonus("jan", "2026-01-20"), bonus("jun", "2026-06-20")],
    },
  ];
  const first = await open(preview);
  try {
    const { page, writes } = first;
    const annual = page.getByTestId("take-home-result-annual");
    await confirmScreenEligibility(page, false);
    const persist = page.getByRole("button", {
      name: "この給与連携を保存",
      exact: true,
    });
    const treatment = page.locator(".take-home-bonus-insurance");
    const prior = page.getByLabel(/前年4〜12月の健康保険標準賞与累計（/);
    await treatment.selectOption("ordinary");
    await confirmScreenEligibility(page, false);
    // The prior year's total is a separate confirmation from eligibility.
    await page.getByTestId("take-home-guide").waitFor();
    assert.ok(
      !(await page.locator("main").innerText()).includes("手取りは未計算です"),
    );
    await page.locator('[data-help-topic="all"]:visible').first().click();
    assert.match(
      await page.getByRole("dialog").innerText(),
      /手取りは未計算です：前年4〜12月の標準賞与累計が未確認です/,
    );
    await page.keyboard.press("Escape");
    // An unconfirmed prior-year cumulative amount has no computable annual take-home.
    assert.equal((await annual.textContent())?.trim(), "年手取り未計算");
    assert.equal(await persist.isDisabled(), true);
    const confirmed = async () => {
      await treatment.selectOption("ordinary");
      await confirmScreenEligibility(page, false);
      await annual.getByText(/\d円/).waitFor();
      assert.doesNotMatch((await annual.textContent()) ?? "", /入力例/);
      assert.equal(await persist.isDisabled(), false);
      return annual.textContent();
    };
    await page
      .getByLabel("前年4〜12月の標準賞与累計なし（0円）を確認済み")
      .check();
    const withNone = await confirmed();
    await prior.fill("5730000");
    await prior.press("Tab");
    const withReached = await confirmed();
    assert.notEqual(withReached, withNone);
    assert.equal(writes.length, 0);
    page.once("dialog", (dialog) => void dialog.accept());
    const request = page.waitForRequest((item) => item.method() === "POST");
    await persist.click();
    const plan = (await request).postDataJSON().takeHomePlans[0];
    assert.equal(
      plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen,
      5730000,
    );
    assert.equal(plan.bonusInsuranceConfirmation.treatment, "ordinary");
    assert.notEqual(plan.bonusInsuranceConfirmation.scope, "invalidated");
  } finally {
    await first.context.close();
  }

  const direct = structuredClone(base);
  direct.takeHomePlans = [structuredClone(saved.takeHomePlans[0])];
  direct.takeHomePlans[0].inputMode = "monthly";
  direct.takeHomePlans[0].compensation.annualOtherTaxableSalaryYen = 54321;
  const second = await open(direct);
  try {
    const { page, writes } = second;
    const layer = page.locator('[data-take-home-layer="inherited"]');
    assert.equal(
      await page
        .locator("details.take-home-details")
        .first()
        .getAttribute("open"),
      null,
    );
    assert.equal(
      await layer.getByLabel("月額課税給与", { exact: true }).isVisible(),
      true,
    );
    assert.equal(
      await layer.getByLabel("月額非課税通勤手当", { exact: true }).isVisible(),
      true,
    );
    await layer.getByText("54,321円", { exact: true }).waitFor();
    assert.equal(writes.length, 0);
  } finally {
    await second.context.close();
  }
  const manual = structuredClone(preview);
  manual.takeHomePlans = [structuredClone(saved.takeHomePlans[0])];
  manual.takeHomeCompensationBindings = [
    structuredClone(saved.takeHomeCompensationBindings[0]),
  ];
  const third = await open(manual);
  try {
    const { page, writes } = third;
    await page.locator("details.take-home-details > summary").first().click();
    const mode = page.getByRole("combobox", { name: /社会保険計算方法/ });
    assert.equal(await mode.inputValue(), "manual");
    assert.equal(
      await page
        .locator('[data-numeric-key="take-home-prior-health-bonus"]')
        .isVisible(),
      true,
    );
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.message();
      void dialog.dismiss();
    });
    await mode.selectOption("kyokai-auto");
    assert.match(asked, /累計は 0円 として自動計算/);
    assert.equal(await mode.inputValue(), "manual");
    assert.equal(writes.length, 0);
    const total = page.locator(
      '[data-numeric-key="take-home-prior-health-bonus"] input',
    );
    await total.fill("");
    await total.press("Tab");
    await page.getByText(/未確認のままでは保存できません/).waitFor();
    assert.equal(writes.length, 0);
    page.once("dialog", (dialog) => void dialog.accept());
    const request = page.waitForRequest((item) => item.method() === "POST");
    await mode.selectOption("kyokai-auto");
    const submitted = (await request).postDataJSON();
    const savedMode =
      submitted.takeHomePlans?.[0]?.socialInsurance.mode ??
      submitted.diffs?.find(
        (diff) => diff.domain === "take-home" && diff.op === "set",
      )?.value?.socialInsurance.mode;
    assert.equal(savedMode, "kyokai-auto");
  } finally {
    await third.context.close();
  }
  console.log("take-home: prior bonus total and direct-input salary OK");
}

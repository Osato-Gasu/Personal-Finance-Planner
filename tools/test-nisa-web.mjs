/* global document, window */
import assert from "node:assert/strict";
import { fillScratch, scratchAmounts } from "./test-nisa-simulator-web.mjs";

function waitNavVersion(page, revision) {
  return page.waitForFunction(
    (expected) =>
      document
        .querySelector("#nav-sync-status .nav-sync-meta")
        ?.textContent?.endsWith("・ v" + expected) === true,
    revision,
    { timeout: 10000 },
  );
}

export async function checkNisaCashflow(browser, origin, readState) {
  const context = await browser.newContext({
    viewport: { width: 320, height: 740 },
  });
  const page = await context.newPage();
  const label = (name) => page.getByLabel(name, { exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const current = () => JSON.parse(readState().payload);
  const openNisa = async () => {
    const entries = page.locator(".savings > details").filter({
      has: page.locator("summary", {
        hasText: "収支の明細・取り込み・連携",
      }),
    });
    if ((await entries.getAttribute("open")) === null)
      await entries.locator(":scope > summary").click();
    const nisa = entries.locator("details").filter({
      has: page.locator("summary", { hasText: "NISAと純資産" }),
    });
    if ((await nisa.getAttribute("open")) === null)
      await nisa.locator(":scope > summary").click();
  };
  async function confirm(name, accepted) {
    const dialog = page.waitForEvent("dialog");
    const press = button(name).click();
    const modal = await dialog;
    if (accepted) await modal.accept();
    else await modal.dismiss();
    await press;
  }
  try {
    const entry = await page.goto(origin + "/#/nisa-plans");
    assert.equal(entry?.status(), 200);
    const initial = readState().revision;
    await waitNavVersion(page, initial);

    // The calculator is local-only even while a formal plan can be edited.
    await fillScratch(page);
    assert.equal(readState().revision, initial);
    assert.doesNotMatch(readState().payload, scratchAmounts);

    const monthly = label("毎月積立額（円）");
    await monthly.fill("100");
    await monthly.press("Tab");
    await waitNavVersion(page, initial + 1);
    const plan = current().cashflow.nisaPlans.at(-1);
    assert.equal(plan.name, "NISA計画");
    assert.equal(plan.orders[0].yen, 100);
    assert.equal(plan.cutoff, current().savingsScenarios[0].opening.date);
    assert.doesNotMatch(readState().payload, scratchAmounts);

    await page.getByRole("link", { name: "貯金表", exact: true }).click();
    await openNisa();
    await label("連携するNISA案").selectOption({ label: "NISA計画" });
    await label(
      "既存の収支・給与控除・生活費との重複と内訳を確認しました",
    ).check();
    await label("この基準時点の対象借入・返済予定はないと確認").check();
    await button("NISA連携を比較").click();
    await page.getByRole("table", { name: "NISA連携の前後比較" }).waitFor();
    assert.equal(readState().revision, initial + 1);
    await confirm("表示したNISA連携を保存", false);
    assert.equal(readState().revision, initial + 1);
    await confirm("表示したNISA連携を保存", true);
    await waitNavVersion(page, initial + 2);
    assert.equal(current().cashflow.nisaLink.version, plan.version);
    await openNisa();
    await page.getByText("連携中：NISA計画", { exact: false }).waitFor();

    const month = new Date(
      Date.UTC(
        Number(plan.cutoff.slice(0, 4)),
        Number(plan.cutoff.slice(5, 7)),
        1,
      ),
    )
      .toISOString()
      .slice(0, 7);
    const net = page.getByRole("region", { name: month + " の名目純資産" });
    await net.getByText("NISA名目評価", { exact: false }).waitFor();
    const confirmed = readState().payload;
    await openNisa();
    await page.getByText("NISAの積立・取り崩しを試す", { exact: true }).click();
    await label("試算するNISA予定").selectOption({ index: 1 });
    await label("NISA試算の対象月").fill(month);
    await label("NISA試算の金額（円）").fill("150");
    await button("NISA試算を表示").click();
    await page.getByText("NISAの試算を表示中（未保存）").waitFor();
    assert.equal(readState().payload, confirmed);
    await button("NISA試算を破棄").click();
    assert.equal(readState().payload, confirmed);

    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    );
    await page.reload();
    await waitNavVersion(page, initial + 2);
    await openNisa();
    await page.getByText("連携中：NISA計画", { exact: false }).waitFor();
    assert.equal(readState().payload, confirmed);
    console.log(
      "NISA: local calculator, automatic plan save, link comparison/cancel/save, net assets, temporary trial and 320px reload OK",
    );
  } finally {
    await context.close();
  }
}

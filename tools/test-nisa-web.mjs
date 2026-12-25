/* global document, window */
import assert from "node:assert/strict";
import { fillScratch, scratchAmounts } from "./test-nisa-simulator-web.mjs";

export async function checkNisaCashflow(browser, origin, readState, interrupt) {
  const context = await browser.newContext({
    viewport: { width: 320, height: 740 },
  });
  const page = await context.newPage();
  const label = (name) => page.getByLabel(name, { exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const text = (value) => page.getByText(value).first().waitFor();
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
        stateEl?.textContent === "確定済み" &&
        visible &&
        Boolean(statusEl && statusEl.hidden && statusEl.textContent === "")
      );
    });
  const net = (month) =>
    page.getByRole("region", { name: month + " の名目純資産" });
  const current = () => JSON.parse(readState().payload);
  async function confirm(name, accepted = true) {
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
    assert.equal(entry.request().redirectedFrom(), null);
    const initial = readState().revision;
    await fillScratch(page);
    await button("NISA案を作る").click();
    await label("NISA計画名").fill("合成NISA");
    const birth = label("対象メンバーの生年月日");
    if (await birth.isEditable()) await birth.fill("1990-01-02");
    await label("日本国内の居住者であることを確認").check();
    await label("NISA基準日（月末・JST）").fill("2026-12-31");
    await label("NISA試算終了月").fill("2027-02");
    for (const rate of [
      "年率リターン（bp）",
      "年率費用（bp）",
      "年率インフレ（bp）",
    ])
      await label(rate).fill("0");
    for (const bucket of ["つみたて枠", "成長枠"]) {
      const fields = page.getByRole("group", { name: bucket, exact: true });
      await fields
        .getByLabel("基準日時価（円）")
        .fill(bucket === "つみたて枠" ? "500" : "0");
      await fields
        .getByLabel("基準日簿価（円）")
        .fill(bucket === "つみたて枠" ? "400" : "0");
      await fields.getByLabel("基準年の買付使用額（円）").fill("0");
      await fields.getByLabel("翌年再利用待ち簿価（円）").fill("0");
    }
    await button("積立予定を追加").click();
    await label("積立初回日").fill("2027-01-31");
    await label("積立額（円）").fill("1200001");
    await label("運用区分").selectOption("end");
    await button("NISA計画を試算").click();
    await text("つみたて年間枠を1円超過");
    assert.equal(await button("NISA計画を保存").isVisible(), false);
    assert.equal(readState().revision, initial);
    await label("積立額（円）").fill("100");
    await button("月末取り崩しを追加").click();
    await label("月末受取日").fill("2027-02-28");
    await label("受取額（円）").fill("50");
    await button("NISA計画を試算").click();
    const preview = page.getByRole("table", { name: "NISA評価と使用中の枠" });
    await preview.waitFor();
    await page
      .getByRole("group", { name: "NISA月末取り崩し", exact: true })
      .getByRole("button", { name: "この予定を削除" })
      .click();
    assert.equal(await button("NISA計画を保存").isVisible(), false);
    assert.equal(await preview.count(), 0);
    assert.equal(readState().revision, initial);
    await button("月末取り崩しを追加").click();
    await label("月末受取日").fill("2027-02-28");
    await label("受取額（円）").fill("50");
    await button("NISA計画を試算").click();
    await preview.waitFor();
    interrupt("post");
    await confirm("NISA計画を保存");
    await page
      .locator("#status")
      .filter({ hasText: "保存結果を確認できません" })
      .waitFor();
    assert.equal(readState().revision, initial + 1);
    await button("再読込").click();
    await waitConfirmed();
    const plan = current().cashflow.nisaPlans[0];
    assert.ok(plan.id && plan.version);
    assert.doesNotMatch(readState().payload, scratchAmounts);

    await link("貯金表").click();
    await page.getByText("NISAと純資産", { exact: true }).click();
    await label("連携するNISA案").selectOption({ label: "合成NISA" });
    await label(
      "既存の収支・給与控除・生活費との重複と内訳を確認しました",
    ).check();
    await label("この基準時点の対象借入・返済予定はないと確認").check();
    await page
      .getByText("計上済みの積立・取り崩しを対応付ける", { exact: true })
      .click();
    async function mapWithdrawal() {
      await button("対応を追加").click();
      await label("NISA売買予定").selectOption({
        label: "2027-02-28 つみたて枠 取り崩し 50円",
      });
      await label("元の収支行").selectOption({
        label: "2027-02-28 計上済みの取り崩し 50円",
      });
    }
    await mapWithdrawal();
    await button("NISA連携を比較").click();
    await page.getByRole("table", { name: "NISA連携の前後比較" }).waitFor();
    await button("この対応を外す").click();
    assert.equal(await button("表示したNISA連携を保存").count(), 0);
    assert.equal(readState().revision, initial + 1);
    await mapWithdrawal();
    await button("NISA連携を比較").click();
    await page.getByRole("table", { name: "NISA連携の前後比較" }).waitFor();
    await confirm("表示したNISA連携を保存", false);
    assert.equal(readState().revision, initial + 1);
    await confirm("表示したNISA連携を保存");
    await text("連携中：合成NISA");
    assert.equal(readState().revision, initial + 2);
    assert.equal(current().cashflow.nisaLink.version, plan.version);
    assert.equal(
      current().cashflow.nisaLink.offsets[0].rowId,
      "legacy-nisa-receipt",
    );
    await net("2027-01")
      .getByText(
        "現金 900円 ＋ NISA名目評価 600円 − 借金残高（未払利息込み） 0円",
      )
      .waitFor();
    await net("2027-02")
      .getByText(
        "現金 950円 ＋ NISA名目評価 550円 − 借金残高（未払利息込み） 0円",
      )
      .waitFor();
    await net("2027-02").getByText("月末純資産 1,500円").waitFor();
    await page.getByText("NISAと純資産", { exact: true }).click();
    await page.getByText("NISAの積立・取り崩しを試す", { exact: true }).click();
    await label("試算するNISA予定").selectOption({ index: 1 });
    await label("NISA試算の対象月").fill("2027-01");
    await label("NISA試算の金額（円）").fill("150");
    const committed = readState().payload;
    await button("NISA試算を表示").click();
    await net("2027-01")
      .getByText(
        "現金 850円 ＋ NISA名目評価 650円 − 借金残高（未払利息込み） 0円",
      )
      .waitFor();
    assert.equal(readState().payload, committed);
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth ===
          document.documentElement.clientWidth,
      ),
    );
    await button("NISA試算を破棄").click();
    await net("2027-01")
      .getByText(
        "現金 900円 ＋ NISA名目評価 600円 − 借金残高（未払利息込み） 0円",
      )
      .waitFor();
    await page.reload();
    await net("2027-02").getByText("月末純資産 1,500円").waitFor();
    await page
      .locator("article")
      .getByRole("button", { name: "2026-12 月末残高", exact: true })
      .click();
    const actual = label("2026-12 月末残高（円）");
    await actual.fill("0");
    await actual.press("Tab");
    await net("2027-01").getByText("月末純資産 500円").waitFor();
    await waitConfirmed();
    const saved = readState().payload;
    await page.getByText("NISAと純資産", { exact: true }).click();
    await page.getByText("NISAの積立・取り崩しを試す", { exact: true }).click();
    await label("試算するNISA予定").selectOption({ index: 1 });
    await label("NISA試算の対象月").fill("2027-01");
    await label("NISA試算の金額（円）").fill("300");
    await button("NISA試算を表示").click();
    const january = page
      .getByRole("table", { name: "NISA連携の前後比較" })
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: "2027-01" }) });
    await text("月初 0円 ／ 月末 -300円");
    assert.equal(
      await january.locator("td").nth(2).textContent(),
      "-100円 → -300円",
    );
    assert.equal(
      await january.locator("td").nth(4).textContent(),
      "500円 → 500円",
    );
    await net("2027-01")
      .getByText("現金 -300円 ＋ NISA名目評価 800円", { exact: false })
      .waitFor();
    assert.equal(readState().payload, saved);
    await button("NISA試算を破棄").click();
    await link("NISA計画").click();
    await button("合成NISA").click();
    await label("積立額（円）").fill("175");
    await button("NISA計画を試算").click();
    await confirm("NISA計画を保存");
    await waitConfirmed();
    assert.equal(readState().revision, initial + 4);
    assert.equal(current().cashflow.nisaLink.version, plan.version);
    await link("貯金表").click();
    await net("2027-01")
      .getByText(
        "現金 -100円 ＋ NISA名目評価 600円 − 借金残高（未払利息込み） 0円",
      )
      .waitFor();
    console.log(
      "TASK-155 NISA: canonical save, preview invalidation, lost response, link cancellation, withdrawal deduplication, cash and valuation, temporary trial, older approved version, reload and 320px OK",
    );
  } finally {
    await context.close();
  }
}

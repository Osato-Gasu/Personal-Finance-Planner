/* global document, window, Event, navigator */
// TASK-186: while several bonus rows are protected, other payroll edits on the
// sync screen are still saved. Synthetic data only.
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";

const year = Number(
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" })
    .format(new Date())
    .slice(0, 4),
);
const planId = "t186-plan";
const bonus = (suffix, month, grossYen, socialInsuranceEligible) => ({
  id: "t186-bonus-" + suffix,
  paymentDate: String(year) + "-" + month + "-10",
  grossYen,
  socialInsuranceEligible,
  employmentInsuranceEligible: true,
});
const twoRows = [
  bonus("a", "06", 100000, true),
  bonus("b", "12", 200000, false),
];
const payrollPlan = (bonuses) => ({
  id: planId,
  memberId: "member-self",
  targetYear: year,
  active: true,
  baseMonthlyYen: 250000,
  taxableAllowanceMonthlyYen: 10000,
  averageMonthlyOvertimeMinutes: 600,
  scheduledMonthlyMinutes: 9600,
  overtimeRateBasisPoints: 12500,
  monthlyNonTaxableCommutingYen: 0,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: null,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  },
  commutingAllowanceMode: "none",
  nonTaxableCommutingAllowanceYenPerWorkday: 800,
  bonuses,
});

export async function checkPayrollBonusProtection(
  browser,
  origin,
  readState,
  setState,
  waitConfirmed,
) {
  const initial = readState();
  const failures = [];
  const stored = () => JSON.parse(readState().payload).payrollPlans;
  const plan = () => stored().find((item) => item.id === planId);
  const until = async (condition, timeout = 8000) => {
    const end = Date.now() + timeout;
    while (!condition()) {
      if (Date.now() > end) return false;
      await delay(100);
    }
    return true;
  };
  const persisted = async (condition, label) =>
    assert.ok(await until(condition), label + ": 保存されません");

  async function scenario(name, bonuses, run, overrides = {}) {
    const state = JSON.parse(initial.payload);
    const self = state.members.find(({ role }) => role === "self");
    state.payrollPlans =
      bonuses === null
        ? []
        : [{ ...payrollPlan(bonuses), ...overrides, memberId: self.id }];
    setState({ ...initial, payload: JSON.stringify(state) });
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const at = (id) => page.locator("#payroll-" + id);
    const open = async () => {
      await at("base").waitFor();
      await waitConfirmed(page);
    };
    const fill = async (id, value) => {
      await at(id).fill(value);
      await at(id).blur();
    };
    const reload = async () => {
      await waitConfirmed(page);
      await page.reload();
      await open();
    };
    // A value left in the input by an older screen state.
    const leave = (value) =>
      at("annual-bonus").evaluate((input, next) => {
        input.value = next;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
    try {
      await page.goto(origin + "/#/payroll");
      await open();
      await run({ page, at, fill, reload, leave });
      assert.deepEqual(errors, []);
      console.log("TASK-186 " + name + ": PASS");
    } catch (error) {
      const reason = String(error.message).split("\n")[0];
      failures.push(name + ": " + reason);
      console.log("TASK-186 " + name + ": FAIL " + reason);
    } finally {
      await context.close();
    }
  }

  await scenario(
    "保護中の年間賞与は操作で変えられない",
    twoRows,
    async ({ page, at }) => {
      const input = at("annual-bonus");
      assert.equal(await input.inputValue(), "300000");
      assert.equal(await input.getAttribute("readonly"), "");
      const note = at("annual-bonus-lock");
      assert.ok(await note.isVisible());
      assert.match(await note.textContent(), /複数の賞与明細.*変更できません/u);
      assert.ok(
        (await input.getAttribute("aria-describedby"))
          .split(" ")
          .includes("payroll-annual-bonus-lock"),
      );
      const revision = readState().revision;
      const unchanged = async (label) =>
        assert.equal(await input.inputValue(), "300000", label);
      for (const value of ["350000", "0"]) {
        await input.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type(value);
        await unchanged("キー入力 " + value);
        await page.evaluate(
          (text) => navigator.clipboard.writeText(text),
          value,
        );
        await page.keyboard.press("Control+A");
        await page.keyboard.press("Control+V");
        await unchanged("貼付 " + value);
      }
      for (const key of ["Delete", "Backspace", "Control+X", "ArrowUp"]) {
        await input.focus();
        await page.keyboard.press("Control+A");
        await page.keyboard.press(key);
        await unchanged(key);
      }
      await input.hover();
      await page.mouse.wheel(0, -200);
      await unchanged("ホイール");
      for (const direction of ["増やす", "減らす"]) {
        await page
          .getByRole("button", {
            name: new RegExp("^賞与（年）を.*" + direction + "$", "u"),
          })
          .click();
        await unchanged("増減ボタン " + direction);
      }
      await delay(1500);
      assert.equal(readState().revision, revision, "無操作のはずが保存された");
    },
  );

  const keptRows = (label) => {
    assert.deepEqual(plan().bonuses, twoRows, label);
  };
  for (const [label, value] of [
    ["35万円", "350000"],
    ["0円", "0"],
    ["空欄", ""],
  ]) {
    await scenario(
      "古い入力値 " + label + " が残っても基本給を保存",
      twoRows,
      async ({ at, fill, reload, leave }) => {
        await leave(value);
        await fill("base", "260000");
        await persisted(() => plan().baseMonthlyYen === 260000, "基本給");
        keptRows("賞与明細");
        await reload();
        assert.equal(await at("base").inputValue(), "260000");
        assert.equal(await at("annual-bonus").inputValue(), "300000");
        keptRows("再読込後の賞与明細");
      },
    );
  }

  await scenario(
    "基本給が先、古い入力値が後でも次の編集を保存",
    twoRows,
    async ({ at, fill, reload, leave }) => {
      await fill("base", "260000");
      await persisted(() => plan().baseMonthlyYen === 260000, "基本給");
      await leave("");
      await fill("allowance", "20000");
      await persisted(
        () => plan().taxableAllowanceMonthlyYen === 20000,
        "手当",
      );
      await reload();
      assert.equal(await at("base").inputValue(), "260000");
      assert.equal(await at("allowance").inputValue(), "20000");
      keptRows("賞与明細");
    },
  );

  await scenario(
    "複数の独立項目を保存",
    twoRows,
    async ({ page, at, fill, reload, leave }) => {
      await leave("");
      await fill("base", "260000");
      await fill("allowance", "20000");
      await fill("overtime", "12");
      await page.locator(".payroll-details > summary").click();
      await fill("rate", "1.3");
      await persisted(
        () =>
          plan().baseMonthlyYen === 260000 &&
          plan().taxableAllowanceMonthlyYen === 20000 &&
          plan().averageMonthlyOvertimeMinutes === 720 &&
          plan().overtimeRateBasisPoints === 13000,
        "4項目",
      );
      keptRows("賞与明細");
      await reload();
      assert.equal(await at("overtime").inputValue(), "12");
      assert.equal(await at("rate").inputValue(), "1.3");
    },
  );

  await scenario(
    "合計が一致している対照",
    twoRows,
    async ({ at, fill, reload }) => {
      await fill("base", "260000");
      await persisted(() => plan().baseMonthlyYen === 260000, "基本給");
      await reload();
      assert.equal(await at("base").inputValue(), "260000");
      keptRows("賞与明細");
    },
  );

  await scenario(
    "別項目が不正な間は保存しない",
    twoRows,
    async ({ fill, leave }) => {
      const revision = readState().revision;
      await leave("");
      await fill("allowance", "1.5");
      await fill("base", "260000");
      await delay(2500);
      assert.equal(readState().revision, revision);
      assert.equal(plan().baseMonthlyYen, 250000);
      await fill("allowance", "20000");
      await persisted(() => plan().baseMonthlyYen === 260000, "是正後");
      keptRows("賞与明細");
    },
  );

  await scenario("賞与0件の通常変更", [], async ({ at, fill, reload }) => {
    assert.equal(await at("annual-bonus").getAttribute("readonly"), null);
    assert.equal(await at("annual-bonus-lock").count(), 0);
    await fill("annual-bonus", "120000");
    await persisted(() => plan().bonuses.length === 1, "追加");
    assert.equal(plan().bonuses[0].grossYen, 120000);
    await reload();
    assert.equal(await at("annual-bonus").inputValue(), "120000");
  });

  await scenario(
    "賞与1件の通常変更",
    [twoRows[1]],
    async ({ at, fill, reload }) => {
      assert.equal(await at("annual-bonus").getAttribute("readonly"), null);
      await fill("annual-bonus", "350000");
      await persisted(() => plan().bonuses[0]?.grossYen === 350000, "額");
      assert.deepEqual(plan().bonuses, [{ ...twoRows[1], grossYen: 350000 }]);
      await reload();
      await fill("annual-bonus", "0");
      await persisted(() => plan().bonuses.length === 0, "削除");
    },
  );

  // TASK-185 controls: the draft entry shared with that task.
  const help = async ({ page, at }) => {
    const trigger = page.getByRole("button", { name: "基本給（月）の説明" });
    await trigger.click();
    await trigger.click();
    await trigger.press("Enter");
    await trigger.press("Space");
    await trigger.press("Escape");
    await at("base").focus();
    for (let index = 0; index < 6; index += 1) await page.keyboard.press("Tab");
    await delay(2500);
  };
  await scenario(
    "185対照: 計画あり・無操作は内容不変",
    twoRows,
    async (tools) => {
      const before = stored();
      await help(tools);
      assert.deepEqual(stored(), before);
    },
  );
  // TASK-185 owns this case. It is recorded, never judged here.
  await scenario(
    "185対照: 計画なし・無操作（記録のみ）",
    null,
    async (tools) => {
      await help(tools);
      console.log(
        "TASK-185 observation: 計画なしの無操作後の計画数=" + stored().length,
      );
    },
  );
  await scenario(
    "185対照: 直接入力・モード変更・0への編集",
    twoRows,
    async ({ page, at, fill, reload }) => {
      const openCommute = async () => {
        const detail = page
          .locator("details")
          .filter({
            has: page.locator("summary", { hasText: "車通勤・計算の前提" }),
          })
          .first();
        if ((await detail.getAttribute("open")) === null)
          await detail.locator(":scope > summary").click();
      };
      await fill("base", "270000");
      await persisted(() => plan().baseMonthlyYen === 270000, "直接入力");
      await openCommute();
      await at("car-commute").click();
      await persisted(
        () => plan().commutingAllowanceMode === "car-daily",
        "マウスのモード変更",
      );
      await openCommute();
      await at("car-commute").press("Space");
      await at("car-commute").press("Tab");
      await persisted(
        () => plan().commutingAllowanceMode === "none",
        "キーのモード変更",
      );
      await fill("allowance", "0");
      await persisted(() => plan().taxableAllowanceMonthlyYen === 0, "0編集");
      await at("allowance").focus();
      await page.getByRole("button", { name: "手当（月）の説明" }).click();
      await reload();
      assert.equal(await at("allowance").inputValue(), "0");
      keptRows("賞与明細");
    },
    // 車通勤の保存には平均出勤日数が要る。
    {
      commutingFuelEstimate: {
        ...payrollPlan([]).commutingFuelEstimate,
        averageWorkdaysPerMonthTenths: 200,
      },
    },
  );
  await scenario(
    "185対照: 増減ボタン（ポインター・Enter・Space）",
    twoRows,
    async ({ page, reload }) => {
      const minutes = () => plan().averageMonthlyOvertimeMinutes;
      for (const [direction, sign] of [
        ["増やす", 1],
        ["減らす", -1],
      ]) {
        const button = page.getByRole("button", {
          name: new RegExp("^残業（月平均）を.*" + direction + "$", "u"),
        });
        for (const act of [
          () => button.click(),
          () => button.press("Enter"),
          () => button.press("Space"),
        ]) {
          const before = minutes();
          await act();
          await persisted(
            () => Math.sign(minutes() - before) === sign,
            "増減 " + direction,
          );
        }
      }
      const final = minutes();
      await reload();
      assert.equal(minutes(), final);
      keptRows("賞与明細");
    },
  );

  await checkExplicitSave(browser, failures);
  setState(initial);
  await delay(0);
  assert.equal(failures.length, 0, "TASK-186\n" + failures.join("\n"));
}

// The standalone screen keeps its confirmed replacement.
async function checkExplicitSave(browser, failures) {
  const built = await build({
    configFile: false,
    logLevel: "warn",
    build: {
      write: false,
      lib: {
        entry: path.resolve("tests/payroll-explicit-entry.ts"),
        formats: ["iife"],
        name: "payrollExplicit",
      },
    },
  });
  const code = [built].flat()[0].output[0].code;
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const name = "明示保存版の置換は確認後だけ";
  try {
    await page.setContent('<main id="root"></main>');
    await page.addScriptTag({ content: code });
    await page.evaluate((plan) => {
      window.saved = window.payrollExplicit.mount(
        document.querySelector("#root"),
        plan,
      );
    }, payrollPlan(twoRows));
    const input = page.locator("#payroll-annual-bonus");
    assert.equal(await input.getAttribute("readonly"), null);
    const count = () => page.evaluate(() => window.saved.length);
    const submit = async (accept) => {
      let message = "";
      page.once("dialog", (dialog) => {
        message = dialog.message();
        void (accept ? dialog.accept() : dialog.dismiss());
      });
      await page.getByRole("button", { name: "給与計画を更新" }).click();
      assert.match(message, /複数明細/u);
    };
    await input.fill("350000");
    assert.equal(await count(), 0, "確認前");
    await submit(false);
    await page.getByText("賞与明細の置換を取り消しました").waitFor();
    assert.equal(await count(), 0, "取消");
    await submit(true);
    await page.waitForFunction(() => window.saved.length === 1);
    const bonuses = await page.evaluate(
      () => window.saved[0].payrollPlans[0].bonuses,
    );
    assert.equal(bonuses.length, 1);
    assert.equal(bonuses[0].grossYen, 350000);
    console.log("TASK-186 " + name + ": PASS");
  } catch (error) {
    const reason = String(error.message).split("\n")[0];
    failures.push(name + ": " + reason);
    console.log("TASK-186 " + name + ": FAIL " + reason);
  } finally {
    await page.close();
  }
}

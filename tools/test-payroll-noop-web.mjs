/* global document, window, indexedDB, Event */
// TASK-185: on the sync payroll screen an operation that edits nothing must not
// create or save a plan, and every real edit still does. Synthetic data only.
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";

const year = Number(
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" })
    .format(new Date())
    .slice(0, 4),
);
// Longer than the server debounce (900ms) plus one local persist.
const QUIET = 2000;
const plan = (overrides = {}) => ({
  id: "t185-plan",
  targetYear: year,
  active: true,
  baseMonthlyYen: 250000,
  taxableAllowanceMonthlyYen: 0,
  averageMonthlyOvertimeMinutes: 600,
  scheduledMonthlyMinutes: 9600,
  overtimeRateBasisPoints: 12500,
  monthlyNonTaxableCommutingYen: 0,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: 200,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  },
  commutingAllowanceMode: "none",
  nonTaxableCommutingAllowanceYenPerWorkday: 800,
  bonuses: [],
  ...overrides,
});

const stepButton = (page, label, direction) =>
  page.getByRole("button", {
    name: new RegExp("^" + label + "を.*" + direction + "$", "u"),
  });

// Pointer, Enter and Space on the same button, without touching any field.
const activations = (button) => [
  ["ポインター", () => button.click()],
  ["Enter", () => button.press("Enter")],
  ["Space", () => button.press("Space")],
];

// The payroll plans held on this device, including the ones not yet sent.
const devicePlans = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("pfp-local-first-v1");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db
            .transaction("state", "readonly")
            .objectStore("state")
            .get("localState");
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve(JSON.stringify(read.result ?? null));
          };
        };
      }),
  );

// Everything a payroll screen can do without editing a payroll value.
async function touchNothing(page) {
  await page.locator(".payroll-details > summary").click();
  // The workdays help is hidden with its field while car commuting is off.
  const triggers = page.locator(".payroll-form .payroll-help-trigger:visible");
  const count = await triggers.count();
  assert.ok(count >= 10, "ヘルプの数: " + count);
  for (let index = 0; index < count; index += 1) {
    const trigger = triggers.nth(index);
    await trigger.click();
    await trigger.click();
    await trigger.press("Enter");
    await trigger.press("Space");
    await trigger.press("Escape");
  }
  const inputs = page.locator(".payroll-form input:not([form])");
  for (let index = 0; index < (await inputs.count()); index += 1) {
    const input = inputs.nth(index);
    if (await input.isDisabled()) continue;
    await input.focus();
    await input.press("Escape");
    await input.press("Tab");
    await input.evaluate((element) => element.blur());
  }
  await page.locator("#payroll-base").focus();
  for (let index = 0; index < 60; index += 1) await page.keyboard.press("Tab");
  for (let index = 0; index < 10; index += 1)
    await page.keyboard.press("Shift+Tab");
  await page.evaluate(() => document.activeElement?.blur());
}

// Steps that cannot move the value: a lower bound and an empty field.
async function stepWithoutMoving(page, label) {
  for (const [, act] of activations(stepButton(page, label, "減らす")))
    await act();
}

export async function checkPayrollNoop(
  browser,
  origin,
  readState,
  setState,
  requests,
  waitConfirmed,
) {
  const initial = readState();
  const failures = [];
  const stored = () => JSON.parse(readState().payload).payrollPlans;
  const writes = () =>
    requests.filter(([method]) => method !== "GET" && method !== "HEAD").length;
  const persisted = async (condition, label) => {
    const end = Date.now() + 8000;
    while (!condition()) {
      assert.ok(Date.now() < end, label + ": 保存されません");
      await delay(100);
    }
  };

  async function scenario(name, plans, run) {
    const state = JSON.parse(initial.payload);
    const self = state.members.find(({ role }) => role === "self");
    state.payrollPlans = plans.map((item) => ({ ...item, memberId: self.id }));
    setState({ ...initial, payload: JSON.stringify(state) });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const at = (id) => page.locator("#payroll-" + id);
    const openDetails = async () => {
      const details = page.locator(".payroll-details");
      if (!(await details.evaluate((element) => element.open)))
        await details.locator("summary").click();
    };
    const open = async () => {
      await at("base").waitFor();
      await waitConfirmed(page);
    };
    const reload = async () => {
      await waitConfirmed(page);
      await page.reload();
      await open();
    };
    // Nothing is sent, stored on the server or queued on the device.
    const unchanged = async (run_) => {
      await delay(QUIET);
      const before = [writes(), readState().payload, await devicePlans(page)];
      await run_();
      await delay(QUIET);
      assert.equal(writes(), before[0], "送信が発生");
      assert.equal(readState().payload, before[1], "保存値が変化");
      assert.equal(await devicePlans(page), before[2], "端末保存が変化");
      await reload();
      assert.equal(readState().payload, before[1], "再読込後に保存値が変化");
    };
    try {
      await page.goto(origin + "/#/payroll");
      await open();
      await run({ page, context, at, openDetails, reload, unchanged });
      assert.deepEqual(errors, []);
      console.log("TASK-185 " + name + ": PASS");
    } catch (error) {
      const reason = String(error.message).split("\n")[0];
      if (process.env.T185_DEBUG) console.log(error.stack);
      failures.push(name + ": " + reason);
      console.log("TASK-185 " + name + ": FAIL " + reason);
    } finally {
      await context.close();
    }
  }

  for (const [label, plans] of [
    ["計画なし", []],
    ["計画あり", [plan()]],
  ]) {
    await scenario(
      label + "・無操作は作成も保存もしない",
      plans,
      async ({ page, unchanged }) => {
        await unchanged(() => touchNothing(page));
        assert.equal(stored().length, plans.length);
      },
    );
    await scenario(
      label + "・値が動かない増減は保存しない",
      plans,
      async ({ page, unchanged }) => {
        await unchanged(async () => {
          // 手当は両方の状態で下限の0。
          await stepWithoutMoving(page, "手当（月）");
        });
        assert.equal(stored().length, plans.length);
      },
    );

    await scenario(
      label + "・増減ボタンの実編集は直ちに保存し1件だけ",
      plans,
      async ({ page, reload }) => {
        // Count input events: a step must be saved without any.
        await page.evaluate(() => {
          window.t185Inputs = 0;
          document.addEventListener(
            "input",
            () => (window.t185Inputs += 1),
            true,
          );
        });
        let minutes = plans[0]?.averageMonthlyOvertimeMinutes ?? 0;
        let id = plans[0]?.id;
        for (const [direction, sign] of [
          ["増やす", 1],
          ["減らす", -1],
        ]) {
          // One extra raise first keeps every lowering above zero.
          if (sign < 0) {
            const before = minutes;
            await stepButton(page, "残業（月平均）", "増やす").click();
            await persisted(
              () => stored()[0]?.averageMonthlyOvertimeMinutes > before,
              "準備の増加",
            );
            minutes = stored()[0].averageMonthlyOvertimeMinutes;
          }
          for (const [way, act] of activations(
            stepButton(page, "残業（月平均）", direction),
          )) {
            const step = direction + "（" + way + "）";
            const before = minutes;
            const sent = writes();
            await act();
            // On the device before the 900ms send debounce has passed.
            await delay(500);
            const value = /"averageMonthlyOvertimeMinutes":(\d+)/u.exec(
              await devicePlans(page),
            );
            assert.ok(value, step + ": 端末の保存候補がない");
            assert.equal(
              Math.sign(Number(value[1]) - before),
              sign,
              step + ": 端末の値",
            );
            minutes = Number(value[1]);
            await persisted(
              () => stored()[0]?.averageMonthlyOvertimeMinutes === minutes,
              step,
            );
            assert.ok(writes() > sent, step);
            assert.equal(stored().length, 1, step + ": 件数");
            id ??= stored()[0].id;
            assert.equal(stored()[0].id, id, step + ": 同じ計画");
          }
        }
        assert.equal(await page.evaluate(() => window.t185Inputs), 0);
        await reload();
        assert.equal(stored()[0].averageMonthlyOvertimeMinutes, minutes);
        assert.equal(
          await page.locator("#payroll-overtime").inputValue(),
          String(minutes / 60),
        );
      },
    );
  }

  await scenario(
    "計画なし・基本給の直接入力で1件作成",
    [],
    async ({ page, at, reload }) => {
      await at("base").fill("260000");
      await persisted(() => stored()[0]?.baseMonthlyYen === 260000, "基本給");
      await page.keyboard.press("Tab");
      await delay(QUIET);
      assert.equal(stored().length, 1);
      await reload();
      assert.equal(await at("base").inputValue(), "260000");
    },
  );

  await scenario(
    "計画なし・0の実入力で作成",
    [],
    async ({ page, at, reload }) => {
      await at("base").focus();
      await page.keyboard.press("Control+A");
      await page.keyboard.type("0");
      await persisted(() => stored().length === 1, "0入力");
      assert.equal(stored()[0].baseMonthlyYen, 0);
      await reload();
      assert.equal(stored().length, 1);
    },
  );

  // A car-daily plan needs the workdays, so checking the box alone is not yet
  // savable. Both checking with workdays and switching back are real edits.
  for (const [way, act] of [
    ["マウス", (box) => box.click()],
    ["Space", (box) => box.press("Space")],
  ]) {
    await scenario(
      "計画なし・モード変更（" + way + "）と出勤日数で作成",
      [],
      async ({ at, openDetails, reload }) => {
        await openDetails();
        await act(at("car-commute"));
        await openDetails();
        await at("workdays").fill("20");
        await persisted(
          () => stored()[0]?.commutingAllowanceMode === "car-daily",
          "モード",
        );
        assert.equal(stored().length, 1);
        await reload();
        assert.equal(await at("car-commute").isChecked(), true);
      },
    );
    await scenario(
      "計画なし・モードを往復（" + way + "）して作成",
      [],
      async ({ at, openDetails, reload }) => {
        await openDetails();
        await act(at("car-commute"));
        await openDetails();
        await at("workdays").fill("20");
        await persisted(
          () => stored()[0]?.commutingAllowanceMode === "car-daily",
          "車通勤への変更",
        );
        await openDetails();
        await act(at("car-commute"));
        await persisted(
          () => stored()[0]?.commutingAllowanceMode === "none",
          "モード",
        );
        assert.equal(stored().length, 1);
        await reload();
        assert.equal(stored().length, 1);
      },
    );
  }

  await scenario(
    "計画あり・0への編集、モード往復、編集直後のヘルプ",
    [plan({ taxableAllowanceMonthlyYen: 10000 })],
    async ({ page, at, openDetails, reload }) => {
      await at("allowance").fill("0");
      await page.getByRole("button", { name: "手当（月）の説明" }).click();
      await persisted(
        () => stored()[0].taxableAllowanceMonthlyYen === 0,
        "0への編集",
      );
      await openDetails();
      await at("car-commute").click();
      await persisted(
        () => stored()[0].commutingAllowanceMode === "car-daily",
        "マウス",
      );
      await openDetails();
      await at("car-commute").press("Space");
      await persisted(
        () => stored()[0].commutingAllowanceMode === "none",
        "Space",
      );
      await at("base").fill("270000");
      await page.getByRole("button", { name: "基本給（月）の説明" }).focus();
      await persisted(() => stored()[0].baseMonthlyYen === 270000, "基本給");
      await reload();
      assert.equal(await at("base").inputValue(), "270000");
      assert.equal(await at("allowance").inputValue(), "0");
    },
  );

  await scenario(
    "保存済みと同じ値の一括再入力は送信しない",
    [plan()],
    async ({ at, unchanged }) => {
      await unchanged(async () => {
        await at("base").fill("250000");
        await at("base").blur();
      });
    },
  );

  // Typing digit by digit passes through other values and marks the salary as
  // an actual input. The final amount is identical, but provenance changes.
  await scenario(
    "保存済みと同じ値の打ち直しは実績由来に更新する",
    [plan()],
    async ({ page, at, reload }) => {
      const before = stored();
      const sent = writes();
      await at("base").focus();
      await page.keyboard.press("Control+A");
      await page.keyboard.type("250000");
      await page.keyboard.press("Tab");
      await delay(QUIET);
      await reload();
      assert.ok(writes() > sent, "由来更新の送信");
      assert.deepEqual(
        stored(),
        before.map((item) => ({
          ...item,
          origin: { ...item.origin, baseMonthlyYen: "actual" },
        })),
      );
    },
  );

  await scenario(
    "編集後でも未編集欄とヘルプは再保存しない",
    [plan()],
    async ({ page, at, unchanged }) => {
      // 0件から年間賞与を入れると、再構成のたびに明細IDが変わり得る。
      await at("annual-bonus").fill("120000");
      await at("annual-bonus").blur();
      await persisted(() => stored()[0].bonuses.length === 1, "賞与");
      await unchanged(async () => {
        const help = page.getByRole("button", { name: "基本給（月）の説明" });
        await help.click();
        await help.press("Escape");
        await at("base").focus();
        for (let index = 0; index < 8; index += 1)
          await page.keyboard.press("Tab");
        await at("annual-bonus").focus();
        await at("annual-bonus").blur();
      });
    },
  );

  // Going offline replaces the editor; coming back draws it again.
  await scenario(
    "オフライン復帰後の無操作は保存しない",
    [plan()],
    async ({ context, unchanged, page }) => {
      await context.setOffline(true);
      await page.locator("#payroll-base").waitFor({ state: "detached" });
      await context.setOffline(false);
      await page.locator("#payroll-base").waitFor();
      await unchanged(async () => {
        await page.getByRole("button", { name: "基本給（月）の説明" }).click();
        await page.locator("#payroll-base").focus();
        await page.keyboard.press("Tab");
      });
    },
  );

  await scenario(
    "API不通中の実編集は端末に残り復帰後に届く",
    [plan()],
    async ({ page, at, reload }) => {
      await delay(QUIET);
      const before = await devicePlans(page);
      const payload = readState().payload;
      await page.route("**/api/**", (route) => route.abort());
      await page.getByRole("button", { name: "基本給（月）の説明" }).click();
      await at("base").focus();
      await page.keyboard.press("Tab");
      await delay(QUIET);
      assert.equal(await devicePlans(page), before, "不通中の無操作");
      await stepButton(page, "基本給（月）", "増やす").click();
      await delay(500);
      assert.notEqual(await devicePlans(page), before, "端末に積まれる");
      assert.equal(readState().payload, payload);
      await page.unroute("**/api/**");
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await persisted(() => stored()[0].baseMonthlyYen > 250000, "復帰後送信");
      const sent = stored()[0].baseMonthlyYen;
      await reload();
      assert.equal(await at("base").inputValue(), String(sent));
    },
  );

  await scenario(
    "有効化は有効のまま残り、給与値を書き換えない",
    [plan({ active: false })],
    async ({ page, reload }) => {
      await page.getByRole("button", { name: "有効化" }).click();
      await persisted(() => stored()[0].active === true, "有効化");
      await delay(QUIET);
      await reload();
      assert.equal(stored()[0].active, true);
      assert.equal(stored()[0].baseMonthlyYen, 250000);
    },
  );

  await checkDraftEvents(browser, failures);
  setState(initial);
  assert.equal(failures.length, 0, "TASK-185\n" + failures.join("\n"));
}

// Event level: how many drafts the renderer itself hands over.
async function checkDraftEvents(browser, failures) {
  const built = await build({
    configFile: false,
    logLevel: "warn",
    build: {
      write: false,
      lib: {
        entry: path.resolve("tests/payroll-draft-entry.ts"),
        formats: ["iife"],
        name: "payrollDraft",
      },
    },
  });
  const code = [built].flat()[0].output[0].code;
  for (const [label, plans] of [
    ["計画なし", []],
    ["計画あり", [plan()]],
  ]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const name = "イベント単体・" + label;
    try {
      await page.setContent('<main id="root"></main>');
      await page.addScriptTag({ content: code });
      await page.evaluate((items) => {
        window.drafts = window.payrollDraft.mount(
          document.getElementById("root"),
          items,
        );
      }, plans);
      const drafts = () => page.evaluate(() => window.drafts.length);
      await touchNothing(page);
      await stepWithoutMoving(page, "手当（月）");
      assert.equal(await drafts(), 0, "無操作で案が出た");
      for (const [way, act] of activations(
        stepButton(page, "手当（月）", "増やす"),
      )) {
        const before = await drafts();
        await act();
        assert.equal(await drafts(), before + 1, way + ": 案は1回");
      }
      const before = await drafts();
      await page.locator("#payroll-base").fill("1");
      assert.ok((await drafts()) > before, "直接入力");
      await page.locator("#payroll-base").blur();
      const committed = await drafts();
      await page.locator("#payroll-base").focus();
      await page.locator("#payroll-base").blur();
      assert.equal(await drafts(), committed, "確定後の再blur");
      console.log("TASK-185 " + name + ": PASS");
    } catch (error) {
      const reason = String(error.message).split("\n")[0];
      failures.push(name + ": " + reason);
      console.log("TASK-185 " + name + ": FAIL " + reason);
    } finally {
      await page.close();
    }
  }
}

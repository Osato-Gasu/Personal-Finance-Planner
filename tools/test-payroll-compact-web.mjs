/* global document, window, indexedDB, getComputedStyle */
// TASK-189: the compact synced payroll screen. The sample shown with no plan
// never reaches a form, a save or a send; the three results stay on screen at
// every size; no focused field hides behind them. Synthetic data only.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const year = Number(
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" })
    .format(new Date())
    .slice(0, 4),
);
// Longer than the server debounce (900ms) plus one local persist.
const QUIET = 2000;
const bonus = (suffix, month, grossYen) => ({
  id: "t189-bonus-" + suffix,
  paymentDate: String(year) + "-" + month + "-10",
  grossYen,
  socialInsuranceEligible: true,
  employmentInsuranceEligible: true,
});
const plan = (overrides = {}) => ({
  id: "t189-plan",
  targetYear: year,
  active: true,
  baseMonthlyYen: 250000,
  taxableAllowanceMonthlyYen: 10000,
  averageMonthlyOvertimeMinutes: 600,
  scheduledMonthlyMinutes: 9600,
  overtimeRateBasisPoints: 12500,
  monthlyNonTaxableCommutingYen: 0,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: 200,
    roundTripDistanceKmTenths: 200,
    fuelEfficiencyKmPerLiterTenths: 150,
    gasolinePriceYenPerLiter: 170,
  },
  commutingAllowanceMode: "none",
  nonTaxableCommutingAllowanceYenPerWorkday: 800,
  bonuses: [],
  ...overrides,
});
const huge = plan({
  baseMonthlyYen: 9999999999,
  taxableAllowanceMonthlyYen: 9999999999,
  commutingAllowanceMode: "car-daily",
  bonuses: [bonus("a", "06", 9999999999), bonus("b", "12", 9999999999)],
});

const sizes = [
  { name: "pc", width: 1280, height: 800, columns: 2 },
  { name: "phone", width: 390, height: 844, columns: 1 },
  { name: "short", width: 390, height: 500, columns: 1 },
  { name: "keyboard", width: 390, height: 420, columns: 1 },
  { name: "landscape", width: 844, height: 390, columns: 2 },
  { name: "narrow", width: 320, height: 640, columns: 1 },
  { name: "text150", width: 390, height: 844, columns: 1, text: "150%" },
  { name: "text200", width: 390, height: 844, columns: 1, text: "200%" },
  { name: "pc-text200", width: 1280, height: 800, columns: 1, text: "200%" },
];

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

// Inputs whose text is wider than the space inside them.
// With textSize the root font size changes in the same task, so the values are
// judged before any observer of the screen has had a chance to run.
const cutValues = (page, textSize = null) =>
  page.evaluate((size) => {
    if (size) document.documentElement.style.fontSize = size;
    return [
      ...document.querySelectorAll(
        ".payroll-form .numeric-control > .numeric-control-row > input",
      ),
    ]
      .filter((input) => input.clientWidth > 0)
      .filter((input) => {
        const style = getComputedStyle(input);
        const probe = document.createElement("span");
        probe.textContent = input.value;
        probe.style.cssText =
          "position:absolute;visibility:hidden;white-space:pre";
        probe.style.fontFamily = style.fontFamily;
        probe.style.fontSize = style.fontSize;
        probe.style.fontWeight = style.fontWeight;
        probe.style.fontVariantNumeric = style.fontVariantNumeric;
        document.body.append(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return (
          width >
          input.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight) +
            0.5
        );
      })
      .map((input) => input.id + "=" + input.value + " " + input.clientWidth);
  }, textSize);

const figures = (page) =>
  page
    .getByTestId("payroll-primary-result")
    .locator("strong")
    .allTextContents();

export async function checkPayrollCompact(
  browser,
  origin,
  readState,
  setState,
  requests,
  waitConfirmed,
) {
  const initial = readState();
  const failures = [];
  const shots = process.env.T189_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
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

  async function scenario(name, plans, run, viewport) {
    const state = JSON.parse(initial.payload);
    const self = state.members.find(({ role }) => role === "self");
    state.payrollPlans = plans.map((item) => ({ ...item, memberId: self.id }));
    setState({ ...initial, payload: JSON.stringify(state) });
    const context = await browser.newContext({
      serviceWorkers: "block",
      ...(viewport ? { viewport } : {}),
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
    const reload = async () => {
      await delay(QUIET);
      await waitConfirmed(page);
      await page.reload();
      await open();
    };
    const unchanged = async (act) => {
      await delay(QUIET);
      const before = [readState().payload, await devicePlans(page), writes()];
      await act();
      await delay(QUIET);
      assert.equal(readState().payload, before[0], "状態が変わった");
      assert.equal(await devicePlans(page), before[1], "端末の記録が変わった");
      assert.equal(writes(), before[2], "通信が出た");
    };
    try {
      await page.goto(origin + "/#/payroll");
      await open();
      await run({ page, at, reload, unchanged });
      assert.deepEqual(errors, []);
      console.log("TASK-189 " + name + ": PASS");
    } catch (error) {
      const reason = String(error.message).split("\n").slice(0, 6).join(" / ");
      failures.push(name + ": " + reason);
      console.log("TASK-189 " + name + ": FAIL " + reason);
    } finally {
      await context.close();
    }
  }

  const SAMPLE = ["280,000円", "280,000円", "3,760,000円"];
  const lookAround = async ({ page, at }) => {
    await page.locator(".payroll-details > summary").click();
    await page.locator(".payroll-details > summary").click();
    const help = page.getByRole("button", { name: "基本給（月）の説明" });
    await help.click();
    await help.press("Escape");
    await page.getByRole("button", { name: "月収の詳細", exact: true }).click();
    await at("base").focus();
    for (let index = 0; index < 20; index += 1)
      await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await at("base").focus();
    await at("base").blur();
  };

  await scenario("計画なし・入力例は表示だけ", [], async (tools) => {
    const { page, at, reload, unchanged } = tools;
    const label = page.getByTestId("payroll-sample-label");
    const check = async () => {
      assert.equal(await label.textContent(), "入力例・税引前");
      assert.deepEqual(await figures(page), SAMPLE);
      for (const [id, value] of [
        ["base", "0"],
        ["allowance", "0"],
        ["overtime", "0"],
        ["annual-bonus", "0"],
        ["scheduled", "160"],
        ["rate", "1.25"],
        ["daily-commuting-allowance", "800"],
        ["workdays", ""],
      ])
        assert.equal(await at(id).inputValue(), value, id);
      assert.ok(await at("workdays").isHidden());
      assert.ok(await page.locator(".payroll-bonus-toggle").isHidden());
      assert.ok(
        await page.getByTestId("payroll-take-home-linkability").isHidden(),
      );
    };
    await check();
    await unchanged(() => lookAround(tools));
    await reload();
    await check();
    assert.equal(stored().length, 0);
  });

  const onlyBase = async ({ page, at, reload }, base) => {
    const month = base.toLocaleString("ja-JP") + "円";
    const annual = (base * 12).toLocaleString("ja-JP") + "円";
    assert.deepEqual(await figures(page), [month, month, annual]);
    assert.equal(await page.getByTestId("payroll-sample-label").count(), 0);
    assert.ok(
      await page.getByTestId("payroll-take-home-linkability").isVisible(),
    );
    await persisted(() => stored()[0]?.baseMonthlyYen === base, "基本給");
    const saved = stored()[0];
    assert.equal(stored().length, 1);
    assert.deepEqual(
      [
        saved.taxableAllowanceMonthlyYen,
        saved.averageMonthlyOvertimeMinutes,
        saved.bonuses,
        saved.commutingAllowanceMode,
        saved.scheduledMonthlyMinutes,
        saved.overtimeRateBasisPoints,
        saved.active,
      ],
      [0, 0, [], "none", 9600, 12500, true],
    );
    await reload();
    assert.deepEqual(await figures(page), [month, month, annual]);
    assert.equal(await at("base").inputValue(), String(base));
  };

  await scenario("計画なし・基本給だけ25万円", [], async (tools) => {
    await tools.at("base").fill("250000");
    await tools.at("base").blur();
    await onlyBase(tools, 250000);
  });

  await scenario("計画なし・増減ボタンから開始", [], async (tools) => {
    await tools.page
      .getByRole("button", { name: /^基本給（月）を.*増やす$/u })
      .click();
    const value = Number(await tools.at("base").inputValue());
    assert.ok(value > 0);
    await onlyBase(tools, value);
  });

  await scenario("計画なし・手当から開始", [], async ({ page, at, reload }) => {
    await at("allowance").fill("20000");
    await at("allowance").blur();
    const expected = ["20,000円", "20,000円", "240,000円"];
    assert.deepEqual(await figures(page), expected);
    await persisted(
      () => stored()[0]?.taxableAllowanceMonthlyYen === 20000,
      "手当",
    );
    assert.equal(stored()[0].baseMonthlyYen, 0);
    await reload();
    assert.deepEqual(await figures(page), expected);
  });

  await scenario(
    "計画なし・車通勤だけでは例のまま、日数で確定",
    [],
    async ({ page, at }) => {
      await at("car-commute").click();
      await at("workdays").waitFor();
      assert.deepEqual(await figures(page), SAMPLE);
      await at("workdays").fill("20");
      await at("workdays").blur();
      assert.equal(await page.getByTestId("payroll-sample-label").count(), 0);
      assert.ok(await page.getByTestId("payroll-fuel-missing").isVisible());
      assert.equal((await figures(page))[1], "未計算");
      await persisted(() => stored().length === 1, "車通勤");
    },
  );

  await scenario(
    "無効計画だけ・実額と有効化を維持",
    [plan({ active: false, bonuses: [bonus("a", "06", 100000)] })],
    async (tools) => {
      const { page, at, reload, unchanged } = tools;
      const check = async () => {
        assert.equal(await at("base").inputValue(), "250000");
        assert.equal(await page.getByTestId("payroll-sample-label").count(), 0);
        const button = page.getByRole("button", { name: "有効化" });
        assert.equal(await button.count(), 1);
        // Plan management ends the screen.
        assert.ok(
          await button.evaluate(
            (node) =>
              node.closest(".payroll-plan-management") ===
              document.querySelector("#details > :last-child"),
          ),
        );
      };
      await check();
      await unchanged(() => lookAround(tools));
      await reload();
      await check();
      assert.equal(stored()[0].active, false);
    },
  );

  await scenario(
    "計画あり・入力と同時に結果を更新",
    [plan()],
    async ({ page, at }) => {
      assert.equal(await page.locator(".payroll-plan-management").count(), 0);
      const before = await figures(page);
      await at("base").fill("300000");
      assert.notDeepEqual(await figures(page), before);
      assert.equal((await figures(page))[0], "333,438円");
      const shown = await figures(page);
      // An amount that cannot be saved leaves the confirmed figures.
      await at("allowance").fill("1.5");
      assert.deepEqual(await figures(page), shown);
    },
  );

  await scenario(
    "競合中は保存しない入力を結果にも出さない",
    [plan({ averageMonthlyOvertimeMinutes: 0 })],
    async ({ page, at, unchanged }) => {
      // Another device changes the same field first.
      const peer = readState();
      const payload = JSON.parse(peer.payload);
      payload.payrollPlans[0].baseMonthlyYen = 240000;
      setState({
        savedAt: new Date().toISOString(),
        history: [peer.revision, ...peer.history],
        payload: JSON.stringify(payload),
        revision: peer.revision + 1,
      });
      const refused = page.waitForResponse(
        (res) =>
          res.url() === origin + "/api/diff" &&
          res.request().method() === "POST" &&
          res.status() === 409,
      );
      await at("base").fill("250001");
      await at("base").fill("250000");
      await at("base").fill("245000");
      await at("base").blur();
      await refused;
      await page.reload();
      await page.locator(".sync-conflict-box").waitFor();
      await at("base").waitFor();
      const shown = await figures(page);
      // While the conflict is open nothing is stored, so nothing is shown.
      await unchanged(async () => {
        await at("base").fill("260000");
        assert.deepEqual(await figures(page), shown, "打鍵");
        await at("base").blur();
        await at("allowance").fill("30000");
        await at("allowance").blur();
        await page
          .getByRole("button", { name: /^基本給（月）を.*増やす$/u })
          .click();
        assert.deepEqual(await figures(page), shown, "離脱と増減");
      });
    },
  );

  await scenario(
    "別タブの値を取り込んだ保存は、結果にも同じ値を使う",
    [plan({ averageMonthlyOvertimeMinutes: 0 })],
    async ({ page, at }) => {
      // While a send is still out, this screen is not redrawn with the other
      // tab's change; its own edit is then merged into that newer plan.
      let release;
      const held = new Promise((resolve) => (release = resolve));
      await page.context().route("**/api/diff", async (route) => {
        await held;
        await route.continue();
      });
      const other = await page.context().newPage();
      other.setDefaultTimeout(8000);
      await other.goto(origin + "/#/payroll");
      await other.locator("#payroll-allowance").waitFor();
      await waitConfirmed(other);
      await other.locator("#payroll-allowance").fill("20000");
      await other.locator("#payroll-allowance").blur();
      await delay(QUIET);
      assert.equal(
        await at("allowance").inputValue(),
        "10000",
        "この画面は前の値",
      );
      await at("base").fill("260000");
      assert.equal((await figures(page))[0], "280,000円");
      await at("base").blur();
      release();
      await persisted(
        () =>
          stored()[0].baseMonthlyYen === 260000 &&
          stored()[0].taxableAllowanceMonthlyYen === 20000,
        "両方の保存",
      );
    },
  );

  await scenario(
    "車通勤の表示と非表示で値を保持",
    [plan({ commutingAllowanceMode: "car-daily" })],
    async ({ page, at }) => {
      await at("workdays").waitFor();
      await at("car-commute").click();
      assert.ok(await at("workdays").isHidden());
      await persisted(
        () => stored()[0].commutingAllowanceMode === "none",
        "OFF",
      );
      assert.equal(
        stored()[0].commutingFuelEstimate.averageWorkdaysPerMonthTenths,
        200,
      );
      await at("car-commute").click();
      assert.equal(await at("workdays").inputValue(), "20.0");
      assert.ok(await page.locator("#payroll-workdays").isVisible());
    },
  );

  await scenario(
    "旧月額は状態と操作を保持",
    [
      plan({
        commutingAllowanceMode: "legacy-monthly",
        monthlyNonTaxableCommutingYen: 12345,
      }),
    ],
    async (tools) => {
      const { page, at, unchanged } = tools;
      await at("workdays").waitFor();
      assert.match(
        await page.locator("#payroll-commuting-mode-status").textContent(),
        /旧月額を使用中/u,
      );
      assert.ok(await at("car-commute").evaluate((node) => node.indeterminate));
      await unchanged(() => lookAround(tools));
      await page.locator(".payroll-details > summary").click();
      assert.match(
        await page.getByTestId("payroll-legacy-commuting").textContent(),
        /12,345円/u,
      );
      await at("base").fill("260000");
      await at("base").blur();
      await persisted(() => stored()[0].baseMonthlyYen === 260000, "基本給");
      assert.equal(stored()[0].commutingAllowanceMode, "legacy-monthly");
    },
  );

  for (const [label, rows] of [
    ["0件", []],
    ["1件", [bonus("a", "06", 100000)]],
    ["2件", [bonus("a", "06", 100000), bonus("b", "12", 200000)]],
  ]) {
    await scenario(
      "賞与明細" + label + "・参照の開閉",
      [plan({ bonuses: rows })],
      async ({ page, at, unchanged }) => {
        const toggle = page.locator(".payroll-bonus-toggle");
        const list = page.locator("#payroll-bonus-rows");
        assert.equal(await toggle.isVisible(), rows.length > 0);
        assert.ok(await list.isHidden());
        if (rows.length === 0) return;
        await unchanged(async () => {
          await toggle.click();
          assert.equal(await toggle.getAttribute("aria-expanded"), "true");
          assert.equal(await list.locator("dl").count(), rows.length);
          assert.match(await list.textContent(), /100,000円.*社会保険.*対象/u);
          assert.equal(await list.locator("input, button").count(), 0);
          await toggle.press("Enter");
          assert.ok(await list.isHidden());
          await toggle.press("Space");
          assert.ok(await list.isVisible());
        });
        assert.equal(
          (await at("annual-bonus").getAttribute("readonly")) !== null,
          rows.length > 1,
        );
      },
    );
  }

  await scenario(
    "入力欄の値と単位が欠けない（390幅）",
    [
      plan({
        baseMonthlyYen: 1500000,
        taxableAllowanceMonthlyYen: 100000,
        commutingAllowanceMode: "car-daily",
        bonuses: [bonus("a", "06", 30000000)],
      }),
    ],
    async ({ page }) => {
      const cut = await cutValues(page);
      assert.deepEqual(cut, []);
    },
    { width: 390, height: 844 },
  );

  await scenario(
    "長い値は1列になり、短くすれば2列に戻る",
    [plan()],
    async ({ page, at }) => {
      const columns = () =>
        page.evaluate(() =>
          document.querySelector("#payroll-base").getBoundingClientRect()
            .top ===
          document.querySelector("#payroll-allowance").getBoundingClientRect()
            .top
            ? 2
            : 1,
        );
      assert.equal(await columns(), 2);
      await at("base").fill("9999999999");
      assert.equal(await columns(), 1);
      assert.deepEqual(await cutValues(page), []);
      assert.ok(await at("base").evaluate((n) => n === document.activeElement));
      await at("base").fill("250000");
      assert.equal(await columns(), 2);
      assert.deepEqual(await cutValues(page), []);
    },
    { width: 390, height: 844 },
  );

  for (const size of sizes) {
    await scenario(
      "配置 " + size.name,
      [huge],
      async ({ page, at, unchanged }) => {
        if (size.text)
          assert.deepEqual(
            await cutValues(page, size.text),
            [],
            "文字を大きくした直後に欠ける",
          );
        await delay(200);
        const shot = async (suffix) => {
          if (shots)
            await page.screenshot({
              path: path.join(shots, size.name + suffix + ".png"),
            });
        };
        const layout = () =>
          page.evaluate(() => {
            const box = (selector) =>
              document.querySelector(selector).getBoundingClientRect();
            const main = document.querySelector("main");
            const results = [
              ...document.querySelectorAll(".payroll-primary-result"),
            ];
            return {
              main: main.getBoundingClientRect().toJSON(),
              overflow: [
                main.scrollWidth - main.clientWidth,
                document.documentElement.scrollWidth - window.innerWidth,
              ],
              band: box(".payroll-primary-results").toJSON(),
              results: results.map((node) => {
                const value = node.querySelector("strong");
                return {
                  ...node.getBoundingClientRect().toJSON(),
                  label: node.querySelector("button").textContent,
                  text: value.textContent,
                  clipped: value.scrollWidth - value.clientWidth,
                  labelOut:
                    node.querySelector("button").getBoundingClientRect().right -
                    node.getBoundingClientRect().right,
                };
              }),
              form: box(".payroll-form").toJSON(),
              bonus: box(".payroll-bonus-block").toJSON(),
              base: box("#payroll-base").toJSON(),
              allowance: box("#payroll-allowance").toJSON(),
              overtime: box("#payroll-overtime").toJSON(),
              commute: box(".payroll-commuting-toggle").toJSON(),
              open: document.querySelectorAll(".payroll-form details[open]")
                .length,
              frames: [
                ...document.querySelectorAll(
                  ".payroll-form .numeric-control > .numeric-control-row",
                ),
              ]
                .filter((row) => row.offsetParent)
                .map((row) => ({
                  height: row.getBoundingClientRect().height,
                  parts: [...row.children].map((child) =>
                    child.getBoundingClientRect().toJSON(),
                  ),
                  right: row.getBoundingClientRect().right,
                  align: getComputedStyle(row.querySelector("input")).textAlign,
                })),
              label: getComputedStyle(
                document.querySelector('label[for="payroll-base"]'),
              ).fontSize,
              gap: getComputedStyle(document.querySelector(".payroll-form"))
                .columnGap,
              rowGap: getComputedStyle(document.querySelector(".payroll-form"))
                .rowGap,
            };
          });
        await shot("-top");
        const seen = await layout();
        assert.deepEqual(
          seen.results.map((item) => item.label),
          ["月収", "実質月収", "年収"],
        );
        const wide = await page.evaluate(() => {
          const limit = document
            .querySelector("main")
            .getBoundingClientRect().right;
          return [...document.querySelectorAll("main *")]
            .filter((node) => node.getBoundingClientRect().right > limit + 1)
            .map((node) => node.tagName + "." + node.className)
            .slice(-6);
        });
        assert.equal(seen.overflow[0], 0, "横スクロール " + wide);
        // At 200% on a phone the shared header's sign-out button sticks out
        // (the same before this change), so only the screen itself is judged.
        if (size.name !== "text200") assert.equal(seen.overflow[1], 0);
        for (const item of seen.results) {
          assert.ok(item.height > 0 && item.text.endsWith("円"), item.label);
          assert.ok(item.clipped <= 0, item.label + " が欠ける");
          assert.ok(item.labelOut <= 0.5, item.label + " のラベルがはみ出す");
          assert.ok(item.left >= 0 && item.right <= size.width, item.label);
        }
        assert.equal(new Set(seen.results.map((item) => item.top)).size, 1);
        const columns = seen.base.top === seen.allowance.top ? 2 : 1;
        assert.equal(columns, size.columns, "列数");
        assert.equal(
          seen.overtime.left < seen.commute.left ? 2 : 1,
          size.columns,
        );
        assert.ok(seen.bonus.width >= seen.form.width - 1, "賞与は全幅");
        assert.ok(seen.form.width <= (size.text ? 1680 : 840.5), "最大幅");
        assert.equal(seen.open, 0, "詳細と刻み設定は閉じる");
        assert.deepEqual(await cutValues(page), [], "入力欄の値が欠ける");
        for (const frame of seen.frames) {
          assert.equal(frame.align, "right");
          const [input, unit, minus, plus] = frame.parts;
          // Enlarged text may move the unit and buttons to further lines.
          if (!size.text) {
            assert.ok(input.right <= unit.left + 0.5, "値→単位");
            assert.ok(unit.right <= minus.left + 0.5, "単位→−");
            assert.ok(minus.right <= plus.left + 0.5, "−と＋の順");
          }
          frame.parts.forEach((one, index) => {
            for (const other of frame.parts.slice(index + 1))
              assert.ok(
                one.right <= other.left + 0.5 ||
                  other.right <= one.left + 0.5 ||
                  one.bottom <= other.top + 0.5 ||
                  other.bottom <= one.top + 0.5,
                "枠内の部品が重ならない",
              );
          });
          assert.ok(plus.right <= frame.right + 0.5, "枠内");
          assert.ok(input.width >= 40, "入力幅 " + input.width);
          if (!size.text) {
            assert.ok(
              frame.height >= 32 && frame.height <= 34.5,
              "高さ " + frame.height,
            );
            for (const button of [minus, plus])
              assert.ok(
                button.width >= 26 && button.width <= 28,
                "ボタン幅 " + button.width,
              );
          }
        }
        if (!size.text) {
          assert.equal(seen.label, "12px");
          assert.ok(["16px", "20px"].includes(seen.gap), "列間 " + seen.gap);
          const row = parseFloat(seen.rowGap);
          assert.ok(row >= 8 && row <= 10, "行間 " + seen.rowGap);
        }

        // Tab forwards and back: nothing focused sits behind the results.
        await unchanged(async () => {
          await page.locator(".payroll-details > summary").click();
          const hidden = [];
          const order = [];
          const inspect = async (step) => {
            const found = await page.evaluate(() => {
              const node = document.activeElement;
              const main = document.querySelector("main");
              if (!node?.closest(".payroll-form")) return null;
              const rect = node.getBoundingClientRect();
              // An open help panel is an overlay drawn over the results, so
              // overlapping them hides nothing: check that it really is on top.
              // The panel lets the pointer through, which also hides it from
              // hit tests, so that is lifted while asking.
              let onTop = false;
              if (node.matches(".payroll-help-panel")) {
                node.style.pointerEvents = "auto";
                onTop = [rect.top + 2, rect.bottom - 2].every((y) =>
                  node.contains(
                    document.elementFromPoint(rect.left + rect.width / 2, y),
                  ),
                );
                node.style.pointerEvents = "";
              }
              return {
                onTop,
                name:
                  node.id || node.getAttribute("aria-label") || node.tagName,
                top: rect.top,
                bottom: rect.bottom,
                band: document
                  .querySelector(".payroll-primary-results")
                  .getBoundingClientRect().bottom,
                end: main.getBoundingClientRect().bottom,
              };
            });
            if (!found) return false;
            order.push(found.name);
            if (
              !found.onTop &&
              (found.top < found.band - 1 || found.bottom > found.end + 1)
            )
              hidden.push(step + " " + JSON.stringify(found));
            return true;
          };
          // Every help panel shows above the results and the header. Tab only
          // sometimes stops on one, so each is opened here.
          const triggers = page.locator(
            ".payroll-form .payroll-help-trigger:visible",
          );
          const total = await triggers.count();
          assert.ok(total >= 5, "説明の数 " + total);
          for (let index = 0; index < total; index += 1) {
            await triggers.nth(index).focus();
            const under = await triggers.nth(index).evaluate((trigger) => {
              const panel = document.getElementById(
                trigger.getAttribute("aria-controls"),
              );
              const rect = panel.getBoundingClientRect();
              const found = [];
              panel.style.pointerEvents = "auto";
              for (const x of [0.1, 0.5, 0.9])
                for (const y of [0.05, 0.5, 0.95]) {
                  const hit = document.elementFromPoint(
                    rect.left + rect.width * x,
                    rect.top + rect.height * y,
                  );
                  // Points outside the window are not covered by anything.
                  if (hit && !panel.contains(hit))
                    found.push(panel.id + " " + hit.tagName + "#" + hit.id);
                }
              panel.style.pointerEvents = "";
              return found;
            });
            assert.deepEqual(under.slice(0, 3), [], "説明欄が隠れる");
            await triggers.nth(index).evaluate((trigger) => trigger.blur());
          }
          // A long help panel is itself a scroller, which Chrome focuses; its
          // trigger's blur then drops the focus, so a few stops can be outside
          // the form before the next Tab continues.
          for (const key of ["Tab", "Shift+Tab"]) {
            await at(key === "Tab" ? "base" : "efficiency").focus();
            let inside = 0;
            let outside = 0;
            for (let count = 0; count < 120 && outside < 3; count += 1) {
              if (await inspect(key)) {
                inside += 1;
                outside = 0;
              } else outside += 1;
              await page.keyboard.press(key);
            }
            assert.ok(
              inside > 30,
              key + " の数 " + inside + " " + order.join(","),
            );
          }
          // A guided move from the far end of the page.
          for (const id of ["base", "annual-bonus", "efficiency"]) {
            await page
              .locator("main")
              .evaluate((node) => (node.scrollTop = node.scrollHeight));
            await at(id).evaluate((node) => {
              node.blur();
              node.focus();
            });
            await inspect("focus " + id);
          }
          assert.deepEqual(hidden.slice(0, 5), []);
        });
        await shot("-details");
        await page
          .locator("main")
          .evaluate((node) => (node.scrollTop = node.scrollHeight));
        const after = await layout();
        assert.ok(
          Math.abs(after.band.top - after.main.top) < 1,
          "帯は上部に固定",
        );
        assert.equal(after.results.length, 3);
        await shot("-scrolled");
      },
      { width: size.width, height: size.height },
    );
  }

  setState(initial);
  assert.equal(failures.length, 0, "TASK-189\n" + failures.join("\n"));
}

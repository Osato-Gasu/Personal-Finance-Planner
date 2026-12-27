/* global document, window, indexedDB, getComputedStyle, Event, AbortController */
// TASK-194: the compact synced payroll screen. Everything that can be pressed
// keeps a real 44 x 44 px box; the three results are whole at the top of every
// screen, and leave with the page on a low one; no focused field hides behind
// them; the sample shown with no plan never reaches a form, a save or a send.
// Synthetic data only.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  auditTargets,
  STEPPER_GAP_PX,
  TARGET_PX,
} from "./payroll-target-audit.mjs";

const year = Number(
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" })
    .format(new Date())
    .slice(0, 4),
);
// Longer than the server debounce (900ms) plus one local persist.
const QUIET = 2000;
const bonus = (suffix, month, grossYen) => ({
  id: "t194-bonus-" + suffix,
  paymentDate: String(year) + "-" + month + "-10",
  grossYen,
  socialInsuranceEligible: true,
  employmentInsuranceEligible: true,
});
const plan = (overrides = {}) => ({
  id: "t194-plan",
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

const inputs = {
  baseMonthlyYen: 1500000,
  commutingAllowanceMode: "car-daily",
  bonuses: [bonus("a", "06", 30000000), bonus("b", "12", 200000)],
};
// fixed: the results stay on screen while the page scrolls.
const sizes = [
  { name: "pc", width: 1280, height: 800, columns: 2, fixed: true },
  { name: "phone", width: 390, height: 844, columns: 1, fixed: true },
  { name: "phone-375", width: 375, height: 760, columns: 1, fixed: true },
  { name: "short", width: 390, height: 500, columns: 1, fixed: true },
  { name: "landscape", width: 844, height: 390, columns: 2, fixed: false },
  { name: "phone-440", width: 390, height: 440, columns: 1, fixed: false },
  { name: "phone-441", width: 390, height: 441, columns: 1, fixed: true },
  { name: "wide-440", width: 844, height: 440, columns: 2, fixed: false },
  { name: "wide-441", width: 844, height: 441, columns: 2, fixed: true },
  { name: "narrow", width: 320, height: 640, columns: 1, fixed: true },
  {
    name: "phone-text200",
    width: 390,
    height: 844,
    columns: 1,
    text: "200%",
  },
  {
    name: "landscape-text200",
    width: 844,
    height: 390,
    columns: 2,
    fixed: false,
    text: "200%",
  },
  { name: "pc-text200", width: 1280, height: 800, columns: 2, text: "200%" },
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
        ".payroll-form .numeric-control > .numeric-control-row .payroll-value > input",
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
          input.getBoundingClientRect().width -
            parseFloat(style.borderLeftWidth) -
            parseFloat(style.borderRightWidth) -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight) +
            0.5
        );
      })
      .map((input) => input.id + "=" + input.value + " " + input.clientWidth);
  }, textSize);

const allowsNone = ({ count, problems }, label) =>
  assert.equal(
    problems.length,
    0,
    `${label}: ${String(count)}個を検査、違反${String(problems.length)}件 ` +
      problems.slice(0, 60).join("、"),
  );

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
  const shots = process.env.T194_SHOTS;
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

  async function scenario(name, plans, run, viewport, options = {}) {
    const state = JSON.parse(initial.payload);
    const self = state.members.find(({ role }) => role === "self");
    state.payrollPlans = plans.map((item) => ({ ...item, memberId: self.id }));
    setState({ ...initial, payload: JSON.stringify(state) });
    const context = await browser.newContext({
      serviceWorkers: "block",
      ...(viewport ? { viewport } : {}),
      ...options,
    });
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
      await run({ page, at, openDetails, reload, unchanged });
      assert.deepEqual(errors, []);
      console.log("TASK-194 " + name + ": PASS");
    } catch (error) {
      const reason = String(error.message).split("\n").slice(0, 6).join(" / ");
      failures.push(name + ": " + reason);
      console.log("TASK-194 " + name + ": FAIL " + reason);
    } finally {
      await context.close();
    }
  }

  const SAMPLE = ["300,000円", "300,000円", "3,600,000円"];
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
      assert.equal(await label.textContent(), "仮・税引前");
      assert.deepEqual(await figures(page), SAMPLE);
      for (const [id, value] of [
        ["base", "300000"],
        ["allowance", "0"],
        ["overtime", "0"],
        ["annual-bonus", "0"],
        ["scheduled", "160"],
        ["rate", "1.25"],
        ["daily-commuting-allowance", "0"],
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
    const expected = ["320,000円", "320,000円", "3,840,000円"];
    assert.deepEqual(await figures(page), expected);
    await persisted(
      () => stored()[0]?.taxableAllowanceMonthlyYen === 20000,
      "手当",
    );
    assert.equal(stored()[0].baseMonthlyYen, 300000);
    await reload();
    assert.deepEqual(await figures(page), expected);
  });

  await scenario(
    "計画なし・車通勤だけでは例のまま、日数で確定",
    [],
    async ({ page, at, openDetails }) => {
      await openDetails();
      await at("car-commute").click();
      await openDetails();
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
    "競合中に受け付けない編集は結果にも出さない",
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
      await at("base").fill("245000");
      await at("base").blur();
      await refused;
      await page.reload();
      await page.locator(".sync-conflict-box").waitFor();
      await at("base").waitFor();
      const shown = await figures(page);
      // The conflict is answered by its two choices, not by another edit.
      await unchanged(async () => {
        await at("base").fill("260000");
        assert.deepEqual(await figures(page), shown, "打鍵");
        await at("base").blur();
        await page
          .getByRole("button", { name: /^基本給（月）を.*増やす$/u })
          .click();
        assert.deepEqual(await figures(page), shown, "離脱と増減");
      });
      const audit = await auditTargets(page);
      allowsNone(audit, "競合の選択肢も押せる大きさ");
    },
  );

  await scenario(
    "別タブの値を取り込んだ保存は、結果にも同じ値を使う",
    [plan({ averageMonthlyOvertimeMinutes: 0 })],
    async ({ page, at }) => {
      // The other tab's confirmed value propagates immediately; this screen's
      // own edit is then merged into that newer plan.
      let release;
      const held = new Promise((resolve) => (release = resolve));
      await page.route("**/api/diff", async (route) => {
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
        "20000",
        "別タブの確定値を反映",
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
      await page.locator(".payroll-details > summary").click();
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
      const { page, at, unchanged, openDetails } = tools;
      await openDetails();
      await at("workdays").waitFor();
      assert.match(
        await page.locator("#payroll-commuting-mode-status").textContent(),
        /旧月額を使用中/u,
      );
      assert.ok(await at("car-commute").evaluate((node) => node.indeterminate));
      await unchanged(() => lookAround(tools));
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
      assert.equal(await columns(), 1);
      await at("base").fill("999999999999");
      assert.equal(await columns(), 1);
      assert.deepEqual(await cutValues(page), []);
      assert.ok(await at("base").evaluate((n) => n === document.activeElement));
      await at("base").fill("250000");
      assert.equal(await columns(), 1);
      assert.deepEqual(await cutValues(page), []);
    },
    { width: 390, height: 844 },
  );

  // Everything the screen can open: details and bonus rows.
  const openAll = (page) =>
    page.evaluate(() => {
      for (const node of document.querySelectorAll("main details"))
        node.open = true;
      const toggle = document.querySelector(".payroll-bonus-toggle");
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
    });
  // The same audit has to fail on a screen that breaks each rule.
  const broken = {
    "26pxのボタン": [
      ".payroll-steppers > button { width: 26px !important; min-width: 0 !important; height: 26px !important; min-height: 0 !important; }",
      /26/u,
    ],
    "−と＋の間隔不足": [".payroll-steppers { gap: 2px !important; }", /間隔/u],
    見えない領域の重なり: [
      ".payroll-steppers > button:first-child { margin-right: -20px !important; }",
      /重な/u,
    ],
  };
  const auditCatches = async (page) => {
    for (const [name, [content, expected]] of Object.entries(broken)) {
      const style = await page.addStyleTag({ content });
      const { problems } = await auditTargets(page);
      await style.evaluate((node) => node.remove());
      assert.ok(
        problems.some((problem) => expected.test(problem)),
        "検査が「" + name + "」を見逃す " + problems.slice(0, 3),
      );
    }
  };
  const layout = (page) =>
    page.evaluate(() => {
      const box = (selector) =>
        document.querySelector(selector).getBoundingClientRect().toJSON();
      const main = document.querySelector("main");
      const limit = main.getBoundingClientRect().right;
      const digits = (node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().toJSON();
      };
      return {
        main: main.getBoundingClientRect().toJSON(),
        overflow: main.scrollWidth - main.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
        wide: [...document.querySelectorAll("main *")]
          .filter((node) => node.getBoundingClientRect().right > limit + 1)
          .map((node) => node.tagName + "." + node.className)
          .slice(-6),
        band: box(".payroll-primary-results"),
        results: [...document.querySelectorAll(".payroll-primary-result")].map(
          (node) => ({
            box: node.getBoundingClientRect().toJSON(),
            label: node.querySelector("button").textContent,
            text: node.querySelector("strong").textContent,
            digits: digits(node.querySelector("strong")),
            name: digits(node.querySelector("button")),
          }),
        ),
        form: box(".payroll-form"),
        columns: getComputedStyle(
          document.querySelector(".payroll-form"),
        ).gridTemplateColumns.split(" ").length,
        bonus: box(".payroll-bonus-block"),
        base: box("#payroll-base"),
        allowance: box("#payroll-allowance"),
        overtimeRow: document
          .querySelector("#payroll-overtime")
          .closest(".payroll-field")
          .getBoundingClientRect()
          .toJSON(),
        open: document.querySelectorAll(".payroll-form details[open]").length,
      };
    });
  // All three labels and figures are drawn, whole and uncovered, on screen.
  const wholeResults = async (page, size) => {
    const seen = await layout(page);
    assert.deepEqual(
      seen.results.map((item) => item.label),
      ["月収", "実質月収", "年収"],
    );
    for (const { label, text, box, digits, name } of seen.results) {
      assert.match(text, /^[\d,]+円$/u, label);
      for (const inner of [digits, name])
        assert.ok(
          inner.width > 0 &&
            inner.left >= box.left - 0.5 &&
            inner.right <= box.right + 0.5 &&
            inner.top >= box.top - 0.5 &&
            inner.bottom <= box.bottom + 0.5 &&
            inner.left >= 0 &&
            inner.right <= size.width &&
            // Text at 200% can be taller than a low screen; it then scrolls.
            (size.text ||
              (inner.top >= seen.main.top - 0.5 &&
                inner.bottom <= Math.min(size.height, seen.main.bottom) + 0.5)),
          label + " が欠ける " + JSON.stringify({ inner, box }),
        );
    }
    const covered = await page.evaluate(() => {
      const main = document.querySelector("main");
      const { scrollTop } = main;
      const found = [
        ...document.querySelectorAll(".payroll-primary-result > strong"),
      ]
        .filter((node) => {
          node.scrollIntoView({ behavior: "instant", block: "nearest" });
          const range = document.createRange();
          range.selectNodeContents(node);
          const rect = range.getBoundingClientRect();
          return [0.02, 0.5, 0.98].some(
            (x) =>
              !node.contains(
                document.elementFromPoint(
                  rect.left + rect.width * x,
                  rect.top + rect.height / 2,
                ),
              ),
          );
        })
        .map((node) => node.textContent);
      main.scrollTop = scrollTop;
      return found;
    });
    assert.deepEqual(covered, [], "結果が他の部品に隠れる");
    return seen;
  };
  const scrollTo = async (page, where) => {
    await page.locator("main").evaluate((node, to) => {
      node.scrollTop = to === "end" ? node.scrollHeight : 0;
    }, where);
    await delay(100);
  };

  for (const size of sizes)
    for (const [kind, values] of [
      ["通常", inputs],
      ["最長", huge],
    ])
      await scenario(
        "配置 " + size.name + "・" + kind,
        [plan(values)],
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
                path: path.join(
                  shots,
                  size.name +
                    (kind === "最長" ? "-long" : "") +
                    suffix +
                    ".png",
                ),
              });
          };
          await shot("-top");
          const seen = await wholeResults(page, size);
          assert.equal(seen.overflow, 0, "横スクロール " + seen.wide);
          // At 200% on a phone the shared header's sign-out button sticks out
          // (the same before this change), so only this screen is judged.
          if (!size.text) assert.equal(seen.pageOverflow, 0);
          assert.equal(seen.open, 0, "詳細と刻み設定は閉じる");
          if (kind === "通常") assert.equal(seen.columns, size.columns, "列数");
          assert.equal(
            Math.abs(seen.bonus.top - seen.overtimeRow.top) < 1,
            size.columns === 2,
            "賞与は2列では残業と同じ行、1列では独立した行",
          );
          const closed = await auditTargets(page);
          allowsNone(closed, "押せる大きさ（閉）");

          await unchanged(async () => {
            await openAll(page);
            await delay(200);
            assert.deepEqual(await cutValues(page), [], "入力欄の値が欠ける");
            const opened = await auditTargets(page);
            allowsNone(opened, "押せる大きさ（開）");
            assert.ok(opened.count > closed.count, "開いた部品も数える");
            assert.equal(
              (await layout(page)).overflow,
              0,
              "開いた横スクロール",
            );
            await auditCatches(page);
            await shot("-open");

            // Top, bottom and top again.
            await scrollTo(page, "end");
            await shot("-end");
            const bandHit = await page
              .locator(".payroll-primary-results")
              .evaluate((band) => {
                band.scrollIntoView({ block: "center", behavior: "instant" });
                const rect = band.getBoundingClientRect();
                const main = document
                  .querySelector("main")
                  .getBoundingClientRect();
                const top = Math.max(rect.top, main.top, 0);
                const bottom = Math.min(
                  rect.bottom,
                  main.bottom,
                  window.innerHeight,
                );
                if (bottom <= top) return false;
                const hit = document.elementFromPoint(
                  rect.left + rect.width / 2,
                  (top + bottom) / 2,
                );
                return Boolean(hit && band.contains(hit));
              });
            assert.ok(bandHit, "サマリ帯を表示して中央を操作できる");
            await scrollTo(page, "top");
            await wholeResults(page, size);

            // Tab forwards and back: nothing focused is hidden.
            const hidden = [];
            for (const [key, start] of [
              ["Tab", ".payroll-compact button"],
              ["Shift+Tab", ".payroll-details-grid input"],
            ]) {
              const nodes = page.locator(start);
              await (key === "Tab" ? nodes.first() : nodes.last()).focus();
              let inside = 0;
              let outside = 0;
              for (let count = 0; count < 120 && outside < 3; count += 1) {
                const found = await page.evaluate(() => {
                  const node = document.activeElement;
                  if (!node?.closest(".payroll-compact")) return null;
                  const rect = node.getBoundingClientRect();
                  const main = document
                    .querySelector("main")
                    .getBoundingClientRect();
                  const band = document.querySelector(
                    ".payroll-primary-results",
                  );
                  const strip = band.getBoundingClientRect();
                  const over =
                    band.contains(node) || node.matches(".payroll-help-panel");
                  return {
                    name: node.id || node.getAttribute("aria-label"),
                    hidden:
                      !over &&
                      (rect.top < Math.max(main.top, strip.bottom) - 1 ||
                        rect.bottom > main.bottom + 1),
                    where: [rect.top, rect.bottom, strip.bottom, main.bottom],
                  };
                });
                if (found) {
                  inside += 1;
                  outside = 0;
                  if (found.hidden) hidden.push(key + JSON.stringify(found));
                } else outside += 1;
                await page.keyboard.press(key);
              }
              assert.ok(inside > 20, key + " の数 " + inside);
            }
            assert.deepEqual(hidden.slice(0, 4), [], "焦点が隠れる");
            for (const id of ["base", "annual-bonus", "efficiency"]) {
              await scrollTo(page, "end");
              await at(id).evaluate((node) => {
                node.blur();
                node.focus();
              });
              const clear = await at(id).evaluate((node) => {
                const rect = node.getBoundingClientRect();
                return node.contains(
                  document.elementFromPoint(
                    rect.left + rect.width / 2,
                    rect.top + 3,
                  ),
                );
              });
              assert.ok(clear, id + " への移動で隠れる");
            }
          });
        },
        { width: size.width, height: size.height },
      );

  // One press is one step of the width the item is defined with. The widths are
  // written out here, never taken from the screen: a screen that always moved
  // two steps would otherwise confirm itself. Yen by 1, hours by one minute,
  // days, km and km/L by 0.1, the rate by 0.0001; that is 1 in stored units.
  const fuel = (key) => (item) => item.commutingFuelEstimate[key];
  const steppers = [
    ["payroll-base", 1, "50", (item) => item.baseMonthlyYen],
    ["payroll-allowance", 1, "50", (item) => item.taxableAllowanceMonthlyYen],
    [
      "payroll-overtime",
      60,
      "0.5",
      (item) => item.averageMonthlyOvertimeMinutes,
      60,
    ],
    ["payroll-workdays", 10, "5", fuel("averageWorkdaysPerMonthTenths")],
    ["payroll-annual-bonus", 1, "50", (item) => item.bonuses[0].grossYen],
    ["payroll-scheduled", 60, "0.5", (item) => item.scheduledMonthlyMinutes],
    ["payroll-rate", 10000, "0.5", (item) => item.overtimeRateBasisPoints],
    [
      "payroll-daily-commuting-allowance",
      1,
      "50",
      (item) => item.nonTaxableCommutingAllowanceYenPerWorkday,
    ],
    ["payroll-gasoline-price", 1, "50", fuel("gasolinePriceYenPerLiter")],
    ["payroll-distance", 10, "5", fuel("roundTripDistanceKmTenths")],
    ["payroll-efficiency", 10, "5", fuel("fuelEfficiencyKmPerLiterTenths")],
  ].map(([key, scale, width, stored, step = 1]) => ({
    key,
    scale,
    width,
    stored,
    step,
  }));
  // Half of the required 44px, just inside its edge.
  const EDGE = TARGET_PX / 2 - 1.5;

  async function checkPresses({ page, unchanged }, text) {
    if (text)
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size;
      }, text);
    await openAll(page);
    await delay(200);
    const original = plan({
      ...inputs,
      bonuses: [bonus("a", "06", 300000)],
    });
    // The displayed value in stored units; it has to be a whole number of them.
    const units = async ({ input, scale, name }) => {
      const value = Number(await input.inputValue()) * scale;
      assert.ok(
        Math.abs(value - Math.round(value)) < 1e-6,
        name + " の値が保存単位に合わない " + value,
      );
      return Math.round(value);
    };
    const place = async (button) => {
      await button.evaluate((node) =>
        node.scrollIntoView({ behavior: "instant", block: "center" }),
      );
      const box = await button.boundingBox();
      return { ...box, cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
    };
    const click = (button) => button.evaluate((node) => node.click());
    const pointers = {
      ポインター: (x, y) => page.mouse.click(x, y),
      タッチ: (x, y) => page.touchscreen.tap(x, y),
    };
    /** What is wrong with one press; an empty text when it is one step. */
    const press = async (target, sign, way, act) => {
      const before = await units(target);
      await act();
      const change = (await units(target)) - before;
      // Back to where it was, whatever the press did.
      const back = change > 0 ? target.minus : target.plus;
      for (
        let left = Math.min(Math.abs(change / target.step), 4);
        left > 0;
        left -= 1
      )
        if ((await units(target)) !== before) await click(back);
      return change === sign * target.step
        ? ""
        : `${target.name} の${sign < 0 ? "−" : "＋"}を${way}で1回押すと` +
            `${String(change)}単位動く（正しくは${String(sign * target.step)}）`;
    };
    /** Presses next to the buttons; whatever moves a value is returned. */
    const pressBeside = async (target) => {
      const found = [];
      for (const button of [target.minus, target.plus])
        for (const [side, dx, dy] of [
          ["左", -1, 0],
          ["右", 1, 0],
          ["上", 0, -1],
          ["下", 0, 1],
        ])
          for (const [way, act] of Object.entries(pointers)) {
            const box = await place(button);
            // The middle of the required 8px around the button.
            const x = box.cx + dx * (box.width / 2 + STEPPER_GAP_PX / 2);
            const y = box.cy + dy * (box.height / 2 + STEPPER_GAP_PX / 2);
            const before = await units(target);
            await act(x, y);
            const after = await units(target);
            if (after !== before)
              found.push(
                `${target.name} の境界外（${side}・${way}）で` +
                  `${String(after - before)}単位動く`,
              );
            // A tap may close a section or open a help; neither is an edit.
            await openAll(page);
          }
      return found;
    };
    const target = (key, scale, name, row, step) => ({
      key,
      scale,
      name,
      step,
      input: row.locator("input"),
      minus: row.locator("button").nth(0),
      plus: row.locator("button").nth(1),
    });
    const fields = steppers.map(({ key, scale, step }) =>
      target(
        key,
        scale,
        key,
        page.locator(
          `.payroll-form [data-numeric-key="${key}"] > .numeric-control-row`,
        ),
        step,
      ),
    );
    // Nothing that steps on this screen is left out.
    assert.equal(
      await page
        .locator(
          ".payroll-form :is([data-numeric-direction], [data-step-direction]):visible",
        )
        .count(),
      2 * fields.length,
      "増減ボタンの数",
    );
    for (const [index, field] of fields.entries())
      assert.equal(
        await units(field),
        steppers[index].stored(original),
        field.name + " の最初の値",
      );

    const pressAll = async (targets) => {
      const problems = [];
      for (const one of targets)
        for (const [button, sign, ending] of [
          [one.minus, -1, /減らす$/u],
          [one.plus, 1, /増やす$/u],
        ]) {
          assert.match(await button.getAttribute("aria-label"), ending);
          for (const [spot, dx, dy] of [
            ["中央", 0, 0],
            ["左縁", -EDGE, 0],
            ["右縁", EDGE, 0],
            ["上縁", 0, -EDGE],
            ["下縁", 0, EDGE],
          ])
            for (const [way, act] of Object.entries(pointers)) {
              const box = await place(button);
              problems.push(
                await press(one, sign, spot + "の" + way, () =>
                  act(box.cx + dx, box.cy + dy),
                ),
              );
            }
          for (const key of ["Enter", "Space"])
            problems.push(await press(one, sign, key, () => button.press(key)));
        }
      const wrong = problems.filter(Boolean);
      assert.equal(
        wrong.length,
        0,
        `${String(problems.length)}回中${String(wrong.length)}回が誤り ` +
          wrong.slice(0, 6).join("、"),
      );
    };
    const besideAll = async (targets) => {
      const wrong = [];
      for (const one of targets) wrong.push(...(await pressBeside(one)));
      assert.equal(wrong.length, 0, wrong.slice(0, 6).join("、"));
    };

    await pressAll(fields);
    await unchanged(() => besideAll(fields));
    // Compact payroll intentionally has no step-width preference panel.
    assert.equal(await page.locator(".payroll-step-settings").count(), 0);

    // The checks above have to notice a screen that steps twice, and one that
    // steps when pressed beside a button.
    const breakIt = (kind) =>
      page.evaluate((what) => {
        const stop = new AbortController();
        const options = { capture: true, signal: stop.signal };
        const button = document.querySelector(
          '[data-numeric-key="payroll-base"] [data-numeric-direction="1"]',
        );
        let again = false;
        if (what === "twice")
          document.addEventListener(
            "click",
            (event) => {
              if (again || !button.contains(event.target)) return;
              again = true;
              // click() inside a key's own click would be ignored.
              button.dispatchEvent(new Event("click", { bubbles: true }));
              again = false;
            },
            options,
          );
        else
          for (const type of ["mousedown", "touchstart"])
            document.addEventListener(
              type,
              (event) => {
                const { clientX, clientY } = event.touches?.[0] ?? event;
                const under = document.elementFromPoint(clientX, clientY);
                if (!button.contains(under)) button.click();
              },
              options,
            );
        window.repairScreen = () => stop.abort();
      }, kind);
    const repair = () => page.evaluate(() => window.repairScreen());
    const [base] = fields;
    await breakIt("twice");
    const box = await place(base.plus);
    for (const [way, act] of [
      ["ポインター", () => page.mouse.click(box.cx, box.cy)],
      ["タッチ", () => page.touchscreen.tap(box.cx, box.cy)],
      ["Enter", () => base.plus.press("Enter")],
    ])
      assert.match(
        await press(base, 1, way, act),
        /2単位動く/u,
        "2刻みを見逃す " + way,
      );
    await repair();
    await breakIt("beside");
    assert.ok((await pressBeside(base)).length > 0, "境界外の増減を見逃す");
    await repair();
    while ((await units(base)) > original.baseMonthlyYen)
      await click(base.minus);

    // One real press of every "+" is saved as exactly one step.
    for (const { plus } of fields) await plus.press("Enter");
    const saved = () =>
      steppers.map(({ key, stored: read }) => key + "=" + read(stored()[0]));
    const expected = steppers.map(
      ({ key, stored: read, step }) =>
        key + "=" + String(read(original) + step),
    );
    await delay(QUIET);
    await persisted(
      () => JSON.stringify(saved()) === JSON.stringify(expected),
      "1回ずつの増加 " + saved(),
    );
  }

  for (const size of sizes.filter(({ name }) => !/44[01]$/u.test(name)))
    await scenario(
      "増減の操作 " + size.name,
      [plan({ ...inputs, bonuses: [bonus("a", "06", 300000)] })],
      (tools) => checkPresses(tools, size.text),
      { width: size.width, height: size.height },
      { hasTouch: true },
    );

  await scenario(
    "ページ拡大200%とソフトキーボード模擬",
    [plan(inputs)],
    async ({ page, at, unchanged }) => {
      const flows = () =>
        page
          .locator(".payroll-compact")
          .evaluate((node) => node.classList.contains("payroll-results-flow"));
      const settles = async (expected, label) => {
        const end = Date.now() + 3000;
        while ((await flows()) !== expected) {
          assert.ok(Date.now() < end, label);
          await delay(50);
        }
      };
      assert.equal(await flows(), false);
      await at("base").focus();
      const shown = await figures(page);
      const cdp = await page.context().newCDPSession(page);
      await unchanged(async () => {
        for (const scale of [2, 1]) {
          await cdp.send("Emulation.setPageScaleFactor", {
            pageScaleFactor: scale,
          });
          await settles(scale === 2, "拡大" + scale);
        }
        // A software keyboard only shrinks the visual viewport. This imitates
        // that event; it is not a real keyboard.
        for (const [height, flow] of [
          [430, true],
          [null, false],
        ]) {
          await page.evaluate((value) => {
            if (value === null) delete window.visualViewport.height;
            else
              Object.defineProperty(window.visualViewport, "height", {
                configurable: true,
                value,
              });
            window.visualViewport.dispatchEvent(new Event("resize"));
          }, height);
          await settles(flow, "キーボード模擬 " + height);
        }
        assert.ok(
          await at("base").evaluate((n) => n === document.activeElement),
          "焦点を保つ",
        );
        assert.deepEqual(await figures(page), shown);
      });
    },
    { width: 390, height: 844 },
    { hasTouch: true, isMobile: true },
  );

  await scenario(
    "無効計画の有効化ボタンも押せる大きさ",
    [plan({ active: false, bonuses: [bonus("a", "06", 100000)] })],
    async ({ page }) => {
      await openAll(page);
      allowsNone(await auditTargets(page), "有効化を含む全操作");
    },
    { width: 320, height: 640 },
  );

  setState(initial);
  assert.equal(failures.length, 0, "TASK-194\n" + failures.join("\n"));
}

/* global document, indexedDB, localStorage, sessionStorage, window */
import assert from "node:assert/strict";

// Set to a directory to keep screenshots of the checked sizes.
const shots = process.env.NISA_SIMULATOR_SHOTS;

const inputs = {
  opening: "開始時評価額（円）",
  monthly: "毎月の積立額（円）",
  rate: "仮定利回り（年率・%）",
  years: "積立期間（年）",
};
const example = ["7,200,000円", "+4,974,135円", "12,174,135円"];
const defaultExample = ["3,600,000円", "+583,440円", "4,183,440円"];
// No amount of the synthetic state looks like these.
const scratch = {
  opening: "1234567",
  monthly: "54321",
  rate: "7.7",
  years: "13",
};

export const scratchAmounts = /1234567|54321|65432/;
export const fillScratch = (page) => simulator(page).fill(scratch);

function simulator(page) {
  const box = page.locator('[role="region"][aria-label="積立の試算"]');
  const field = (key) => box.getByLabel(inputs[key], { exact: true });
  return {
    box,
    field,
    band: box.locator(".nisa-simulator-band"),
    fill: async (values) => {
      const fold = box.locator("xpath=..");
      if ((await fold.getAttribute("open")) === null)
        await fold.locator(":scope > summary").click();
      for (const [key, value] of Object.entries(values))
        await field(key).fill(value);
    },
    amounts: () =>
      box.locator(".nisa-simulator-figure > strong").allInnerTexts(),
    principalLabel: () =>
      box.locator(".nisa-simulator-figure > span").first().innerText(),
    reset: async () => {
      for (const [key, value] of Object.entries({
        opening: "0",
        monthly: "30000",
        rate: "3",
        years: "10",
      }))
        await field(key).fill(value);
    },
    // The ends of both lines, back in yen, and the labels of the axes.
    chart: () =>
      box.locator(".nisa-simulator-chart").evaluate((chart) => {
        const graph = chart.querySelector(".nisa-simulator-plot > svg");
        const top = Number(graph.dataset.topYen);
        const ends = (kind) => {
          const points = graph
            .querySelector("path.nisa-simulator-" + kind)
            .getAttribute("d")
            .slice(1)
            .split("L")
            .map((point) => point.split(" ").map(Number));
          return {
            count: points.length,
            startX: points[0][0],
            start: (1 - points[0][1] / 1000) * top,
            endX: points.at(-1)[0],
            end: (1 - points.at(-1)[1] / 1000) * top,
            path: graph
              .querySelector("path.nisa-simulator-" + kind)
              .getAttribute("d"),
          };
        };
        const labels = (axis) =>
          Array.from(
            chart.querySelectorAll(".nisa-simulator-" + axis + " > span"),
            (node) => node.textContent,
          );
        return {
          top,
          value: ends("value"),
          principal: ends("principal"),
          x: labels("x"),
          y: labels("y"),
          legend: Array.from(
            chart.querySelectorAll("li"),
            (node) => node.textContent,
          ),
        };
      }),
  };
}

const number = (text) => Number(text.replace(/[,円+]/g, ""));

async function assertChart(sim, months, start = 0) {
  const [principal, , value] = await sim.amounts();
  const chart = await sim.chart();
  const near = (actual, expected) =>
    assert.ok(
      Math.abs(actual - expected) <= chart.top / 100_000,
      `${actual} is not ${expected}`,
    );
  for (const [line, end] of [
    [chart.value, value],
    [chart.principal, principal],
  ]) {
    assert.equal(line.count, months + 1);
    assert.equal(line.startX, 0);
    assert.equal(line.endX, 1000);
    near(line.start, start);
    near(line.end, number(end));
  }
  assert.ok(chart.legend[0].endsWith("（実線） " + value));
  assert.ok(chart.legend[1].endsWith("（破線） " + principal));
  assert.equal(chart.x[0], "開始");
  assert.equal(chart.x.at(-1), months / 12 + "年");
  assert.ok(chart.y.length >= 2 && chart.y.every((label) => /円$/.test(label)));
  return chart;
}

/** Everything the page keeps on the device. */
function deviceRecords(page) {
  return page.evaluate(async () => {
    const wait = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const databases = {};
    for (const { name } of await indexedDB.databases()) {
      const db = await wait(indexedDB.open(name));
      databases[name] = {};
      for (const store of db.objectStoreNames) {
        const records = db.transaction(store).objectStore(store);
        databases[name][store] = [
          await wait(records.getAllKeys()),
          await wait(records.getAll()),
        ];
      }
      db.close();
    }
    return JSON.stringify({
      databases,
      local: { ...localStorage },
      session: { ...sessionStorage },
    });
  });
}

/** The copy of the last read carries its time, so only a visit compares it. */
const databasesOf = (records) => JSON.stringify(JSON.parse(records).databases);

const settled = (page) =>
  page.waitForFunction(
    () =>
      document.querySelector("#nav-sync-status .nav-sync-state")
        ?.textContent === "確定済み" &&
      document.querySelector("#details > *") &&
      !document.querySelector("#details > [data-left]"),
  );

async function open(page, origin, hash) {
  await page.goto(origin + "/" + hash);
  await settled(page);
}

async function visit(page, name) {
  // The screen being left stays until the next one is drawn.
  await page.evaluate(() => {
    for (const node of document.querySelectorAll("#details > *"))
      node.dataset.left = "";
  });
  await page.getByRole("link", { name, exact: true }).click();
  await settled(page);
}

async function readScreens(page) {
  const screens = {};
  for (const name of ["ホーム", "家計簿", "貯金表"]) {
    await visit(page, name);
    screens[name] = await page.locator("#details").innerText();
  }
  screens.nav = await page.locator("nav .nav-value").allTextContents();
  return screens;
}

export async function checkNisaSimulator(
  browser,
  origin,
  readState,
  writeState,
  requests,
) {
  const linked = readState();
  const state = JSON.parse(linked.payload);
  assert.ok(state.cashflow.nisaLink, "an adopted NISA plan is needed");
  const without = (key) => {
    const cashflow = { ...state.cashflow, nisaLink: undefined };
    if (key) cashflow[key] = [];
    return { ...linked, payload: JSON.stringify({ ...state, cashflow }) };
  };
  writeState(without("nisaPlans"));
  await checkSizes(browser, origin);
  await checkIsolation(browser, origin, readState, requests, "no plan");
  for (const [name, start] of [
    ["unlinked plan", without()],
    ["linked plan", linked],
  ]) {
    writeState(start);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await open(page, origin, "#/nisa-plans");
      assert.equal(
        await simulator(page).box.count(),
        0,
        `${name}: scratch pad is absent with a saved plan`,
      );
    } finally {
      await context.close();
    }
  }
  console.log(
    "TASK-193 NISA scratch pad: amounts, graph, unusable input, sizes, focus, nothing stored or sent without a plan, absent with a saved plan, offline",
  );
}

async function checkIsolation(browser, origin, readState, requests, name) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const sim = simulator(page);
  const writes = () =>
    requests.filter(([method]) => method !== "GET" && method !== "HEAD");
  try {
    await open(page, origin, "#/savings");
    const screens = await readScreens(page);
    const before = await deviceRecords(page);
    const server = JSON.stringify(readState());
    requests.length = 0;

    await visit(page, "NISA計画");
    await sim.fill({ years: "20", rate: "5" });
    assert.deepEqual(await sim.amounts(), example, name);
    assert.equal(await sim.principalLabel(), "積立元本");
    await assertChart(sim, 240);
    const entered = await deviceRecords(page);

    // Each input on its own. The amounts come from the unit test's table.
    for (const [key, value, expected, months, start] of [
      ["rate", "0", ["7,200,000円", "0円", "7,200,000円"], 240],
      ["rate", "-5", ["7,200,000円", "-2,687,929円", "4,512,071円"], 240],
      [
        "monthly",
        "100000",
        ["24,000,000円", "+16,580,449円", "40,580,449円"],
        240,
      ],
      ["years", "1", ["360,000円", "+8,177円", "368,177円"], 12],
      [
        "opening",
        "1000000",
        ["8,200,000円", "+6,627,432円", "14,827,432円"],
        240,
        1_000_000,
      ],
    ]) {
      await sim.fill({ [key]: value });
      assert.deepEqual(await sim.amounts(), expected);
      const chart = await assertChart(sim, months, start);
      if (value === "0") assert.equal(chart.value.path, chart.principal.path);
      assert.equal(
        await sim.principalLabel(),
        key === "opening" ? "比較元本" : "積立元本",
      );
      await sim.reset();
      assert.deepEqual(await sim.amounts(), defaultExample);
      await sim.fill({ years: "20", rate: "5" });
      assert.deepEqual(await sim.amounts(), example);
      assert.equal(await sim.principalLabel(), "積立元本");
    }

    // Exactly half a yen rounds up, in the figures and in the graph alike.
    await sim.fill({
      opening: "1000500",
      monthly: "0",
      rate: "-0.1",
      years: "1",
    });
    assert.deepEqual(await sim.amounts(), [
      "1,000,500円",
      "-1,000円",
      "999,500円",
    ]);
    await assertChart(sim, 12, 1_000_500);
    await sim.reset();

    // Unusable text keeps the last usable result, marked as such.
    const notice = sim.box.locator(".nisa-simulator-notice");
    const large = sim.box.getByText("結果が大きすぎて", { exact: false });
    await sim.fill({ years: "10" });
    const usable = await sim.amounts();
    for (const [key, value] of [
      ["opening", ""],
      ["opening", "-1"],
      ["monthly", "1.5"],
      ["monthly", "9".repeat(300)],
      ["rate", "30.1"],
      ["rate", "あ"],
      ["years", "0"],
      ["years", "51"],
    ]) {
      const old = await sim.field(key).inputValue();
      await sim.fill({ [key]: value });
      assert.equal(await sim.field(key).getAttribute("aria-invalid"), "true");
      assert.equal(await large.isVisible(), false);
      assert.match(
        await notice.innerText(),
        /前回の有効な条件（開始時0円・毎月30,000円・年率3%・10年）/,
      );
      assert.deepEqual(await sim.amounts(), usable);
      await sim.fill({ [key]: old });
      assert.equal(await sim.field(key).getAttribute("aria-invalid"), "false");
      assert.equal(await notice.isVisible(), false);
    }
    await sim.fill({ monthly: "9007199254740991" });
    assert.equal(await large.isVisible(), true);
    assert.equal(await notice.isVisible(), true);
    await sim.reset();
    assert.equal(await large.isVisible(), false);

    await sim.fill(scratch);
    await sim.field("years").press("Enter");
    const help = sim.box.getByText("入力の範囲と計算の前提", { exact: true });
    assert.equal(await sim.box.locator("details").getAttribute("open"), null);
    await help.click();
    assert.equal(await sim.box.locator("li").last().isVisible(), true);
    await help.click();
    // Scratch inputs do not populate or save the separate formal editor.
    assert.equal(await page.getByLabel("毎月積立額（円）").inputValue(), "0");
    assert.equal(await deviceRecords(page), entered);

    // Away and back, Back and Forward, and a reload all start over.
    for (const [index, leave] of [
      async () => {
        await visit(page, "貯金表");
        await visit(page, "NISA計画");
      },
      async () => {
        await page.goBack();
        await page.locator("#details .savings").first().waitFor();
        await page.goForward();
        await sim.box.waitFor({ state: "attached" });
      },
      () => page.reload(),
    ].entries()) {
      await sim.fill(scratch);
      const beforeLeave = await sim.amounts();
      await leave();
      await sim.box.waitFor({ state: "attached" });
      await sim.fill({});
      assert.deepEqual(
        await sim.amounts(),
        index === 2 ? defaultExample : beforeLeave,
      );
      assert.equal(
        await sim.field("monthly").inputValue(),
        index === 2 ? "30000" : scratch.monthly,
      );
    }
    assert.deepEqual(await readScreens(page), screens);
    assert.equal(databasesOf(await deviceRecords(page)), databasesOf(before));
    assert.equal(JSON.stringify(readState()), server);
    assert.deepEqual(writes(), []);

    // Read-only: the scratch pad still works, the formal entry is withheld.
    await visit(page, "端末設定");
    await page.getByRole("button", { name: "この端末で有効化" }).click();
    await page.getByText("オフライン閲覧 オン").first().waitFor();
    await visit(page, "NISA計画");
    await context.setOffline(true);
    await page
      .locator("#status")
      .filter({ hasText: "オフライン・閲覧のみ" })
      .waitFor();
    await sim.fill({ rate: "0" });
    assert.deepEqual(await sim.amounts(), [
      "3,600,000円",
      "0円",
      "3,600,000円",
    ]);
    assert.equal(
      await page.getByRole("button", { name: "NISA案を作る" }).count(),
      0,
    );
  } finally {
    await context.close();
  }
}

/** The positive control: the same log does see a formal save. */
export async function checkFormalSave(browser, origin, readState, requests) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const sim = simulator(page);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const cashflow = () => JSON.parse(readState().payload).cashflow;
  try {
    await open(page, origin, "#/nisa-plans");
    const before = cashflow();
    const revision = readState().revision;
    await sim.fill(scratch);
    await button("合成NISA").click();
    await page.getByLabel("積立額（円）", { exact: true }).fill("190");
    await button("NISA計画を試算").click();
    await button("NISA計画を保存").waitFor();
    // A formal preview stays valid while the scratch pad changes.
    await sim.fill({ monthly: "65432" });
    requests.length = 0;
    page.once("dialog", (dialog) => dialog.dismiss());
    await button("NISA計画を保存").click();
    assert.equal(readState().revision, revision);
    page.once("dialog", (dialog) => dialog.accept());
    await button("NISA計画を保存").click();
    await page.waitForFunction(
      () =>
        document.querySelector("#nav-sync-status .nav-sync-state")
          ?.textContent === "確定済み" &&
        !document.querySelector("#details [inert]"),
    );
    assert.equal(readState().revision, revision + 1);
    assert.ok(requests.some(([method]) => method === "POST"));
    const after = cashflow();
    const [old] = before.nisaPlans.slice(-1);
    const added = after.nisaPlans.filter(
      ({ version }) => !before.nisaPlans.some((p) => p.version === version),
    );
    assert.equal(added.length, 1);
    assert.equal(added[0].id, old.id);
    const { version, orders, ...rest } = added[0];
    assert.notEqual(version, old.version);
    assert.deepEqual(
      { ...rest, version: old.version, orders: old.orders },
      old,
    );
    assert.deepEqual(
      orders,
      old.orders.map((order) =>
        order.kind === "buy" ? { ...order, yen: 190 } : order,
      ),
    );
    assert.deepEqual(after.nisaLink, before.nisaLink);
    assert.doesNotMatch(readState().payload, scratchAmounts);
  } finally {
    await context.close();
  }
}

/** A plan of the old kind still fills the formal form, and only from itself. */
export async function checkOldPlan(browser, origin, readState, writeState) {
  const saved = readState();
  const state = JSON.parse(saved.payload);
  const memberId = state.members.find(({ role }) => role === "self").id;
  const next = {
    ...state,
    investmentScenarios: [
      {
        id: "old-scenario",
        memberId,
        kind: "standard",
        annualReturnBasisPoints: 310,
        annualFeeBasisPoints: 20,
        annualInflationBasisPoints: 100,
      },
    ],
    nisaPlans: [
      {
        id: "old-plan",
        memberId,
        japanResidentConfirmed: true,
        startMonth: "2027-01",
        targetMonth: "2027-12",
        currentBalanceYen: 100_000,
        currentBookValueYen: 90_000,
        usedLimitYen: 90_000,
        usedGrowthLimitYen: 0,
        monthlyTsumitateYen: 11_000,
        monthlyGrowthYen: 0,
        additionalPurchases: [],
        contributionTiming: "end",
        activeScenarioId: "old-scenario",
        active: true,
      },
    ],
  };
  writeState({ ...saved, payload: JSON.stringify(next) });
  const context = await browser.newContext();
  const page = await context.newPage();
  const value = (name) => page.getByLabel(name, { exact: true }).inputValue();
  try {
    await open(page, origin, "#/nisa-plans");
    await fillScratch(page);
    await page
      .getByRole("button", { name: "既存NISA案の前提と積立予定を読み込む" })
      .click();
    assert.equal(await value("NISA試算終了月"), "2027-12");
    assert.equal(await value("年率リターン（bp）"), "310");
    assert.equal(await value("積立初回日"), "2027-01-31");
    assert.equal(await value("積立額（円）"), "11000");
    assert.equal(readState().payload, JSON.stringify(next));
  } finally {
    await context.close();
    writeState(saved);
  }
}

async function checkSizes(browser, origin) {
  for (const [name, width, height, scale = 1] of [
    ["fhd", 1920, 1080],
    ["phone", 390, 844],
    ["small", 320, 640],
    ["keyboard", 390, 500],
    ["landscape", 844, 390],
    ["large-text", 390, 844, 2],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch: width < 1000,
    });
    const page = await context.newPage();
    const sim = simulator(page);
    try {
      if (scale !== 1)
        await page.addInitScript(
          (size) => {
            document.addEventListener("DOMContentLoaded", () => {
              document.documentElement.style.fontSize = size;
            });
          },
          scale * 100 + "%",
        );
      await open(page, origin, "#/nisa-plans");
      await sim.fill({});
      const shot = async (part) => {
        if (shots)
          await page.screenshot({ path: `${shots}/${name}-${part}.png` });
      };
      await shot("first");
      const layout = () =>
        page.evaluate((doubled) => {
          const scratch = document.querySelector(
            '[role="region"][aria-label="積立の試算"]',
          );
          const rect = (selector) => {
            const box = scratch.querySelector(selector).getBoundingClientRect();
            return { top: box.top, bottom: box.bottom };
          };
          const visible = document
            .querySelector("main")
            .getBoundingClientRect();
          return {
            main: { top: visible.top, bottom: visible.bottom },
            band: rect(".nisa-simulator-band"),
            plot: rect(".nisa-simulator-plot"),
            lineEnd: (() => {
              const graph = scratch.querySelector(".nisa-simulator-plot > svg");
              const path = graph.querySelector("path.nisa-simulator-value");
              const box = graph.getBoundingClientRect();
              const end = Number(path.getAttribute("d").split(" ").at(-1));
              return box.top + (box.height * end) / 1000;
            })(),
            // The header shared by all screens is a few pixels too wide with
            // doubled text; this screen answers for its own part.
            wide:
              (!doubled &&
                document.documentElement.scrollWidth > window.innerWidth) ||
              document.querySelector("main").scrollWidth >
                document.querySelector("main").clientWidth,
            // Years that run into each other below the graph.
            crowded: Array.from(
              scratch.querySelectorAll(".nisa-simulator-x > span"),
              (node) => node.getBoundingClientRect(),
            )
              .filter(({ width }) => width > 0)
              .some(
                (box, index, all) => index && box.left < all[index - 1].right,
              ),
            // Text that leaves its frame or the screen.
            cut: Array.from(
              scratch.querySelectorAll(
                ".nisa-simulator-figure > *, .nisa-simulator li > span," +
                  ".nisa-simulator-y > span, .nisa-simulator-x > span," +
                  ".nisa-simulator label",
              ),
            )
              .filter((node) => {
                const box = node.getBoundingClientRect();
                return (
                  box.width > 0 &&
                  (box.left < 0 ||
                    box.right > window.innerWidth + 0.5 ||
                    node.scrollWidth > node.clientWidth + 1) &&
                  window.getComputedStyle(node).display !== "inline"
                );
              })
              .map((node) => node.textContent),
          };
        }, scale !== 1);
      const first = await layout();
      assert.ok(first.band.bottom > first.band.top, name + ": figures");
      assert.ok(first.plot.bottom > first.plot.top, name + ": graph");
      const check = async (part) => {
        const now = await layout();
        assert.equal(now.wide, false, `${name} ${part}: sideways scroll`);
        assert.deepEqual(now.cut, [], `${name} ${part}: cut text`);
        assert.equal(now.crowded, false, `${name} ${part}: years overlap`);
      };
      await check("example");

      const small = width < 768;
      for (const key of Object.keys(inputs)) {
        const { height: tall, font } = await sim
          .field(key)
          .evaluate((node) => ({
            height: node.getBoundingClientRect().height,
            font: parseFloat(window.getComputedStyle(node).fontSize),
          }));
        if (width >= 1000) assert.ok(tall >= 32 && tall <= 34, name + tall);
        if (small) assert.ok(tall >= 44 && font >= 16, name + tall);
      }
      const columns = await sim.box
        .locator(".nisa-simulator-inputs")
        .evaluate(
          (node) =>
            window.getComputedStyle(node).gridTemplateColumns.split(" ").length,
        );
      assert.ok(columns === 1 || columns === 2, name + ": columns");
      if (small) assert.equal(columns, 1, name + ": phone columns");

      // Every stop of Tab and Shift+Tab stays below the fixed figures.
      const focused = () =>
        page.evaluate(() => {
          const node = document.activeElement;
          const box = node.getBoundingClientRect();
          return {
            name: node.id || node.textContent,
            top: box.top,
            bottom: box.bottom,
          };
        });
      const walk = async (key, count) => {
        const names = [];
        for (let stop = 0; stop < count; stop += 1) {
          if (stop) await page.keyboard.press(key);
          const at = await focused();
          names.push(at.name);
          const { band } = await layout();
          assert.ok(
            at.top >= band.bottom - 0.5,
            `${name}: ${at.name} at ${at.top}-${at.bottom}, figures end at ${band.bottom}`,
          );
        }
        return names;
      };
      await sim.field("opening").focus();
      const forward = await walk("Tab", 4);
      assert.equal(forward.length, 4);
      await sim.field("years").focus();
      await shot("input");

      for (const [part, values] of [
        ["loss", { rate: "-30", years: "50" }],
        ["largest", { opening: "9007199254740991", monthly: "0", rate: "0" }],
        ["zero", { opening: "0" }],
      ]) {
        await sim.fill(values);
        await check(part);
        await shot(part);
      }
      await sim.fill({ years: "" });
      await check("unusable");
      await shot("unusable");
    } finally {
      await context.close();
    }
  }
}

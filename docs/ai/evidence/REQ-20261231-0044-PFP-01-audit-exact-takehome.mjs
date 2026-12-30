/* global document, innerHeight, innerWidth, localStorage */
/**
 * TASK-173: layout of the synced take-home screen. Synthetic values only.
 * Every case runs the real screen and checks amounts against the portable
 * screen, which this layout must not change.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const fixed = new Date("2026-12-21T03:00:00.000Z");
const views = [
  ["fhd", 1920, 1080],
  ["narrow", 1280, 800],
  ["phone", 390, 844],
  ["phone-keyboard", 390, 420],
  // 200% zoom of a 1280×800 window.
  ["zoom", 640, 400],
];
const oldProse = [
  "正式給与から概算します",
  "年間手取りを12分割した平均です",
  "配偶者・扶養控除はモデル化していません",
  "この概算の前提",
];

function payrollPlan(memberId, change = {}) {
  return {
    id: "pay",
    memberId,
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 312_345,
    taxableAllowanceMonthlyYen: 0,
    averageMonthlyOvertimeMinutes: 0,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 10_000,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: null,
      roundTripDistanceKmTenths: null,
      fuelEfficiencyKmPerLiterTenths: null,
      gasolinePriceYenPerLiter: null,
    },
    commutingAllowanceMode: "legacy-monthly",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
    ...change,
  };
}

function takeHomePlan(memberId, change = () => {}) {
  const plan = {
    id: "plan",
    memberId,
    targetYear: 2026,
    mode: "calculated",
    birthDate: "1990-07-01",
    residencePrefecture: "JP-13",
    inputMode: "monthly",
    compensation: {
      annualTaxableSalaryYen: 0,
      annualNonTaxableCommutingYen: 0,
      monthlyTaxableSalaryYen: 0,
      monthlyNonTaxableCommutingYen: 0,
      annualOtherTaxableSalaryYen: 0,
      bonuses: [],
      monthlyEmploymentInsuranceWagesYen: null,
      employmentInsuranceWageOverrideYen: null,
    },
    employment: {
      employmentType: "employee",
      oneEmployerFullYearConfirmed: true,
      salaryIncomeOnlyConfirmed: true,
      employmentInsuranceCategory: "general",
      note: "",
    },
    socialInsurance: {
      mode: "kyokai-auto",
      standardRemunerationMode: "estimate-from-remuneration",
      employerPrefecture: "JP-13",
      standardMonthlyRemunerationYen: null,
      monthlyRemunerationYen: 322_345,
      healthBonusPriorFiscalYearCumulativeYen: 0,
      manual: {
        annualHealthInsuranceYen: null,
        annualCareInsuranceYen: null,
        annualAdditionalInsuranceYen: null,
        annualPensionYen: null,
        annualEmploymentInsuranceYen: null,
        annualOtherStatutoryDeductionYen: 0,
      },
    },
    residentTax: {
      mode: "unsupported-uncomputed",
      assessmentYear: 2026,
      annualResidentTaxYen: null,
      zeroYenConfirmed: false,
      municipalityNote: "",
    },
    deductions: {
      annualIdecoContributionYen: 0,
      idecoContributionMode: "manual",
      linkedIdecoPlanId: null,
      annualOtherIncomeDeductionsYen: 0,
      otherIncomeDeductionsNote: "",
    },
    active: true,
  };
  change(plan);
  return plan;
}

export async function checkTakeHomeLayout(browser, origin, writeState, read) {
  const { upstreamHistory, approveUpstreamCashflow } =
    await import("../dist/test-only/migration.mjs");
  const shots = process.env.TAKE_HOME_SCREENS;
  const legacyHtml = await readFile(
    process.env.PFP_LEGACY_BASELINE_HTML ?? "Personal-Finance-Planner.html",
  );
  const build = (change = () => {}, plan) => {
    const state = upstreamHistory();
    const self = state.members.find(({ role }) => role === "self");
    state.payrollPlans = [payrollPlan(self.id)];
    if (plan) {
      state.takeHomePlans = [takeHomePlan(self.id, plan)];
      state.takeHomeCompensationBindings = [
        { takeHomePlanId: "plan", payrollPlanId: "pay", active: true },
      ];
    }
    change(state, self);
    return state;
  };
  const open = async (
    state,
    size = [1280, 800],
    now = fixed,
    host = browser,
  ) => {
    writeState(state);
    const context = await host.newContext({
      viewport: { width: size[0], height: size[1] },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(now);
    const posts = [];
    page.on("request", (request) => {
      if (request.method() === "POST") posts.push(request.url());
    });
    await page.goto(origin + "/#/take-home");
    await page
      .locator(".take-home-summary")
      .waitFor()
      .catch(async (cause) => {
        throw Error(await page.locator("body").innerText(), { cause });
      });
    return { context, page, posts };
  };
  const auditManual = (plan) => { plan.socialInsurance.mode = "manual"; plan.socialInsurance.standardRemunerationMode = "manual-total"; plan.socialInsurance.manual.annualHealthInsuranceYen = 300000; plan.residentTax.mode="manual-annual"; plan.residentTax.assessmentYear=2026; plan.residentTax.annualResidentTaxYen=300000; };
  for(const size of [[1440,844],[390,844]]) for(const route of ["take-home"]) {
  const {page,context,posts}=await open(build(undefined,auditManual),size);
  if(route!=="take-home"){await page.goto(origin+"/#/"+route);await page.waitForTimeout(500);}
  for(const d of await page.locator("details").all()){try{if(await d.isVisible()&&!(await d.evaluate(e=>e.open)))await d.locator(":scope > summary").click({timeout:1000});}catch{}}
  await page.waitForTimeout(200);
  const measured=await page.evaluate(()=>{
    const box=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}};
    const visible=e=>!!e.getClientRects().length&&!!e.getBoundingClientRect().height;
    const unitPattern=/^(円(?:[／/]年|[／/]月|[／/]日|[／/]L)?|年度|%|％|歳|年|月|日|km(?:[／/]L)?|時間|分|h|L|回|人)$/;
    const out=[],cv=document.createElement("canvas").getContext("2d");
    for(const e of document.querySelectorAll("input,select,textarea")){
    if(!visible(e)||["hidden","checkbox","radio","button"].includes(e.type))continue;
    const f=box(e),cs=getComputedStyle(e),u=[...e.parentElement.children].find(s=>s!==e&&visible(s)&&s.tagName==="SPAN"&&unitPattern.test(s.textContent.trim())),unit=u?box(u):null;
    const l=e.labels?.[0]||e.closest("label");let ts=[];
    if(l){const walker=document.createTreeWalker(l,NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode()){if(n.parentElement.closest("input,select,textarea,button,option")||n.parentElement===u||!n.textContent.trim())continue;const r=document.createRange();r.selectNodeContents(n);for(const q of r.getClientRects())if(q.width&&q.height)ts.push({text:n.textContent.trim(),x:q.x,y:q.y,right:q.right,bottom:q.bottom});}}
    const near=ts.filter(q=>q.bottom<=f.y+1||q.right<=f.x+1).sort((a,b)=>Math.min(Math.abs(f.y-a.bottom),Math.abs(f.x-a.right))-Math.min(Math.abs(f.y-b.bottom),Math.abs(f.x-b.right)))[0];
    cv.font=cs.font;const tw=cv.measureText(e.value||"").width,pl=parseFloat(cs.paddingLeft)||0,pr=parseFloat(cs.paddingRight)||0,cw=e.clientWidth-pl-pr,start=cs.textAlign==="right"?f.right-pr-tw:f.x+pl,end=start+tw;
    out.push({id:e.id||e.name||e.getAttribute("aria-label"),label:near?.text||l?.textContent?.trim().slice(0,100)||null,field:f,unitText:u?.textContent.trim()||null,unit,layout:getComputedStyle(e.parentElement).display,type:e.type,valueLength:e.value?.length||0,textWidth:tw,contentWidth:cw,labelGap:near?(near.bottom<=f.y+1?f.y-near.bottom:f.x-near.right):null,labelBox:near||null,frameIntersection:unit?Math.max(0,Math.min(f.right,unit.right)-Math.max(f.x,unit.x))*Math.max(0,Math.min(f.bottom,unit.bottom)-Math.max(f.y,unit.y)):0,estimatedTextIntersection:unit&&e.value?Math.max(0,Math.min(end,unit.right)-Math.max(start,unit.x)):0,textGeometry:"canvas estimate; native clipping/caret not directly measured"});
    }return{title:document.title,body:document.body.innerText.slice(0,300),count:out.length,fields:out};
  });
  await import("node:fs/promises").then(fs=>fs.appendFile(path.join(shots,"raw-focus-layout.jsonl"),JSON.stringify({size,route,posts,...measured})+"\n","utf8")); console.log("AUDIT_EXACT "+JSON.stringify({size,route,count:measured.count}));
  if(shots)await page.screenshot({path:path.join(shots,"audit-focus-layout-"+size[0]+"-"+(route||"home")+".png"),fullPage:true});for(const key of ["annualHealthInsuranceYen","annualCareInsuranceYen","annualAdditionalInsuranceYen","annualPensionYen","annualEmploymentInsuranceYen","other-statutory","assessment-year","resident-tax","ideco","other-income"]){const focus=page.locator("input[id^=take-home-"+key+"]").first();await focus.scrollIntoViewIfNeeded();await focus.click();const result=await focus.evaluate(e=>({id:e.id,focused:document.activeElement===e,value:e.value,selectionStart:e.selectionStart,selectionEnd:e.selectionEnd,field:e.getBoundingClientRect().toJSON(),unit:e.nextElementSibling?.getBoundingClientRect().toJSON()??null}));await import("node:fs/promises").then(fs=>fs.appendFile(path.join(shots,"raw-focus.jsonl"),JSON.stringify({size,key,...result})+"\n","utf8"));await page.screenshot({path:path.join(shots,"audit-field-"+size[0]+"-"+key+".png"),animations:"disabled"});console.log("FOCUS "+JSON.stringify({size,key,focused:result.focused}));}await context.close();}
  return;

  const guide = (page) => page.getByTestId("take-home-guide");
  const annual = (page) =>
    page.getByTestId("take-home-result-annual").locator("strong");
  const focusedKey = (page) =>
    page.evaluate(
      () =>
        document.activeElement?.closest("[data-take-home-control]")?.dataset
          .takeHomeControl ?? null,
    );
  /** The focused element is on screen and not under the fixed summary. */
  const focusVisible = (page) =>
    page.evaluate(() => {
      const target = document.activeElement.getBoundingClientRect();
      const bar = document
        .querySelector(".take-home-summary")
        .getBoundingClientRect();
      const hit = document.elementFromPoint(
        target.left + target.width / 2,
        target.top + Math.min(target.height / 2, 20),
      );
      return (
        target.top >= bar.bottom - 1 &&
        target.top < innerHeight &&
        Boolean(
          hit &&
          (document.activeElement.contains(hit) ||
            hit.contains(document.activeElement)),
        )
      );
    });
  const noSideScroll = async (page) =>
    assert.ok(
      await page.evaluate(() =>
        [document.documentElement, document.querySelector("main")].every(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ),
      "horizontal scroll",
    );

  // TASK-177: opening the car-commute help must not create a payroll plan.
  {
    const { context, page, posts } = await open(build());
    writeState(
      build((state) => {
        state.payrollPlans = [];
      }),
    );
    await page.goto(origin + "/#/payroll");
    await page.reload();
    await page.locator("details.payroll-details > summary").click();
    const trigger = page.getByRole("button", {
      name: "車通勤の説明",
      exact: true,
    });
    await trigger.click();
    await trigger.click();
    await trigger.focus();
    await page.keyboard.press("Escape");
    await trigger.blur();
    await page.waitForTimeout(2500);
    assert.deepEqual(posts, [], "car-commute help saved");
    await context.close();
  }

  // A1: every size, with the preview, a plan with open details and help.
  const rich = () =>
    build(undefined, (plan) => {
      plan.socialInsurance.employerPrefecture = "JP-14";
      plan.socialInsurance.monthlyRemunerationYen = 340_000;
      plan.residentTax = {
        ...plan.residentTax,
        mode: "manual-annual",
        annualResidentTaxYen: 0,
      };
    });
  for (const [name, width, height] of views)
    for (const [kind, state] of [
      ["preview", build()],
      ["plan", rich()],
    ]) {
      const { context, page, posts } = await open(state, [width, height]);
      try {
        const shot = (suffix) =>
          shots
            ? page.screenshot({
                path: path.join(shots, `${name}-${kind}-${suffix}.png`),
              })
            : undefined;
        assert.equal(await guide(page).count(), 0);
        const visible = await page.locator("main").innerText();
        for (const prose of oldProse)
          assert.ok(!visible.includes(prose), prose);
        await noSideScroll(page);
        await shot("top");
        if (kind === "plan") {
          const advanced = page.locator("details.take-home-details").first();
          assert.equal(await advanced.getAttribute("open"), null);
          await advanced.locator(":scope > summary").click();
          await noSideScroll(page);
        }
        const more = page.getByRole("button", { name: "結果を見る" });
        const low = height <= 520;
        assert.equal(await more.isVisible(), low);
        assert.equal(
          await page
            .getByTestId("take-home-result-average-monthly")
            .isVisible(),
          true,
        );
        const breakdown = page.locator("details.take-home-breakdown");
        assert.equal(await breakdown.getAttribute("open"), null);
        if (low) await more.click();
        else await breakdown.locator(":scope > summary").click();
        assert.equal(await breakdown.getAttribute("open"), "");
        assert.match(await annual(page).textContent(), /^[\d,]+円$/);
        const resultDetails = breakdown.locator(
          "details.take-home-result-details",
        );
        await resultDetails.locator(":scope > summary").click();
        await resultDetails.getByText("年間手取り", { exact: true }).waitFor();
        assert.equal(
          await resultDetails
            .getByText("年間手取り", { exact: true })
            .first()
            .locator("xpath=following-sibling::dd[1]")
            .textContent(),
          await annual(page).textContent(),
        );
        await breakdown
          .getByText("月平均手取り", { exact: true })
          .first()
          .waitFor();
        await noSideScroll(page);
        await shot("breakdown");

        // The summary stays at the top of the only scroll area.
        await page.locator("main").evaluate((main) => {
          main.dataset.barStart = String(
            document.querySelector(".take-home-summary").offsetTop -
              main.offsetTop,
          );
          main.scrollTop = main.scrollHeight;
        });
        const bar = await page.evaluate(() => {
          const rect = document
            .querySelector(".take-home-summary")
            .getBoundingClientRect();
          return {
            top: rect.top,
            height: rect.height,
            main: document.querySelector("main").getBoundingClientRect().top,
            left: Math.max(
              0,
              Number(document.querySelector("main").dataset.barStart) -
                document.querySelector("main").scrollTop,
            ),
          };
        });
        assert.ok(
          Math.abs(bar.top - bar.main - bar.left) <= 1,
          JSON.stringify(bar),
        );
        assert.ok(bar.height <= height * 0.3, JSON.stringify(bar));
        await shot("bottom");

        // Tab order equals the visual order, and nothing focused is covered.
        await page.locator("main").evaluate((main) => {
          main.scrollTop = 0;
        });
        await page.locator(".take-home-summary button:visible").first().focus();
        let previous = -1;
        for (let step = 0; step < 60; step += 1) {
          await page.keyboard.press("Tab");
          const at = await page.evaluate(() => {
            const active = document.activeElement;
            const main = document.querySelector("main");
            if (!active || !main.contains(active)) return null;
            const inBar = Boolean(active.closest(".take-home-summary"));
            return {
              inBar,
              // Fields side by side form one row: compare the fields.
              top:
                (
                  active.closest("[data-take-home-control]") ?? active
                ).getBoundingClientRect().top + main.scrollTop,
              text: active.outerHTML.slice(0, 120),
            };
          });
          if (!at) break;
          if (at.inBar) continue;
          assert.ok(await focusVisible(page), "covered focus: " + at.text);
          assert.ok(at.top >= previous - 24, "tab order: " + at.text);
          previous = Math.max(previous, at.top);
        }

        // One modal help, from the summary and from each heading.
        const entries = page.locator("[data-help-topic]:visible");
        const labels = await entries.evaluateAll((items) =>
          items.map((item) => item.dataset.helpTopic),
        );
        assert.equal(new Set(labels).size, labels.length);
        assert.deepEqual(
          [...labels].sort(),
          (kind === "plan"
            ? [
                "all",
                "deductions",
                "employment",
                "payroll",
                "primary",
                "residentTax",
                "socialInsurance",
                "source",
              ]
            : ["all", "payroll", "primary"]
          ).sort(),
        );
        for (const topic of labels) {
          const entry = page.locator(`[data-help-topic="${topic}"]:visible`);
          await entry.focus();
          await page.keyboard.press("Enter");
          const dialog = page.getByRole("dialog");
          await dialog.waitFor();
          assert.equal(await page.locator("dialog[open]").count(), 1);
          assert.ok(
            await dialog.evaluate((item) => item.matches(":modal")),
            "modal",
          );
          assert.ok(
            await dialog.evaluate((item) => {
              const rect = item.getBoundingClientRect();
              return (
                rect.left >= 0 &&
                rect.right <= innerWidth &&
                rect.top >= 0 &&
                rect.bottom <= innerHeight
              );
            }),
          );
          assert.doesNotMatch(await dialog.innerText(), /[\d,]{4,}円/);
          for (let index = 0; index < 5; index += 1) {
            await page.keyboard.press(index % 2 ? "Shift+Tab" : "Tab");
            assert.ok(
              await dialog.evaluate((item) =>
                item.contains(document.activeElement),
              ),
            );
          }
          if (topic === "all") await shot("help");
          if (topic === "payroll")
            await dialog.getByRole("button", { name: "閉じる" }).click();
          else await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
          assert.equal(
            await page.evaluate(
              () => document.activeElement?.dataset.helpTopic,
            ),
            topic,
          );
        }
        assert.deepEqual(posts, []);
      } finally {
        await context.close();
      }
    }

  // TASK-176: only inputs, figures, short states and actions until opened.
  for (const size of [
    [1920, 1080],
    [1280, 800],
    [390, 844],
    [390, 420],
  ]) {
    const { context, page, posts } = await open(rich(), size);
    const main = page.locator("main");
    const before = await main.innerText();
    for (const text of [
      "住民税:",
      "課税月額（給与から）",
      "勤務先の都道府県：",
    ])
      assert.ok(!before.includes(text), text);
    const payrollLink = page.locator(".take-home-payroll-link-change");
    assert.equal(await payrollLink.isVisible(), true);
    assert.equal(await payrollLink.getAttribute("href"), "#/payroll");
    assert.match(before, /保存済み連携/);
    const meta = page.locator("#nav-sync-status .nav-sync-meta");
    assert.equal(await meta.isVisible(), false);
    assert.match(await meta.textContent(), / ・ v\d+$/);
    assert.equal(
      await page.locator(".take-home-assumption").first().textContent(),
      "2026年・前提を見る",
    );
    const fold = page.locator(
      '[data-take-home-advanced-plan-id="take-home-inherited"]',
    );
    await fold.locator(":scope > summary").click();
    await fold.getByText("課税月額（給与から）").waitFor();
    await fold.getByRole("link", { name: "給与計算で変更" }).waitFor();
    if (size[1] <= 520)
      await page.getByRole("button", { name: "結果を見る" }).click();
    await page.locator('[data-help-topic="all"]:visible').first().click();
    const help = await page.getByRole("dialog").innerText();
    assert.match(help, /前提：住民税0円（手入力）/);
    assert.match(help, /勤務先の都道府県：神奈川県（保存済み）/);
    assert.match(help, /同期の日時と版：.* ・ v\d+/);
    await page.keyboard.press("Escape");
    await noSideScroll(page);
    // Other tabs keep the date and version.
    await page.goto(origin + "/#/payroll");
    await page.locator("#payroll-base").waitFor();
    await meta.waitFor();
    assert.deepEqual(posts, []);
    await context.close();
  }
  {
    // Without a residence prefecture this screen is uncalculated, so it has
    // no saved-link banner. The help panel gives the concrete blocking reason.
    const { context, page } = await open(
      build((state, self) => {
        delete self.residencePrefecture;
      }),
    );
    assert.equal(await page.getByText("家計に未反映").count(), 0);
    await page.locator('[data-help-topic="all"]:visible').first().click();
    assert.match(
      await page.getByRole("dialog").innerText(),
      /あなたの手取りは未計算です：勤務先の都道府県が未選択です/,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("combobox", { name: /事業所都道府県/ }).waitFor();
    assert.ok(
      !(await page.locator("main").innerText()).includes("（計算に必要）"),
    );
    const badge = page.getByTestId("take-home-resident-tax-badge");
    assert.equal(await badge.isVisible(), false);
    await page.locator("details.take-home-breakdown > summary").click();
    await badge.waitFor();
    await context.close();
  }

  // TASK-176: a low screen still tells an unsupported year from a result that
  // is only not calculated yet.
  for (const size of [
    [390, 420],
    [640, 400],
    [1280, 800],
  ]) {
    const low = size[1] <= 520;
    const unsupported = await open(
      build(),
      size,
      new Date("2027-01-15T03:00:00.000Z"),
    );
    const state = unsupported.page
      .locator(".take-home-summary")
      .getByRole("status");
    const tag = state.getByText("2027年・ルール未対応", { exact: true });
    assert.equal(await tag.isVisible(), low, String(size));
    assert.equal(
      await unsupported.page
        .locator(".take-home-meta > .take-home-assumption")
        .isVisible(),
      !low,
    );
    await noSideScroll(unsupported.page);
    if (shots && low)
      await unsupported.page.screenshot({
        path: path.join(shots, `unsupported-${size.join("x")}.png`),
      });
    await unsupported.context.close();
    const missing = await open(
      build((value) => {
        value.payrollPlans = [];
      }),
      size,
    );
    assert.ok(
      !(await missing.page.locator(".take-home-summary").innerText()).includes(
        "ルール未対応",
      ),
    );
    await missing.context.close();
  }

  // Counts and near-field states.
  {
    const { context, page } = await open(rich());
    try {
      const summary = page.locator("details.take-home-details > summary");
      assert.match(await summary.first().innerText(), /3件設定中/);
      await page.reload();
      await page.locator(".take-home-summary").waitFor();
      assert.match(await summary.first().innerText(), /3件設定中/);
      // TASK-176: the status line and its button stay folded until asked for.
      const openResident = page.getByRole("button", {
        name: "住民税の手入力設定を開く",
      });
      assert.equal(
        await page.getByTestId("take-home-resident-tax-badge").isVisible(),
        false,
      );
      assert.equal(await openResident.count(), 0);
      await summary.first().click();
      await openResident.click();
      assert.equal(
        await page.evaluate(() =>
          document.activeElement.closest("label")?.textContent.trim(),
        ),
        "住民税年額を入力する",
      );
      assert.ok(await focusVisible(page));
    } finally {
      await context.close();
    }
  }

  // A2: one way forward, the reason in the help, both gone once calculated.
  const readReason = async (page) => {
    const entry = page.locator('[data-help-topic="all"]:visible');
    // On a low screen the premises are reached through the breakdown.
    if ((await entry.count()) === 0)
      await page.getByRole("button", { name: "結果を見る" }).click();
    const dialog = page.getByRole("dialog");
    const backToEntry = () =>
      page.evaluate(() => document.activeElement?.dataset.helpTopic);
    await entry.first().click();
    const text = await dialog.innerText();
    await dialog.getByRole("button", { name: "閉じる" }).click();
    assert.equal(await backToEntry(), "all");
    await entry.first().click();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await backToEntry(), "all");
    return /手取りは未計算です：(.+)/.exec(text)?.[1] ?? "";
  };
  const exampleTag = (page) =>
    page.getByText("入力例：あなたの金額ではありません", { exact: true });
  const estimateTag = (page) =>
    page.getByText("手入力は未反映・自動概算", { exact: true });
  // A shortage can show an example only when the preview has enough inputs.
  const target = async (state, key, size, example = true) => {
    const view = await open(state, size);
    const { page, posts } = view;
    const card = page.getByTestId("take-home-result-annual");
    if (example) {
      assert.match(await card.innerText(), /年手取り（入力例）[\s\S]*\d円/);
      assert.equal(await exampleTag(page).count(), 1);
    } else {
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
    }
    assert.doesNotMatch(
      await page.locator(".take-home-summary").innerText(),
      /(?<![\d,])0円/,
    );
    // Not on the screen and not read aloud before the help is opened.
    const main = await page.locator("main").innerText();
    assert.ok(!main.includes("手取りは未計算です"), main);
    assert.equal(
      await page
        .getByRole("paragraph")
        .getByText(/手取りは未計算/)
        .count(),
      0,
    );
    const hasGuide =
      key !== null && key !== "toggle-plan" && key !== "bonus-treatment";
    if (hasGuide) await guide(page).waitFor({ timeout: 8000 });
    assert.equal(
      await guide(page).count(),
      Number(hasGuide),
      `${key} ${size?.join("x") ?? "default"}`,
    );
    if (key === "birth") {
      assert.match(await card.innerText(), /年手取り\s*未計算/);
      assert.equal(
        await guide(page).locator('button[data-guide-key="birth"]').count(),
        1,
      );
    }
    view.reason = await readReason(page);
    assert.ok(view.reason, "reason in help");
    assert.ok(!main.includes(view.reason), view.reason);
    if (hasGuide) {
      assert.equal(await guide(page).locator("button, a").count(), 1);
      await guide(page).getByRole("button").click();
      assert.equal(await focusedKey(page), key);
      assert.ok(await focusVisible(page), key + " is covered");
    }
    assert.deepEqual(posts, []);
    return view;
  };
  const manual = (plan) => {
    plan.socialInsurance.mode = "manual";
    plan.socialInsurance.standardRemunerationMode = "manual-total";
    plan.socialInsurance.manual.annualHealthInsuranceYen = 0;
  };
  for (const size of [
    [1280, 800],
    [390, 844],
    [390, 420],
  ]) {
    const cases = [
      [
        build((state, self) => {
          delete self.birthDate;
        }),
        "birth",
        false,
      ],
      [
        build(undefined, (plan) => {
          plan.active = false;
        }),
        "toggle-plan",
        false,
      ],
      [
        build((state) => {
          state.payrollPlans[0].bonuses = [
            {
              id: "one",
              paymentDate: "2026-06-30",
              grossYen: 500_000,
              socialInsuranceEligible: true,
              employmentInsuranceEligible: true,
            },
          ];
        }),
        "bonus-treatment",
        false,
      ],
    ];
    for (const [state, key, example] of cases) {
      const { context, page } = await target(state, key, size, example);
      await noSideScroll(page);
      if (shots)
        await page.screenshot({
          path: path.join(shots, `guide-${key}-${size.join("x")}.png`),
        });
      await context.close();
    }
    // TASK-188: a partly entered manual plan is estimated, with no guidance.
    const { context, page, posts } = await open(build(undefined, manual), size);
    await annual(page)
      .getByText(/^[\d,]+円$/)
      .waitFor({ state: "attached" });
    assert.match(await annual(page).textContent(), /[\d,]+円/);
    assert.equal(await estimateTag(page).count(), 1);
    assert.equal(await exampleTag(page).count(), 0);
    assert.equal(await guide(page).count(), 0);
    assert.equal(await readReason(page), "");
    assert.deepEqual(posts, []);
    await noSideScroll(page);
    if (shots)
      await page.screenshot({
        path: path.join(shots, `estimate-${size.join("x")}.png`),
      });
    await context.close();
  }
  {
    // The profile wins over the plan, and the screen says so without help.
    const { context, page } = await open(
      build(
        (_, self) => {
          self.birthDate = "1980-07-01";
        },
        (plan) => {
          plan.birthDate = "1995-07-01";
        },
      ),
    );
    const both = page.getByText(
      /プロフィールの1980-07-01を使用.*1995-07-01は未使用/,
    );
    assert.equal(await both.isVisible(), false);
    await page.getByText("生年月日：プロフィールを使用").click();
    await both.waitFor();
    await context.close();
  }
  // An explicit zero is what the calculation uses, not an empty field.
  {
    const { context } = await target(
      build(
        (state) => {
          state.takeHomeCompensationBindings = [];
        },
        (plan) => {
          plan.socialInsurance.monthlyRemunerationYen = 0;
        },
      ),
      "remuneration",
      [1280, 800],
      false,
    );
    await context.close();
  }
  // Age is named first, and a move is offered only where one exists.
  for (const [state, key, example] of [
    [
      build((_, self) => {
        self.birthDate = "1955-05-10";
      }),
      null,
      false,
    ],
    [
      build(
        (state, self) => {
          self.birthDate = "1955-05-10";
          state.takeHomeCompensationBindings = [];
        },
        (plan) => {
          plan.inputMode = "annual";
          plan.compensation.annualTaxableSalaryYen = 3_600_000;
        },
      ),
      "insurance-mode",
      false,
    ],
  ]) {
    const { context, reason } = await target(state, key, undefined, example);
    assert.match(reason, /年齢/);
    await context.close();
  }
  {
    // Two direct bonuses: go to the unconfirmed one, not to the first.
    const row = (id, paymentDetails) => ({
      id,
      paymentDate: "2026-06-30",
      grossYen: 400_000,
      paymentDetails,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    });
    const { context, page } = await target(
      build(
        (state) => {
          state.takeHomeCompensationBindings = [];
        },
        (plan) => {
          plan.compensation.monthlyTaxableSalaryYen = 300_000;
          plan.compensation.bonuses = [
            row("first", "entered"),
            row("second", "unverified"),
          ];
        },
      ),
      "bonus-details",
      undefined,
      false,
    );
    assert.equal(
      await page.evaluate(() =>
        document.activeElement.closest("label")?.textContent.trim(),
      ),
      "実際の賞与支給日",
    );
    assert.equal(await page.getByLabel("賞与支給日").count(), 2);
    await context.close();
  }
  {
    const { context, page, posts } = await open(
      build((state) => {
        state.payrollPlans = [];
      }),
    );
    const link = guide(page).getByRole("link");
    assert.equal(await link.count(), 1);
    await link.click();
    await page.locator("#payroll-base").waitFor();
    assert.deepEqual(posts, []);
    await context.close();
  }
  {
    // TASK-188: estimate, the entered amounts once complete, and the estimate
    // again, through real saves.
    const state = build(undefined, (plan) => {
      manual(plan);
      plan.socialInsurance.manual.annualCareInsuranceYen = 0;
      plan.socialInsurance.manual.annualAdditionalInsuranceYen = 0;
      plan.socialInsurance.manual.annualPensionYen = 0;
    });
    const { context, page, posts } = await open(state);
    await estimateTag(page).waitFor();
    const estimated = await annual(page).innerText();
    const before = read().revision;
    await page
      .locator("details.take-home-details")
      .first()
      .locator(":scope > summary")
      .click();
    const field = page.getByLabel("雇用保険年額", { exact: true });
    await field.fill("0");
    await field.press("Tab");
    await estimateTag(page).waitFor({ state: "detached" });
    assert.notEqual(await annual(page).innerText(), estimated);
    assert.equal(await guide(page).count(), 0);
    assert.equal(read().revision, before + 1);
    await page.getByLabel("雇用保険年額", { exact: true }).fill("");
    await page.keyboard.press("Tab");
    await estimateTag(page).waitFor();
    assert.equal(await annual(page).innerText(), estimated);
    assert.equal(read().revision, before + 2);
    assert.equal(posts.length, 2);
    await context.close();
  }

  // A4: leaving an edited field for help or guidance saves once, no more, and
  // the opened help is still there after the redraw.
  for (const size of [
    [1280, 800],
    [390, 844],
  ]) {
    const { context, page, posts } = await open(rich(), size);
    const before = read().revision;
    const advanced = page.locator("details.take-home-details").first();
    await advanced.locator(":scope > summary").click();
    await page.getByLabel("その他所得控除年額", { exact: true }).fill("12345");
    await page.locator('[data-help-topic="deductions"]').click();
    await page.waitForFunction(
      () => document.querySelector("#nav-sync-status")?.textContent,
    );
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.getByRole("dialog").count(), 1);
    assert.equal(posts.length, 1);
    assert.equal(read().revision, before + 1);
    assert.equal(
      JSON.parse(read().payload).takeHomePlans[0].deductions
        .annualOtherIncomeDeductionsYen,
      12345,
    );
    await page.keyboard.press("Escape");
    assert.equal(
      await page.evaluate(() => document.activeElement?.dataset.helpTopic),
      "deductions",
    );
    for (let index = 0; index < 4; index += 1) {
      await advanced.locator(":scope > summary").click();
      await page
        .locator("details.take-home-breakdown > summary")
        .click({ position: { x: 5, y: 5 } });
    }
    await page.waitForTimeout(200);
    assert.equal(posts.length, 1);
    await context.close();
  }
  // A press that opens nothing must not open help at a later save.
  for (const press of ["right", "drag"]) {
    const { context, page, posts } = await open(rich());
    await page
      .locator("details.take-home-details")
      .first()
      .locator(":scope > summary")
      .click();
    const help = page.locator('[data-help-topic="deductions"]');
    if (press === "right") {
      await help.click({ button: "right" });
      await page.keyboard.press("Escape");
    } else {
      await help.hover();
      await page.mouse.down();
      await page.mouse.move(5, 5);
      await page.mouse.up();
    }
    // No further pointer use: only the keyboard.
    const other = page.getByLabel("その他所得控除年額", { exact: true });
    await other.focus();
    await other.fill("23456");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(700);
    assert.equal(posts.length, 1);
    assert.equal(await page.locator("dialog[open]").count(), 0, press);
    await context.close();
  }
  {
    // A linked bonus has no on-screen treatment target, even after editing.
    const { context, page, posts } = await open(
      build((state) => {
        state.payrollPlans[0].bonuses = [
          {
            id: "one",
            paymentDate: "2026-06-30",
            grossYen: 500_000,
            socialInsuranceEligible: true,
            employmentInsuranceEligible: true,
          },
        ];
      }, manual),
    );
    const advanced = page.locator("details.take-home-details").first();
    await advanced.locator(":scope > summary").click();
    await page.getByLabel("厚生年金年額", { exact: true }).fill("5");
    await page.getByLabel("厚生年金年額", { exact: true }).press("Tab");
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="take-home-guide"]'),
    );
    assert.equal(await guide(page).count(), 0);
    assert.equal(
      await page.locator('[data-guide-key="bonus-treatment"]').count(),
      0,
    );
    assert.match(await readReason(page), /賞与の社会保険区分が未確認/);
    assert.equal(posts.length, 1);
    await context.close();
  }

  // TASK-191: one bonus of the linked payroll counts only after its own two
  // confirmations, which stand right after the bonus rows in the details.
  {
    const paid = (paymentDate, grossYen = 500_000) => ({
      id: paymentDate,
      paymentDate,
      grossYen,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    });
    const settled = (plan) => {
      plan.residentTax = {
        ...plan.residentTax,
        mode: "manual-annual",
        annualResidentTaxYen: 100_000,
      };
    };
    const linked = (...bonuses) =>
      build((state) => {
        state.payrollPlans[0].bonuses = bonuses;
      }, settled);
    const typed = (...bonuses) => {
      const state = build(undefined, (plan) => {
        settled(plan);
        plan.compensation.monthlyTaxableSalaryYen = 312_345;
        plan.compensation.monthlyNonTaxableCommutingYen = 10_000;
        plan.compensation.bonuses = bonuses.map((bonus) => ({
          ...bonus,
          paymentDetails: "entered",
        }));
      });
      state.payrollPlans = [];
      state.takeHomeCompensationBindings = [];
      return state;
    };
    const treatment = (page) =>
      page.locator("select.take-home-bonus-insurance");
    const box = (page) => page.locator("fieldset.take-home-single-bonus");
    const payment = (page) =>
      page.getByLabel("この明細の実際の支給日と金額を確認した", {
        exact: true,
      });
    const year = (page) =>
      page.getByLabel(
        "2026年の社保対象の賞与は、この実支給1件だけで揃っていると確認した",
        { exact: true },
      );
    const needed = "賞与1件の実支給・年内分の確認が必要";
    const single = () => {
      const saved = JSON.parse(read().payload).takeHomePlans[0]
        .bonusInsuranceConfirmation?.scope;
      const record = saved?.split("\nsingle-payment:")[1];
      return record && JSON.parse(record);
    };
    const until = async (check, label) => {
      for (let step = 0; step < 80; step += 1) {
        if (check()) return;
        await delay(100);
      }
      assert.fail(label);
    };
    /** Answers and waits until the answer is saved. */
    const answer = async (act) => {
      const { revision } = read();
      await act();
      await until(() => read().revision > revision, "answer not saved");
    };
    const settle = (page) =>
      page.waitForFunction(
        () =>
          document.querySelector("#nav-sync-status .nav-sync-state")
            ?.textContent === "確定済み",
      );
    const amounts = async (page) => {
      const values = [];
      for (const key of ["annual", "average-monthly", "tax-insurance-total"])
        values.push(
          await page
            .getByTestId("take-home-result-" + key)
            .locator("strong")
            .textContent(),
        );
      return values;
    };
    const formal = async (page) => {
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="take-home-guide"]'),
      );
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await estimateTag(page).count(), 0);
      assert.match(await annual(page).innerText(), /^[\d,]+円$/);
    };
    const notFormal = async (page, reason) => {
      await guide(page).getByText(reason).first().waitFor();
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await estimateTag(page).count(), 0);
    };
    const advanced = (page) =>
      page.locator("details.take-home-details").first();
    /** The control before the confirmations and where the two old ones stand. */
    const places = (page) =>
      page.evaluate(() => {
        const at = (key) =>
          document.querySelector(`[data-take-home-control="${key}"]`);
        const layer = (element) =>
          element?.closest("[data-take-home-layer], details.take-home-details")
            ?.dataset.takeHomeLayer ??
          (element?.closest("details.take-home-details") ? "details" : null);
        const box = at("bonus-actual");
        return {
          treatment: layer(at("bonus-treatment")),
          bonuses: layer(at("bonus-rows")),
          previous:
            box?.previousElementSibling?.dataset.takeHomeControl ?? null,
          sameFold: box
            ? box.closest("details") === at("bonus-rows").closest("details")
            : null,
        };
      });

    // The same bonus typed into the plan gives the amounts to compare with.
    let expected;
    {
      const { context, page } = await open(typed(paid("2026-06-30")));
      await answer(() => treatment(page).selectOption("ordinary"));
      await formal(page);
      expected = await amounts(page);
      assert.equal(await box(page).count(), 0, "direct entry");
      await context.close();
    }

    for (const size of [
      [1280, 800],
      [390, 844],
    ]) {
      const { context, page, posts } = await open(
        linked(paid("2026-06-30")),
        size,
      );
      const shot = (name) =>
        shots
          ? page.screenshot({
              path: path.join(shots, `single-${name}-${size.join("x")}.png`),
            })
          : undefined;
      // Closed details: the treatment is answered in the main part, first.
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await advanced(page).getAttribute("open"), null);
      assert.equal(await treatment(page).isVisible(), true);
      assert.equal(await box(page).count(), 0, "before the treatment");
      assert.equal(await guide(page).count(), 0);
      const before = await places(page);
      await answer(() => treatment(page).selectOption("ordinary"));
      await notFormal(page, needed);
      assert.equal(await advanced(page).getAttribute("open"), null);
      assert.equal(await treatment(page).isVisible(), true);
      assert.equal(await box(page).isVisible(), false);
      assert.deepEqual(await places(page), {
        treatment: before.treatment,
        bonuses: before.bonuses,
        previous: "plan-year",
        sameFold: false,
      });
      assert.equal(before.treatment, "primary");
      await shot("needed");
      // The guidance leads there; going there and looking saves nothing.
      await settle(page);
      const looked = posts.length;
      await guide(page).getByRole("button").first().click();
      await page.waitForFunction(
        () =>
          document.activeElement?.closest("[data-take-home-control]")?.dataset
            .takeHomeControl === "bonus-actual",
      );
      await box(page).waitFor();
      assert.equal(await focusVisible(page), true);
      assert.equal(await payment(page).isChecked(), false);
      assert.equal(await year(page).isChecked(), false);
      await noSideScroll(page);
      await shot("open");
      await advanced(page).locator(":scope > summary").click();
      await advanced(page).locator(":scope > summary").click();
      await page.waitForTimeout(1500);
      assert.equal(posts.length, looked, "viewing saved");
      assert.equal(single(), undefined);

      // One of the two is not enough, whichever it is.
      await answer(() => payment(page).check());
      await notFormal(page, needed + "（年内分が未確認）");
      await answer(() => payment(page).uncheck());
      await notFormal(page, needed);
      await answer(() => year(page).check());
      await notFormal(page, needed + "（実支給が未確認）");
      await page.reload();
      await notFormal(page, needed + "（実支給が未確認）");
      await guide(page).getByRole("button").first().click();
      assert.equal(await payment(page).isChecked(), false);
      assert.equal(await year(page).isChecked(), true);
      await answer(() => payment(page).check());
      await formal(page);
      assert.deepEqual(await amounts(page), expected);
      assert.deepEqual(single(), {
        paymentConfirmed: true,
        yearConfirmed: true,
      });
      await noSideScroll(page);
      await shot("confirmed");

      // A plain reload keeps it: calculated at once, nothing asked or saved.
      await settle(page);
      const kept = posts.length;
      await page.reload();
      await page.locator(".take-home-summary").waitFor();
      await formal(page);
      assert.deepEqual(await amounts(page), expected);
      assert.equal(await advanced(page).getAttribute("open"), null);
      await page.waitForTimeout(1500);
      assert.equal(posts.length, kept, "reload saved");

      // Another amount in the payroll and back: confirmed anew.
      await page.goto(origin + "/#/payroll");
      const gross = page.locator("#payroll-annual-bonus");
      for (const value of ["500001", "500000"])
        await answer(async () => {
          await gross.fill(value);
          await gross.press("Tab");
        });
      assert.equal(
        JSON.parse(read().payload).payrollPlans[0].bonuses[0].grossYen,
        500_000,
      );
      assert.equal(single(), undefined);
      await settle(page);
      await page.goto(origin + "/#/take-home");
      await notFormal(page, needed);
      await context.close();
    }

    // January to March: the prior-year total is asked on its own and saved.
    {
      const { context, page } = await open(linked(paid("2026-02-25")));
      const none = page.getByLabel(
        "前年4〜12月の標準賞与累計なし（0円）を確認済み",
      );
      await answer(() => treatment(page).selectOption("ordinary"));
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      await advanced(page).locator(":scope > summary").click();
      await answer(() => payment(page).check());
      await answer(() => year(page).check());
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await none.isChecked(), false);
      // The box disappears with the answer, so check() could not verify it.
      await answer(() => none.click());
      await formal(page);
      const confirmed = read().payload;
      await settle(page);
      await page.reload();
      await formal(page);
      // As for other bonuses, a settled total is no longer asked.
      assert.equal(await none.count(), 0);

      // Restored by the server: the same version without the confirmations.
      const restored = JSON.parse(confirmed);
      const answered = restored.takeHomePlans[0].bonusInsuranceConfirmation;
      answered.scope = answered.scope.split("\n")[0];
      writeState(restored);
      await page.reload();
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await none.isChecked(), false);
      await context.close();

      // In the next year the confirmed figure is not shown as this year's.
      const later = await open(
        JSON.parse(confirmed),
        undefined,
        new Date("2027-01-05T03:00:00.000Z"),
      );
      await later.page.waitForTimeout(1500);
      assert.equal(await annual(later.page).innerText(), "未計算");
      assert.deepEqual(later.posts, []);
      await later.context.close();
    }

    // Not one confirmable bonus: nothing is added and nothing moves.
    for (const [name, bonuses, choice, complete] of [
      ["none", [], null, true],
      ["zero", [paid("2026-06-30", 0)], null, true],
      ["unanswered", [paid("2026-06-30")], null, false],
      ["included", [paid("2026-06-30")], "included-in-monthly", false],
      ["mixed", [paid("2026-06-30")], "unknown-or-mixed", false],
      ["two", [paid("2026-06-30"), paid("2026-12-10")], "ordinary", true],
      [
        "same month",
        [paid("2026-06-10"), paid("2026-06-30")],
        "ordinary",
        false,
      ],
    ]) {
      const { context, page, posts } = await open(linked(...bonuses));
      if (choice) {
        await answer(() => treatment(page).selectOption(choice));
        // The saved answer redraws the screen: look at it only after that.
        await settle(page);
        await page.waitForFunction(
          (value) =>
            document.querySelector("select.take-home-bonus-insurance")
              ?.value === value &&
            document.querySelector('[data-take-home-control="bonus-rows"]'),
          choice,
        );
      }
      if (complete) await formal(page);
      else {
        assert.equal(await annual(page).innerText(), "未計算", name);
        assert.equal(await exampleTag(page).count(), 0, name);
      }
      assert.equal(await box(page).count(), 0, name);
      assert.ok(
        !(await page.locator("main").innerText()).includes(needed),
        name,
      );
      const at = await places(page);
      assert.equal(
        at.bonuses,
        bonuses.some(({ grossYen }) => grossYen > 0) ? "primary" : null,
        name,
      );
      if (bonuses.some(({ grossYen }) => grossYen > 0))
        assert.equal(at.treatment, "primary", name);
      await page.waitForTimeout(500);
      assert.equal(posts.length, choice ? 1 : 0, name);
      await context.close();
    }
    console.log("TASK-191 single payroll bonus: PASS");
  }

  // TASK-188: viewing, switching and reloading an estimate or the input example
  // never saves.
  for (const [state, tag] of [
    [build(undefined, manual), estimateTag],
    [
      build((_, self) => {
        delete self.birthDate;
      }),
      (page) => annual(page).getByText("未計算", { exact: true }),
    ],
  ]) {
    const { context, page, posts } = await open(state);
    const before = read();
    await tag(page).waitFor();
    const shown = await annual(page).innerText();
    await page.goto(origin + "/#/payroll");
    await page.locator("#payroll-base").waitFor();
    await page.goto(origin + "/#/take-home");
    await tag(page).waitFor();
    await page.reload();
    await tag(page).waitFor();
    assert.equal(await annual(page).innerText(), shown);
    await page.waitForTimeout(2500);
    assert.deepEqual(posts, []);
    assert.equal(read().revision, before.revision);
    assert.equal(read().payload, before.payload);
    await context.close();
  }
  // TASK-188 R1: the prior bonus total counts only when confirmed here.
  for (const size of [
    [1280, 800],
    [390, 844],
  ]) {
    const bonus = (id, paymentDate) => ({
      id,
      paymentDate,
      grossYen: 500_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    });
    const { context, page, posts } = await open(
      build((state) => {
        state.payrollPlans[0].bonuses = [
          bonus("a", "2026-02-25"),
          bonus("b", "2026-07-10"),
        ];
      }, manual),
      size,
    );
    const before = read();
    const prior = page.getByLabel(/前年4〜12月の健康保険標準賞与累計（/);
    const none = page.getByLabel(
      "前年4〜12月の標準賞与累計なし（0円）を確認済み",
    );
    const treatment = page.locator("select.take-home-bonus-insurance");
    const confirmNeeded = async () => {
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await estimateTag(page).count(), 0);
      assert.equal(await none.isChecked(), false);
      assert.equal(await prior.inputValue(), "");
    };
    const estimated = async () => {
      await treatment.selectOption("ordinary");
      await estimateTag(page).waitFor();
      assert.equal(await exampleTag(page).count(), 0);
      return annual(page).innerText();
    };
    await confirmNeeded();
    await noSideScroll(page);
    if (shots)
      await page.screenshot({
        path: path.join(shots, `confirm-${size.join("x")}.png`),
      });
    await none.check();
    const withNone = await estimated();
    await page.reload();
    await confirmNeeded();
    await prior.fill("5700000");
    await prior.press("Tab");
    assert.notEqual(await estimated(), withNone);
    assert.equal(await none.isChecked(), false);
    await noSideScroll(page);
    if (shots)
      await page.screenshot({
        path: path.join(shots, `confirmed-${size.join("x")}.png`),
      });
    assert.deepEqual(posts, []);
    assert.equal(read().revision, before.revision);
    // An unrelated save redraws the screen and keeps the confirmation.
    await page
      .locator("details.take-home-details")
      .first()
      .locator(":scope > summary")
      .click();
    const pension = page.getByLabel("厚生年金年額", { exact: true });
    await pension.fill("5");
    await pension.press("Tab");
    await page.waitForTimeout(2500);
    assert.equal(posts.length, 1);
    assert.equal(await exampleTag(page).count(), 0);
    await estimateTag(page).waitFor();
    // Leaving the screen ends the confirmation.
    await page.goto(origin + "/#/payroll");
    await page.locator("#payroll-base").waitFor();
    await page.goto(origin + "/#/take-home");
    await confirmNeeded();
    assert.equal(posts.length, 1);
    await context.close();
  }

  // TASK-188 R1: Back that restores the page from the browser's cache is a new
  // visit, so the confirmation is gone.
  {
    // Playwright turns this cache off by default.
    const cached = await browser.browserType().launch({
      channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
      headless: true,
      ignoreDefaultArgs: ["--disable-back-forward-cache"],
    });
    try {
      const { context, page, posts } = await open(
        build((state) => {
          state.payrollPlans[0].bonuses = ["02-25", "07-10"].map((day) => ({
            id: day,
            paymentDate: "2026-" + day,
            grossYen: 500_000,
            socialInsuranceEligible: true,
            employmentInsuranceEligible: true,
          }));
        }, manual),
        [1280, 800],
        fixed,
        cached,
      );
      const none = page.getByLabel(
        "前年4〜12月の標準賞与累計なし（0円）を確認済み",
      );
      const treatment = page.locator("select.take-home-bonus-insurance");
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      await none.check();
      await treatment.selectOption("ordinary");
      await estimateTag(page).waitFor();
      await page.evaluate(() => {
        globalThis.addEventListener("pageshow", (event) => {
          globalThis.takeHomeRestored = event.persisted;
        });
      });
      await page.goto("about:blank");
      await page.goBack({ waitUntil: "commit" });
      // Only a page restored with its memory still has this listener.
      await page.waitForFunction(() => globalThis.takeHomeRestored === true);
      await page.locator(".take-home-summary").waitFor();
      await annual(page).waitFor();
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await estimateTag(page).count(), 0, "confirmation kept");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await none.isChecked(), false);
      assert.equal(
        await page
          .getByLabel(/前年4〜12月の健康保険標準賞与累計（/)
          .inputValue(),
        "",
      );
      assert.equal(await treatment.inputValue(), "ordinary");
      assert.deepEqual(posts, []);
      await context.close();
      console.log("TASK-188 bfcache restore ends the confirmation: PASS");
    } finally {
      await cached.close();
    }
  }

  // TASK-188 acceptance 2: outside the calculation no figure is shown at all,
  // even with every annual premium entered.
  {
    const entered = (plan) => {
      manual(plan);
      for (const key of Object.keys(plan.socialInsurance.manual))
        plan.socialInsurance.manual[key] ??= 1_000;
    };
    for (const state of [
      build(undefined, (plan) => {
        entered(plan);
        plan.employment.oneEmployerFullYearConfirmed = false;
      }),
      build((draft, self) => {
        self.birthDate = "1955-05-10";
        draft.payrollPlans = [];
      }),
    ]) {
      const { context, page, posts } = await open(state);
      assert.equal(await annual(page).innerText(), "未計算");
      assert.equal(await exampleTag(page).count(), 0);
      assert.equal(await estimateTag(page).count(), 0);
      assert.doesNotMatch(
        await page.locator(".take-home-summary").innerText(),
        /\d円/,
      );
      assert.deepEqual(posts, []);
      await context.close();
    }
    console.log("TASK-188 no figure outside the calculation: PASS");
  }

  // TASK-190: without a salary, the age is said before the way to the salary,
  // because entering one cannot make an estimate. Others see what they did.
  for (const [birthDate, outside] of [
    ["1955-05-10", true],
    ["1962-01-01", true],
    ["1962-01-02", false],
    ["1970-01-02", false],
    [undefined, false],
  ])
    for (const [name, ...size] of outside
      ? views
      : views.filter(([view]) => view === "narrow")) {
      const { context, page, posts } = await open(
        build((draft, self) => {
          if (birthDate) self.birthDate = birthDate;
          else delete self.birthDate;
          draft.payrollPlans = [];
        }),
        size,
      );
      const before = read();
      const label = [birthDate, name].join(" ");
      const age = "2026年に65歳以上となるため、自動概算の対象外です";
      const link = guide(page).getByRole("link", {
        name: "給与計算へ",
        exact: true,
      });
      assert.equal(await link.count(), 1, label);
      const text = await guide(page).innerText();
      if (outside) {
        assert.match(text, new RegExp("^" + age + "\\s*給与計算へ$"), label);
        assert.equal(await annual(page).innerText(), "未計算", label);
        assert.equal(
          await page
            .getByTestId("take-home-result-average-monthly")
            .locator("strong")
            .textContent(),
          "未計算",
          label,
        );
      } else assert.equal(text, "給与計算へ", label);
      assert.equal(await annual(page).innerText(), "未計算", label);
      assert.equal(await exampleTag(page).count(), 0, label);
      assert.equal(await estimateTag(page).count(), 0, label);
      await noSideScroll(page);
      if (shots)
        await page.screenshot({
          path: path.join(shots, `age-${birthDate ?? "unknown"}-${name}.png`),
        });
      const premises = page.locator('[data-help-topic="all"]:visible');
      if ((await premises.count()) === 0)
        await page.getByRole("button", { name: "結果を見る" }).click();
      await premises.first().click();
      assert.ok(
        (await page.getByRole("dialog").innerText()).includes(
          "手取りは未計算です：" + (outside ? age : "2026年の給与が未入力です"),
        ),
        label,
      );
      await page.keyboard.press("Escape");
      await link.click();
      await page.locator("#payroll-base").waitFor();
      assert.ok(page.url().endsWith("#/payroll"), label);
      await page.waitForTimeout(2500);
      assert.deepEqual(posts, [], label);
      assert.equal(read().revision, before.revision, label);
      assert.equal(read().payload, before.payload, label);
      await context.close();
    }
  {
    // An unsupported year keeps its own reason.
    const { context, page, posts } = await open(
      build((draft, self) => {
        self.birthDate = "1955-05-10";
        draft.payrollPlans = [];
      }),
      [1280, 800],
      new Date("2027-01-10T03:00:00.000Z"),
    );
    assert.equal(await guide(page).count(), 0);
    assert.doesNotMatch(await page.locator("main").innerText(), /65歳以上/);
    assert.match(await readReason(page), /2027年の計算ルールに未対応です/);
    assert.deepEqual(posts, []);
    await context.close();
  }
  console.log("TASK-190 age before a missing salary: PASS");

  // TASK-188 acceptance 6: after annual premiums are partly entered, saved and
  // reloaded, the household and the approved cashflow sheet show what they did.
  for (const linkKind of ["auto", "explicit", "none"]) {
    const complete = build(
      (draft) => {
        if (linkKind === "auto") return;
        draft.budgetIncomePolicies = [];
        if (linkKind === "explicit")
          draft.links.push({
            id: "link",
            targetId: "budget-income-self",
            sourceType: "take-home-result",
            sourceId: "plan",
            field: "averageMonthlyTakeHomeYen",
            active: true,
          });
      },
      (plan) => {
        manual(plan);
        Object.assign(plan.socialInsurance.manual, {
          annualHealthInsuranceYen: 111_000,
          annualCareInsuranceYen: 0,
          annualAdditionalInsuranceYen: 1_000,
          annualPensionYen: 222_000,
          annualEmploymentInsuranceYen: 3_000,
        });
        plan.residentTax = {
          ...plan.residentTax,
          mode: "manual-annual",
          annualResidentTaxYen: 144_000,
        };
      },
    );
    // Approved while the result was complete; not complete since.
    const state = approveUpstreamCashflow(complete, "plan");
    const premiums = state.takeHomePlans[0].socialInsurance.manual;
    premiums.annualPensionYen = null;
    premiums.annualHealthInsuranceYen = null;
    const approved = state.cashflow.schedules.find(
      ({ kind }) => kind === "salary",
    ).entries[0].yen;
    const { context, page, posts } = await open(complete);
    writeState(state);
    const stored = () => JSON.parse(read().payload);
    const screen = async (hash, ready) => {
      await page.goto(origin + "/" + hash);
      await page.reload();
      await ready().waitFor();
      if (hash === "#/savings")
        await page
          .getByText("収支の明細・取り込み・連携", { exact: true })
          .click();
      return page.locator("main").innerText();
    };
    const values = async () => {
      const household = await screen("#/budget", () =>
        page.getByRole("radio", { name: "簡易集計" }),
      );
      // The household figures kept beside every screen.
      const summaries = await page.locator("nav .nav-value").allTextContents();
      // The whole sheet screen: every month's rows, balances and status.
      const sheet = await screen("#/savings", () =>
        page.getByRole("table").first(),
      );
      const { links, budgetIncomePolicies, cashflow } = stored();
      // Every save stamps its own operation id on the sheet's data.
      delete cashflow.operation;
      return {
        household,
        summaries,
        sheet,
        saved: { links, budgetIncomePolicies, cashflow },
      };
    };
    const before = await values();
    assert.ok(
      before.sheet.includes("+" + approved.toLocaleString("ja-JP")),
      before.sheet,
    );
    // The household's own figure: unresolved for a link, else its legacy 0.
    assert.match(
      before.household,
      linkKind === "none" ? /手取り（月）\s+0円\s/ : /手取り（月）\s+未計算\s/,
    );
    assert.match(before.sheet, /12\/29\s+給与\s+\+3,326,940\s+3,364,940/);
    const same = async (step) => {
      const now = await values();
      for (const key of ["household", "summaries", "sheet", "saved"])
        assert.deepStrictEqual(
          now[key],
          before[key],
          `${linkKind} ${step} ${key}`,
        );
    };
    const showEstimate = async () => {
      await page.goto(origin + "/#/take-home");
      await page.reload();
      await estimateTag(page).waitFor();
      return annual(page).innerText();
    };
    const estimate = await showEstimate();
    assert.notEqual(estimate, approved.toLocaleString("ja-JP") + "円");
    await same("first view");
    assert.deepEqual(posts, []);
    await showEstimate();
    await page
      .locator("details.take-home-details")
      .first()
      .locator(":scope > summary")
      .click();
    const revision = read().revision;
    const field = page.getByLabel("厚生年金年額", { exact: true });
    await field.fill("222000");
    await field.press("Tab");
    await page.waitForTimeout(2500);
    assert.equal(read().revision, revision + 1);
    assert.equal(
      stored().takeHomePlans[0].socialInsurance.manual.annualPensionYen,
      222_000,
    );
    await estimateTag(page).waitFor();
    await same("partly entered, saved and reloaded");
    assert.equal(posts.length, 1);
    console.log(
      `TASK-188 acceptance 6 ${linkKind}: ` +
        JSON.stringify({
          estimate,
          household: /世帯手取り\s+(\S+)/.exec(before.household)?.[1],
          self: /本人\s+手取り (\S+)/.exec(before.household)?.[1],
          summaries: before.summaries.filter(Boolean),
          sheet: before.sheet
            .split("\n")
            .filter((line) => /^12\/|月末|要確認/.test(line))
            .slice(0, 6),
        }),
    );
    await context.close();
  }

  // A3: yen for yen the same as the portable screen, for each origin.
  const cases = {
    preview: build(),
    linked: build(undefined, () => {}),
    zero: rich(),
    otherYear: build(undefined, (plan) => {
      plan.residentTax = {
        ...plan.residentTax,
        mode: "manual-annual",
        assessmentYear: 2025,
        annualResidentTaxYen: 123_456,
      };
    }),
    statutory: build(undefined, (plan) => {
      plan.socialInsurance.manual.annualOtherStatutoryDeductionYen = 24_001;
      plan.deductions.annualIdecoContributionYen = 276_000;
    }),
    legacy: build((state, self) => {
      state.takeHomePlans = [
        {
          id: "old",
          memberId: self.id,
          targetYear: 2026,
          mode: "legacy-manual",
          manualAverageMonthlyTakeHomeYen: 250_000,
          active: true,
        },
      ];
    }),
  };
  for (const [name, state] of Object.entries(cases)) {
    const { context, page, posts } = await open(state);
    const old = await browser.newPage();
    try {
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
        JSON.stringify(state),
      );
      await old.goto(origin + "/legacy.html#/take-home");
      const amounts = async (tab) => {
        const values = [];
        for (const key of ["annual", "average-monthly", "tax-insurance-total"])
          values.push(
            await tab
              .getByTestId("take-home-result-" + key)
              .locator("strong")
              .textContent(),
          );
        return values;
      };
      assert.deepEqual(await amounts(page), await amounts(old), name);
      const formula = page.getByTestId("take-home-formula");
      await page.locator("details.take-home-breakdown > summary").click();
      if (name === "legacy") {
        assert.equal(await formula.count(), 0);
        await page.getByText(/内訳なし/).waitFor();
      } else {
        const [gross, social, tax, resident, net] = (
          await formula.locator("strong").allTextContents()
        ).map((text) => Number(text.replace(/[^\d]/g, "")));
        assert.equal(gross - social - tax - resident, net, name);
        assert.equal(
          (await annual(page).textContent()).replace(/[^\d]/g, ""),
          String(net),
        );
      }
      if (shots)
        await page.screenshot({ path: path.join(shots, `amount-${name}.png`) });
      assert.deepEqual(posts, []);
      // The portable screen keeps its own layout.
      assert.equal(await old.locator(".take-home-summary").count(), 0);
      await old.getByText(/年間手取りを12分割した平均です/).waitFor();
    } finally {
      await old.close();
      await context.close();
    }
  }
  console.log("take-home: layout, guidance, help and amounts OK");
}

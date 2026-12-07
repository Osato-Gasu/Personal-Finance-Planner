import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

const minimum = 44;
const maxDelta = 0.0001;
const axes = ["width", "height"];
const position = ["x", "y"];

export function classifyHitArea({ cdp, before, after, sameElement }) {
  const valid = (value) =>
    axes.every((axis) => Number.isFinite(value?.[axis]) && value[axis] > 0);
  const atLeast44 = (value) => axes.every((axis) => value[axis] >= minimum);
  const reject = (reason) => ({ pass: false, reason });

  if (!valid(cdp)) return reject("invalid-cdp");
  if (atLeast44(cdp)) return { pass: true, reason: "strict-cdp" };
  if (axes.some((axis) => cdp[axis] < minimum - maxDelta)) {
    return reject("cdp-below-observation-window");
  }
  if (
    !sameElement ||
    !before?.eligible ||
    !after?.eligible ||
    !isDeepStrictEqual(before, after) ||
    !valid(before.rect)
  ) {
    return reject("unproven-stable-dom");
  }
  if (!atLeast44(before.rect)) return reject("dom-below-44");
  // Compare to the bounds without rounding either measurement.
  const differs = (key) =>
    !Number.isFinite(cdp[key]) ||
    !Number.isFinite(before.rect[key]) ||
    cdp[key] < before.rect[key] - maxDelta ||
    cdp[key] > before.rect[key] + maxDelta;
  if (axes.some(differs)) return reject("measurements-disagree");
  // A near-size CDP box also needs to describe the same layout position
  // as both DOM samples, not just the same size.
  if (position.some(differs)) return reject("measurement-position-unproven");
  return { pass: true, reason: "cdp-observation-error" };
}

function snapshot(button) {
  const win = button.ownerDocument.defaultView;
  const bounds = (rect) => {
    const { x, y, width, height } = rect;
    return { x, y, width, height };
  };
  const rect = bounds(button.getBoundingClientRect());
  const fragments = Array.from(button.getClientRects(), bounds);
  const dpr = win.devicePixelRatio;
  let eligible =
    button.tagName === "BUTTON" &&
    button.isConnected &&
    button.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    }) &&
    win === win.top &&
    win.visualViewport?.scale === 1 &&
    Number.isFinite(dpr) &&
    dpr > 0 &&
    fragments.length === 1 &&
    Object.keys(rect).every(
      (key) => Number.isFinite(rect[key]) && rect[key] === fragments[0][key],
    );
  const scroll = [];
  for (
    let ancestor = button;
    ancestor;
    ancestor =
      ancestor.assignedSlot ??
      ancestor.parentElement ??
      ancestor.getRootNode().host
  ) {
    const style = win.getComputedStyle(ancestor);
    eligible &&=
      style.transform === "none" &&
      style.translate === "none" &&
      style.rotate === "none" &&
      style.scale === "none" &&
      style.perspective === "none" &&
      style.offsetPath === "none" &&
      style.zoom === "1" &&
      !ancestor
        .getAnimations()
        .some(
          (animation) => animation.pending || animation.playState === "running",
        );
    scroll.push([ancestor.scrollLeft, ancestor.scrollTop]);
  }
  return {
    eligible,
    rect,
    fragments,
    dpr,
    viewport: [win.innerWidth, win.innerHeight, win.scrollX, win.scrollY],
    scroll,
  };
}

export async function assertPortableHitArea(locator, element, width) {
  const target = await locator.elementHandle();
  let before, cdp, after, sameElement;
  try {
    if (target) {
      before = await target.evaluate(snapshot).catch(() => null);
      cdp = await target.boundingBox();
      if (cdp && !axes.every((axis) => cdp[axis] >= minimum)) {
        after = await target.evaluate(snapshot).catch(() => null);
        const current = await locator.elementHandles();
        try {
          sameElement =
            current.length === 1 &&
            after?.viewport[0] === width &&
            (await current[0].evaluate(
              (node, original) => node === original,
              target,
            ));
        } finally {
          await Promise.all(current.map((handle) => handle.dispose()));
        }
      }
    }
  } finally {
    await target.dispose();
  }
  const decision = classifyHitArea({ cdp, before, after, sameElement });
  console.log(
    "TASK-061 hit area " +
      JSON.stringify({
        element,
        width,
        cdp,
        before,
        after,
        sameElement,
        ...decision,
      }),
  );
  assert.ok(decision.pass, "TASK-061 hit area: " + decision.reason);
  return { cdp, before };
}

// The negative button is separate from the shipped HTML and existing cases.
export async function proveBrowserHitAreaNegative(browser) {
  const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
  try {
    await page.setContent(
      '<div id="parent"><button id="small" style="box-sizing:border-box;width:44px;height:43.5px;padding:0">対照</button></div>',
    );
    const target = page.locator("#small");
    const height = await target.evaluate(
      (node) => node.getBoundingClientRect().height,
    );
    assert.equal(height, 43.5, "negative control must measure below 44");
    await assert.rejects(
      () => assertPortableHitArea(target, "synthetic-43.5", 320),
      {
        code: "ERR_ASSERTION",
        message: "TASK-061 hit area: cdp-below-observation-window",
      },
    );
    console.log(
      "TASK-061 browser negative passed: measured DOM height=43.5; hit-area assertion rejected",
    );
    // Drive eligibility with real DOM styles. The near-size CDP samples here
    // are synthetic and deliberately separate from the real 43.5px negative.
    await target.evaluate((button) => {
      button.style.height = "44px";
    });
    const modeledSize = { width: 44, height: 43.999969482421875 };
    for (const [css, eligible] of [
      ["", true],
      ["transform: translateX(0px)", false],
      ["translate: 0px", false],
      ["zoom: 2", false],
    ]) {
      await page.locator("#parent").evaluate((parent, value) => {
        parent.style.cssText = value;
      }, css);
      const before = await target.evaluate(snapshot);
      assert.equal(before.eligible, eligible, css);
      assert.equal(
        classifyHitArea({
          cdp: { x: before.rect.x, y: before.rect.y, ...modeledSize },
          before,
          after: before,
          sameElement: true,
        }).pass,
        eligible,
        css,
      );
    }
    console.log(
      "TASK-061 browser DOM controls passed: untransformed, ancestor transform/translate/zoom",
    );
  } finally {
    await page.close();
  }
}

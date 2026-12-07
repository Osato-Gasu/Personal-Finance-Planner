import { describe, expect, it } from "vitest";
import { classifyHitArea } from "./portable-hit-area-proof.mjs";

const box = (width, height = width) => ({ x: 10, y: 20, width, height });
const observed = 43.999969482421875;
const inside = 44 - 0.000099999;
const boundary = 44 - 0.0001;
const outside = 44 - 0.000100001;
const dom = (rect = box(44), eligible = true) => ({
  rect,
  eligible,
  viewport: [320, 900],
});
const verdict = (cdp, before = dom(), after = before, sameElement = true) =>
  classifyHitArea({ cdp, before, after, sameElement });

describe("portable 44 CSS px hit area", () => {
  it.each([box(44), box(45, 44), box(44, 45), box(45)])(
    "keeps the strict CDP pass for %j",
    (cdp) =>
      expect(verdict(cdp, null)).toEqual({ pass: true, reason: "strict-cdp" }),
  );

  it.each([
    box(observed, 44),
    box(44, observed),
    box(observed),
    box(inside),
    box(boundary),
  ])("accepts only corroborated observation error for %j", (cdp) =>
    expect(verdict(cdp)).toEqual({
      pass: true,
      reason: "cdp-observation-error",
    }),
  );

  it.each([43, 43.99, observed, inside, 44 - 1e-12])(
    "never accepts a true %s CSS px shortage on either axis",
    (size) => {
      for (const rect of [box(size), box(44, size), box(size, 44)]) {
        const evidence = { ...dom(rect), offsetWidth: 44, offsetHeight: 44 };
        expect(verdict(rect, evidence).pass).toBe(false);
      }
    },
  );

  it("rejects a CDP discrepancy outside the bound on either axis", () => {
    for (const cdp of [
      box(outside, 44),
      box(44, outside),
      box(observed, 44.000100001),
    ]) {
      expect(verdict(cdp).pass).toBe(false);
    }
    expect(verdict(box(boundary, 44.0001)).pass).toBe(true);
    expect(verdict(box(44.000099999, inside)).pass).toBe(true);
    expect(verdict(box(inside), dom(box(44.000002))).pass).toBe(false);
  });

  it.each([null, {}, box(0), box(-1), box(NaN, 44), box(44, Infinity)])(
    "rejects invalid CDP %j",
    (cdp) => expect(verdict(cdp).pass).toBe(false),
  );

  it("rejects a CDP sample taken at a different or unproven position", () => {
    const cdp = box(44, observed);
    for (const moved of [
      { ...cdp, x: 100 },
      { ...cdp, y: cdp.y + 0.000100001 },
      { ...cdp, x: undefined },
      { ...cdp, y: Infinity },
    ]) {
      expect(verdict(moved)).toEqual({
        pass: false,
        reason: "measurement-position-unproven",
      });
    }
    expect(verdict({ ...cdp, y: cdp.y + 0.0001 }).pass).toBe(true);
  });

  it("rejects missing/nonfinite DOM, another element, changed geometry or viewport, or ineligible layout", () => {
    for (const result of [
      verdict(box(observed), null),
      verdict(box(observed), dom(box(Infinity, 44))),
      verdict(box(observed), dom(box(44, NaN))),
      verdict(box(observed), dom(), dom(), false),
      verdict(box(observed), dom(), dom(box(44.00001))),
      verdict(box(observed), dom(), { ...dom(), viewport: [360, 900] }),
      verdict(box(observed), dom(box(44), false)),
    ]) {
      expect(result.pass).toBe(false);
    }
  });
});

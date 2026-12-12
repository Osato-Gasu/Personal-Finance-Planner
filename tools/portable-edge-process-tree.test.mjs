import { describe, expect, it } from "vitest";
import { includeProcessDescendants } from "./portable-edge-process-tree.mjs";

const row = (ProcessId, ParentProcessId, CreationDate) => ({
  ProcessId,
  ParentProcessId,
  CreationDate,
});
// UTC ticks exceed the exact range of a JavaScript Number. Distinguish rows
// that differ by only one tick as well as ones whose timestamps are equal.
const earlier = "639326016000000000";
const start = "639326016000000001";
const later = "639326016000000002";

describe("portable Edge process ancestry", () => {
  it("rejects a stale child and its subtree when the parent's PID was reused", () => {
    const inventory = [
      row(52, 51, earlier),
      row(51, 42, earlier),
      row(42, 1, start),
    ];
    const owned = new Set([42]);
    includeProcessDescendants(inventory, owned);
    expect(owned).toEqual(new Set([42]));
  });

  it("retains same-time children and later descendants in any row order", () => {
    const inventory = [
      row(61, 60, later),
      row(62, 42, later),
      row(60, 42, start),
      row(42, 1, start),
    ];
    const owned = new Set([42]);
    includeProcessDescendants(inventory, owned);
    expect(owned).toEqual(new Set([42, 60, 61, 62]));
  });

  it("keeps a separately owned process after its original parent exits", () => {
    const inventory = [
      row(42, 1, later), // Replacement for the exited parent, not a seed.
      row(60, 42, start), // Still live and independently identified.
      row(61, 60, later),
    ];
    const owned = new Set([60]);
    includeProcessDescendants(inventory, owned);
    expect(owned).toEqual(new Set([60, 61]));
  });

  it.each([null, "not a timestamp"])(
    "fails closed if a possible child has no comparable timestamp (%s)",
    (time) => {
      const owned = new Set([42]);
      expect(() =>
        includeProcessDescendants(
          [row(42, 1, start), row(60, 42, time)],
          owned,
        ),
      ).toThrow("Profile process identity incomplete");
    },
  );

  it("fails closed if a directly owned process has no comparable timestamp", () => {
    expect(() =>
      includeProcessDescendants([row(42, 1, null)], new Set([42])),
    ).toThrow("Profile process identity incomplete");
  });
});

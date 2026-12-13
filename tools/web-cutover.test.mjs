import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { stageEntries } from "./web-cutover.mjs";
it("stages only a verified web entry and a non-editable recovery page once", async () => {
  const temp = await mkdtemp(join(tmpdir(), "pfp-cutover-"));
  try {
    const target = join(temp, "pair"),
      origin = "https://synthetic.invalid";
    await expect(stageEntries(target, origin, 1, false)).rejects.toThrow();
    await stageEntries(target, origin, 1, true);
    expect(await readFile(join(target, "planner.url"), "utf8")).toContain(
      origin + "/#/",
    );
    const recovery = await readFile(join(target, "recovery.html"), "utf8");
    expect(recovery).toContain("復旧専用");
    expect(recovery).not.toMatch(/script|file:|input|textarea/i);
    await expect(stageEntries(target, origin, 2, true)).rejects.toThrow();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

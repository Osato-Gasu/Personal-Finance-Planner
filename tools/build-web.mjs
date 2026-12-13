import { build } from "vite";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("src/app/web");
const fixture = process.argv.includes("--synthetic");
const outDir = path.resolve(fixture ? "dist/synthetic" : "dist/web");
await build({
  configFile: false,
  root,
  publicDir: "static",
  resolve: {
    alias: fixture ? { "./session": path.resolve("tests/web-session.ts") } : {},
  },
  build: { outDir, emptyOutDir: true, target: "es2022" },
});

// Pin every byte, including the HTML. A login page returned with HTTP 200
// must never enter the cache, even during a rolling static update.
const files = {};
for (const name of (await readdir(outDir, { recursive: true })).sort()) {
  if (name === "assets") continue;
  files["/" + name.split(path.sep).join("/")] = createHash("sha256")
    .update(await readFile(path.join(outDir, name)))
    .digest("hex");
}
const worker = await readFile("tools/web-worker.mjs", "utf8");
const version = createHash("sha256")
  .update(JSON.stringify(files))
  .update(worker)
  .digest("hex");
await writeFile(
  path.join(outDir, "sw.js"),
  "const files = " +
    JSON.stringify(files) +
    ";\nconst version = '" +
    version +
    "';\n" +
    worker,
);

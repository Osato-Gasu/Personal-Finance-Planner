import { build } from "vite";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("src/app/web");
const fixture = process.argv.includes("--synthetic");
const sync = process.argv.includes("--sync");
if (sync && fixture) throw Error("専用ビルドを選択してください");
const outDir = path.resolve(
  sync ? "dist/sync" : fixture ? "dist/synthetic" : "dist/web",
);
await build({
  configFile: false,
  plugins: sync
    ? [
        {
          name: "private-sync",
          transformIndexHtml: {
            order: "pre",
            handler: (html) => html.replace("./main.ts", "./sync.ts"),
          },
        },
      ]
    : [],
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
const worker =
  "const privateSync = " +
  String(sync) +
  ";\n" +
  (await readFile("tools/web-worker.mjs", "utf8"));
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
if (fixture) {
  await build({
    configFile: false,
    build: {
      ssr: path.resolve("tests/fixtures/migration.ts"),
      outDir: "dist/test-only",
      emptyOutDir: true,
      rollupOptions: { output: { entryFileNames: "migration.mjs" } },
    },
  });
  for (const [entry, name] of [
    ["src/sync/diff-api.ts", "diff-api.mjs"],
    ["src/sync/local-first-projection.ts", "local-first-projection.mjs"],
    ["src/sync/state.ts", "sync-state.mjs"],
    ["src/app/web/local-first/controller.ts", "local-first-controller.mjs"],
  ]) {
    await build({
      configFile: false,
      build: {
        ssr: path.resolve(entry),
        outDir: "dist/test-only",
        emptyOutDir: false,
        rollupOptions: { output: { entryFileNames: name } },
      },
    });
  }
}

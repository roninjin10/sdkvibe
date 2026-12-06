#!/usr/bin/env node
import fs from "node:fs";
import { basename, dirname, resolve, relative, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildSync } from "esbuild";
import { lower } from "../src/compiler.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p) => fs.readFileSync(p, "utf8");
const write = fs.writeFileSync;
const json = (x) => JSON.stringify(x, null, 2) + "\n";
const usage =
  "sdkvibe lower|openapi file.sdk • check|build files.sdk … • prompt";
const [cmd, ...files] = process.argv.slice(2);

function compile(mods) {
  const stage = fs.mkdtempSync(resolve(".sdkvibe-")),
    created = new Set();
  const emit = cmd === "build",
    outDir = join(stage, "out");
  function temporary(file, code) {
    if (created.has(file)) return;
    write(file, code, { flag: "wx" });
    created.add(file);
  }
  try {
    for (const m of mods) {
      const runtime = join(dirname(m.fileName), "__sdkvibe.ts");
      temporary(runtime, read(join(root, "src/runtime.ts")));
      temporary(m.fileName + ".vibe", m.code);
    }
    const config = join(stage, "tsconfig.json");
    write(
      config,
      json({
        compilerOptions: {
          target: "ES2023",
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          skipLibCheck: true,
          rootDir: resolve("."),
          outDir,
          declaration: true,
          noEmitOnError: true,
        },
        files: [...created].map((p) => resolve(p)),
        vibe: { sidecarDir: join(stage, "types") },
      }),
    );
    const bin = join(
      dirname(fileURLToPath(import.meta.resolve("vibelang/package.json"))),
      "bin/vibelang",
    );
    const run = spawnSync(
      bin,
      ["-p", config, "--pretty", "false", ...(emit ? [] : ["--noEmit"])],
      { encoding: "utf8" },
    );
    if (run.error) throw run.error;
    if (run.status !== 0)
      throw Error(
        (run.stdout + run.stderr)
          .replace(
            /([^\n]+?\.sdk)\.vibe\((\d+),(\d+)\)/g,
            (_, path, l, col) => {
              const m = mods.find(
                (m) =>
                  resolve(path.trim()) === resolve(m.fileName) ||
                  path.endsWith(m.fileName),
              );
              const seg = m?.segments.find(
                ({ lowered: s }) =>
                  s.line === +l &&
                  +col >= s.column &&
                  +col < s.column + s.length,
              );
              return (
                path +
                "(" +
                l +
                "," +
                (seg ? seg.source.column + (+col - seg.lowered.column) : 1) +
                ")"
              );
            },
          )
          .trim() || "Vibe failed",
      );
    if (emit) for (const m of mods) pack(m, outDir);
  } finally {
    for (const file of created) fs.unlinkSync(file);
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
function pack(m, outDir) {
  const base = join(outDir, relative(".", m.fileName)),
    name = basename(m.fileName, ".sdk");
  const dest = resolve("dist", name);
  fs.mkdirSync(dest, { recursive: true });
  const types = read(base + ".d.ts");
  buildSync({
    entryPoints: [base + ".js"],
    outfile: join(dest, "index.js"),
    bundle: true,
    format: "esm",
    target: "node24",
    platform: "neutral",
    external: ["effect", "effect/*", "node:*"],
    legalComments: "inline",
  });
  const runtimeDir = dirname(
    fileURLToPath(import.meta.resolve("vibelang-runtime")),
  );
  const license = [
    runtimeDir,
    dirname(runtimeDir),
    dirname(dirname(runtimeDir)),
  ]
    .map((d) => join(d, "LICENSE"))
    .find((p) => fs.existsSync(p));
  if (!license) throw Error("Missing runtime license");
  fs.copyFileSync(license, join(dest, "VIBELANG-RUNTIME-LICENSE"));
  write(join(dest, "index.d.ts"), types);
  write(join(dest, "index.d.vibe.ts"), types);
  fs.copyFileSync(
    join(dirname(base), "__sdkvibe.d.ts"),
    join(dest, "__sdkvibe.d.ts"),
  );
  write(join(dest, "openapi.json"), json(m.openapi));
  write(
    join(dest, "package.json"),
    json({
      name: name.toLowerCase() + "-sdk",
      version: "0.1.0",
      type: "module",
      engines: { node: ">=24" },
      files: [
        "index.js",
        "*.d.ts",
        "index.d.vibe.ts",
        "openapi.json",
        "VIBELANG-RUNTIME-LICENSE",
      ],
      exports: {
        ".": { types: "./index.d.ts", default: "./index.js" },
        "./openapi.json": "./openapi.json",
      },
      types: "./index.d.ts",
      dependencies: { effect: "4.2.0" },
    }),
  );
  console.log(relative(".", dest));
}
function main() {
  if (!cmd || cmd === "--help" || cmd === "help") return console.log(usage);
  if (cmd === "prompt")
    return process.stdout.write(read(join(root, "SKILL.md")));
  if (
    !["check", "lower", "build", "openapi"].includes(cmd) ||
    !files.length ||
    (["lower", "openapi"].includes(cmd) && files.length !== 1)
  )
    throw Error(usage);
  const names = new Set();
  const mods = files.map((fileName) => {
    if (
      !fileName.endsWith(".sdk") ||
      !basename(fileName, ".sdk").match(/^[a-zA-Z0-9][\w.-]*$/)
    )
      throw Error("Invalid SDK filename " + fileName);
    if (cmd === "build" && names.has(basename(fileName)))
      throw Error("Duplicate output " + fileName);
    names.add(basename(fileName));
    return { fileName, ...lower({ fileName, source: read(fileName) }) };
  });
  const errors = mods.flatMap((m) =>
    m.diagnostics.map(
      (d) => m.fileName + "(" + d.line + ",1): " + d.code + " " + d.message,
    ),
  );
  if (errors.length) throw Error(errors.join("\n"));
  if (cmd === "lower") return process.stdout.write(mods[0].code);
  if (cmd === "openapi") return process.stdout.write(json(mods[0].openapi));
  compile(mods);
}
try {
  main();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}

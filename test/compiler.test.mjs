import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { lower } from "../src/compiler.mjs";
const read = (fileName) => fs.readFileSync(fileName, "utf8");
for (let n = 1001; n <= 1006; n++) {
  test("SK" + n, () => {
    const fileName = `test/fixtures/bad-${n}.sdk`;
    const { diagnostics } = lower({ fileName, source: read(fileName) });
    assert.equal(diagnostics[0].code, "SK" + n);
  });
}
test("vibe type error points at original .sdk line and column", () => {
  const file = "test/fixtures/bad-vibe.sdk";
  const col = read(file).split("\n")[2].indexOf("MissingType") + 1;
  const r = spawnSync(process.execPath, ["bin/sdkvibe.mjs", "check", file], {
    encoding: "utf8",
  });
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(`bad-vibe.sdk(3,${col})`), r.stderr);
  assert.match(r.stderr, /TS2304.*MissingType/);
  assert.ok(!fs.existsSync(file + ".vibe"));
});
test("pure lowering, unchanged Vibe expressions and accurate segments", () => {
  const untouched =
    'const retry = (auth: string) => auth\n/*\nsdk Comment {\n}\n*/\nconst text = `\nresource fake {\n}\n`\neffect function sdk(){ return retry("resource") }\n';
  assert.equal(lower({ source: untouched }).code, untouched);
  for (const file of fs.readdirSync("examples")) {
    const source = untouched + read("examples/" + file);
    const a = lower({ source });
    assert.deepEqual(a, lower({ source }));
    assert.deepEqual(a.diagnostics, []);
    const lines = a.code.split("\n"),
      orig = source.split("\n");
    assert.equal(lines.length, orig.length);
    for (const { source: s, lowered: l } of a.segments) {
      assert.equal(s.line, l.line);
      assert.equal(
        orig[s.line - 1].slice(s.column - 1, s.column - 1 + s.length),
        lines[l.line - 1].slice(l.column - 1, l.column - 1 + l.length),
      );
    }
  }
});
test("OpenAPI projects parameters, body, schemas, status codes and shared operations", () => {
  const doc = (name) => JSON.parse(read("dist/" + name + "/openapi.json"));
  const pay = doc("payments");
  assert.equal(pay.openapi, "3.1.0");
  assert.equal(pay.components.schemas.Charge.properties.amount.type, "number");
  const post = pay.paths["/v1/charges"].post;
  assert.equal(post.parameters[0].name, "Idempotency-Key");
  assert.equal(post.requestBody.required, true);
  assert.equal(
    post.responses["402"].content["application/json"].schema.$ref,
    "#/components/schemas/Declined",
  );
  const gh = doc("github").paths["/repos/{owner}/{repo}/issues"].get;
  assert.equal(gh["x-pagination"].cursor, "nextCursor");
  assert.equal(
    gh.parameters.filter((x) => x.in === "path" && x.required).length,
    2,
  );
  const chat = doc("ai-gateway").paths["/v1/chat/completions"].post;
  assert.deepEqual(Object.keys(chat.responses["200"].content), [
    "application/json",
    "text/event-stream",
  ]);
});
test("typed errors stay on their declaration and user imports are untouched", () => {
  const source = [
    'import "./runtime.js"',
    "const pattern = /[{]/",
    'sdk Demo { baseUrl "https://example.test" }',
    "resource notes {",
    'endpoint GET "/" as read () -> string ! Absent @ 404',
    "}",
  ].join("\n");
  const { code, diagnostics } = lower({ source });
  assert.deepEqual(diagnostics, []);
  assert.equal(code.split("\n")[0], 'import "./runtime.js"');
  assert.deepEqual(
    code
      .split("\n")
      .map((s, i) => (s.includes("Absent") ? i + 1 : 0))
      .filter(Boolean),
    [5],
  );
});
test("ship transitive TS declarations without depending on source paths", (t) => {
  const dir = fs.mkdtempSync("contract-");
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync("dist/" + dir, { recursive: true, force: true });
  });
  fs.mkdirSync(dir + "/api");
  fs.writeFileSync(dir + "/id.ts", "export type Id = number");
  fs.writeFileSync(
    dir + "/models.ts",
    'import type {Id} from "./id.js"; export type Row={id:Id}',
  );
  const sdk = dir + "/api/" + dir + ".sdk";
  fs.writeFileSync(
    sdk,
    [
      'import type { Row } from "../models.js"',
      'sdk Rows { baseUrl "https://rows.example.com" }',
      "resource rows {",
      'endpoint GET "/" as get () -> Row',
      "}",
    ].join("\n"),
  );
  const r = spawnSync(process.execPath, ["bin/sdkvibe.mjs", "build", sdk], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const base = "dist/" + dir;
  assert.doesNotMatch(read(base + "/index.d.ts"), /\.\.\//);
  assert.equal(
    fs.readdirSync(base).filter((f) => f.endsWith(".d.ts")).length,
    4,
  );
  assert.doesNotMatch(read(base + "/openapi.json"), /schemas\/Row/);
});

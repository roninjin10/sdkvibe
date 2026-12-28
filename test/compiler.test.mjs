import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { lower } from "../src/compiler.mjs";
import { models } from "../src/schema.mjs";
const read = (fileName) => fs.readFileSync(fileName, "utf8");
for (const [n, lines] of Object.entries({
  1001: [1],
  1002: [3],
  1003: [3],
  1004: [1, 1], // maxAttempts and retryOn are both invalid.
  1005: [4],
  1006: [3],
})) {
  test("SK" + n, () => {
    const fileName = `test/fixtures/bad-${n}.sdk`;
    const { diagnostics } = lower({ fileName, source: read(fileName) });
    assert.deepEqual(
      diagnostics.map(({ code, line }) => [code, line]),
      lines.map((line) => ["SK" + n, line]),
    );
  });
}

test("success statuses cannot be declared as errors", () => {
  for (const status of [200, 204, 299]) {
    const source = [
      'sdk Demo { baseUrl "https://example.test" }',
      "resource notes {",
      `endpoint GET "/" as read () -> string ! Problem @ ${status}`,
      "}",
    ].join("\n");
    const { diagnostics, openapi } = lower({ source });
    assert.deepEqual(
      diagnostics.map(({ code, line }) => [code, line]),
      [["SK1004", 3]],
    );
    assert.equal(openapi.paths["/"].get.responses[200].description, "Success");
  }
});

test("retry and timeout limits are checked independently", () => {
  const check = (option, expected) => {
    const source = [
      "sdk Demo {",
      'baseUrl "https://example.test"',
      option,
      "}",
    ].join("\n");
    assert.deepEqual(
      lower({ source }).diagnostics.map(({ code, line }) => [code, line]),
      expected,
      option,
    );
  };
  for (const option of [
    'timeout "1 ms"',
    'timeout "2147483647 ms"',
    'retry { maxAttempts 1; baseDelay "0 ms" }',
    'retry { maxAttempts 32; retryOn [100, 599] }',
  ]) check(option, []);
  for (const option of [
    'timeout "0 ms"',
    'timeout "2147483648 ms"',
    'retry { baseDelay "2147483648 ms" }',
    "retry { maxAttempts 1.5 }",
    "retry { maxAttempts 33 }",
    "retry { retryOn [99, 503] }",
    "retry { retryOn [429, 600] }",
  ]) check(option, [["SK1004", 3]]);
});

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
  const nestedTemplate = [
    "const text = `outer ${",
    "  `",
    "resource fake {",
    "}",
    "`",
    "}`;",
  ].join("\n");
  const nestedResult = lower({ source: nestedTemplate });
  assert.equal(nestedResult.code, nestedTemplate);
  assert.deepEqual(nestedResult.diagnostics, []);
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
test("shared JSON and SSE routes require only common parameters in either order", () => {
  const json = 'endpoint POST "/rooms/:id" as send (path: { id: string }, headers: { common: string; json: string }, body: string) -> string';
  const stream = 'sse POST "/rooms/:id" as watch (path: { id: string }, headers: { common: string; stream: string }) -> number';
  for (const routes of [[json, stream], [stream, json]]) {
    const source = [
      'sdk Demo { baseUrl "https://example.test" }',
      "resource rooms {",
      ...routes,
      "}",
    ].join("\n");
    const { diagnostics, openapi } = lower({ source });
    assert.deepEqual(diagnostics, []);
    const post = openapi.paths["/rooms/{id}"].post;
    assert.deepEqual(post.requestBody, {
      required: false,
      content: { "application/json": { schema: { type: "string" } } },
    });
    assert.deepEqual(
      post.parameters.map((p) => [p.in, p.name, p.required]).sort(),
      [
        ["header", "common", true],
        ["header", "json", false],
        ["header", "stream", false],
        ["path", "id", true],
      ],
    );
    assert.deepEqual(post.responses["200"].content, {
      "application/json": { schema: { type: "string" } },
      "text/event-stream": { schema: { type: "number" } },
    });
    assert.equal(post["x-sse-operation"], "rooms_watch");
  }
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
for (const line of [
  "const patterns = [/[{]/]",
  'const eq = x === /[{]/.source',
  'const sum = x + /[{]/.source',
  'const slash = [/=\x7b/]',
  "const table = { open: /[{]/ }",
  'const closed = !/[{]/.test("")',
  'const both = true && /[{]/.test("")',
  'const either = false || /[{]/.test("")',
  "const fallback = null ?? /[{]/",
  "const pick = true ? /[{]/ : null",
  "const half = (x?: number) => { return x! / 2 }",
])
  test("declarations survive: " + line, () => {
    const { diagnostics, openapi } = lower({
      source: [
        line,
        'sdk Demo { baseUrl "https://example.test" }',
        "resource notes {",
        'endpoint GET "/" as read () -> string',
        "}",
      ].join("\n"),
    });
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(Object.keys(openapi.paths), ["/"]);
  });
test("keyof is left unconstrained while readonly arrays keep their shape", () => {
  const defs = models(
    [
      "type Issue = { title: string }",
      "type Field = keyof Issue",
      "type Tags = readonly string[]",
    ].join("\n"),
  );
  assert.deepEqual(defs.Field, {});
  assert.deepEqual(defs.Tags, { type: "array", items: { type: "string" } });
});
test("chained aliases resolve for path, query and header inputs", () => {
  const lowered = (path) =>
    lower({
      source: [
        "type Key = { id: number }",
        "type Path = Key",
        "type Filter = { state?: string }",
        "type Query = Filter",
        "type Token = string",
        'type Keyed = { "Idempotency-Key": Token }',
        "type Head = Keyed",
        "type Loop = Back",
        "type Back = Loop",
        'sdk Demo { baseUrl "https://example.test" }',
        "resource notes {",
        `endpoint POST "/notes/:id" as save (path: ${path}, query?: Query, headers: Head) idempotent: true -> string`,
        "}",
      ].join("\n"),
    });
  const { diagnostics, openapi } = lowered("Path");
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    openapi.paths["/notes/{id}"].post.parameters.map((p) => p.name),
    ["id", "state", "Idempotency-Key"],
  );
  assert.deepEqual(
    lowered("Loop").diagnostics.map((d) => d.code),
    ["SK1002"],
  );
});
function buildFixture(t, lines) {
  const dir = fs.mkdtempSync("contract-");
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync("dist/" + dir, { recursive: true, force: true });
  });
  const sdk = dir + "/" + dir + ".sdk";
  fs.writeFileSync(sdk, lines.join("\n"));
  const result = spawnSync(process.execPath, ["bin/sdkvibe.mjs", "build", sdk], {
    encoding: "utf8",
  });
  return { dir, result };
}

test("reject undeclared external types during packaging", (t) => {
  const { result } = buildFixture(t, [
    'export type Build = import("esbuild").BuildOptions',
    'sdk Demo { baseUrl "https://example.test" }',
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Undeclared declaration dependency: esbuild/);
});

test("inherited response fields and application timeout errors", async (t) => {
  const { dir, result } = buildFixture(t, [
    "export interface Issue extends Base { title: string }",
    "export interface Base { id: number }",
    "export type Timeout = { message: string }",
    'sdk Demo { baseUrl "https://example.test" retry { maxAttempts 3; baseDelay "0 ms"; retryOn [503] } }',
    "resource issues {",
    'endpoint GET "/" as get () -> Issue ! Timeout @ 400',
    "}",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const doc = JSON.parse(read("dist/" + dir + "/openapi.json"));
  const issue = doc.components.schemas.Issue;
  assert.deepEqual(issue.required.sort(), ["id", "title"]);
  assert.deepEqual(issue.properties.id, { type: "number" });
  let status = 200;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json(status === 200 ? { title: "x" } : { message: "expired" }, {
      status,
    }),
  );
  const { createClient } = await import("../dist/" + dir + "/index.js");
  const get = createClient().issues.get;
  await assert.rejects(get({}), { _tag: "Decode" });
  assert.equal(fetch.mock.callCount(), 1);
  status = 400;
  await assert.rejects(get({}), {
    _tag: "Timeout",
    status: 400,
    body: { message: "expired" },
  });
  assert.equal(fetch.mock.callCount(), 2);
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

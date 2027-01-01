import test from "node:test";
import assert from "node:assert/strict";
import { lower } from "../src/compiler.mjs";

function* product(...axes) {
  if (!axes.length) {
    yield [];
    return;
  }
  const [first, ...rest] = axes;
  for (const value of first)
    for (const tail of product(...rest)) yield [value, ...tail];
}

function check(route, expected, types = []) {
  const source = [
    'sdk Demo { baseUrl "https://example.test" }',
    "resource records {",
    route,
    "}",
    ...types,
  ].join("\n");
  const { diagnostics, openapi } = lower({ source });
  assert.deepEqual(
    diagnostics.map(({ code, line }) => [code, line]),
    expected.map((code) => [code, 3]),
    route,
  );
  return openapi.paths;
}

test("path parameters match exactly, including repeated and reordered placeholders", () => {
  const types = { id: "number", id2: "string", user_id: "boolean" };
  const names = Object.keys(types);
  const states = ["absent", "optional", "required"];
  const inputs = [
    { args: "", signature: names.map(() => "absent"), optional: false },
  ];
  for (const signature of product(states, states, states)) {
    const fields = signature.flatMap((state, i) => {
      if (state === "absent") return [];
      const name = names[i];
      return [`${name}${state === "optional" ? "?" : ""}: ${types[name]}`];
    });
    if (!fields.length) continue;
    for (const optional of [false, true]) {
      const args = `path${optional ? "?" : ""}: { ${fields.join("; ")} }`;
      inputs.push({ args, signature, optional });
    }
  }

  // Enumerate all words of length 0..3. Each name has exactly one legal
  // state, determined by membership, independent of order and multiplicity.
  let cases = 0,
    accepted = 0;
  for (let length = 0; length <= 3; length++) {
    for (const word of product(...Array(length).fill(names))) {
      const path = "/records" + word.map((name) => "/:" + name).join("");
      const url = "/records" + word.map((name) => "/{" + name + "}").join("");
      const expected = names.map((n) =>
        word.includes(n) ? "required" : "absent",
      );
      for (const { args, signature, optional } of inputs) {
        const matches =
          !optional && signature.every((s, i) => s === expected[i]);
        const route = `endpoint GET "${path}" as read (${args}) -> string`;
        const paths = check(route, matches ? [] : ["SK1002"]);
        if (matches) {
          accepted++;
          assert.deepEqual(Object.keys(paths), [url], route);
          assert.deepEqual(
            paths[url].get.parameters.toSorted((a, b) =>
              a.name.localeCompare(b.name),
            ),
            names
              .filter((n) => word.includes(n))
              .map((name) => ({
                in: "path",
                name,
                required: true,
                schema: { type: types[name] },
              })),
            route,
          );
        }
        cases++;
      }
    }
  }
  assert.equal(cases, 40 * 53);
  assert.equal(accepted, 40);
});

test("method, body and key requirements compose independently", () => {
  const types = [
    "interface Keyed extends Trace, Key {}",
    'interface Trace { "X-Trace": string }',
    'interface Key { "iDeMpOtEnCy-KeY": Token }',
    "type Token = string",
  ];
  const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
  const bodies = [
    ["", undefined],
    ["body?: number", false],
    ["body: number", true],
  ];
  const options = ["", "idempotent: false", "idempotent: true"];
  // Only the last two declarations guarantee a string key on every call.
  const headers = [
    ["", false],
    ["headers: Trace", false],
    ["headers?: Keyed", false],
    ['headers: { "Idempotency-Key"?: string; other: string }', false],
    ['headers: { "Idempotency-Key": number }', false],
    ['headers: { "Idempotency-Key": string | null }', false],
    ['headers: { "Idempotency-Key-Extra": string }', false],
    ['headers: { "Idempotency-Key": string }', true],
    ["headers: Keyed", true],
  ];
  let cases = 0;
  for (const [method, [body, required], option, [header, keyed]] of product(
    methods,
    bodies,
    options,
    headers,
  )) {
    const args = [body, header].filter(Boolean).join(", ");
    const route = `endpoint ${method} "/" as run (${args}) ${option} -> string`;
    const read = method === "GET" || method === "HEAD";
    const errors = [];
    if (read && body) errors.push("SK1003");
    if (!read && option === "idempotent: true" && !keyed) errors.push("SK1006");
    const paths = check(route, errors, types);
    if (!errors.length) {
      const operation = paths["/"][method.toLowerCase()];
      assert.deepEqual(
        operation.requestBody,
        body
          ? {
              required,
              content: { "application/json": { schema: { type: "number" } } },
            }
          : undefined,
        route,
      );
    }
    cases++;
  }
  assert.equal(cases, 6 * 3 * 3 * 9);
});

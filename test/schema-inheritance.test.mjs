import test from "node:test";
import assert from "node:assert/strict";
import { lower } from "../src/compiler.mjs";
import { models } from "../src/schema.mjs";

function* permutations(names) {
  if (!names.length) yield [];
  for (const first of names) {
    for (const rest of permutations(names.filter((name) => name !== first)))
      yield [first, ...rest];
  }
}

test("interface fields follow ancestry regardless of declaration order", () => {
  // Every subset of the six possible later-to-earlier edges is acyclic.
  // Each interface contributes one required and one optional field.
  const names = ["A", "B", "C", "D"];
  const edges = names.flatMap((child, i) =>
    names.slice(0, i).map((parent) => [child, parent]),
  );
  let cases = 0;
  for (let mask = 0; mask < 2 ** edges.length; mask++) {
    const graph = edges.filter((_, i) => mask & (1 << i));
    const declarations = {};
    const expected = {};
    for (const name of names) {
      const bases = graph.filter(([child]) => child === name).map(([, p]) => p);
      const clause = bases.length ? " extends " + bases.join(", ") : "";
      declarations[name] =
        `interface ${name}${clause} { id${name}: "${name}"; tags${name}?: string[] }`;

      // Breadth-first reachability counts a shared ancestor only once.
      const reachable = new Set([name]);
      for (const current of reachable)
        for (const [child, parent] of graph)
          if (child === current) reachable.add(parent);
      const properties = {};
      for (const ancestor of reachable) {
        properties["id" + ancestor] = { const: ancestor };
        properties["tags" + ancestor] = {
          type: "array",
          items: { type: "string" },
        };
      }
      expected[name] = {
        type: "object",
        properties,
        required: [...reachable].sort().map((a) => "id" + a),
      };
    }

    for (const order of permutations(names)) {
      const source = order.map((name) => declarations[name]).join("\n");
      const defs = models(source);
      for (const name of names) {
        const { type, properties, required } = defs[name];
        assert.deepEqual(
          {
            type,
            properties: { ...properties },
            required: required.toSorted(),
          },
          expected[name],
          source + "\nChecking " + name,
        );
      }
      cases++;
    }
  }
  assert.equal(cases, 64 * 24);
});

test("inherited references keep local recursion and annotate foreign types in OpenAPI", () => {
  const source = [
    'import type { Remote } from "./types.js"',
    "interface Folder extends Metadata, Named { children: Folder[] }",
    "type Metadata = Tracked",
    "interface Named extends Base { name: string }",
    "interface Tracked extends Base { history?: ReadonlyArray<Remote | Folder> }",
    "interface Base { id: number }",
    'sdk Files { baseUrl "https://example.test" }',
    "resource folders {",
    'paginate GET "/" as list () cursor "after" items "folders" -> Folder',
    "}",
  ].join("\n");
  const { diagnostics, openapi } = lower({ source });
  assert.deepEqual(diagnostics, []);
  const folder = { $ref: "#/components/schemas/Folder" };
  const schema = openapi.components.schemas.Folder;
  assert.deepEqual(schema.required.toSorted(), ["children", "id", "name"]);
  assert.deepEqual(
    { ...schema.properties },
    {
      id: { type: "number" },
      name: { type: "string" },
      children: { type: "array", items: folder },
      history: {
        type: "array",
        items: { anyOf: [{ "x-typescript-type": "Remote" }, folder] },
      },
    },
  );
  const operation = openapi.paths["/"].get;
  assert.deepEqual(operation["x-pagination"], {
    operationId: "folders_list",
    cursor: "after",
    items: "folders",
  });
  assert.deepEqual(
    operation.responses[200].content["application/json"].schema,
    {
      type: "object",
      properties: {
        folders: { type: "array", items: folder },
        after: { anyOf: [{ type: "string" }, { type: "null" }] },
      },
      required: ["folders"],
    },
  );
});

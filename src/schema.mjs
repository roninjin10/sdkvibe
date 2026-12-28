import { ts } from "./typescript.cjs";
const parse = (text) =>
  ts.createSourceFile("model.ts", text, ts.ScriptTarget.Latest, true);
function schema(node) {
  if (!node) return {};
  if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node))
    return fields(node.members);
  if (ts.isArrayTypeNode(node))
    return { type: "array", items: schema(node.elementType) };
  if (
    ts.isTypeOperatorNode(node) &&
    node.operator !== ts.SyntaxKind.ReadonlyKeyword
  )
    return {};
  if (ts.isTypeOperatorNode(node) || ts.isParenthesizedTypeNode(node))
    return schema(node.type);
  if (ts.isUnionTypeNode(node)) return { anyOf: node.types.map(schema) };
  if (ts.isLiteralTypeNode(node)) {
    const literal = node.literal;
    if (ts.isStringLiteral(literal)) return { const: literal.text };
    try {
      return { const: JSON.parse(literal.getText()) };
    } catch {
      return {};
    }
  }
  if (ts.isTypeReferenceNode(node)) {
    const name = node.typeName.getText();
    if (["Array", "ReadonlyArray"].includes(name))
      return { type: "array", items: schema(node.typeArguments?.[0]) };
    return { $ref: `#/components/schemas/${name}` };
  }
  const type = node.getText();
  return ["string", "number", "boolean", "object"].includes(type)
    ? { type }
    : {};
}
function fields(members) {
  const properties = Object.create(null),
    required = [];
  for (const m of members) {
    if (!ts.isPropertySignature(m)) continue;
    const key = m.name.text;
    properties[key] = schema(m.type);
    if (!m.questionToken) required.push(key);
  }
  return { type: "object", properties, required };
}
function models(source) {
  const defs = Object.create(null);
  const bases = new Map();
  for (const node of parse(
    source.replace(
      /^(\s*(?:export\s+)?)schema\s+(?:error\s+)?(\w+)\s*\{/gm,
      "$1interface $2 {",
    ),
  ).statements) {
    if (ts.isTypeAliasDeclaration(node))
      defs[node.name.text] = schema(node.type);
    if (ts.isInterfaceDeclaration(node)) {
      const model = schema(node);
      defs[node.name.text] = model;
      if (node.heritageClauses)
        bases.set(model, node.heritageClauses[0].types);
    }
  }
  // Resolve after collecting declarations so bases can follow their children.
  function expand(model) {
    const parents = bases.get(model);
    if (!parents) return model;
    bases.delete(model);
    const parts = parents
      .map((p) => resolve(defs[p.expression.getText()], defs))
      .filter((s) => s?.properties)
      .map(expand);
    parts.push(model);
    model.properties = Object.assign(
      Object.create(null),
      ...parts.map((s) => s.properties),
    );
    model.required = [...new Set(parts.flatMap((s) => s.required))];
    return model;
  }
  for (const model of bases.keys()) expand(model);
  return defs;
}
function shape(text) {
  return schema(parse("type T = " + text).statements[0].type);
}
function resolve(s, defs) {
  const seen = new Set();
  while (s?.$ref && !seen.has(s)) {
    seen.add(s);
    s = defs[s.$ref.split("/").at(-1)];
  }
  return s;
}
function document(name, c, entries) {
  const paths = Object.create(null);
  for (const e of entries) {
    const { method, path, errors, output, sse, items } = e.route;
    const url = path.replace(/:(\w+)/g, "{$1}");
    const group = (paths[url] ??= {});
    const key = method.toLowerCase();
    const id = e.group + "_" + e.name;
    const shared = !!group[key];
    const op = (group[key] ??= {
      operationId: id,
      parameters: [],
      responses: { 200: { description: "Success", content: {} } },
    });
    if (items)
      op["x-pagination"] = { operationId: id, cursor: e.route.cursor, items };
    if (sse) op["x-sse-operation"] = id;
    if (shared) {
      if (op.requestBody && !e.input.required.includes("body"))
        op.requestBody.required = false;
      for (const param of op.parameters) {
        const part = param.in === "header" ? "headers" : param.in;
        if (
          !e.input.required.includes(part) ||
          !resolve(e.input.properties[part], c.schemas)?.required?.includes(
            param.name,
          )
        )
          param.required = false;
      }
    }
    op.responses["200"].content[
      sse ? "text/event-stream" : "application/json"
    ] = { schema: output };
    for (const [status, tag] of Object.entries(errors))
      op.responses[status] = {
        description: tag,
        content: { "application/json": { schema: shape(tag) } },
      };
    for (const [part, s] of Object.entries(e.input.properties)) {
      if (part === "body")
        op.requestBody = {
          required:
            e.input.required.includes(part) &&
            (!shared || op.requestBody?.required === true),
          content: { "application/json": { schema: s } },
        };
      else {
        if (!["headers", "path", "query"].includes(part)) continue;
        const def = resolve(s, c.schemas);
        for (const [name, schema] of Object.entries(def?.properties ?? {})) {
          const where = part === "headers" ? "header" : part;
          if (!op.parameters.some((x) => x.in === where && x.name === name))
            op.parameters.push({
              name,
              in: where,
              required:
                (!shared || where === "path") &&
                def.required.includes(name) &&
                e.input.required.includes(part),
              schema,
            });
        }
      }
    }
  }
  // Local declarations get structural schemas. Preserve foreign type names
  // as annotations rather than emitting dangling JSON pointers.
  const components = { schemas: c.schemas };
  function link(x) {
    if (!x || typeof x !== "object") return;
    if (typeof x.$ref === "string") {
      const target = x.$ref.split("/").at(-1);
      if (!Object.hasOwn(c.schemas, target)) {
        x["x-typescript-type"] = target;
        delete x.$ref;
      }
    }
    for (const child of Object.values(x)) link(child);
  }
  link({ paths, components });
  if (c.auth)
    components.securitySchemes = {
      auth:
        c.auth[0] === "bearer"
          ? { type: "http", scheme: "bearer" }
          : { type: "apiKey", in: "header", name: c.auth[1] },
    };
  return {
    openapi: "3.1.0",
    info: { title: name, version: "1.0.0" },
    servers: [{ url: c.baseUrl }],
    paths,
    components,
    ...(c.auth ? { security: [{ auth: [] }] } : {}),
  };
}
export { models, shape, resolve, document };

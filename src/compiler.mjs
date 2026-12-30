import { ts } from "./typescript.cjs";
import { models, shape, resolve, document } from "./schema.mjs";
const q = JSON.stringify;
function duration(s) {
  const m =
    /^(\d+(?:\.\d+)?)\s*(ms|millis(?:econds?)?|seconds?|s|minutes?|m)$/.exec(s);
  return m
    ? +m[1] * (/^s/.test(m[2]) ? 1000 : /^(m|minutes?)$/.test(m[2]) ? 60000 : 1)
    : NaN;
}
// A slash after } can start a statement or divide an object. After >
// it can follow a comparison or a type assertion. Ask the TypeScript
// parser once per source, and only if we encounter an ambiguous slash.
function regexOffsets(source) {
  const file = ts.createSourceFile("input.ts", source, ts.ScriptTarget.Latest);
  const offsets = new Set();
  const pending = [file];
  while (pending.length) {
    const node = pending.pop();
    if (ts.isRegularExpressionLiteral(node)) offsets.add(node.getStart(file));
    else ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return offsets;
}

// Use scanner trivia boundaries so declarations in comments and strings stay inert.
function starts(source) {
  let regexes;
  const scan = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source,
  );
  const K = ts.SyntaxKind,
    positions = new Set(),
    templates = [],
    parens = [],
    // Punctuation expects an operand unless it can end a value. `}` stays a
    // value end: telling a block from an object needs a parse.
    closers = new Set([K.CloseBraceToken, K.CloseBracketToken]),
    // An expression can follow these other tokens, so a slash starts a regex.
    operand = new Set([
      K.TemplateHead,
      K.TemplateMiddle,
      K.ReturnKeyword,
      K.ThrowKeyword,
      K.ElseKeyword,
      K.DoKeyword,
      K.CaseKeyword,
      K.DefaultKeyword,
      K.TypeOfKeyword,
      K.VoidKeyword,
      K.DeleteKeyword,
      K.InKeyword,
      K.InstanceOfKeyword,
      K.NewKeyword,
      K.AwaitKeyword,
      K.YieldKeyword,
    ]),
    // The closing parenthesis of a control header introduces a statement.
    headers = new Set([
      K.IfKeyword,
      K.WhileKeyword,
      K.ForKeyword,
      K.WithKeyword,
    ]);
  let depth = 0,
    regex = true,
    previous;
  for (let t; (t = scan.scan()) !== K.EndOfFileToken;) {
    if (t === K.SlashToken || t === K.SlashEqualsToken) {
      const ambiguous = previous === K.CloseBraceToken || previous === K.GreaterThanToken;
      const startsRegex = ambiguous
        ? (regexes ??= regexOffsets(source)).has(scan.getTokenPos())
        : regex;
      if (startsRegex) t = scan.reScanSlashToken();
    }
    if (t === K.CloseBraceToken && templates.at(-1) === depth) {
      t = scan.reScanTemplateToken(false);
      if (t === K.TemplateTail) templates.pop();
    }
    // Keywords after `.` or `?.` are property names.
    const kind =
      (previous === K.DotToken || previous === K.QuestionDotToken) &&
      t >= K.FirstKeyword &&
      t <= K.LastKeyword
        ? K.Identifier
        : t;
    if (kind === K.OpenParenToken)
      parens.push(headers.has(previous) ? previous : K.Unknown);
    if (kind === K.CloseParenToken) regex = !!parens.pop();
    // In "for (const of of /re/...)", only the second of is a separator.
    else if (kind === K.OfKeyword)
      regex =
        parens.at(-1) === K.ForKeyword &&
        !regex &&
        ![K.ConstKeyword, K.LetKeyword, K.VarKeyword].includes(previous);
    // Prefix and postfix forms keep the state; a `!` on a new line is prefix.
    else if (kind === K.ExclamationToken)
      regex = regex || scan.hasPrecedingLineBreak();
    else if (kind !== K.PlusPlusToken && kind !== K.MinusMinusToken)
      regex =
        operand.has(kind) ||
        (kind >= K.FirstPunctuation &&
          kind <= K.LastPunctuation &&
          !closers.has(kind));
    // Keep `for` as the header keyword in `for await (`.
    if (previous !== K.ForKeyword || kind !== K.AwaitKeyword) previous = kind;
    if (t === K.TemplateHead) templates.push(depth);
    if (
      !depth &&
      !templates.length &&
      ["sdk", "resource"].includes(scan.getTokenText())
    )
      positions.add(scan.getTokenPos());
    if (t === K.OpenBraceToken) depth++;
    if (t === K.CloseBraceToken) depth--;
  }
  return positions;
}
function lower({ source, fileName }) {
  const lines = source.split("\n"),
    out = [...lines],
    positions = starts(source);
  const diagnostics = [],
    segments = [],
    entries = [],
    groups = new Map();
  const c = {
    baseUrl: "",
    timeout: 10000,
    maxAttempts: 1,
    baseDelay: 200,
    retryOn: [429, 500, 502, 503, 504],
    respectRetryAfter: true,
  };
  let sdk = -1,
    name,
    group,
    offset = 0;
  const fail = (i, code, message) =>
    diagnostics.push({ line: i + 1, code: "SK" + code, message });
  const mark = (i, start, end, length) =>
    segments.push({
      source: { line: i + 1, column: start + 1, length },
      lowered: { line: i + 1, column: end + 1, length },
    });
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i],
      line = raw.trim(),
      active = positions.has(offset + raw.search(/\S/));
    offset += raw.length + 1;
    if (group) {
      out[i] = "";
      if (/^};?(\s*\/\/.*)?$/.test(line)) {
        group = null;
        continue;
      }
      if (!line || line.startsWith("//")) continue;
      const m =
        /^(endpoint|paginate|sse)\s+(GET|POST|PUT|PATCH|DELETE|HEAD)\s+"(\/[^"\s]*)"\s+as\s+([a-zA-Z_]\w*)\s*\((.*)\)\s*(.*?)\s*->\s*([^!]+?)(?:\s*!\s*(.+?))?;?$/.exec(
          line,
        );
      if (!m) {
        fail(i, 1000, "Expected endpoint, paginate or sse declaration");
        continue;
      }
      const [, kind, method, path, id, args, mods, result, errors] = m;
      const ids = groups.get(group);
      if (ids.has(id) || id === "__proto__")
        fail(i, 1005, "Duplicate or reserved endpoint " + id);
      ids.add(id);
      const route = {
        method,
        path,
        idempotent: false,
        errors: {},
        output: shape(result),
      };
      let options = mods;
      if (kind === "paginate") {
        const p = /^cursor\s+"(\w+)"\s+items\s+"(\w+)"\s*/.exec(mods);
        if (
          !p ||
          p[1] === p[2] ||
          !p
            .slice(1)
            .every((k) => /^[A-Za-z_]\w*$/.test(k) && k !== "__proto__")
        ) {
          fail(i, 1000, "Expected cursor and items");
          continue;
        }
        route.cursor = p[1];
        route.items = p[2];
        options = mods.slice(p[0].length);
        route.output = {
          type: "object",
          properties: {
            [route.items]: { type: "array", items: route.output },
            [route.cursor]: { anyOf: [{ type: "string" }, { type: "null" }] },
          },
          required: [route.items],
        };
      }
      if (kind === "sse") route.sse = true;
      if (options) {
        if (!/^idempotent\s*:\s*(true|false)$/.test(options))
          fail(i, 1000, "Invalid endpoint options");
        route.idempotent = options.endsWith("true");
      }
      for (const item of errors?.split("|") ?? []) {
        const p = /^\s*(\w+)\s*@\s*([1345]\d{2})\s*$/.exec(item);
        if (!p || route.errors[p[2]])
          fail(i, 1004, "Expected a unique HTTP error status");
        else route.errors[p[2]] = p[1];
      }
      entries.push({
        i,
        group,
        name: id,
        args,
        result,
        kind,
        route,
        input: shape("{" + args + "}"),
      });
      continue;
    }
    if (!active) continue;
    const resource = /^resource\s+(\w+)\s*\{\s*(?:\/\/.*)?$/.exec(line);
    if (resource) {
      group = resource[1];
      if (groups.has(group) || group === "__proto__")
        fail(i, 1005, "Duplicate or reserved resource " + group);
      groups.set(group, new Set());
      out[i] = "";
      continue;
    }
    const header = /^sdk\s+(\w+)\s*\{/.exec(line);
    if (!header) continue;
    if (sdk >= 0) fail(i, 1005, "One sdk per module");
    sdk = i;
    name = header[1];
    let rest = line.slice(header[0].length),
      retry = false,
      closed = false;
    while (true) {
      out[i] = "";
      rest = rest.replace(/^[;\s]+/, "");
      if (!rest || rest.startsWith("//")) {
        if (i + 1 === lines.length) break;
        rest = lines[++i];
        offset += rest.length + 1;
        continue;
      }
      if (rest.startsWith("}")) {
        rest = rest.slice(1);
        if (retry) {
          retry = false;
          continue;
        }
        if (!/^\s*;?\s*(?:\/\/.*)?$/.test(rest))
          fail(i, 1000, "Unexpected text after sdk");
        closed = true;
        break;
      }
      const opt = retry
        ? /^(maxAttempts|retryOn|baseDelay|respectRetryAfter)\s+(\[[^\]]*\]|"[^"]*"|-?\d+(?:\.\d+)?|true|false)/.exec(
            rest,
          )
        : /^(retry\s*\{|(?:auth\s+(?:header|bearer)|timeout|baseUrl)\s+"[^"]*")/.exec(
            rest,
          );
      if (!opt) {
        fail(i, retry ? 1004 : 1000, "Invalid SDK option");
        break;
      }
      rest = rest.slice(opt[0].length);
      if (retry) {
        const key = opt[1];
        let v;
        try {
          v = JSON.parse(opt[2]);
        } catch {}
        if (key === "baseDelay") v = duration(v);
        if (
          !(key === "maxAttempts"
            ? Number.isInteger(v) && v >= 1 && v <= 32
            : key === "baseDelay"
              ? v >= 0 && v <= 2147483647
              : key === "respectRetryAfter"
                ? typeof v === "boolean"
                : Array.isArray(v) &&
                  v.every((x) => Number.isInteger(x) && x >= 100 && x <= 599))
        )
          fail(i, 1004, "Invalid " + key);
        else c[key] = v;
      } else if (opt[0].startsWith("retry")) retry = true;
      else {
        const v = opt[0].split('"')[1];
        if (opt[0].startsWith("baseUrl")) {
          c.baseUrl = v;
          try {
            const u = new URL(v);
            if (
              !/^https?:\/\//i.test(v) ||
              u.username ||
              u.password ||
              u.search ||
              u.hash
            )
              throw Error();
          } catch {
            fail(i, 1001, "Expected an HTTP(S) base URL");
          }
        } else if (opt[0].startsWith("auth"))
          c.auth = [opt[0].split(/\s+/)[1], v];
        else {
          c.timeout = duration(v);
          if (!(c.timeout > 0 && c.timeout <= 2147483647))
            fail(i, 1004, "Invalid timeout");
        }
      }
    }
    if (!closed) fail(sdk, 1000, "Unclosed sdk");
    if (!c.baseUrl) fail(sdk, 1001, "Missing baseUrl");
  }
  if (group) fail(lines.length - 1, 1000, "Unclosed resource");
  if (sdk < 0 && groups.size) fail(0, 1001, "Missing sdk with baseUrl");
  c.schemas = models(out.join("\n"));
  const unions = [];
  for (const e of entries) {
    const { i, args, route: r, input, result, kind } = e;
    if (!input.properties) {
      fail(i, 1000, "Malformed inputs");
      continue;
    }
    for (const k of Object.keys(input.properties))
      if (!["path", "query", "headers", "body"].includes(k))
        fail(i, 1000, "Unknown input " + k);
    const fields = input.properties,
      params = resolve(fields.path, c.schemas);
    const expected = [
      ...new Set([...r.path.matchAll(/:(\w+)/g)].map((m) => m[1])),
    ].sort();
    if (
      q(expected) !== q(Object.keys(params?.properties ?? {}).sort()) ||
      (expected.length &&
        (!input.required.includes("path") ||
          expected.some((k) => !params.required.includes(k))))
    )
      fail(i, 1002, "Required path fields must match " + r.path);
    const read = ["GET", "HEAD"].includes(r.method);
    if (read && fields.body) fail(i, 1003, r.method + " cannot declare a body");
    const headers = resolve(fields.headers, c.schemas);
    if (read && r.idempotent) r.idempotent = false;
    if (
      !read &&
      r.idempotent &&
      !(
        input.required.includes("headers") &&
        headers?.required?.some(
          (k) =>
            k.toLowerCase() === "idempotency-key" &&
            resolve(headers.properties[k], c.schemas)?.type === "string",
        )
      )
    )
      fail(i, 1006, "Require headers: { 'Idempotency-Key': string }");
    const errors = Object.entries(r.errors).map(
      ([status, tag]) => `__S.SdkError<${q(tag)},${status},${tag}>`,
    );
    if (errors.length) unions.push("__Errors" + i);
    const fn = (e.fn = "__endpoint" + i);
    const head = `function ${fn}(o:__S.Options,i:{${args}} & {signal?:AbortSignal})`;
    const call = `__config,${q(r)},o,i`;
    const err = errors.length ? "__Errors" + i : "never";
    out[i] =
      kind === "paginate"
        ? `effect ${head.replace("function ", "function* ")} { let cursor:string|undefined; const seen=try __S.pageCursors(i); while(true){ const page=try __S.call<{${r.items}:Array<${result}>,${r.cursor}?:string|null},${err}>(${call},cursor); for(const item of page.${r.items}) yield item; const next=page.${r.cursor}; if(!next) return; if(seen.has(next)) throw __S.repeated; seen.add(next); cursor=next; } }`
        : `${head}{ return __S.${r.sse ? "events" : "call"}<${result},${err}>(${call}) }`;
    if (errors.length) {
      out[i] += " type " + err + "=" + errors.join("|") + ";";
      for (const [status, tag] of Object.entries(r.errors)) {
        const at = lines[i].indexOf(tag, lines[i].lastIndexOf("!"));
        mark(
          i,
          at,
          out[i].lastIndexOf("," + status + "," + tag + ">") +
            status.length +
            2,
          tag.length,
        );
      }
    }
    if (args)
      mark(
        i,
        lines[i].indexOf("(") + 1,
        out[i].indexOf("i:{") + 3,
        args.length,
      );
    mark(
      i,
      lines[i].indexOf(result, lines[i].indexOf("->") + 2),
      out[i].indexOf(
        result,
        out[i].indexOf("__S.call<") >= 0
          ? out[i].indexOf("__S.call<")
          : out[i].indexOf("__S.events<"),
      ),
      result.length,
    );
  }
  function factory(plain) {
    const sets = Array.from(
      groups.keys(),
      (g) =>
        q(g) +
        ":{" +
        entries
          .filter((e) => e.group === g)
          .map(
            (e) =>
              q(e.name) +
              ":" +
              (plain
                ? `__S.${e.kind === "endpoint" ? "promise" : "iterable"}(${e.fn},o)`
                : `${e.fn}.bind(null,o)`),
          )
          .join(",") +
        "}",
    );
    return `export function create${plain ? "" : "Effect"}Client(o:__S.Options={}){return {${sets.join(",")}}}`;
  }
  if (sdk >= 0)
    out[sdk] =
      `import * as __S from "./__sdkvibe.js"; export { SdkError } from "./__sdkvibe.js"; export type ClientError=__S.Failure${[...new Set(unions)].map((x) => "|" + x).join("")}; export function isClientError(error:unknown):error is ClientError{return error instanceof __S.SdkError} const __config:__S.Config=${q(c)}; ${factory(false)} ${factory(true)}`;
  lines.forEach((line, i) => {
    if (line && line === out[i]) mark(i, 0, 0, line.length);
  });
  return {
    code: out.join("\n"),
    diagnostics,
    segments,
    openapi: document(name, c, entries),
  };
}
export { lower };

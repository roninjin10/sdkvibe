import { Clock, Effect, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";

export type Options = {
  baseUrl?: string;
  apiKey?: string;
  signal?: AbortSignal;
};
export type Input = {
  path?: object;
  query?: object;
  headers?: object;
  body?: unknown;
  signal?: AbortSignal;
};
type Schema = {
  type?: string;
  const?: unknown;
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  $ref?: string;
};
export type Config = {
  baseUrl: string;
  auth?: ["header" | "bearer", string];
  timeout: number;
  maxAttempts: number;
  baseDelay: number;
  respectRetryAfter: boolean;
  retryOn: number[];
  schemas: Record<string, Schema>;
};
export type Route = {
  method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  idempotent: boolean;
  errors: Record<number, string>;
  output: Schema;
  cursor?: string;
  items?: string;
  sse?: boolean;
};
export class SdkError<
  Tag extends string = string,
  Status extends number = number,
  Body = unknown,
> extends Error {
  constructor(
    readonly _tag: Tag,
    readonly status: Status,
    readonly body: Body,
    readonly retryAfter?: string,
  ) {
    super(status ? `${_tag} (HTTP ${status})` : _tag);
    this.name = "SdkError";
  }
}
export type Failure = SdkError<
  | "Transport"
  | "Timeout"
  | "Cancelled"
  | "Decode"
  | "InvalidRequest"
  | "HttpError"
>;
type Client = HttpClient.HttpClient;

// Validate the same structural subset that the compiler describes in OpenAPI.
function valid(
  s: Schema,
  x: unknown,
  defs: Config["schemas"],
  depth = 0,
): boolean {
  if (depth > 100) return false;
  const check = (child: Schema, v: unknown) => valid(child, v, defs, depth + 1);
  if (s.$ref) {
    const target = defs[s.$ref.split("/").at(-1)!];
    return !target || check(target, x);
  }
  if (s.anyOf) return s.anyOf.some((a) => check(a, x));
  if ("const" in s) return x === s.const;
  if (s.type === "array")
    return Array.isArray(x) && x.every((v) => check(s.items!, v));
  if (s.type === "object")
    return (
      !!x &&
      typeof x === "object" &&
      !Array.isArray(x) &&
      (s.required ?? []).every((k) => Object.hasOwn(x, k)) &&
      Object.entries(s.properties ?? {}).every(
        ([k, t]) => !Object.hasOwn(x, k) || check(t, Reflect.get(x, k)),
      )
    );
  if (s.type === "null") return x === null;
  return !s.type || typeof x === s.type;
}
function request(c: Config, r: Route, o: Options, i: Input, cursor?: string) {
  const path = r.path.replace(/:(\w+)/g, (_, key) => {
    const v = Reflect.get(i.path ?? {}, key);
    if (v == null || !String(v) || v === "." || v === "..")
      throw Error("Invalid path parameter " + key);
    return encodeURIComponent(String(v));
  });
  const url = new URL((o.baseUrl ?? c.baseUrl).replace(/\/$/, "") + path);
  for (const [key, value] of Object.entries(i.query ?? {}))
    if (value != null) url.searchParams.set(key, String(value));
  if (cursor != null) url.searchParams.set("cursor", cursor);
  const given: object = i.headers ?? {};
  const headers = new Headers(
    Symbol.iterator in given
      ? (given as HeadersInit)
      : Object.entries(given).filter(([, value]) => value != null),
  );
  if (r.idempotent && !headers.get("idempotency-key"))
    throw Error("Missing Idempotency-Key");
  if (c.auth) {
    const [kind, name] = c.auth;
    const key =
      o.apiKey ??
      (kind === "bearer"
        ? (globalThis as { process?: { env: Record<string, string> } }).process
            ?.env[name]
        : undefined);
    if (key)
      headers.set(
        kind === "bearer" ? "Authorization" : name,
        kind === "bearer" ? "Bearer " + key : key,
      );
  }
  headers.set("accept", r.sse ? "text/event-stream" : "application/json");
  const req = HttpClientRequest.make(r.method)(url, {
    headers: Object.fromEntries(headers),
  });
  return i.body === undefined
    ? req
    : HttpClientRequest.bodyJsonUnsafe(req, i.body);
}
function cancelled(signal: AbortSignal) {
  return Effect.callback<never, SdkError<"Cancelled">>((resume) => {
    const abort = () =>
      resume(Effect.fail(new SdkError("Cancelled", 0, signal.reason)));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
}
function signalFor(o: Options, i: Input) {
  return o.signal && i.signal
    ? AbortSignal.any([o.signal, i.signal])
    : (i.signal ?? o.signal);
}
const timeout = () => new SdkError("Timeout", 0, undefined);
const transport = (cause: unknown) => new SdkError("Transport", 0, cause);
const decode = (cause: unknown) => new SdkError("Decode", 0, cause);
function exchange<A>(
  c: Config,
  r: Route,
  o: Options,
  i: Input,
  read: (res: HttpClientResponse) => Effect.Effect<A, SdkError>,
  cursor?: string,
) {
  const signal = signalFor(o, i);
  const run = Effect.gen(function* () {
    if (signal?.aborted)
      return yield* Effect.fail(new SdkError("Cancelled", 0, signal.reason));
    const req = yield* Effect.try({
      try: () => request(c, r, o, i, cursor),
      catch: (e) => new SdkError("InvalidRequest", 0, e),
    });
    const attempt = Effect.gen(function* () {
      const res = yield* HttpClient.execute(req).pipe(
        Effect.mapError(transport),
      );
      if (res.status >= 200 && res.status < 300) return yield* read(res);
      const text = yield* res.text.pipe(Effect.mapError(transport));
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {}
      const tag = r.errors[res.status];
      if (tag && c.schemas[tag] && !valid(c.schemas[tag], body, c.schemas))
        return yield* Effect.fail(
          new SdkError("Decode", res.status, body, res.headers["retry-after"]),
        );
      return yield* Effect.fail(
        new SdkError(
          tag ?? "HttpError",
          res.status,
          body,
          res.headers["retry-after"],
        ),
      );
    }).pipe(
      Effect.timeoutOrElse({
        duration: c.timeout,
        orElse: () => Effect.fail(timeout()),
      }),
    );
    for (let n = 1; ; n++) {
      const result = yield* Effect.result(attempt);
      if (result._tag === "Success") return result.success;
      const e = result.failure;
      const safe = r.idempotent || r.method === "GET" || r.method === "HEAD";
      const retryable =
        e.status === 0
          ? e._tag === "Transport" || e._tag === "Timeout"
          : c.retryOn.includes(e.status);
      if (!safe || n >= c.maxAttempts || !retryable)
        return yield* Effect.fail(e);
      let delay = c.baseDelay * 2 ** (n - 1);
      if (c.respectRetryAfter && e.retryAfter) {
        const now = yield* Clock.currentTimeMillis;
        const ms = /^\d+$/.test(e.retryAfter)
          ? Number(e.retryAfter) * 1000
          : Date.parse(e.retryAfter) - now;
        if (Number.isFinite(ms) && ms >= 0) delay = Math.max(delay, ms);
      }
      if (delay > 2147483647) return yield* Effect.fail(e);
      yield* Effect.sleep(delay);
    }
  });
  return signal ? Effect.raceFirst(run, cancelled(signal)) : run;
}
export function call<A, E>(
  c: Config,
  r: Route,
  o: Options,
  i: Input,
  cursor?: string,
): Effect.Effect<A, E | Failure, Client> {
  return exchange(
    c,
    r,
    o,
    i,
    (res) =>
      Effect.flatMap(Effect.mapError(res.text, transport), (text) =>
        Effect.try({
          try: () => {
            const value = text ? JSON.parse(text) : undefined;
            if (!valid(r.output, value, c.schemas))
              throw Error("Unexpected response shape");
            return value as A;
          },
          catch: decode,
        }),
      ),
    cursor,
  ) as Effect.Effect<A, E | Failure, Client>;
}
export function events<A, E>(
  c: Config,
  r: Route,
  o: Options,
  i: Input,
): Stream.Stream<A, E | Failure, Client> {
  const signal = signalFor(o, i);
  const events = Stream.unwrap(
    exchange(c, r, o, i, (res) => Effect.succeed(res.stream)).pipe(
      Effect.map((bytes) => {
        let lines: string[] = [];
        return bytes.pipe(
          Stream.mapError(transport),
          Stream.decodeText(),
          Stream.splitLines,
          Stream.map((line) => {
            if (line === "") {
              const data = lines.join("\n");
              lines = [];
              return data;
            }
            if (line === "data" || line.startsWith("data:"))
              lines.push(line.slice(5).replace(/^ /, ""));
            return "";
          }),
          Stream.filter((data) => data.length > 0),
          Stream.takeWhile((data) => data !== "[DONE]"),
          Stream.mapEffect((data) =>
            Effect.try({
              try: () => {
                const x = JSON.parse(data);
                if (!valid(r.output, x, c.schemas))
                  throw Error("Unexpected event shape");
                return x as A;
              },
              catch: decode,
            }),
          ),
          Stream.timeoutOrElse({
            duration: c.timeout,
            orElse: () => Stream.fail(timeout()),
          }),
        );
      }),
    ),
  );
  return (
    signal ? Stream.interruptWhen(events, cancelled(signal)) : events
  ) as Stream.Stream<A, E | Failure, Client>;
}
export function promise<I, A, E>(
  fn: (o: Options, i: I) => Effect.Effect<A, E, Client>,
  o: Options,
) {
  return (input: I): Promise<A> =>
    Effect.runPromise(Effect.provide(fn(o, input), FetchHttpClient.layer));
}
export function iterable<I, A, E>(
  fn: (o: Options, i: I) => Stream.Stream<A, E, Client>,
  o: Options,
) {
  return (input: I): AsyncIterable<A> =>
    Stream.toAsyncIterable(Stream.provide(fn(o, input), FetchHttpClient.layer));
}
export const pageCursors = (input: Input) =>
  Effect.sync(() => {
    const { query } = input;
    const seen = new Set<string>();
    if (query && Object.keys(query).includes("cursor")) {
      const cursor = Reflect.get(query, "cursor");
      if (cursor != null) seen.add(String(cursor));
    }
    return seen;
  });
export const repeated = new SdkError("Decode", 0, "Repeated cursor");

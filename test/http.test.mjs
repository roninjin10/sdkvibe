import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createClient as github } from "../dist/github/index.js";
import {
  createClient as gateway,
  createEffectClient,
} from "../dist/ai-gateway/index.js";
import { createClient as payments } from "../dist/payments/index.js";
import { Effect, Fiber, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
async function server(t, handler) {
  const srv = createServer(handler);
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  return { baseUrl: `http://127.0.0.1:${srv.address().port}`, apiKey: "test" };
}
test(
  "429, 503, two cursor pages, escaping and bearer auth",
  { timeout: 8000 },
  async (t) => {
    const calls = [];
    const opts = await server(t, (req, res) => {
      const url = new URL(req.url, "http://localhost");
      calls.push({ time: Date.now(), url, auth: req.headers.authorization });
      const n = calls.length;
      if (n <= 2) {
        res.writeHead(n === 1 ? 429 : 503, {
          "retry-after": n === 1 ? "1" : "0",
        });
        res.end('{"message":"busy"}');
      } else
        res.end(
          JSON.stringify({
            items: [{ number: n, title: "issue", state: "open" }],
            nextCursor: n === 3 ? "page +2" : null,
          }),
        );
    });
    const stream = github(opts).issues.listAll({
      path: { owner: "a/b", repo: "x" },
      query: { state: "open" },
    });
    assert.equal(calls.length, 0);
    const issues = await Array.fromAsync(stream);
    assert.deepEqual(
      issues.map((i) => i.number),
      [3, 4],
    );
    assert.ok(calls[1].time - calls[0].time >= 950);
    assert.equal(calls[3].url.searchParams.get("cursor"), "page +2");
    for (const { url, auth } of calls) {
      assert.equal(auth, "Bearer test");
      assert.equal(url.pathname, "/repos/a%2Fb/x/issues");
      assert.equal(url.searchParams.get("state"), "open");
    }
  },
);
test("resumed pagination rejects a repeated initial cursor", async (t) => {
  const cursors = [];
  const issue = { number: 1, title: "issue", state: "open" };
  const opts = await server(t, (req, res) => {
    const url = new URL(req.url, "http://localhost");
    cursors.push(url.searchParams.get("cursor"));
    res.end(JSON.stringify({ items: [issue], nextCursor: "A" }));
  });
  const it = github(opts).issues.listAll({
    path: { owner: "a", repo: "x" },
    query: { cursor: "A" },
  })[Symbol.asyncIterator]();
  assert.deepEqual(await it.next(), { value: issue, done: false });
  await assert.rejects(it.next(), { _tag: "Decode" });
  assert.deepEqual(cursors, ["A"]);
});

test("keyed POST preserves key and body across retries, malformed payload fails closed", async (t) => {
  const requests = [];
  const opts = await server(t, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push([req.headers["idempotency-key"], body]);
    if (requests.length === 1) res.statusCode = 503;
    res.end("{}");
  });
  const body = { amount: 123, currency: "usd" };
  await assert.rejects(
    payments(opts).charges.create({
      body,
      headers: { "Idempotency-Key": "k1" },
    }),
    { _tag: "Decode" },
  );
  assert.deepEqual(requests, [
    ["k1", JSON.stringify(body)],
    ["k1", JSON.stringify(body)],
  ]);
});
test("undefined and null headers are omitted, including the required key", async (t) => {
  const requests = [];
  const opts = await server(t, (req, res) => {
    requests.push(req.headers);
    res.end("{}");
  });
  const create = (headers) =>
    payments(opts).charges.create({
      body: { amount: 1, currency: "usd" },
      headers,
    });
  await assert.rejects(
    create({ "Idempotency-Key": "k1", "X-Trace": undefined, "X-Span": null }),
    { _tag: "Decode" },
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0]["idempotency-key"], "k1");
  assert.ok(!("x-trace" in requests[0]));
  assert.ok(!("x-span" in requests[0]));
  await assert.rejects(create({ "Idempotency-Key": undefined }), {
    _tag: "InvalidRequest",
  });
  assert.equal(requests.length, 1);
});
const body = { model: "m", messages: [] };
for (const mode of ["abort", "return", "fiber"]) {
  test(
    "SSE split frames and socket close on " + mode,
    { timeout: 5000 },
    async (t) => {
      const closed = Promise.withResolvers(),
        received = Promise.withResolvers();
      let key;
      const opts = await server(t, (req, res) => {
        key = req.headers["x-api-key"];
        res.on("close", closed.resolve);
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          ': ping\\r\\n\\r\\ndata: {"del'
            .replaceAll("\\r", "\r")
            .replaceAll("\\n", "\n"),
        );
        setTimeout(() => res.write('ta":\r\ndata: "hello"}\r\n\r\n'), 5);
      });
      if (mode === "fiber") {
        const stream = createEffectClient(opts).chat.streamChat({ body });
        const fiber = Effect.runFork(
          Stream.runForEach(stream, (x) =>
            Effect.sync(() => received.resolve(x)),
          ).pipe(Effect.provide(FetchHttpClient.layer)),
        );
        assert.deepEqual(await received.promise, { delta: "hello" });
        await Effect.runPromise(Fiber.interrupt(fiber));
      } else {
        const abort = new AbortController();
        const it = gateway(opts)
          .chat.streamChat({ body, signal: abort.signal })
          [Symbol.asyncIterator]();
        assert.deepEqual((await it.next()).value, { delta: "hello" });
        if (mode === "abort") {
          const pending = it.next();
          abort.abort();
          await assert.rejects(pending, { _tag: "Cancelled" });
        } else await it.return();
      }
      await closed.promise;
      assert.equal(key, "test");
    },
  );
}

import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { setImmediate as flushed } from "node:timers/promises";
import assert from "node:assert/strict";
import { createClient } from "../dist/ai-gateway/index.js";

// How the transport slices the bytes must never change the decoded events.
// Each wire is served whole except for its cuts: every two-chunk split, then
// one byte per chunk, then seeded partitions where a chunk can hold the end of
// one frame, some complete frames and the start of another.
const SEED = 0x5dc;
const PARTITIONS = 32;
const body = { model: "m", messages: [] };

// Two, three and four byte characters, a joined emoji, a raw U+2028 (not an SSE
// line break) and content that looks like framing once it has been unescaped.
const text = "é漢👩‍💻";
const separator = "a\u2028b";
const framing = "\n\ndata: x\r\n";
const lines = [
  ": ping 🏓",
  "id: 1",
  `data: ${JSON.stringify({ delta: text })}`,
  "",
  'data:{"delta":',
  `data: ${JSON.stringify(separator)}}`,
  "",
  "",
  `data: ${JSON.stringify({ delta: framing })}`,
  "",
  "data: [DONE]",
  "",
  "data: not JSON, so reading past DONE is a Decode failure",
  "",
];
const deltas = [text, separator, framing];
const cases = [
  {
    name: "LF-only framing survives any chunking",
    wire: lines.map((line) => line + "\n").join(""),
    expected: deltas,
  },
  {
    name: "CRLF framing survives any chunking",
    wire: lines.map((line) => line + "\r\n").join(""),
    expected: deltas,
  },
  {
    name: "unterminated final frame is dropped under any chunking",
    wire: 'data: {"delta":"kept 🎉"}\n\ndata: {"delta":"lost"}\n',
    expected: ["kept 🎉"],
  },
];

function random(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// Yields sorted byte offsets, not character offsets, at which to cut the wire.
function* partitions(length) {
  const offsets = Array.from({ length: length - 1 }, (_, i) => i + 1);
  for (const offset of offsets) yield [offset];
  yield offsets;
  const next = random(SEED);
  for (let n = 0; n < PARTITIONS; n++)
    yield offsets.filter(() => next() < 1 / 8);
}

function split(bytes, cuts) {
  return [0, ...cuts].map((start, i) => bytes.subarray(start, cuts[i]));
}

async function serve(t, chunks) {
  const srv = createServer(async (req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const chunk of chunks()) {
      // The client hangs up at [DONE], possibly before the last chunks.
      if (res.destroyed) return;
      res.write(chunk);
      await flushed();
    }
    if (!res.destroyed) res.end();
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  return createClient({
    baseUrl: `http://127.0.0.1:${srv.address().port}`,
    apiKey: "test",
  });
}

for (const { name, wire, expected } of cases) {
  test(name, { timeout: 30000 }, async (t) => {
    const bytes = Buffer.from(wire);
    let chunks = [];
    const client = await serve(t, () => chunks);
    const replay = process.env.SDKVIBE_CUTS;
    const plans = replay
      ? [replay.split(",").map(Number)]
      : partitions(bytes.length);
    for (const cuts of plans) {
      chunks = split(bytes, cuts);
      try {
        const events = await Array.fromAsync(client.chat.streamChat({ body }));
        assert.deepEqual(
          events,
          expected.map((delta) => ({ delta })),
        );
      } catch (cause) {
        throw new Error(
          `${cause.message}\nReplay: SDKVIBE_CUTS=${cuts} node --test ` +
            `--test-name-pattern="${name}" test/chunks.test.mjs`,
          { cause },
        );
      }
    }
  });
}

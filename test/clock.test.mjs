import { test } from "node:test";
import assert from "node:assert/strict";
import { Clock, Effect, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { HttpClient } from "effect/http";
import { createEffectClient } from "../dist/payments/index.js";
import { createEffectClient as gateway } from "../dist/ai-gateway/index.js";
const get = createEffectClient().charges.get({ path: { id: "ch_1" } });
function scenario(label, task, steps, times, tag, abort) {
  test(label, { timeout: 5000 }, async () => {
    const start = performance.now(),
      calls = [];
    let interrupted = 0;
    const client = HttpClient.make(() =>
      Effect.gen(function* () {
        calls.push(yield* Clock.currentTimeMillis);
        const status = steps[calls.length - 1];
        if (status === "hang")
          return yield* Effect.onInterrupt(Effect.never, () =>
            Effect.sync(() => interrupted++),
          );
        return {
          status,
          headers: status === 429 ? { "retry-after": "12" } : {},
          text: Effect.succeed(
            JSON.stringify(
              status === 200
                ? { id: "ch_1", amount: 99, currency: "usd" }
                : { message: "no" },
            ),
          ),
        };
      }),
    );
    const run = Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.result(
          Effect.provideService(task, HttpClient.HttpClient, client),
        ),
      );
      yield* TestClock.adjust(1);
      if (abort) abort.abort();
      yield* TestClock.adjust("2 minutes");
      const result = yield* Fiber.join(fiber);
      assert.deepEqual(calls, times);
      if (tag) assert.equal(result.failure?._tag, tag);
      else assert.equal(result.success.id, "ch_1");
      assert.equal(interrupted, steps.filter((x) => x === "hang").length);
    });
    await Effect.runPromise(Effect.provide(run, TestClock.layer()));
    console.log(
      label,
      calls,
      Math.round(performance.now() - start) + "ms wall",
    );
  });
}
scenario("exponential", get, [503, 503, 200], [0, 200, 600]);
scenario("Retry-After", get, [429, 200], [0, 12000]);
scenario("no retry 400", get, [400], [0], "HttpError");
scenario("no retry 404", get, [404], [0], "NotFound");
scenario(
  "attempt deadlines interrupt",
  get,
  ["hang", "hang", "hang"],
  [0, 10200, 20600],
  "Timeout",
);
const abort = new AbortController();
scenario(
  "cancel while pending",
  createEffectClient({ signal: abort.signal }).charges.get({
    path: { id: "a" },
  }),
  ["hang"],
  [0],
  "Cancelled",
  abort,
);
scenario(
  "unkeyed POST never replays",
  Stream.runDrain(
    gateway().chat.streamChat({ body: { model: "m", messages: [] } }),
  ),
  [503],
  [0],
  "HttpError",
);

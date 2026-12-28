# SdkVibe

[![CI](https://github.com/roninjin10/sdkvibe/actions/workflows/ci.yml/badge.svg)](https://github.com/roninjin10/sdkvibe/actions/workflows/ci.yml)

Write one `.sdk` module. Ship an ESM package with a Promise client, an Effect client, TypeScript declarations and an OpenAPI 3.1 document. Your users install the SDK. Its only declared runtime dependency is Effect 4.2.1.

## Author a client

Use Node 26.15.1 and run `npm ci` in this checkout. Save these 30 lines as `tracker.sdk`.

```ts
export type Issue = {
  number: number
  title: string
}

export type NotFound = {
  message: string
}

sdk Tracker {
  baseUrl "https://tracker.example.com"
  auth bearer "TRACKER_KEY"
  timeout "10 seconds"
  retry {
    maxAttempts 3
    baseDelay "200 millis"
    respectRetryAfter true
    retryOn [429, 502, 503, 504]
  }
}

resource issues {
  endpoint GET "/issues/:id" as get (path: { id: number }) -> Issue ! NotFound @ 404

  paginate GET "/issues" as listAll (query?: { cursor?: string }) cursor "nextCursor" items "items" -> Issue

  sse GET "/issues/events" as watch () -> Issue
}

export effect function version() { return "v1" }
```

```sh
node bin/sdkvibe.mjs check tracker.sdk
node bin/sdkvibe.mjs build tracker.sdk
npm pack ./dist/tracker
```

## Consume it in plain TypeScript

Install the tarball in a separate ESM project with `npm install /path/to/tracker-sdk-0.1.0.tgz`. Set `TRACKER_BASE_URL` to the base URL of a service implementing this contract and `TRACKER_KEY` to its bearer token. Both examples override the placeholder domain in `tracker.sdk`.

```ts
import { createClient, isClientError } from "tracker-sdk"

const baseUrl = process.env.TRACKER_BASE_URL
if (!baseUrl) throw new Error("Set TRACKER_BASE_URL to your tracker service URL")
const client = createClient({ baseUrl, apiKey: process.env.TRACKER_KEY })
try {
  const issue = await client.issues.get({ path: { id: 7 } })
  console.log(issue.title)
  for await (const item of client.issues.listAll({})) console.log(item.number)
} catch (error) {
  if (!isClientError(error) || error._tag !== "NotFound") throw error
  console.log(error.status, error.body.message) // 404, string
}
```

No Vibe compiler, runtime package, loader, editor extension or TypeScript plugin is required. [The consumer fixture](test/consumer/main.ts) compiles and executes packed clients with stock TypeScript and full declaration checking.

## Use Effect directly

```ts
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { createEffectClient } from "tracker-sdk"

const baseUrl = process.env.TRACKER_BASE_URL
if (!baseUrl) throw new Error("Set TRACKER_BASE_URL to your tracker service URL")
const client = createEffectClient({ baseUrl, apiKey: process.env.TRACKER_KEY })
const request = client.issues.get({ path: { id: 7 } })
const issue = await Effect.runPromise(Effect.provide(request, FetchHttpClient.layer))
```

## Explore and verify

- [Payments](examples/payments.sdk) pairs charges and refunds with required idempotency keys.
- [GitHub](examples/github.sdk) models an issues and releases proxy with cursor envelopes and SSE.
- [AI gateway](examples/ai-gateway.sdk) combines JSON completions, streamed chat and embeddings.

These are illustrative services with local test doubles. They do not target vendor accounts.

```sh
npm run build
npm test
npm run consumer
```

Read the [language reference](docs/language.md), [agent instructions](SKILL.md) and [verification record](docs/evidence/README.md).

## Tested diagnostic

<!-- smithers:examples -->
- A required path field must match the URL placeholder. The compiler reports `SK1002`. [Test](https://github.com/roninjin10/sdkvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests 93ddfb5f1a65a84f2f775e2fb057f8949d6947973fe339065c0a97cb587010f1 -->
<!-- /smithers:examples -->

[Refresh this example](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the test.

## Lowering benchmark

From a checkout with Node 26.15.1, run `npm ci --ignore-scripts` once, then
`npm run --silent bench`. Each sample calls `lower()` from `sdkvibe/compiler` on
3 checked-in examples. The benchmark reads the files before timing and
doesn't run the generated programs.

Run `npm run --silent bench -- --check` for one pass without warmups or timing
samples. Both commands verify the output digest and reject an invalid retry
count and HTTP status (two SK1004 errors on line 1). The JSON names the failing
input in `rejected`. A missing or unexpected diagnostic stops the run.

The full benchmark reports import plus the first pass (`firstMs` and `firstCpuMs`),
then 31 whole-corpus wall times after 15 warmups, with median and p95 in
milliseconds. Compare runs on the same machine and Node version with matching
input and output hashes. Every pass checks the generated output outside the
timer. If it changes intentionally, review the code and source mappings before
updating the expected digest in [the benchmark](bench/lower.mjs).

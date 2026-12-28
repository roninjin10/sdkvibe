# The .sdk language

SdkVibe 0.1 targets VibeLang 0.0.16 and Effect 4.2.1. A file is a Vibe module with two additional top-level declarations. All computations keep TypeScript or Vibe syntax. A variable named `retry`, an `effect function`, imports and ordinary expressions pass through. See [a complete example](../examples/github.sdk).

## Commands

Use Node 26.15.1 or later. From a project with the authoring package installed, run `npx sdkvibe`. In this checkout substitute `node bin/sdkvibe.mjs`.

| Command | Contract |
| --- | --- |
| `lower file.sdk` | Print line-preserving Vibe source |
| `check files…` | Run dialect checks, then Vibe in strict mode with `--noEmit` |
| `build files…` | Typecheck and package each basename into its own `dist/<name>/` |
| `openapi file.sdk` | Print OpenAPI 3.1 JSON from the same declaration model |
| `prompt` | Print the installed SKILL.md |

Run from the project root with source files beneath it. Build inputs must have distinct basenames. The CLI temporarily creates `<file>.sdk.vibe` and `__sdkvibe.ts` beside inputs using exclusive creation. It removes the files it created in a finally block. Keep that namespace free and avoid concurrent builds in the same source directory.

## Configuration

```ts
sdk Billing {
  baseUrl "https://billing.example.com/api"
  auth header "x-api-key"
  timeout "10 seconds"
  retry {
    maxAttempts 3
    baseDelay "200 millis"
    respectRetryAfter true
    retryOn [429, 500, 502, 503, 504]
  }
}
```

Use one named SDK per client module. Options can share lines with semicolons. Use double-quoted literals. The base URL must be HTTP or HTTPS without credentials, query or fragment. Both factories accept an options object with optional `baseUrl`, `apiKey` and `signal`. Use a trusted origin, including in tests. A URL override redirects credentials too.

- `auth bearer "ENV_NAME"` sends a bearer token from `apiKey` or the named Node environment variable. `auth header "x-api-key"` uses the supplied key directly. Without a key the request proceeds without generated credentials.
- The 10-second default timeout applies to each attempt. For SSE it also bounds a pull waiting for the next event. Use positive durations in milliseconds, seconds or minutes, including `ms`, `s`, `m` and `millis`.
- Defaults are one total attempt, 200 ms base delay, the statuses above and Retry-After enabled. Configure 1–32 attempts. A safe retry after attempt n waits at least `baseDelay × 2^(n−1)`. Valid decimal integer seconds or HTTP dates in Retry-After can extend this wait. Delays beyond the platform timer range terminate the retry loop.
- GET and HEAD can retry transport errors, deadlines and selected statuses. A mutation can retry only when explicitly marked and keyed. A missing or empty key fails before the request. The runtime serializes the request once per retry loop. A live SSE stream is never replayed.

## Resource methods

Open a top-level `resource name {` on its own line and close with `}`. Use a single physical line per operation. Empty lines and full-line `//` comments are allowed.

```ts
resource charges {
  endpoint GET "/charges/:id" as get (path: { id: string }) -> Charge ! NotFound @ 404
  endpoint POST "/charges" as create (body: ChargeInput, headers: { "Idempotency-Key": string }) idempotent: true -> Charge ! Declined @ 402 | Busy @ 429
  paginate GET "/charges" as all (query?: { cursor?: string; limit?: number }) cursor "nextCursor" items "items" -> Charge
  sse GET "/charges/events" as watch () -> Charge
}
```

Call a method with one object, using `{}` for empty input. Supported methods are GET, HEAD, POST, PUT, PATCH and DELETE. Path fields are required and encoded as individual components. Use scalar query parameters and string headers. Null and undefined query values and headers are omitted. The body uses JSON. Declare `void` for an empty response. Each input also accepts `signal?: AbortSignal`.

A paginator follows the named response cursor in the next request's `cursor` query parameter. It emits the named array one item at a time. Missing, null and empty cursors finish the stream. A repeated cursor fails with Decode. The generated VIP-21 producer is cold and uses Vibe's bounded queue, so it can read slightly ahead of the consumer.

SSE accepts UTF-8 JSON data events separated by blank lines, joins multiple data fields with newlines and stops at `[DONE]`. Comments and non-data fields are ignored. There is no automatic reconnect or Last-Event-ID support. Abort, break out of `for await` or interrupt the consuming fiber to release the body.

## Types and errors

`createEffectClient` returns cold methods producing `Effect<A, E, HttpClient>` or `Stream<A, E, HttpClient>`. Provide a client, for example `FetchHttpClient.layer`. `createClient` supplies the fetch layer and returns `Promise<A>` or `AsyncIterable<A>`. A caller or client signal can cancel a request.

A declared `NotFound @ 404` becomes `SdkError<"NotFound", 404, NotFound>`. Use `isClientError(error)` on an unknown rejection before narrowing the exported `ClientError` union on `_tag`. Built-in tags are InvalidRequest, Transport, Timeout, Cancelled, Decode and HttpError. Reserve these names for the runtime. Undeclared statuses retain the status and parsed or text body. A malformed declared payload can fail with Decode. Input types are checked by TypeScript. They are not a complete runtime request validator.

## Schema and package boundary

For precise response validation and OpenAPI, use local structural type aliases, simple interfaces or Vibe schema records. The structural projector handles JSON primitives, literals, arrays, object fields, optional properties, local references and unions. It accepts extra properties. Advanced TypeScript types, refinements, inheritance and imported models can lose schema detail. Foreign types remain TypeScript declarations with an OpenAPI annotation and no structural check. Use plain records for wire errors. JSON decoding does not instantiate classes.

Operations sharing a method and path share an OpenAPI operation. Pagination and SSE are identified by `x-pagination` and `x-sse-operation`. Use compatible request models and error statuses for shared routes. Review the generated document before publishing.

The output includes bundled ESM, `index.d.ts`, its `index.d.vibe.ts` companion, private declarations, the runtime license, package metadata and `openapi.json`. Local TypeScript declaration dependencies are copied transitively. Keep public types self-contained or provide any additional external type dependencies when publishing. The included examples need only Effect. Review package name, version, licensing and registry ownership before release. Run `npm pack ./dist/<name>` and test the actual tarball.

## Diagnostics and tooling

| Code | Fix |
| --- | --- |
| SK1000 | Check the form, method, input names and braces |
| SK1001 | Supply a valid HTTP(S) base URL |
| SK1002 | Match required path fields exactly to placeholders |
| SK1003 | Remove the GET or HEAD body |
| SK1004 | Correct retry bounds, duration or HTTP statuses (100–599) |
| SK1005 | Give each resource and each method within a resource a unique name |
| SK1006 | Require a string Idempotency-Key header on an idempotent mutation |

Import `lower` from `sdkvibe/compiler`. It takes `{ fileName, source }` and returns `{ code, diagnostics, segments, openapi }` without I/O. Each segment contains `source` and `lowered` ranges with one-based line and column and a UTF-16 length. Unchanged lines and copied input, result and error types have mappings. Generated-only positions fall back to column one. This follows the [VIP-84 proposal](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md). The CLI performs staging and mapping itself. No editor extension or patched consumer compiler is involved.

## Tested diagnostic

<!-- smithers:examples -->
- A required path field must match the URL placeholder. The compiler reports `SK1002`. [Test](https://github.com/roninjin10/sdkvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests 93ddfb5f1a65a84f2f775e2fb057f8949d6947973fe339065c0a97cb587010f1 -->
<!-- /smithers:examples -->

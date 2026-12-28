---
name: sdkvibe
description: Author, check, build and test .sdk VibeLang modules for public TypeScript HTTP clients with Promise, Effect, pagination and SSE APIs.
---

# SdkVibe

Use Node 26.15.1. Run `npm ci` in the source checkout and use `node bin/sdkvibe.mjs`. With the package installed use `npx sdkvibe`. Read [the language reference](docs/language.md).

1. Choose the closest example in `examples/`. Keep public JSON models in the module as exported types or structural schemas. Leave computations in ordinary TypeScript or Vibe functions.
2. Set one HTTP(S) base URL, an auth scheme and a finite timeout. Use an environment variable name for bearer credentials. Keep secrets out of source and generated artifacts.
3. Put one operation per line in a resource. Match every path parameter exactly. Give each error status a named payload. For a retried mutation require a string `Idempotency-Key` header and mark it `idempotent: true` only when the server honors that contract. Reuse a key for the same logical operation.
4. Use `paginate` for JSON cursor envelopes and `sse` for JSON data events. Pass a signal to long-running calls. Test early exit and interruption.
5. Run `sdkvibe check file.sdk`, then `sdkvibe build file.sdk`. Inspect `sdkvibe lower file.sdk` for line-level debugging and `sdkvibe openapi file.sdk` for contract review.
6. Pack the directory under `dist/`. Test from a separate stock TypeScript project with strict declaration checking. In this repository run `npm run build && npm test && npm run consumer`. Never ask consumers to install VibeLang.

## Tested diagnostic

<!-- smithers:examples -->
- A required path field must match the URL placeholder. The compiler reports `SK1002`. [Test](https://github.com/roninjin10/sdkvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests 93ddfb5f1a65a84f2f775e2fb057f8949d6947973fe339065c0a97cb587010f1 -->
<!-- /smithers:examples -->

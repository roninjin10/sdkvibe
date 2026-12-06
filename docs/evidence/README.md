# Verification record

On 2026-12-06, Cloudflare Sandbox job `8ce77d257541dd1e28c70be1` built all three packages and passed 23 tests plus the isolated consumer at [ed280a8](https://github.com/roninjin10/sdkvibe/commit/ed280a8). [GitHub Actions](https://github.com/roninjin10/sdkvibe/actions/workflows/ci.yml) independently runs these checks on main and pull requests. See [verify.txt](verify.txt) for a fresh run including the installed CLI.

## Reproduce on Node 24

```sh
npm ci
node bin/sdkvibe.mjs check examples/*.sdk
npm run build
npm test
npm run consumer
bash test/package.sh
```

| Proof | What would fail |
| --- | --- |
| [Compiler](../../test/compiler.test.mjs) | Missing SK1001–SK1006 checks, wrong Vibe TS2304 location, changed copied text, lost local declarations or wrong OpenAPI fields |
| [Virtual time](../../test/clock.test.mjs) | Attempt times other than 0/200/600 ms on 503 or 0/12000 ms on 429, extra calls on 400/404, missing timeout finalizers, replayed unkeyed POST or ignored abort |
| [Loopback](../../test/http.test.mjs) | A real HTTP server observes wrong credentials, URL, cursor, payload or key, insufficient Retry-After delay, or an SSE response still open after abort, iterator return or fiber interruption |
| [Consumer](../../test/consumer.sh) | Any Vibe package in the fresh install, invalid stock declarations, lost negative type tests, incorrect page, chunk or 404 payload |
| [Author installation](../../test/package.sh) | Packed CLI cannot compile the README, prompt differs from SKILL.md, or printed OpenAPI differs from packaged JSON |

The downstream test runs in a fresh system temporary directory outside the checkout. It installs the three npm tarballs with lifecycle scripts disabled and uses its own TypeScript 5.9.3 binary with strict checking and `skipLibCheck: false`. Fetch doubles keep it offline after installation. The loopback suite separately exercises real network I/O. No vendor API credentials or live vendor calls are needed.

Wall times vary. The assertions compare virtual timestamps and count interrupted attempts. The loopback test deliberately waits a real second for the server's retry instruction.

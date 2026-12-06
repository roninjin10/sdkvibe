#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
npm pack --silent --pack-destination "$tmp"
awk '/^```ts$/{if (++n==1) next} /^```$/{if(n==1) exit} n==1' README.md > "$tmp/tracker.sdk"
test "$(wc -l < "$tmp/tracker.sdk")" -eq 30
cp SKILL.md "$tmp/"
cd "$tmp"
printf '{"private":true,"type":"module"}\n' > package.json
npm install --no-fund --no-audit ./sdkvibe-*.tgz
cli=node_modules/.bin/sdkvibe
"$cli" prompt | cmp - SKILL.md
"$cli" lower tracker.sdk | grep -q 'effect function\*'
"$cli" check tracker.sdk
"$cli" build tracker.sdk
"$cli" openapi tracker.sdk | cmp - dist/tracker/openapi.json
node --input-type=module -e 'import { createClient } from "./dist/tracker/index.js"; console.log(Object.keys(createClient().issues))'
npm pack --silent ./dist/tracker

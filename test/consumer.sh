#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp test/consumer/* "$tmp/"
for sdk in github ai-gateway payments; do
  npm pack "./dist/$sdk" --pack-destination "$tmp" --silent
done
cd "$tmp"
unset NODE_PATH
npm install --ignore-scripts --no-audit --no-fund ./*.tgz
npm ls --all
node --input-type=module <<'JS'
import {readFileSync} from "node:fs"
const pkgs=Object.keys(JSON.parse(readFileSync("package-lock.json","utf8")).packages)
if(pkgs.some(p=>/node_modules\/(sdkvibe|vibelang[^/]*)$/.test(p)))throw Error("toolchain leaked")
console.log("zero Vibe packages in",process.cwd())
JS
./node_modules/.bin/tsc --version
./node_modules/.bin/tsc --strict
node out/main.js

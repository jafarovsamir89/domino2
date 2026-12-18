#!/usr/bin/env bash
set -euo pipefail
demo_dir=$(realpath "${1:?tested generated Studio www directory required}")
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
if ! grep -q 'name="domino-studio-build"' "$demo_dir/index.html"; then
  echo "Expected the independent tester web directory" >&2; exit 1
fi
artifact_dir="$root/qa-artifacts/studio-demo-web-logs"
mkdir -p "$artifact_dir"
python3 -m http.server 4481 --bind 127.0.0.1 --directory "$demo_dir" >"$artifact_dir/demo.log" 2>&1 & a=$!
python3 -m http.server 4482 --bind 127.0.0.1 --directory "$root/www" >"$artifact_dir/product.log" 2>&1 & b=$!
trap 'kill "$a" "$b" 2>/dev/null || true' EXIT
ready=0
for i in {1..35}; do
  kill -0 "$a" && kill -0 "$b" || { cat "$artifact_dir/"*.log >&2; exit 1; }
  if curl --noproxy '*' -fs http://127.0.0.1:4481/index.html >/dev/null &&
     curl --noproxy '*' -fs http://127.0.0.1:4482/index.html >/dev/null; then ready=1; break; fi
  sleep .2
done
[[ $ready == 1 ]] || { cat "$artifact_dir/"*.log >&2; exit 1; }
export DOMINO_STUDIO_DEMO_QA=1
export DOMINO_STUDIO_DEMO_URL=http://127.0.0.1:4481
export DOMINO_STUDIO_PRODUCT_URL=http://127.0.0.1:4482
export DOMINO_STUDIO_BETA8=1
shopt -s nullglob
checks=(e2e/studio-*.spec.mjs e2e/baki-beta8-controls.spec.mjs e2e/board-beta9-controls.spec.mjs)
node node_modules/@playwright/test/cli.js test -c qa-studio-demo-playwright.config.mjs "${checks[@]}" --workers="${DOMINO_STUDIO_WORKERS:-1}"

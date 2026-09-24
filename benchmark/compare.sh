#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
repo=""
manifest="$root/benchmark/.private/scenarios.json"
baseline_ref="origin/main"
current_ref="HEAD"
output="$root/benchmark/results/latest.json"
samples=10
warmups=3

while (($#)); do
  case "$1" in
    --repo) repo=$2; shift 2 ;;
    --manifest) manifest=$2; shift 2 ;;
    --baseline-ref) baseline_ref=$2; shift 2 ;;
    --current-ref) current_ref=$2; shift 2 ;;
    --output) output=$2; shift 2 ;;
    --samples) samples=$2; shift 2 ;;
    --warmups) warmups=$2; shift 2 ;;
    *) echo "Unknown benchmark argument." >&2; exit 2 ;;
  esac
done

if [[ -z "$repo" || ! -f "$manifest" ]]; then
  echo "A benchmark repository and private scenario manifest are required." >&2
  exit 2
fi
repo=$(cd "$repo" && pwd)
manifest=$(cd "$(dirname "$manifest")" && pwd)/$(basename "$manifest")
if [[ "$output" != /* ]]; then
  output="$root/$output"
fi
if [[ "$output" == *.json ]]; then
  report="${output%.json}.md"
else
  report="$output.md"
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-diff-review-benchmark.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/baseline" "$tmp/current"

git -C "$root" archive "$baseline_ref" | tar -x -C "$tmp/baseline"
git -C "$root" archive "$current_ref" | tar -x -C "$tmp/current"
for checkout in "$tmp/baseline" "$tmp/current"; do
  mkdir -p "$checkout/benchmark"
  cp "$root/benchmark/run.ts" "$checkout/benchmark/run.ts"
  cp "$root/benchmark/compare-results.ts" "$checkout/benchmark/compare-results.ts"
  cp "$root/benchmark/render-report.ts" "$checkout/benchmark/render-report.ts"
  cp "$root/benchmark/verify-privacy.ts" "$checkout/benchmark/verify-privacy.ts"
  (cd "$checkout" && npm ci --ignore-scripts --no-audit --no-fund >/dev/null)
done

(
  cd "$tmp/baseline"
  node --expose-gc --import tsx benchmark/run.ts \
    --repo "$repo" --manifest "$manifest" --output "$tmp/baseline.json" \
    --label baseline --samples "$samples" --warmups "$warmups"
)
(
  cd "$tmp/current"
  node --expose-gc --import tsx benchmark/run.ts \
    --repo "$repo" --manifest "$manifest" --output "$tmp/current.json" \
    --label current --samples "$samples" --warmups "$warmups"
  node --import tsx benchmark/compare-results.ts \
    --baseline "$tmp/baseline.json" --current "$tmp/current.json" \
    --output "$output"
  node --import tsx benchmark/render-report.ts "$output" "$report"
  ./node_modules/.bin/prettier --write "$report" >/dev/null
  node --import tsx benchmark/verify-privacy.ts "$output"
  node --import tsx benchmark/verify-privacy.ts "$report"
)

echo "Benchmark comparison completed with anonymized output."

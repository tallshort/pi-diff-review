#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
repo=""
scenarios="$root/benchmark/.private/scenarios.json"
milestones="$root/benchmark/.private/milestones.json"
output="$root/benchmark/results/latest.json"
samples=20
warmups=5

while (($#)); do
  case "$1" in
    --repo) repo=$2; shift 2 ;;
    --manifest) scenarios=$2; shift 2 ;;
    --milestones) milestones=$2; shift 2 ;;
    --output) output=$2; shift 2 ;;
    --samples) samples=$2; shift 2 ;;
    --warmups) warmups=$2; shift 2 ;;
    *) echo "Unknown benchmark argument." >&2; exit 2 ;;
  esac
done

if [[ -z "$repo" || ! -f "$scenarios" || ! -f "$milestones" ]]; then
  echo "A benchmark repository, scenario manifest, and milestone manifest are required." >&2
  exit 2
fi
repo=$(cd "$repo" && pwd)
scenarios=$(cd "$(dirname "$scenarios")" && pwd)/$(basename "$scenarios")
milestones=$(cd "$(dirname "$milestones")" && pwd)/$(basename "$milestones")
if [[ "$output" != /* ]]; then output="$root/$output"; fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-diff-review-benchmark.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/checkouts" "$tmp/runs"

mapfile -t implementations < <(
  node - "$milestones" <<'NODE'
const fs = require('fs');
const manifest = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const entry of [manifest.baseline, ...manifest.milestones]) {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(entry.id) || !entry.ref) process.exit(2);
  console.log(`${entry.id}\t${entry.ref}`);
}
NODE
)

for implementation in "${implementations[@]}"; do
  IFS=$'\t' read -r id ref <<<"$implementation"
  checkout="$tmp/checkouts/$id"
  mkdir -p "$checkout/benchmark"
  git -C "$root" archive "$ref" | tar -x -C "$checkout"
  cp "$root/benchmark/run.ts" "$checkout/benchmark/run.ts"
done

first_id="${implementations[0]%%$'\t'*}"
shared_checkout="$tmp/checkouts/$first_id"
(
  cd "$shared_checkout"
  npm ci --ignore-scripts --no-audit --no-fund >/dev/null
)
for implementation in "${implementations[@]:1}"; do
  id="${implementation%%$'\t'*}"
  ln -s "$shared_checkout/node_modules" "$tmp/checkouts/$id/node_modules"
done

for implementation in "${implementations[@]}"; do
  id="${implementation%%$'\t'*}"
  checkout="$tmp/checkouts/$id"
  (
    cd "$checkout"
    node --expose-gc --import tsx benchmark/run.ts \
      --repo "$repo" --manifest "$scenarios" \
      --output "$tmp/runs/$id.json" --label "$id" \
      --samples "$samples" --warmups "$warmups"
  )
done

builder="$tmp/checkouts/${implementations[0]%%$'\t'*}"
cp "$root/benchmark/build-series.ts" "$builder/benchmark/build-series.ts"
cp "$root/benchmark/privacy.ts" "$builder/benchmark/privacy.ts"
cp "$root/benchmark/verify-privacy.ts" "$builder/benchmark/verify-privacy.ts"
(
  cd "$builder"
  node --import tsx benchmark/build-series.ts \
    --manifest "$milestones" --runs "$tmp/runs" --output "$output"
  node --import tsx benchmark/verify-privacy.ts "$output" "$milestones"
)

echo "Benchmark series completed with anonymized output."

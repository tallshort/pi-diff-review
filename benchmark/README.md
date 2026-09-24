# Performance benchmarks

This directory measures review performance against fixed Git commit pairs from an external repository without committing repository-identifying data.

## Privacy model

- External commit hashes and implementation refs are stored only under `benchmark/.private/`, which is ignored by Git; the scenario manifest is created with owner-only permissions.
- The benchmark reads committed Git objects only. It does not include the external working tree.
- Git is invoked with external diff drivers and text conversion disabled.
- Raw diffs, file paths, source text, commit hashes, commit messages, repository names, and absolute repository paths are never written to benchmark results.
- Parser warnings are suppressed because third-party warnings may contain patch details.
- `verify-privacy.ts` rejects commit hashes, absolute paths, diff markers, and private-data keys in the final result.
- Committed results contain only anonymous scenario names, aggregate diff sizes, runtime information, and timing statistics.

Aggregate file and line counts are intentionally retained so performance can be interpreted against workload size.

## Scenarios

`select-scenarios.ts` selects fixed commit pairs from a revision window:

- `small`: 20th percentile single-commit diff by changed lines
- `medium`: 50th percentile
- `large`: 90th percentile
- `month`: aggregate diff from the start of the window to `HEAD`

The selection manifest remains local and private. Regenerate it only when intentionally changing the benchmark dataset.

```bash
node --import tsx benchmark/select-scenarios.ts \
  --repo /path/to/private/repository \
  --window "1 month ago"
```

## Comparing implementations

The comparison script reads a private milestone manifest, exports each implementation into an isolated temporary directory, installs dependencies outside the checkout, and runs every implementation against the same fixed scenarios. Main is measured once; each milestone contains all preceding branch changes.

The ignored `benchmark/.private/milestones.json` has this shape:

```json
{
  "schemaVersion": 1,
  "baseline": {
    "id": "main",
    "label": "Main",
    "ref": "origin/main",
    "sourceTimestamp": "2026-01-01T00:00:00Z"
  },
  "milestones": [
    {
      "id": "example-fix",
      "label": "With example perf fix",
      "ref": "branch-ref",
      "sourceTimestamp": "2026-01-02T00:00:00Z"
    }
  ]
}
```

```bash
bash benchmark/compare.sh --repo /path/to/private/repository
```

Useful options:

```text
--manifest <file>    private fixed-diff scenario manifest
--milestones <file>  private cumulative implementation manifest
--samples <count>    measured samples per implementation (default: 20)
--warmups <count>    warmup samples per implementation (default: 5)
--output <file>      anonymized series result path
```

The generated `benchmark/results/latest.json` stores one Main measurement and a list of cumulative Branch milestone measurements. It does not duplicate Main or precompute comparisons.

## Interactive dashboard

The dependency-free dashboard dynamically loads `latest.json`. Choose any two timestamped implementation snapshots, workload size, and operation filters. The browser computes median speedup and improvement from the selected raw measurements, then renders baseline/comparison bars and a speedup overlay.

```bash
python3 -m http.server 4173 --directory benchmark/results
```

Open <http://127.0.0.1:4173/>. Use `?data=another-result.json` to load another result from the same server. When opening `index.html` directly, use the file picker if the browser blocks local JSON fetches.

## Metrics

- `initialRender`: construct the component and render the first frame
- `repeatedRender`: render an unchanged component repeatedly
- `continuousMove`: alternate `j` and `k`, rendering after each input
- `pageMove`: alternate Page Down and Page Up, rendering after each input
- `selectionExtend`: alternate `J` and `K`, rendering after each input
- `boundaryJump`: alternate `G` and `g`, rendering after each input
- `fileJump`: alternate `]` and `[`, rendering after each input
- `focusedFileJump`: focus a file, alternate `]` and `[`, and render each frame
- `focusedMove`: focus a file, alternate `j` and `k`, and render each frame

Run comparisons on an otherwise idle machine. Compare trends across multiple runs rather than treating sub-millisecond differences as definitive.

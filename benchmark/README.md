# Performance benchmarks

This directory measures review performance against fixed Git commit pairs from an external repository without committing repository-identifying data.

## Privacy model

- Real commit hashes are stored only in `benchmark/.private/scenarios.json`, which is ignored by Git and created with owner-only permissions.
- The benchmark reads committed Git objects only. It does not include the external working tree.
- Git is invoked with external diff drivers and text conversion disabled.
- Raw diffs, file paths, source text, commit hashes, commit messages, repository names, and absolute repository paths are never written to benchmark results.
- Parser warnings are suppressed because third-party warnings may contain patch details.
- `verify-privacy.ts` rejects commit hashes, absolute paths, diff markers, and private-data keys in the final result.
- Committed results contain only anonymous scenario names, aggregate diff sizes, runtime information, and timing statistics.

Aggregate file and line counts are intentionally retained so performance can be interpreted against workload size.

## Scenarios

`select-scenarios.ts` selects fixed commit pairs from a revision window:

- `small`: 20th percentile commit diff by changed lines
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

The comparison script exports clean snapshots of `origin/main` and `HEAD` into temporary directories, installs dependencies outside the checkout, runs identical benchmarks, and deletes all raw data afterward.

```bash
bash benchmark/compare.sh --repo /path/to/private/repository
```

Useful options:

```text
--baseline-ref <ref>  implementation baseline (default: origin/main)
--current-ref <ref>   implementation under test (default: HEAD)
--samples <count>     measured samples per metric (default: 10)
--warmups <count>     warmup samples per metric (default: 3)
--output <file>       anonymized result path
```

The generated `benchmark/results/latest.json` reports median, p95, percentage improvement, and speedup. Positive improvement percentages and speedups above `1.0` favor the current implementation.

## Metrics

- `parse`: parse the raw Git diff into review lines
- `initialRender`: construct the component and render the first frame
- `repeatedRender`: render an unchanged component repeatedly
- `continuousMove`: alternate `j` and `k`, rendering after each input
- `pageMove`: alternate Page Down and Page Up, rendering after each input
- `fileJump`: alternate `]` and `[`, rendering after each input
- `focusedMove`: focus a file, alternate `j` and `k`, and render each frame

Run comparisons on an otherwise idle machine. Compare trends across multiple runs rather than treating sub-millisecond differences as definitive.

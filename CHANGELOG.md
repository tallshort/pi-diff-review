# Changelog

## Unreleased

### Compatibility

- Require `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and `@earendil-works/pi-tui` 0.81.0 or newer.

### Performance

The completed optimizations below are ordered by impact on large diffs. Anonymized measurements are recorded under `benchmark/results/`.

#### High expected impact

- Render only the visible viewport during the initial unified view instead of eagerly building annotated rows for the entire diff. Precomputed section display offsets keep scrolling and row lookup efficient.
- Cache the reviewed-overlay line count so rendering the review header no longer scans the entire diff on every frame. Marking or unmarking a hunk updates the count incrementally.
- Constrain focused-file movement directly with the file section boundaries instead of rebuilding and searching a visible-line index array on each navigation input. Cache annotated rows per focused file so unchanged rows can be reused.

#### Medium expected impact

- Use direct line bounds for unfocused movement, page movement, selection extension, and start/end jumps instead of allocating and scanning all visible indexes. Against the immediately previous implementation, the 42,455-line scenario improved these interactions by 20–28%.
- Cache the workspace comment summary and recompute it only when comments change, rather than during every render.
- Preserve syntax-highlight results across file visibility changes when no search is active, avoiding unnecessary re-highlighting during file navigation.
- Skip per-line explanation-scope lookup while no explanation or ask UI is active.
- Precompute explanation scopes once when a review opens, then reuse the index during rendering and cached-answer restoration instead of repeatedly scanning contiguous diff ranges.

#### Lower expected impact

- Reuse the precomputed `sectionIndexByLine` index for current-file lookup, file jumps, and sidebar positioning instead of repeatedly scanning file sections.

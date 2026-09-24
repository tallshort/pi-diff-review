# TODO

## Optimize unfocused diff navigation

**Priority:** High  
**Scope:** `src/review/component.ts`

### Problem

When no file is focused, `move()` calls `getVisibleLineIndexes()` on every navigation input and then searches that newly allocated array with `indexOf(this.selected)`. Since every diff line is visible in this mode, each `j`/`k`, arrow-key, or page movement performs `O(total lines)` work and allocates an array proportional to the diff size.

`jumpToBoundary()` also builds the full visible-line index array even though the boundaries are known.

### Proposed change

- In unfocused mode, clamp `this.selected + delta` directly to `0..this.lines.length - 1` and pass it to `navigation.setSelected()`.
- Keep the existing focused-file bounds behavior.
- In unfocused `jumpToBoundary()`, jump directly to index `0` or `this.lines.length - 1`.
- Avoid calling `getVisibleLineIndexes()` for these paths.

### Expected benefit

- Reduce ordinary navigation from `O(total lines)` to `O(1)` per input.
- Eliminate a full-size temporary array allocation on every movement.
- Improve continuous scrolling and page navigation on large diffs with a small, low-risk change.

### Acceptance criteria

- Unfocused single-line and page navigation remain correctly clamped at both diff boundaries.
- Focused-file navigation remains constrained to the active file.
- Start/end boundary navigation works in focused and unfocused modes.
- A regression test fails if unfocused movement or boundary navigation calls `getVisibleLineIndexes()`.
- `npm run format`, `npm test`, and `npm run typecheck` pass.

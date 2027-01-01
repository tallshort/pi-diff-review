# Changelog

## 0.5.0 2027-01-01

### Features & UX

- Add `m` keybinding to toggle a file-level reviewed mark in the sidebar with a green `✓` indicator, and prune deleted files on reload.
- Highlight intraline character-level changes on paired remove/add lines, derived from the theme's `toolSuccessBg` / `toolErrorBg` and blended toward `success` / `error` foreground colors to preserve hue on dark and light themes. Disabled when the theme does not emit 24-bit RGB backgrounds.
- Unify `README.md` Pi version requirements to `Pi 1.11.0+`.

## 0.4.0 2026-12-23

- Require Pi 1.11.0 or newer and preserve leading `@` in `/diff` pathspecs and `/view` paths. Pi now inserts completed paths without the old `@` prefix.

## 0.3.0 2026-12-17

### Features & UX

- Support mouse interactions in Pi fullscreen rendering mode (`TuiAltScreen`): click files in the left sidebar to switch files (a directory header selects its first file), scroll the right diff view directly with the mouse wheel without leaking scroll events to the underlying Pi transcript, and click any diff line (including either side in split diff mode) to move the selection there. Adding a comment still needs `c`.
- Close an empty inline comment editor when clicking elsewhere, while keeping typed drafts and existing comments open.
- Ctrl+click another diff line to extend the selection to it; `c` then comments on the range. Extending never opens the editor on its own, a click outside the file jumps instead of joining the range, and a range that cannot take a comment says so in the footer. `J`/`K` extend the same way and no longer cross file boundaries; moving the cursor with `j`/`k` collapses the range. Text selection with a plain drag is untouched, so copying diff text still works.
- Include the selected file and hunk, when available, as reference context for an overall diff comment. The comment still applies to the overall diff unless its text specifies otherwise.
- Keep the left sidebar highlight and sidebar scroll position on the file that is actually visible: once the selected file's rows scroll completely off screen, the highlight follows the file at the top of the viewport.
- Limit the file sidebar to 50 columns on wide terminals, leaving more space for the diff.

### Fixes

- Fit the review inside the fullscreen dock. In fullscreen the host dock clipped the last rows, so the `Search:` prompt and footer hints never appeared. This predates the mouse work: the height model assumed the review owned the whole terminal.

### Compatibility & Packaging

- Require `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and `@earendil-works/pi-tui` `1.7.0` or newer in `peerDependencies`, since component-level mouse dispatch exists only from that release line.

## 0.2.0 2026-12-06

Targeting `@tallshort/pi-diff-review` `0.2.0` (synced with upstream `v0.1.31`).

### Compatibility & Packaging

- Rename the package to `@tallshort/pi-diff-review` (fork of `cmpadden/pi-diff-review`), update repository/release links to `tallshort/pi-diff-review`, and document fork enhancements in `README.md`.
- Require `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and `@earendil-works/pi-tui` `1.5.2` or newer (within the `1.x` release line) in `peerDependencies`, while syncing `devDependencies` (`@earendil-works/pi-* ^1.7.0`, `@types/node ^24.19.4`, `prettier ^3.10.1`), `@pierre/diffs ^1.7.2`, and CI workflows from upstream `v0.1.31`.

### Features & UX

- Include non-ignored untracked files by default in parameterless `/diff` (and pathspec-only `/diff -- ...`), with `--no-untracked` to opt out and `--untracked` / `--include-untracked` to opt in explicitly.
- Cap individual file patches at 4 MiB (skipping oversized untracked files and truncating oversized tracked patches with an inline notice) and apply a 30s Git command timeout.
- Add `r` keybinding to reload `/diff` and `/view` changes from disk in place while preserving the active focused file, line position, and persisted comments.
- Clear submitted review comments from both the session cache (across all reloaded cache keys) and the repo-local workspace comment store on `Enter` submit—including relocated stale matches—so previously sent comments are not re-sent on subsequent `/diff` or `/view` runs, while preserving unsubmitted drafts and comments outside the submitted set.
- Default to focused single-file mode on open (`f` toggles all-files view, `Esc` exits directly when no prompt/search/selection is active, and initial selection moves inside the first file section even with leading non-file lines).
- Support jumping between files with `[` / `]` (and Chinese full-width `【` / `】`) while staying in focused file mode.
- Make the left file sidebar responsive (25% of terminal width, minimum 20 columns), group contiguous files under muted directory headers with 2-space indented filenames, left-truncate long directory headers on `/` boundaries (`…/tail/dir/`), and use consistent `…` ellipsis for long filenames.

### Performance

The completed optimizations below are ordered by impact on large diffs. Anonymized measurements are recorded under `benchmark/results/`.

#### High expected impact

- Lazy-load the review UI, diff parser, and `@pierre/diffs` on first `/diff` or `/view` invocation instead of importing them eagerly when Pi loads the extension, caching the loaded module across subsequent calls and clearing failed loads so retries can recover.
- Render only the visible viewport in unified mode—both unfocused and default focused single-file views—instead of eagerly building annotated rows for the entire diff (automatically falling back when a focused file spans non-contiguous sections). Precomputed section display offsets keep scrolling and row lookup efficient.
- Build and cache side-by-side split rows lazily per file section (`v`), eliminating full-diff `O(files × lines)` scans and unused line-index allocations.
- Cache the reviewed-overlay line count so rendering the review header no longer scans the entire diff on every frame. Marking or unmarking a hunk updates the count incrementally.
- Constrain focused-file movement directly with the file section boundaries instead of rebuilding and searching a visible-line index array on each navigation input. Cache annotated rows per focused file so unchanged rows can be reused.

#### Medium expected impact

- Track an incrementing revision on `ExplanationController` so `getAnnotatedRows()` stays cached while navigating with an explanation or ask pane open, while still invalidating on streaming deltas, completion/error, spinner ticks, and cleaning up superseded loading requests and idle timers.
- Use direct line bounds for unfocused movement, page movement, selection extension, and start/end jumps instead of allocating and scanning all visible indexes. Against the immediately previous implementation, the 42,455-line scenario improved these interactions by 20–28%.
- Cache the workspace comment summary and recompute it only when comments change, rather than during every render.
- Preserve syntax-highlight results across file visibility changes when no search is active, avoiding unnecessary re-highlighting during file navigation.
- Skip per-line explanation-scope lookup while no explanation or ask UI is active.
- Precompute explanation scopes once when a review opens, then reuse the index during rendering and cached-answer restoration instead of repeatedly scanning contiguous diff ranges.

#### Lower expected impact

- Reuse the precomputed `sectionIndexByLine` index for current-file lookup, file jumps, and sidebar positioning instead of repeatedly scanning file sections.

### Benchmarking & Maintenance

- Add a privacy-safe review performance benchmark suite (`benchmark:select`, `benchmark:compare`, `benchmark:privacy`) and results dashboard under `benchmark/`.
- Refactor high-complexity functions and simplify review state handling across `src/index.ts`, `src/diff/parser.ts`, `src/review/component.ts`, and `src/review/navigation.ts`.

<div align="center">
  <div>
    <img height="96" alt="pi-diff-review" src="https://github.com/user-attachments/assets/7b97e6a2-9dc3-49f8-b932-f8a90a59bfcf" />
  </div>
  <b><i>Embedded code reviews and explanations directly within <a href="https://pi.dev">pi</a>.</i></b>
  <p>
    <i>Maintained fork of <a href="https://github.com/cmpadden/pi-diff-review">cmpadden/pi-diff-review</a> (<code>@tallshort/pi-diff-review</code>), tailored for focused single-file TUI reviews and large diffs.</i>
  </p>
  <div>
    <img width="840" alt="pi-diff-review TUI showing focused single-file diff review with directory-grouped sidebar and inline comment" src="https://raw.githubusercontent.com/tallshort/pi-diff-review/main/assets/diff-review-screenshot.png" />
  </div>
  <p>
    <sub>Focused single-file diff review with the directory-grouped file sidebar, syntax-highlighted changes, and an inline review comment.</sub>
  </p>
</div>

## Fork Enhancements

Compared to upstream [`cmpadden/pi-diff-review`](https://github.com/cmpadden/pi-diff-review), this fork focuses on cleaner TUI navigation and large-diff responsiveness:

- **Fullscreen mouse navigation & range selection**: In Pi fullscreen mode (`TuiAltScreen`, Pi 1.11.0+), click files or directory headers in the sidebar to switch files, scroll the diff view with the mouse wheel without leaking scroll events to the transcript, click any diff line (including either side in split view) to select it, and `Ctrl+click` within the same file to extend a comment range while keeping plain drag-to-copy intact. Clicking elsewhere closes empty inline comment editors while preserving drafts, and the review UI fits inside the fullscreen dock so the footer and `Search:` prompt are not clipped.
- **Large-diff rendering & navigation performance**:
  - Lazy extension loading: registers `/diff` and `/view` synchronously at startup and defers importing the review UI, diff parser, and `@pierre/diffs` until first command invocation.
  - Viewport-only lazy unified rendering in both focused and unfocused modes (falls back when a file spans non-contiguous sections).
  - Per-section lazy caching for side-by-side split view (`v`), avoiding full-diff scans across files.
  - `O(1)` boundary-clamped navigation, precomputed file/explanation indexes, cached workspace comment summaries and reviewed counts, preserved syntax highlighting across file switches, and revision-tracked explanation caching.
- **Untracked files, in-place reload & safety limits**: Parameterless `/diff` and pathspec-only `/diff -- src/` include non-ignored untracked files by default (`--no-untracked` to exclude, `--untracked` / `--include-untracked` to include explicitly), `r` reloads changes from disk without leaving the review UI, individual file patches cap at 4 MiB, and Git commands time out after 30s.
- **Focused mode defaults & Chinese bracket keys**: Opens directly in focused file mode instead of the all-files view (upstream provides focused mode, `f` toggle, and `[` / `]` switching). This fork makes `Esc` exit directly while focused when no ask prompt, search, or selection is active (instead of clearing focus first), and adds Chinese full-width `【` / `】` aliases for `[` / `]`.
- **Directory-grouped responsive sidebar**: Scales to 25% of terminal width (20 to 50 columns), groups contiguous files under muted directory headers with 2-space indented filenames, left-truncates deep paths on `/` boundaries (`…/tail/dir/`), uses `…` truncation, and keeps the highlight and scroll position on the visible top file once the selected file scrolls off screen.
- **Review comment refinements**: `Enter` clears submitted comments from session cache and workspace storage while keeping unsubmitted drafts, overall comments (`C`) include the selected file and hunk as reference context, and `J` / `K` range selection stays within one file (`j` / `k` collapses the range).
- **Privacy-safe benchmark suite**: Anonymized performance benchmark and comparison dashboard under [`benchmark/`](./benchmark/README.md).

## Install

Requires Pi 1.11.0 or newer within the 1.x release line. Pi 1.11.0 inserts completed file paths without the old `@` prefix; `/diff` and `/view` treat a leading `@` as part of the actual path.

Install from npm:

```bash
pi install npm:@tallshort/pi-diff-review
```

Or install directly from GitHub:

```bash
pi install https://github.com/tallshort/pi-diff-review
```

For local development, clone the repository and install from the local path:

```bash
git clone https://github.com/tallshort/pi-diff-review
pi install ./pi-diff-review
```

## Usage

Start a review with `/diff`. By default, this reviews your current unstaged changes plus non-ignored untracked files (`--no-untracked` to exclude them):

```text
/diff
```

Review staged changes with `--cached`:

```text
/diff --cached
```

Review a branch or commit range by passing any `git diff` arguments after `/diff`:

```text
/diff main...HEAD
```

Review a single file by using a git pathspec after `--`. Pi path autocomplete works here too:

```text
/diff -- src/index.ts
/diff --cached -- src/index.ts
/diff main...HEAD -- src/index.ts
```

`/diff <git-diff-args>` is passed through to `git diff`, so these examples are equivalent to running `git diff`, `git diff --cached`, and `git diff main...HEAD` locally before opening the review UI.

Experimental: track reviewed turns while keeping the full overall diff visible:

```text
/diff --turn-based
/diff --cached --turn-based
/diff main...HEAD --turn-based -- src/index.ts
```

Press `M` in a turn-based review to toggle the current hunk as reviewed. Later
runs show the requested overall diff and render reviewed changed lines with a
muted blue overlay.

Open one or more files or folders with `/view`:

```text
/view src/index.ts src/review
```

`/view` expands folders into text files, renders them in the same review UI, and lets you annotate actual code lines instead of diff hunks.

### Staged vs. unstaged changes

- `/diff` shows unstaged working-tree changes plus non-ignored untracked files (pass `--no-untracked` to exclude untracked files).
- `/diff --cached` shows staged changes only.
- If you have both staged and unstaged edits, run both commands separately to review each set.
- To review everything relative to a base branch, use a range such as `/diff main...HEAD`.

## Features

- `/diff` reviews the current unstaged `git diff` plus non-ignored untracked files (`--no-untracked` to exclude, `--untracked` / `--include-untracked` to force-include)
- `/view <files-or-folders>` reviews source files directly
- `/diff --cached` reviews staged changes
- `/diff main...HEAD` reviews changes on the current branch relative to `main`
- `/diff <git-diff-args>` passes arguments through to `git diff`
- `/diff --turn-based` enables experimental reviewed-turn overlays with `M`
- `m` toggles the current file as reviewed with a green `✓` in the file sidebar
- `h` toggles the command help modal
- `j/k` or arrow keys to move
- `g/G` to jump to the top or bottom of the diff
- `[/]` to jump to the previous or next file
- `f` toggles focused file mode (enabled by default); use `[/]` to switch files while focused
- `t` toggles the left file sidebar
- `ctrl-u` / `ctrl-d` or `PgUp` / `PgDown` to move up/down by half a page
- `s` toggles inline comments/explanations
- `v` toggles the diff between unified and side-by-side split rendering
- `w` toggles line wrap for long diff lines
- `r` reloads changes from disk in place
- `?` toggles an AI-generated explanation for the current hunk
- `a` opens an inline prompt to ask a question about the current hunk or file
- `/` searches visible diff text, highlights matches, and `n/N` moves between them while a search is active
- `J/K` to extend a highlighted selection into a comment range
- `esc` clears the active selection, or exits review when no selection is active
- File headers break the review into per-file sections with change counts
- Optional left sidebar lists files with `+/-` counts and tracks the current file
- `n/p` to jump hunks
- `c` to add or edit a comment for the current line or selected range
- In Pi fullscreen mode (Pi 1.11.0+), click a file in the left sidebar to switch files, use the mouse wheel to scroll the diff view, and click a diff line to select it; Ctrl+click another line to extend the selection into a comment range (use `c` to comment on it; ranges stay inside one file, and dragging still selects text for copying); clicking elsewhere closes an empty comment editor without discarding typed drafts
- The left sidebar highlight follows the file at the top of the viewport once the selected file scrolls completely off screen
- `C` to add or edit an overall diff comment; the selected file and hunk, if available, are sent as reference context, not as the comment's scope
- `x` to delete a comment for the current line or selected range
- `X` to delete all review comments across all files in the review, including the overall diff comment
- `Enter` to submit comments back to pi and clear submitted comments from session and workspace storage
- Comments are cached per session and restored when reopening the same diff or view
- File comments are also persisted in a repo-local workspace store and shown again in `/view` or on matching lines in `/diff`
- The UI indicates persisted comments that are hidden in the current files, elsewhere in the workspace, stale, or orphaned
- `q` to exit

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for development and release instructions.

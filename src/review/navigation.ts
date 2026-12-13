import type { DiffRenderMode, SelectionBounds } from "./types.ts";

export type JumpBoundaryResult = {
  changed: boolean;
  clearedSelection: boolean;
};

export type NavigationBounds = {
  start: number;
  end: number;
};

export class ReviewNavigationState {
  selected: number;
  scrollTop = 0;
  selectionAnchor?: number;
  diffRenderMode: DiffRenderMode = "unified";
  lineWrapEnabled = false;

  constructor(
    private readonly lineCount: number,
    initialSelected = 0,
  ) {
    this.selected = this.clampLineIndex(initialSelected);
  }

  move(delta: number, bounds?: NavigationBounds): boolean {
    return this.setSelected(this.selected + delta, bounds);
  }

  jumpToBoundary(boundary: "start" | "end"): JumpBoundaryResult {
    const next = boundary === "start" ? 0 : Math.max(0, this.lineCount - 1);
    return this.jumpToIndex(next);
  }

  jumpToIndex(index: number): JumpBoundaryResult {
    const next = this.clampLineIndex(index);
    const hadSelection = this.selectionAnchor != null;
    const changed = next !== this.selected || hadSelection;
    this.selected = next;
    if (hadSelection) this.selectionAnchor = undefined;
    return { changed, clearedSelection: hadSelection };
  }

  extendSelection(delta: number, bounds?: NavigationBounds): boolean {
    return this.extendSelectionTo(this.selected + delta, bounds);
  }

  extendSelectionTo(index: number, bounds?: NavigationBounds): boolean {
    const next = this.clampLineIndex(index, bounds);
    // Nothing moves at a boundary: leave no anchor behind, or the footer
    // reports a one-line selection that Esc does not treat as one.
    if (next === this.selected) return false;
    if (this.selectionAnchor == null) {
      this.selectionAnchor = this.selected;
    }
    this.selected = next;
    if (this.selected === this.selectionAnchor)
      this.selectionAnchor = undefined;
    return true;
  }

  clearSelection(): boolean {
    if (this.selectionAnchor == null) return false;
    this.selectionAnchor = undefined;
    return true;
  }

  setSelected(index: number, bounds?: NavigationBounds): boolean {
    const next = this.clampLineIndex(index, bounds);
    if (next === this.selected) return false;
    this.selected = next;
    // Moving without extending collapses the range, like every other jump.
    this.selectionAnchor = undefined;
    return true;
  }

  hasSelection(): boolean {
    return (
      this.selectionAnchor != null && this.selectionAnchor !== this.selected
    );
  }

  getSelectionBounds(): SelectionBounds | undefined {
    if (this.selectionAnchor == null) return undefined;
    return {
      start: Math.min(this.selectionAnchor, this.selected),
      end: Math.max(this.selectionAnchor, this.selected),
    };
  }

  toggleDiffRenderMode(): DiffRenderMode {
    this.diffRenderMode =
      this.diffRenderMode === "unified" ? "split" : "unified";
    this.scrollTop = 0;
    return this.diffRenderMode;
  }

  toggleLineWrap(): boolean {
    this.lineWrapEnabled = !this.lineWrapEnabled;
    this.scrollTop = 0;
    return this.lineWrapEnabled;
  }

  ensureScroll(
    viewportHeight: number,
    selectedDisplayRow: number,
    displayRowCount: number,
  ): void {
    if (selectedDisplayRow < this.scrollTop) {
      this.scrollTop = selectedDisplayRow;
    }
    if (selectedDisplayRow >= this.scrollTop + viewportHeight) {
      this.scrollTop = selectedDisplayRow - viewportHeight + 1;
    }
    this.scrollTop = Math.max(
      0,
      Math.min(this.scrollTop, Math.max(0, displayRowCount - viewportHeight)),
    );
  }

  private clampLineIndex(index: number, bounds?: NavigationBounds): number {
    const lastLineIndex = Math.max(0, this.lineCount - 1);
    const start = Math.max(0, Math.min(lastLineIndex, bounds?.start ?? 0));
    const end = Math.max(
      start,
      Math.min(lastLineIndex, bounds?.end ?? lastLineIndex),
    );
    return Math.max(start, Math.min(end, index));
  }
}

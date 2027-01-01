import {
  getLanguageFromPath,
  highlightCode,
} from "@earendil-works/pi-coding-agent";
import {
  Editor,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type {
  DiffExplainer,
  ExplanationScope,
  ExplanationState,
} from "../explanation/explainer.ts";
import {
  GLOBAL_COMMENT_KEY,
  buildCommentFromSelection,
  buildCommentLineKeys,
  buildGlobalComment,
  getSelectionKey,
} from "./comments.ts";
import {
  applyAnsiBgToRange,
  buildIntralineDiffRanges,
  deriveIntralineBgAnsi,
  restoreBgAfterReset,
  stripAndRestoreBgAnsi,
  type IntralineRange,
} from "../diff/intraline.ts";
import {
  buildExplanationScopeIndex,
  ExplanationController,
  type ExplanationScopeIndex,
} from "../explanation/controller.ts";
import { formatCommentRange, formatCompactLocationRange } from "./prompt.ts";
import { ReviewNavigationState, type NavigationBounds } from "./navigation.ts";
import { ReviewSearchState } from "./search.ts";
import {
  buildReviewFileIndex,
  buildReviewFileSidebar,
  type ReviewFileSection,
} from "./files.ts";
import {
  padToWidth,
  lineNumberCell,
  truncatePathLeftToWidth,
} from "../render/utils.ts";
import { buildSplitDiffRows } from "../diff/split.ts";
import {
  areAllChangedLinesReviewed,
  clearReviewedOverlay,
  getReviewedLines,
  markChangedLinesReviewed,
} from "../diff/turn-based-overlay.ts";
import type {
  DiffRenderMode,
  PersistedAsk,
  ReviewComment,
  ReviewLine,
  ReviewReloadResult,
  ReviewResult,
  ReviewTheme,
  ReviewTui,
  SelectionBounds,
  SplitDiffCell,
  SplitDiffRow,
  WorkspaceCommentSummary,
} from "./types.ts";

type InlineBoxPart = "top" | "body" | "bottom";
type InlineBoxRowKind = "comment" | "editor" | "explanation";
type InlineBoxRow = {
  kind: InlineBoxRowKind;
  text: string;
  part: InlineBoxPart;
};

type AnnotatedDiffRow =
  | { kind: "file-header"; file: ReviewFileSection }
  | { kind: "diff"; lineIndex: number; segmentIndex: number }
  | { kind: "split"; splitRow: SplitDiffRow; segmentIndex: number }
  | InlineBoxRow;

// Status line, footer, and the fullscreen dock's own rows. Too small clips the
// footer; measured in a fullscreen session, raise it if the dock grows.
const HOST_CHROME_HEIGHT = 6;
const HELP_COMMANDS = [
  ["h", "show or hide this help"],
  ["j/k or arrows", "move selection"],
  ["PgUp / PgDown", "move up or down half a page"],
  ["ctrl-u / ctrl-d", "move up or down half a page"],
  ["g / G", "jump to top or bottom"],
  ["[ / ]", "jump to previous or next file"],
  ["f", "focus or unfocus the current file ([ / ] switches focus)"],
  ["n / p", "jump to next or previous hunk"],
  ["/", "search diff lines"],
  ["n / N", "jump between search matches"],
  ["J / K", "extend highlighted selection"],
  ["m", "toggle current file reviewed"],
  ["M", "toggle current hunk reviewed"],
  ["c", "add or edit a line or range comment"],
  ["C", "add or edit an overall diff comment"],
  ["x", "delete the current line or range comment"],
  ["X", "delete all review comments across all files"],
  ["t", "toggle the file sidebar"],
  ["s", "toggle inline comments and explanations"],
  ["v", "toggle unified or split rendering"],
  ["w", "toggle line wrap for long diff lines"],
  ["r", "reload changes from disk"],
  ["?", "toggle AI explanation for current hunk"],
  ["a", "ask a question about the current hunk"],
  ["Enter", "submit comments, save edits, or jump to search result"],
  ["Esc", "close help, cancel search/edit, clear selection, or exit"],
  ["q", "exit review"],
] as const;

export class ReviewComponent {
  private navigation: ReviewNavigationState;
  private editMode = false;
  private editingCommentKey?: string;
  private globalCommentContext?: ReviewComment["context"];
  private search!: ReviewSearchState;
  private helpVisible = false;
  private fileSidebarVisible = true;

  private inlineAnnotationsVisible = true;
  private visibleExplanationKeys = new Set<string>();
  private explanationAnchorByScope = new Map<string, number>();
  private askInputMode = false;
  private askScope?: ExplanationScope;
  private askAnchorIndex?: number;
  private explanationController: ExplanationController;
  private explanationScopes!: ExplanationScopeIndex;
  private editor: Editor;
  private splitRowsBySection = new Map<number, SplitDiffRow[]>();
  private fileIndex!: ReturnType<typeof buildReviewFileIndex>;
  private fileSidebar!: ReturnType<typeof buildReviewFileSidebar>;
  private focusedFilePath?: string;
  private focusModeEnabled = true;
  private lineIndexById = new Map<string, number>();
  private commentLineKeys = new Map<number, string[]>();
  private commentsRevision = 0;
  private commentLineKeysRevision = -1;
  private highlightedLineCache = new Map<string, string>();
  private annotatedRows?: AnnotatedDiffRow[];
  private annotatedRowsWidth = 0;
  private annotatedRowsRevision = -1;
  private annotatedRowsEditMode = false;
  private annotatedRowsEditingCommentKey?: string;
  private annotatedRowsMode?: DiffRenderMode;
  private annotatedRowsLineWrapEnabled = false;
  private annotatedRowsInlineAnnotationsVisible = true;
  private annotatedRowsExplanationRevision = -1;
  private annotatedRowByLineIndex?: number[];
  private annotatedRowsFocusedFilePath?: string;
  private unifiedDisplayRowBySection!: number[];
  private readonly multiSectionFilePaths = new Set<string>();
  private reviewedOverlayCount = 0;
  private readonly reviewedFiles = new Set<string>();
  private intralineDiffRanges = new Map<number, IntralineRange>();
  private followSelectionScroll = true;
  /** Focusable contract: lets Pi place the terminal cursor for IME candidates. */
  focused = false;

  constructor(
    private tui: ReviewTui,
    private theme: ReviewTheme,
    private title: string,
    private lines: ReviewLine[],
    private comments: Map<string, ReviewComment>,
    private done: (result: ReviewResult) => void,
    private explainer?: DiffExplainer,
    private onCommentsChanged?: (comments: Map<string, ReviewComment>) => void,
    cachedExplanations?: Map<string, string>,
    private onExplanationsChanged?: (explanations: Map<string, string>) => void,
    cachedAsk?: PersistedAsk,
    private onAskChanged?: (ask?: PersistedAsk) => void,
    private getWorkspaceCommentSummary?: (
      comments: Map<string, ReviewComment>,
    ) => WorkspaceCommentSummary | undefined,
    private onMarkReviewed?: (reviewedLines: ReviewLine[]) => void,
    private onReload?: (
      currentComments: Map<string, ReviewComment>,
    ) => ReviewReloadResult | undefined,
  ) {
    const firstCommentable = this.lines.findIndex((line) => line.commentable);
    this.navigation = new ReviewNavigationState(
      this.lines.length,
      firstCommentable >= 0 ? firstCommentable : 0,
    );
    this.rebuildLineIndexes();
    this.focusedFilePath =
      this.getCurrentFileSection()?.filePath ??
      this.fileIndex.sections[0]?.filePath;
    this.ensureSelectedVisible();

    const restoredAsk = this.restoreCachedAsk(cachedAsk);

    this.explanationController = new ExplanationController(
      tui,
      explainer,
      cachedExplanations,
      onExplanationsChanged,
      restoredAsk ? cachedAsk?.text : undefined,
      (state) => this.persistAskState(state),
    );

    this.editor = this.createEditor();
    this.editor.onSubmit = (value) => this.submitEditorValue(value);
  }

  private restoreCachedAsk(cachedAsk?: PersistedAsk): boolean {
    if (!cachedAsk) return false;
    const restoredAsk = this.restorePersistedAsk(cachedAsk);
    if (!restoredAsk) return false;
    this.askScope = restoredAsk.scope;
    this.askAnchorIndex = restoredAsk.anchorIndex;
    return true;
  }

  private persistAskState(state?: ExplanationState): void {
    if (!state) {
      this.onAskChanged?.(undefined);
      return;
    }
    if (state.status !== "ready" || !this.askScope) return;
    if (this.askAnchorIndex == null) return;
    const anchorLine = this.lines[this.askAnchorIndex];
    if (!anchorLine) return;
    this.onAskChanged?.({
      scopeKey: this.askScope.key,
      anchorLineId: anchorLine.id,
      text: state.text,
    });
  }

  private createEditor(): Editor {
    return new Editor(this.tui as never, {
      borderColor: (text) => this.theme.fg("accent", text),
      selectList: {
        selectedPrefix: (text) => this.theme.fg("accent", text),
        selectedText: (text) => this.theme.fg("accent", text),
        description: (text) => this.theme.fg("muted", text),
        scrollInfo: (text) => this.theme.fg("dim", text),
        noMatch: (text) => this.theme.fg("warning", text),
      },
    });
  }

  private submitEditorValue(value: string): void {
    if (this.askInputMode) {
      this.submitAsk(value);
      return;
    }
    this.submitComment(value);
  }

  private submitAsk(value: string): void {
    this.askInputMode = false;
    this.editor.setText("");
    const question = value.trim();
    if (question && this.askScope) {
      this.explanationController.ask(this.askScope, question);
    } else {
      this.askScope = undefined;
      this.askAnchorIndex = undefined;
    }
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private submitComment(value: string): void {
    const trimmed = value.trim();
    if (this.editingCommentKey === GLOBAL_COMMENT_KEY) {
      this.submitGlobalComment(trimmed);
      return;
    }

    const selection = this.getActiveCommentSelection();
    if (!selection) {
      this.exitEditMode();
      return;
    }

    const key = this.getSelectionKey(selection.start, selection.end);
    if (!trimmed) {
      if (this.comments.delete(key)) this.markCommentsChanged();
    } else {
      this.comments.set(
        key,
        buildCommentFromSelection(this.lines, selection, trimmed),
      );
      this.markCommentsChanged();
    }

    this.navigation.clearSelection();
    this.exitEditMode();
  }

  private submitGlobalComment(trimmed: string): void {
    if (!trimmed) {
      if (this.comments.delete(GLOBAL_COMMENT_KEY)) this.markCommentsChanged();
    } else {
      this.comments.set(GLOBAL_COMMENT_KEY, {
        ...buildGlobalComment(trimmed),
        context: this.globalCommentContext,
      });
      this.markCommentsChanged();
    }
    this.exitEditMode();
  }

  private get selected(): number {
    return this.navigation.selected;
  }

  private set selected(value: number) {
    this.navigation.selected = value;
  }

  private get scrollTop(): number {
    return this.navigation.scrollTop;
  }

  private set scrollTop(value: number) {
    this.navigation.scrollTop = value;
  }

  private get diffRenderMode(): DiffRenderMode {
    return this.navigation.diffRenderMode;
  }

  private get lineWrapEnabled(): boolean {
    return this.navigation.lineWrapEnabled;
  }

  handleInput(data: string): void {
    if (this.handleActiveInputMode(data)) return;
    if (this.search.mode) {
      this.handleSearchInput(data);
      return;
    }
    if (this.handleExitInput(data)) return;
    if (this.handleViewCommand(data)) return;
    if (this.handleMovementCommand(data)) return;
    if (this.handleSearchNavigationCommand(data)) return;
    if (this.handleCommentCommand(data)) return;
    this.handleSubmitInput(data);
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (
      event.type !== "wheel" &&
      (event.type !== "click" || event.button !== "left")
    ) {
      return undefined;
    }
    const canAutoCloseEmptyEditor =
      this.editMode &&
      event.type === "click" &&
      this.editor.getText().trim() === "";
    if (
      this.helpVisible ||
      this.askInputMode ||
      this.search.mode ||
      (this.editMode && !canAutoCloseEmptyEditor)
    ) {
      return { handled: true, render: false };
    }

    const width =
      event.width > 0 ? event.width : (this.tui.terminal?.columns ?? 80);
    const viewportHeight = this.getContentHeight();
    const sidebarWidth = this.getFileSidebarWidth(width);
    const contentWidth = Math.max(10, width - sidebarWidth);
    const bodyRow = event.y - 1;

    if (event.type === "wheel") {
      if (sidebarWidth > 0 && event.x < sidebarWidth) {
        return { handled: true, render: false };
      }
      const delta = event.wheelDelta ?? 0;
      if (delta === 0) return { handled: true, render: false };
      const maxScrollTop = Math.max(
        0,
        this.getDisplayRowCount(contentWidth) - viewportHeight,
      );
      const nextScrollTop = Math.max(
        0,
        Math.min(maxScrollTop, this.scrollTop + delta),
      );
      if (nextScrollTop === this.scrollTop) {
        return { handled: true, render: false };
      }
      this.followSelectionScroll = false;
      this.scrollTop = nextScrollTop;
      this.tui.requestRender();
      return { handled: true };
    }

    if (bodyRow < 0 || bodyRow >= viewportHeight) {
      return undefined;
    }

    if (sidebarWidth > 0 && event.x < sidebarWidth) {
      const sidebarRow =
        this.getFileSidebarScrollTop(
          this.getSidebarCurrentSection(viewportHeight, contentWidth),
          viewportHeight,
        ) + bodyRow;
      const file = this.getSidebarFileAtRow(sidebarRow);
      if (!file) {
        if (canAutoCloseEmptyEditor) {
          this.exitEditMode();
          return { handled: true };
        }
        return { handled: true, render: false };
      }
      if (canAutoCloseEmptyEditor) this.exitEditMode();
      this.selectFileSection(file);
      return { handled: true };
    }

    const displayRow = this.scrollTop + bodyRow;
    const lineIndex = this.resolveDiffLineAtPoint(
      displayRow,
      event.x - sidebarWidth,
      contentWidth,
    );
    const isEditorRow =
      canAutoCloseEmptyEditor &&
      this.getAnnotatedRows(contentWidth)[displayRow]?.kind === "editor";
    if (
      isEditorRow ||
      (canAutoCloseEmptyEditor && lineIndex === this.selected)
    ) {
      return { handled: true, render: false };
    }
    if (canAutoCloseEmptyEditor) this.exitEditMode();
    if (lineIndex === undefined) {
      return { handled: true, render: false };
    }
    this.followSelectionScroll = true;
    // Ctrl+click only extends the range, so adjusting it stays quiet. A click
    // outside the anchor's file cannot join the range, so it jumps instead.
    const anchorLine = this.navigation.selectionAnchor ?? this.selected;
    const bounds = event.ctrl
      ? this.getExtensionBoundsFor(anchorLine)
      : undefined;
    const joinsRange =
      bounds != null && lineIndex >= bounds.start && lineIndex <= bounds.end;
    if (bounds && joinsRange) {
      this.navigation.extendSelectionTo(lineIndex, bounds);
    } else {
      this.navigation.jumpToIndex(lineIndex);
    }
    return { handled: true };
  }

  private resolveDiffLineAtPoint(
    displayRow: number,
    localX: number,
    contentWidth: number,
  ): number | undefined {
    if (displayRow < 0) return undefined;
    if (this.canRenderLazyUnifiedRows()) {
      const resolved = this.resolveLazyUnifiedSectionAtRow(
        displayRow,
        this.getFocusedFileSection(),
      );
      if (!resolved || displayRow === resolved.sectionStart) return undefined;
      return (
        resolved.section.startLineIndex + displayRow - resolved.sectionStart - 1
      );
    }

    const annotated = this.getAnnotatedRows(contentWidth)[displayRow];
    if (!annotated) return undefined;
    if (annotated.kind === "diff") return annotated.lineIndex;
    if (annotated.kind !== "split") return undefined;

    if (annotated.splitRow.kind === "full") {
      return annotated.splitRow.cell.index;
    }
    const { separatorWidth, leftWidth } =
      this.getSplitColumnWidths(contentWidth);
    if (localX < leftWidth) return annotated.splitRow.left?.index;
    if (localX >= leftWidth + separatorWidth) {
      return annotated.splitRow.right?.index;
    }
    return undefined;
  }

  private handleActiveInputMode(data: string): boolean {
    if (this.helpVisible) {
      if (data === "h" || matchesKey(data, "escape")) this.toggleHelp();
      return true;
    }
    if (this.editMode) {
      this.forwardEditorInput(data, () => this.exitEditMode());
      return true;
    }
    if (this.askInputMode) {
      this.forwardEditorInput(data, () => this.exitAskInputMode());
      return true;
    }
    return false;
  }

  private forwardEditorInput(data: string, cancel: () => void): void {
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
      cancel();
      return;
    }
    this.editor.handleInput(data);
    this.invalidateAnnotatedRows();
    this.tui.requestRender();
  }

  private handleExitInput(data: string): boolean {
    if (matchesKey(data, "escape")) {
      this.handleEscape();
      return true;
    }
    if (data !== "q") return false;
    if (this.hasSelection()) this.clearSelection();
    else this.done({ action: "cancel" });
    return true;
  }

  private handleEscape(): void {
    if (this.askScope) {
      this.clearAsk();
    } else if (this.search.query) {
      this.clearSearch();
    } else if (this.hasSelection()) {
      this.clearSelection();
    } else {
      this.done({ action: "cancel" });
    }
  }

  private handleViewCommand(data: string): boolean {
    switch (data) {
      case "h":
        this.toggleHelp();
        return true;
      case "t":
        this.toggleFileSidebar();
        return true;
      case "v":
        this.toggleDiffRenderMode();
        return true;
      case "w":
        this.toggleLineWrap();
        return true;
      case "r":
        this.reload();
        return true;
      case "?":
        this.toggleExplanationPane();
        return true;
      case "a":
        this.startAskMode();
        return true;
      case "/":
        this.startSearchMode();
        return true;
      case "f":
        this.toggleCurrentFileFocus();
        return true;
      case "s":
        this.toggleInlineAnnotations();
        return true;
      case "m":
        this.toggleCurrentFileReviewed();
        return true;
      case "M":
        this.markCurrentDiffReviewed();
        return true;
      default:
        return false;
    }
  }

  private handleMovementCommand(data: string): boolean {
    if (matchesKey(data, "pageDown") || matchesKey(data, "ctrl+d")) {
      this.move(this.getPageMoveAmount());
      return true;
    }
    if (matchesKey(data, "pageUp") || matchesKey(data, "ctrl+u")) {
      this.move(-this.getPageMoveAmount());
      return true;
    }
    if (matchesKey(data, "down")) {
      this.move(1);
      return true;
    }
    if (matchesKey(data, "up")) {
      this.move(-1);
      return true;
    }

    switch (data) {
      case "j":
        this.move(1);
        return true;
      case "k":
        this.move(-1);
        return true;
      case "g":
        this.jumpToBoundary("start");
        return true;
      case "G":
        this.jumpToBoundary("end");
        return true;
      case "[":
      case "【":
        this.jumpFile(-1);
        return true;
      case "]":
      case "】":
        this.jumpFile(1);
        return true;
      case "J":
        this.extendSelection(1);
        return true;
      case "K":
        this.extendSelection(-1);
        return true;
      default:
        return false;
    }
  }

  private handleSearchNavigationCommand(data: string): boolean {
    if (data === "n") {
      if (this.search.query) this.jumpSearch(1);
      else this.jumpHunk(1);
      return true;
    }
    if (data === "N" && this.search.query) {
      this.jumpSearch(-1);
      return true;
    }
    if (data !== "p") return false;
    this.jumpHunk(-1);
    return true;
  }

  private handleCommentCommand(data: string): boolean {
    switch (data) {
      case "x":
        this.deleteComment();
        return true;
      case "X":
        this.deleteAllComments();
        return true;
      case "c":
        this.startEditMode();
        return true;
      case "C":
        this.startGlobalEditMode();
        return true;
      default:
        return false;
    }
  }

  private handleSubmitInput(data: string): void {
    if (!matchesKey(data, "enter")) return;
    const comments = [...this.comments.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    if (comments.length > 0) this.done({ action: "submit", comments });
  }

  private syncEditorFocus(): void {
    // Containers wrapping an Editor must forward focus, otherwise Pi cannot
    // place the terminal cursor and CJK IME candidates show up in the wrong spot.
    const editorFocused = this.focused && (this.editMode || this.askInputMode);
    if (this.editor.focused === editorFocused) return;
    this.editor.focused = editorFocused;
    this.invalidateAnnotatedRows();
  }

  render(width: number): string[] {
    const viewportHeight = this.getContentHeight();
    this.syncEditorFocus();
    const selectedLine = this.lines[this.selected];
    const workspaceSummary = this.getWorkspaceCommentSummary?.(this.comments);
    const output: string[] = [];

    output.push(
      this.renderStatusLine(
        this.getHeaderText(selectedLine, workspaceSummary),
        "Press h for help",
        width,
      ),
    );

    const sidebarWidth = this.getFileSidebarWidth(width);
    const contentWidth = Math.max(10, width - sidebarWidth);
    this.ensureScroll(viewportHeight, contentWidth);
    const bodyRows = this.renderAnnotatedDiffRows(contentWidth, viewportHeight);
    const sidebarRows =
      sidebarWidth > 0
        ? this.renderFileSidebar(sidebarWidth, viewportHeight, contentWidth)
        : undefined;

    for (let index = 0; index < viewportHeight; index++) {
      const body = bodyRows[index] ?? " ".repeat(contentWidth);
      if (!sidebarRows) {
        output.push(body);
        continue;
      }
      const sidebar = sidebarRows[index] ?? " ".repeat(sidebarWidth);
      output.push(truncateToWidth(`${sidebar}${body}`, width));
    }

    output.push(
      truncateToWidth(
        this.theme.fg(
          "muted",
          this.getFooterText(selectedLine, workspaceSummary),
        ),
        width,
      ),
    );
    return this.helpVisible ? this.renderHelpModal(output, width) : output;
  }

  private getHeaderText(
    selectedLine?: ReviewLine,
    workspaceSummary?: WorkspaceCommentSummary,
  ): string {
    const visibleLineCount = this.getVisibleLineCount();
    const summaryCount = this.explanationController.explanations.size;
    const reviewedOverlayText =
      this.reviewedOverlayCount > 0
        ? ` • ${this.reviewedOverlayCount} reviewed`
        : "";
    const base = `${visibleLineCount}/${this.lines.length} lines • ${this.fileIndex.sections.length} files • ${this.comments.size} comments • ${summaryCount} summaries${reviewedOverlayText}${this.formatWorkspaceSummary(workspaceSummary)}`;

    if (this.editMode) {
      return `${base} • editing ${this.editingCommentKey === GLOBAL_COMMENT_KEY ? "overall comment" : "inline comment"}`;
    }

    if (this.hasSelection()) {
      return `${base} • selection active`;
    }

    const focusText = this.focusedFilePath
      ? ` • focus ${this.focusedFilePath}`
      : "";
    return `${base}${focusText}`;
  }

  private renderStatusLine(left: string, right: string, width: number): string {
    const styledLeft = this.theme.fg("dim", left);
    const styledRight = this.theme.fg("muted", right);
    const rightWidth = visibleWidth(styledRight);
    const leftWidth = Math.max(0, width - rightWidth - 1);
    const truncatedLeft = truncateToWidth(styledLeft, leftWidth);
    const spacer = Math.max(
      1,
      width - visibleWidth(truncatedLeft) - rightWidth,
    );
    return truncateToWidth(
      `${truncatedLeft}${" ".repeat(spacer)}${styledRight}`,
      width,
    );
  }

  private renderHelpModal(rows: string[], width: number): string[] {
    if (rows.length === 0 || width < 8) return rows;

    const modalWidth = Math.max(8, Math.min(72, width - 2));
    const contentWidth = Math.max(4, modalWidth - 4);
    const keyWidth = Math.min(16, Math.max(8, Math.floor(contentWidth * 0.35)));
    const modalRows = this.buildHelpModalRows(
      modalWidth,
      contentWidth,
      keyWidth,
    );
    const maxRows = Math.max(1, rows.length - 2);
    const visibleModalRows =
      modalRows.length > maxRows
        ? [
            ...modalRows.slice(0, maxRows - 1),
            this.renderModalRow(
              this.theme.fg("dim", "More commands available on taller screens"),
              contentWidth,
            ),
          ]
        : modalRows;
    const top = Math.max(
      1,
      Math.floor((rows.length - visibleModalRows.length) / 2),
    );
    const left = Math.max(0, Math.floor((width - modalWidth) / 2));

    const output = [...rows];
    for (let index = 0; index < visibleModalRows.length; index++) {
      const row = visibleModalRows[index]!;
      output[top + index] = padToWidth(
        truncateToWidth(`${" ".repeat(left)}${row}`, width),
        width,
      );
    }
    return output;
  }

  private buildHelpModalRows(
    modalWidth: number,
    contentWidth: number,
    keyWidth: number,
  ): string[] {
    const rows = [
      this.renderModalHorizontal(" Help ", modalWidth, "top"),
      this.renderModalRow(
        this.theme.fg("dim", "Press h or Esc to close."),
        contentWidth,
      ),
      this.renderModalRow("", contentWidth),
    ];

    for (const [keys, description] of HELP_COMMANDS) {
      const keyCell = padToWidth(
        truncateToWidth(this.theme.fg("accent", keys), keyWidth),
        keyWidth,
      );
      rows.push(
        this.renderModalRow(
          `${keyCell} ${this.theme.fg("text", description)}`,
          contentWidth,
        ),
      );
    }

    rows.push(this.renderModalHorizontal("", modalWidth, "bottom"));
    return rows;
  }

  private renderModalRow(text: string, contentWidth: number): string {
    return `${this.theme.fg("borderMuted", "│")} ${padToWidth(
      truncateToWidth(text, contentWidth),
      contentWidth,
    )} ${this.theme.fg("borderMuted", "│")}`;
  }

  private renderModalHorizontal(
    title: string,
    width: number,
    part: "top" | "bottom",
  ): string {
    const contentWidth = Math.max(0, width - 2);
    const visibleTitle = truncateToWidth(title, contentWidth);
    const remaining = Math.max(0, contentWidth - visibleWidth(visibleTitle));
    const left = part === "top" ? "╭" : "╰";
    const right = part === "top" ? "╮" : "╯";
    return `${this.theme.fg("borderMuted", left)}${visibleTitle}${this.theme.fg(
      "borderMuted",
      "─".repeat(remaining),
    )}${this.theme.fg("borderMuted", right)}`;
  }

  private renderAnnotatedDiffRows(width: number, height: number): string[] {
    if (this.canRenderLazyUnifiedRows()) {
      return this.renderLazyUnifiedRows(width, height);
    }
    const rows = this.getAnnotatedRows(width);
    const output: string[] = [];

    for (let row = 0; row < height; row++) {
      const annotated = rows[this.scrollTop + row];
      if (!annotated) {
        output.push(" ".repeat(width));
        continue;
      }

      if (annotated.kind === "file-header") {
        output.push(this.renderFileHeaderRow(annotated.file, width));
        continue;
      }

      if (annotated.kind === "diff") {
        const index = annotated.lineIndex;
        const line = this.lines[index]!;
        output.push(
          this.renderDiffLine(
            line,
            index,
            annotated.segmentIndex,
            width,
            index === this.selected,
            this.getSelectionBounds(),
          ),
        );
        continue;
      }

      if (annotated.kind === "split") {
        output.push(
          this.renderSplitDiffRow(
            annotated.splitRow,
            annotated.segmentIndex,
            width,
          ),
        );
        continue;
      }

      output.push(this.renderInlineAnnotationRow(annotated, width));
    }

    return output;
  }

  private canRenderLazyUnifiedRows(): boolean {
    return (
      (!this.focusedFilePath ||
        !this.multiSectionFilePaths.has(this.focusedFilePath)) &&
      this.diffRenderMode === "unified" &&
      !this.lineWrapEnabled &&
      this.comments.size === 0 &&
      !this.editMode &&
      this.visibleExplanationKeys.size === 0 &&
      !this.askInputMode &&
      !this.askScope
    );
  }

  private renderLazyUnifiedRows(width: number, height: number): string[] {
    const output: string[] = [];
    const selection = this.getSelectionBounds();
    const focusedFile = this.getFocusedFileSection();

    for (let row = 0; row < height; row++) {
      const displayRow = this.scrollTop + row;
      const resolved = this.resolveLazyUnifiedSectionAtRow(
        displayRow,
        focusedFile,
      );
      if (!resolved) {
        output.push(" ".repeat(width));
        continue;
      }
      const { section, sectionStart } = resolved;
      if (displayRow === sectionStart) {
        output.push(this.renderFileHeaderRow(section, width));
        continue;
      }
      const lineIndex = section.startLineIndex + displayRow - sectionStart - 1;
      const line = this.lines[lineIndex]!;
      output.push(
        this.renderDiffLine(
          line,
          lineIndex,
          0,
          width,
          lineIndex === this.selected,
          selection,
        ),
      );
    }
    return output;
  }

  private getUnifiedSectionRowCount(section: ReviewFileSection): number {
    return section.endLineIndex - section.startLineIndex + 2;
  }

  private resolveLazyUnifiedSectionAtRow(
    displayRow: number,
    focusedFile: ReviewFileSection | undefined,
  ): { section: ReviewFileSection; sectionStart: number } | undefined {
    if (this.focusedFilePath) {
      return focusedFile &&
        displayRow >= 0 &&
        displayRow < this.getUnifiedSectionRowCount(focusedFile)
        ? { section: focusedFile, sectionStart: 0 }
        : undefined;
    }
    const sectionIndex = this.getUnifiedSectionIndexAt(displayRow);
    return sectionIndex == null
      ? undefined
      : {
          section: this.fileIndex.sections[sectionIndex]!,
          sectionStart: this.unifiedDisplayRowBySection[sectionIndex]!,
        };
  }

  private resolveLazyUnifiedSectionForLine(
    lineIndex: number,
  ): { section: ReviewFileSection; sectionStart: number } | undefined {
    if (this.focusedFilePath) {
      const section = this.getFocusedFileSection();
      return section &&
        lineIndex >= section.startLineIndex &&
        lineIndex <= section.endLineIndex
        ? { section, sectionStart: 0 }
        : undefined;
    }
    const sectionIndex = this.fileIndex.sectionIndexByLine[lineIndex];
    if (sectionIndex == null || sectionIndex < 0) return undefined;
    return {
      section: this.fileIndex.sections[sectionIndex]!,
      sectionStart: this.unifiedDisplayRowBySection[sectionIndex]!,
    };
  }

  private getUnifiedSectionIndexAt(displayRow: number): number | undefined {
    let low = 0;
    let high = this.unifiedDisplayRowBySection.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const start = this.unifiedDisplayRowBySection[middle]!;
      const section = this.fileIndex.sections[middle]!;
      const end = start + this.getUnifiedSectionRowCount(section) - 1;
      if (displayRow < start) {
        high = middle - 1;
      } else if (displayRow > end) {
        low = middle + 1;
      } else {
        return middle;
      }
    }
    return undefined;
  }

  private getAnnotatedRows(width: number): AnnotatedDiffRow[] {
    if (
      this.annotatedRows &&
      this.annotatedRowsWidth === width &&
      this.annotatedRowsRevision === this.commentsRevision &&
      this.annotatedRowsEditMode === this.editMode &&
      this.annotatedRowsEditingCommentKey === this.editingCommentKey &&
      this.annotatedRowsMode === this.diffRenderMode &&
      this.annotatedRowsLineWrapEnabled === this.lineWrapEnabled &&
      this.annotatedRowsInlineAnnotationsVisible ===
        this.inlineAnnotationsVisible &&
      this.annotatedRowsExplanationRevision ===
        this.explanationController.getRevision() &&
      this.annotatedRowsFocusedFilePath === this.focusedFilePath
    ) {
      return this.annotatedRows;
    }

    const rows: AnnotatedDiffRow[] = [];
    const rowByLineIndex: number[] = [];

    this.pushGlobalAnnotationRows(rows, width);

    if (this.diffRenderMode === "split") {
      this.pushAnnotatedSplitRows(rows, rowByLineIndex, width);
    } else {
      this.pushAnnotatedUnifiedRows(rows, rowByLineIndex, width);
    }

    this.annotatedRows = rows;
    this.annotatedRowsWidth = width;
    this.annotatedRowsRevision = this.commentsRevision;
    this.annotatedRowsEditMode = this.editMode;
    this.annotatedRowsEditingCommentKey = this.editingCommentKey;
    this.annotatedRowsMode = this.diffRenderMode;
    this.annotatedRowsLineWrapEnabled = this.lineWrapEnabled;
    this.annotatedRowsInlineAnnotationsVisible = this.inlineAnnotationsVisible;
    this.annotatedRowsExplanationRevision =
      this.explanationController.getRevision();
    this.annotatedRowsFocusedFilePath = this.focusedFilePath;
    this.annotatedRowByLineIndex = rowByLineIndex;
    return rows;
  }

  private pushAnnotatedUnifiedRows(
    rows: AnnotatedDiffRow[],
    rowByLineIndex: number[],
    width: number,
  ): void {
    for (const file of this.getVisibleFileSections()) {
      rows.push({ kind: "file-header", file });
      for (
        let index = file.startLineIndex;
        index <= file.endLineIndex;
        index++
      ) {
        rowByLineIndex[index] = rows.length;
        const segmentCount = this.getDiffRowSegmentCount(
          this.lines[index]!,
          index,
          width,
        );
        for (
          let segmentIndex = 0;
          segmentIndex < segmentCount;
          segmentIndex++
        ) {
          rows.push({ kind: "diff", lineIndex: index, segmentIndex });
        }

        if (!this.inlineAnnotationsVisible) continue;

        this.pushInlineCommentRows(rows, index, width);
        this.pushInlineEditorRows(rows, index, width);
        this.pushInlineExplanationRows(rows, index, width);
      }
    }
  }

  private pushAnnotatedSplitRows(
    rows: AnnotatedDiffRow[],
    rowByLineIndex: number[],
    width: number,
  ): void {
    for (const file of this.getVisibleFileSections()) {
      rows.push({ kind: "file-header", file });
      const splitRows = this.getSectionSplitRows(file);
      for (const splitRow of splitRows) {
        const lineIndexes = this.getLineIndexesForSplitRow(splitRow);
        for (const lineIndex of lineIndexes) {
          rowByLineIndex[lineIndex] = rows.length;
        }

        const segmentCount = this.getSplitRowSegmentCount(splitRow, width);
        for (
          let segmentIndex = 0;
          segmentIndex < segmentCount;
          segmentIndex++
        ) {
          rows.push({ kind: "split", splitRow, segmentIndex });
        }
        if (!this.inlineAnnotationsVisible) continue;

        for (const lineIndex of lineIndexes) {
          this.pushInlineCommentRows(rows, lineIndex, width);
          this.pushInlineEditorRows(rows, lineIndex, width);
          this.pushInlineExplanationRows(rows, lineIndex, width);
        }
      }
    }
  }

  private getLineIndexesForSplitRow(row: SplitDiffRow): number[] {
    if (row.kind === "full") return [row.cell.index];
    const indexes: number[] = [];
    if (row.left) indexes.push(row.left.index);
    if (row.right && row.right.index !== row.left?.index) {
      indexes.push(row.right.index);
    }
    return indexes;
  }

  private pushGlobalAnnotationRows(
    rows: AnnotatedDiffRow[],
    width: number,
  ): void {
    if (!this.inlineAnnotationsVisible) return;

    const globalComment = this.comments.get(GLOBAL_COMMENT_KEY);
    if (globalComment) {
      this.pushAnnotationBlock(
        rows,
        "comment",
        globalComment.text,
        width,
        "Overall diff comment",
      );
    }

    if (this.editMode && this.editingCommentKey === GLOBAL_COMMENT_KEY) {
      this.pushInlineEditorBlock(rows, "Draft overall diff note", width);
    }
  }

  private pushInlineCommentRows(
    rows: AnnotatedDiffRow[],
    lineIndex: number,
    width: number,
  ): void {
    for (const comment of this.getCommentsEndingAtLine(lineIndex)) {
      if (this.editMode && comment.id === this.editingCommentKey) continue;
      this.pushAnnotationBlock(
        rows,
        "comment",
        comment.text,
        width,
        formatCommentRange(comment),
      );
    }
  }

  private pushInlineEditorRows(
    rows: AnnotatedDiffRow[],
    lineIndex: number,
    width: number,
  ): void {
    if (!this.editMode || this.editingCommentKey === GLOBAL_COMMENT_KEY) return;
    const selection = this.getActiveCommentSelection();
    if (!selection || selection.end !== lineIndex) return;
    this.pushInlineEditorBlock(
      rows,
      `Draft note - ${this.formatSelectionLocation(selection)}`,
      width,
    );
  }

  private pushInlineExplanationRows(
    rows: AnnotatedDiffRow[],
    lineIndex: number,
    width: number,
  ): void {
    if (
      this.visibleExplanationKeys.size === 0 &&
      !this.askInputMode &&
      !this.askScope
    ) {
      return;
    }

    const scope = this.explanationScopes[lineIndex];
    if (!scope) return;

    this.pushInlineExplanationForScope(rows, lineIndex, width, scope);
    this.pushInlineAskInputRows(rows, lineIndex, width, scope);
    this.pushInlineAskResultRows(rows, lineIndex, width, scope);
  }

  private pushInlineExplanationForScope(
    rows: AnnotatedDiffRow[],
    lineIndex: number,
    width: number,
    scope: ExplanationScope,
  ): void {
    if (!this.visibleExplanationKeys.has(scope.key)) return;
    if (this.getExplanationAnchorIndex(lineIndex, scope.key) !== lineIndex)
      return;

    this.pushExplanationBlock(rows, this.getExplanationText(scope), width);
  }

  private getExplanationText(scope: ExplanationScope): string {
    if (!this.explanationController.isAvailable) {
      return "Explanation unavailable.";
    }

    const explanation = this.explanationController.getState(scope);
    if (!explanation) return "No explanation generated yet.";

    switch (explanation.status) {
      case "loading":
        return `${this.explanationController.getLoadingFrame()} ${explanation.text || "Generating explanation..."}`;
      case "error":
        return `Explanation failed: ${explanation.message}`;
      case "ready":
        return explanation.text;
    }
  }

  private pushInlineAskInputRows(
    rows: AnnotatedDiffRow[],
    lineIndex: number,
    width: number,
    scope: ExplanationScope,
  ): void {
    if (!this.askInputMode || !this.isAskAnchoredAt(scope, lineIndex)) return;
    this.pushInlineEditorBlock(rows, "Ask about this hunk", width);
  }

  private pushInlineAskResultRows(
    rows: AnnotatedDiffRow[],
    lineIndex: number,
    width: number,
    scope: ExplanationScope,
  ): void {
    if (this.askInputMode || !this.isAskAnchoredAt(scope, lineIndex)) return;
    const askState = this.explanationController.getAskState();
    if (askState) this.pushAskBlock(rows, askState, width);
  }

  private isAskAnchoredAt(scope: ExplanationScope, lineIndex: number): boolean {
    return (
      this.askScope?.key === scope.key && this.askAnchorIndex === lineIndex
    );
  }

  private pushAnnotationBlock(
    rows: AnnotatedDiffRow[],
    kind: "comment",
    text: string,
    width: number,
    title?: string,
  ): void {
    this.pushCommentBlock(rows, text, width, title);
  }

  private pushCommentBlock(
    rows: AnnotatedDiffRow[],
    text: string,
    width: number,
    title?: string,
  ): void {
    rows.push({
      kind: "comment",
      text: title ? this.theme.fg("accent", ` ${title} `) : "",
      part: "top",
    });
    const wrapped = wrapTextWithAnsi(
      this.theme.fg("text", text),
      this.getInlineContentWidth(width),
    );
    for (const line of wrapped.length > 0 ? wrapped : [""]) {
      rows.push({ kind: "comment", text: line, part: "body" });
    }
    rows.push({ kind: "comment", text: "", part: "bottom" });
  }

  private pushAskBlock(
    rows: AnnotatedDiffRow[],
    state: ExplanationState,
    width: number,
  ): void {
    if (state.status === "loading") {
      this.pushExplanationBlock(
        rows,
        `${this.explanationController.getLoadingFrame()} ${state.text || "Generating answer..."}`,
        width,
        " 💬 Answer ",
      );
    } else if (state.status === "error") {
      this.pushExplanationBlock(
        rows,
        `Failed: ${state.message}`,
        width,
        " 💬 Answer ",
      );
    } else {
      this.pushExplanationBlock(rows, state.text, width, " 💬 Answer ");
    }
  }

  private pushExplanationBlock(
    rows: AnnotatedDiffRow[],
    text: string,
    width: number,
    title = " ✨ Explanation ",
  ): void {
    rows.push({
      kind: "explanation",
      text: this.theme.fg("accent", title),
      part: "top",
    });
    const wrapped = wrapTextWithAnsi(
      this.theme.fg("muted", text),
      this.getInlineContentWidth(width),
    );
    for (const line of wrapped.length > 0 ? wrapped : [""]) {
      rows.push({ kind: "explanation", text: line, part: "body" });
    }
    rows.push({ kind: "explanation", text: "", part: "bottom" });
  }

  private pushInlineEditorBlock(
    rows: AnnotatedDiffRow[],
    title: string,
    width: number,
  ): void {
    rows.push({
      kind: "editor",
      text: this.theme.fg("accent", ` ${title} `),
      part: "top",
    });
    const editorLines = this.editor.render(this.getInlineContentWidth(width));
    const bodyLines = editorLines.slice(1, -1);
    for (const line of bodyLines.length > 0 ? bodyLines : [""]) {
      rows.push({ kind: "editor", text: line, part: "body" });
    }
    rows.push({ kind: "editor", text: "", part: "bottom" });
  }

  private renderInlineAnnotationRow(
    row: Exclude<AnnotatedDiffRow, { kind: "diff" } | { kind: "split" }>,
    width: number,
  ): string {
    if (row.kind === "editor") {
      return this.renderInlineBoxRow(
        { text: row.text, part: row.part },
        width,
        "accent",
      );
    }

    if (row.kind === "comment" || row.kind === "explanation") {
      return this.renderInlineBoxRow(
        { text: row.text, part: row.part },
        width,
        "borderMuted",
      );
    }

    return " ".repeat(width);
  }

  private renderInlineBoxRow(
    row: { text: string; part: "top" | "body" | "bottom" },
    width: number,
    borderColor: "accent" | "borderMuted",
  ): string {
    const indent = "      ";
    const contentWidth = this.getInlineContentWidth(width);
    const body =
      row.part === "top" || row.part === "bottom"
        ? this.renderInlineBoxHorizontal(row.text, contentWidth, borderColor)
        : padToWidth(truncateToWidth(row.text, contentWidth), contentWidth);
    const left = row.part === "top" ? "╭" : row.part === "bottom" ? "╰" : "│";
    const right = row.part === "top" ? "╮" : row.part === "bottom" ? "╯" : "│";
    return padToWidth(
      truncateToWidth(
        `${indent}${this.theme.fg(borderColor, left)}${body}${this.theme.fg(borderColor, right)}`,
        width,
      ),
      width,
    );
  }

  private renderInlineBoxHorizontal(
    title: string,
    width: number,
    borderColor: "accent" | "borderMuted",
  ): string {
    if (!title) return this.theme.fg(borderColor, "─".repeat(width));

    const visibleTitle = truncateToWidth(title, Math.max(0, width));
    const remaining = Math.max(0, width - visibleWidth(visibleTitle));
    return `${visibleTitle}${this.theme.fg(borderColor, "─".repeat(remaining))}`;
  }

  private getInlineContentWidth(width: number): number {
    return Math.max(10, width - 8);
  }

  private renderFileHeaderRow(file: ReviewFileSection, width: number): string {
    const selected = this.getCurrentFileSection()?.filePath === file.filePath;
    const focused = this.focusedFilePath === file.filePath;
    const summary = ` ${file.filePath}  +${file.additions} -${file.deletions}${file.hunks > 0 ? `  ${file.hunks} hunk${file.hunks === 1 ? "" : "s"}` : ""}${focused ? "  [focused]" : ""}`;
    const text = padToWidth(
      truncateToWidth(this.theme.fg("accent", summary), width),
      width,
    );
    return selected ? this.theme.bg("selectedBg", text) : text;
  }

  private getFileSidebarWidth(width: number): number {
    if (!this.fileSidebarVisible || width < 60) return 0;
    return Math.min(50, Math.max(20, Math.floor(width * 0.25)));
  }

  private getSectionAtDisplayRow(
    displayRow: number,
    contentWidth: number,
  ): ReviewFileSection | undefined {
    if (this.canRenderLazyUnifiedRows()) {
      return this.resolveLazyUnifiedSectionAtRow(
        displayRow,
        this.getFocusedFileSection(),
      )?.section;
    }

    // Every rendered row sits under its file's header, so walking up finds the
    // owning file even for inline boxes (comments, drafts, explanations).
    const rows = this.getAnnotatedRows(contentWidth);
    for (let row = displayRow; row >= 0; row--) {
      const annotated = rows[row];
      if (annotated?.kind === "file-header") return annotated.file;
    }
    return undefined;
  }

  private getSidebarCurrentSection(
    height: number,
    contentWidth: number,
  ): ReviewFileSection | undefined {
    const selectedSection = this.getCurrentFileSection();
    const lastRow = this.scrollTop + Math.max(0, height) - 1;
    let topSection: ReviewFileSection | undefined;
    for (let displayRow = this.scrollTop; displayRow <= lastRow; displayRow++) {
      const section = this.getSectionAtDisplayRow(displayRow, contentWidth);
      if (!section) continue;
      if (section === selectedSection) return selectedSection;
      topSection ??= section;
    }
    return topSection ?? selectedSection;
  }

  private getFileSidebarScrollTop(
    section: ReviewFileSection | undefined,
    height: number,
  ): number {
    const entries = this.fileSidebar.rows;
    const currentSectionIndex = Math.max(
      0,
      section == null
        ? -1
        : (this.fileIndex.sectionIndexByLine[section.startLineIndex] ?? -1),
    );
    const currentRowIndex =
      this.fileSidebar.rowIndexBySectionIndex[currentSectionIndex] ?? 0;
    const visibleHeight = Math.max(0, height);
    const maxScrollTop = Math.max(0, entries.length - visibleHeight);
    return Math.max(
      0,
      Math.min(
        Math.max(0, currentRowIndex - Math.floor(visibleHeight / 2)),
        maxScrollTop,
      ),
    );
  }

  private renderFileSidebar(
    width: number,
    height: number,
    contentWidth: number,
  ): string[] {
    const entries = this.fileSidebar.rows;
    const currentSection = this.getSidebarCurrentSection(height, contentWidth);
    const current = currentSection?.filePath;
    const visibleHeight = Math.max(0, height);
    const scrollTop = this.getFileSidebarScrollTop(currentSection, height);

    const rows: string[] = [];

    for (let row = 0; row < visibleHeight; row++) {
      const entry = entries[scrollTop + row];
      if (!entry) {
        rows.push(" ".repeat(width));
        continue;
      }
      if (entry.kind === "dir") {
        const dirLabel = truncatePathLeftToWidth(entry.dirPath, width);
        rows.push(padToWidth(this.theme.fg("muted", dirLabel), width));
        continue;
      }
      const file = entry.file;
      const selected = file.filePath === current;
      const focused = file.filePath === this.focusedFilePath;
      const countSuffix = focused ? " *" : "";
      const added = this.theme.fg("toolDiffAdded", `+${file.additions}`);
      const removed = this.theme.fg("toolDiffRemoved", `-${file.deletions}`);
      const counts = `${added} ${removed}${countSuffix}`;
      const rightWidth = visibleWidth(counts);
      const leftWidth = Math.max(0, width - rightWidth - 1);
      const isReviewed = this.reviewedFiles.has(file.filePath);
      const fileIndent = entry.label.slice(
        0,
        entry.label.length - entry.label.trimStart().length,
      );
      const fileName = entry.label.slice(fileIndent.length);
      const availNameWidth = Math.max(
        0,
        leftWidth - fileIndent.length - (isReviewed ? 2 : 0),
      );
      const displayName = truncateToWidth(fileName, availNameWidth, "…");
      const label = isReviewed
        ? `${fileIndent}${this.theme.fg("success", "✓")} ${displayName}`
        : `${fileIndent}${displayName}`;
      const line = `${padToWidth(label, leftWidth)} ${counts}`;
      const padded = padToWidth(truncateToWidth(line, width), width);
      rows.push(selected ? this.theme.bg("selectedBg", padded) : padded);
    }

    return rows.slice(0, height);
  }

  private getSectionAt(lineIndex: number): ReviewFileSection | undefined {
    const sectionIndex = this.fileIndex.sectionIndexByLine[lineIndex];
    return sectionIndex == null || sectionIndex < 0
      ? undefined
      : this.fileIndex.sections[sectionIndex];
  }

  private getFocusedFileSection(): ReviewFileSection | undefined {
    if (!this.focusedFilePath) return undefined;
    const selectedSection = this.getSectionAt(this.selected);
    if (selectedSection?.filePath === this.focusedFilePath) {
      return selectedSection;
    }
    return this.fileIndex.sections.find(
      (section) => section.filePath === this.focusedFilePath,
    );
  }

  // Comments belong to one file, so extending a selection stays inside the
  // anchor's file instead of building a range `c` would silently refuse.
  private getExtensionBoundsFor(
    lineIndex: number,
  ): NavigationBounds | undefined {
    const section = this.getSectionAt(lineIndex);
    return section
      ? { start: section.startLineIndex, end: section.endLineIndex }
      : undefined;
  }

  private getNavigationBounds(): NavigationBounds | undefined {
    if (this.lines.length === 0) return undefined;
    const focusedFile = this.focusedFilePath
      ? this.getFocusedFileSection()
      : undefined;
    return {
      start: focusedFile?.startLineIndex ?? 0,
      end: focusedFile?.endLineIndex ?? this.lines.length - 1,
    };
  }

  private getVisibleLineCount(): number {
    const focusedFile = this.getFocusedFileSection();
    if (focusedFile) {
      return focusedFile.endLineIndex - focusedFile.startLineIndex + 1;
    }
    return this.lines.length;
  }

  private getVisibleFileSections(): ReviewFileSection[] {
    return this.focusedFilePath
      ? this.fileIndex.sections.filter(
          (section) => section.filePath === this.focusedFilePath,
        )
      : this.fileIndex.sections;
  }

  private getVisibleLineIndexes(): number[] {
    const indexes: number[] = [];
    for (const file of this.getVisibleFileSections()) {
      for (
        let index = file.startLineIndex;
        index <= file.endLineIndex;
        index++
      ) {
        indexes.push(index);
      }
    }
    return indexes;
  }

  private isLineVisible(lineIndex: number): boolean {
    const line = this.lines[lineIndex];
    if (!line?.filePath) return this.focusedFilePath == null;
    return !this.focusedFilePath || line.filePath === this.focusedFilePath;
  }

  private getCurrentFileSection(): ReviewFileSection | undefined {
    return this.getSectionAt(this.selected);
  }

  private ensureSelectedVisible(): void {
    if (this.isLineVisible(this.selected)) return;
    const file = this.getVisibleFileSections()[0];
    const target =
      file?.firstCommentableLineIndex ?? this.getVisibleLineIndexes()[0];
    if (target != null) this.navigation.setSelected(target);
  }

  private invalidateAnnotatedRows(): void {
    this.annotatedRows = undefined;
    this.annotatedRowByLineIndex = undefined;
  }

  private getCommentsEndingAtLine(lineIndex: number): ReviewComment[] {
    const comments: ReviewComment[] = [];
    for (const comment of this.comments.values()) {
      if (comment.global) continue;
      const start = this.lineIndexById.get(comment.startLineId);
      const end = this.lineIndexById.get(comment.endLineId);
      if (start == null || end == null) continue;
      if (Math.max(start, end) === lineIndex) comments.push(comment);
    }
    return comments.sort((a, b) => a.id.localeCompare(b.id));
  }

  private restorePersistedAsk(
    cachedAsk: PersistedAsk,
  ): { scope: ExplanationScope; anchorIndex: number } | undefined {
    const anchorIndex = this.lineIndexById.get(cachedAsk.anchorLineId);
    if (anchorIndex != null) {
      const scope = this.explanationScopes[anchorIndex];
      if (scope?.key === cachedAsk.scopeKey) {
        return { scope, anchorIndex };
      }
    }

    for (let index = 0; index < this.lines.length; index++) {
      const scope = this.explanationScopes[index];
      if (scope?.key === cachedAsk.scopeKey) {
        return { scope, anchorIndex: index };
      }
    }

    return undefined;
  }

  private getHunkEndIndex(selected: number): number | undefined {
    const selectedLine = this.lines[selected];
    if (!selectedLine?.filePath || !selectedLine.hunkLabel) return undefined;

    let end = selected;
    while (
      end + 1 < this.lines.length &&
      this.lines[end + 1]?.filePath === selectedLine.filePath &&
      this.lines[end + 1]?.hunkLabel === selectedLine.hunkLabel
    ) {
      end++;
    }
    return end;
  }

  private getExplanationAnchorIndex(
    lineIndex: number,
    scopeKey: string,
  ): number | undefined {
    return (
      this.explanationAnchorByScope.get(scopeKey) ??
      this.getHunkEndIndex(lineIndex)
    );
  }

  private renderSplitDiffRow(
    splitRow: SplitDiffRow,
    segmentIndex: number,
    width: number,
  ): string {
    if (splitRow.kind === "full") {
      return this.renderDiffLine(
        splitRow.cell.line,
        splitRow.cell.index,
        segmentIndex,
        width,
        splitRow.cell.index === this.selected,
        this.getSelectionBounds(),
      );
    }

    const { leftWidth, rightWidth } = this.getSplitColumnWidths(width);
    const left = splitRow.left
      ? this.renderSplitDiffCell(splitRow.left, leftWidth, "left", segmentIndex)
      : " ".repeat(leftWidth);
    const right = splitRow.right
      ? this.renderSplitDiffCell(
          splitRow.right,
          rightWidth,
          "right",
          segmentIndex,
        )
      : " ".repeat(rightWidth);
    return truncateToWidth(
      `${padToWidth(left, leftWidth)}${this.theme.fg("borderMuted", " │ ")}${padToWidth(right, rightWidth)}`,
      width,
    );
  }

  private getSplitColumnWidths(width: number): {
    separatorWidth: number;
    leftWidth: number;
    rightWidth: number;
  } {
    const separatorWidth = 3;
    const leftWidth = Math.max(10, Math.floor((width - separatorWidth) / 2));
    const rightWidth = Math.max(10, width - leftWidth - separatorWidth);
    return { separatorWidth, leftWidth, rightWidth };
  }

  private getDiffRowSegmentCount(
    line: ReviewLine,
    index: number,
    width: number,
  ): number {
    return this.getDiffRowSegments(line, index, width).length;
  }

  private getSplitRowSegmentCount(row: SplitDiffRow, width: number): number {
    if (row.kind === "full") {
      return this.getDiffRowSegmentCount(row.cell.line, row.cell.index, width);
    }

    const { leftWidth, rightWidth } = this.getSplitColumnWidths(width);
    return Math.max(
      row.left
        ? this.getSplitDiffCellSegments(row.left, leftWidth, "left").length
        : 1,
      row.right
        ? this.getSplitDiffCellSegments(row.right, rightWidth, "right").length
        : 1,
    );
  }

  private getDiffRowSegments(
    line: ReviewLine,
    index: number,
    width: number,
  ): string[] {
    const lineMark = this.getLineMark(line, index);
    const numbers = `${lineNumberCell(line.oldLineNumber)} ${lineNumberCell(line.newLineNumber)}`;
    const prefix = this.styleDiffPrefix(line, `${lineMark} ${numbers} `);
    const continuationPrefix = this.styleDiffPrefix(
      line,
      `${lineMark} ${lineNumberCell()} ${lineNumberCell()} `,
    );
    return this.wrapDiffContentSegments(
      this.getRenderedDiffContent(line, index),
      prefix,
      continuationPrefix,
      width,
    );
  }

  private getSplitDiffCellSegments(
    cell: SplitDiffCell,
    width: number,
    side: "left" | "right",
  ): string[] {
    const { line, index } = cell;
    const lineMark = this.getLineMark(line, index);
    const lineNumber =
      side === "left" ? line.oldLineNumber : line.newLineNumber;
    const prefix = this.styleDiffPrefix(
      line,
      `${lineMark} ${lineNumberCell(lineNumber)} `,
    );
    const continuationPrefix = this.styleDiffPrefix(
      line,
      `${lineMark} ${lineNumberCell()} `,
    );
    return this.wrapDiffContentSegments(
      this.getRenderedDiffContent(line, index),
      prefix,
      continuationPrefix,
      width,
    );
  }

  private getRenderedDiffContent(line: ReviewLine, index: number): string {
    switch (line.kind) {
      case "add":
      case "remove":
      case "context":
        return this.getHighlightedDisplayText(line, index);
      case "hunk":
        return this.theme.fg("accent", this.getDisplayText(line));
      default:
        return this.theme.fg("muted", this.getDisplayText(line));
    }
  }

  private styleDiffPrefix(line: ReviewLine, text: string): string {
    switch (line.kind) {
      case "add":
        return this.theme.fg("toolDiffAdded", text);
      case "remove":
        return this.theme.fg("toolDiffRemoved", text);
      case "context":
        return this.theme.fg("toolDiffContext", text);
      case "hunk":
        return this.theme.fg("accent", text);
      default:
        return this.theme.fg("muted", text);
    }
  }

  private getLineMark(line: ReviewLine, index: number): string {
    const hasComment = this.getCommentKeysForLine(index).length > 0;
    if (hasComment) return this.theme.fg("borderAccent", "│");
    return " ";
  }

  private toggleCurrentFileReviewed(): void {
    const current = this.getCurrentFileSection();
    if (!current) return;
    if (this.reviewedFiles.has(current.filePath)) {
      this.reviewedFiles.delete(current.filePath);
    } else {
      this.reviewedFiles.add(current.filePath);
    }
    this.tui.requestRender(true);
  }

  private markCurrentDiffReviewed(): void {
    if (!this.onMarkReviewed) return;
    const range = this.getCurrentHunkRange();
    if (!range) return;

    const hunkLines = this.lines.slice(range.start, range.end + 1);
    if (areAllChangedLinesReviewed(hunkLines)) {
      this.reviewedOverlayCount -= clearReviewedOverlay(hunkLines);
    } else {
      this.reviewedOverlayCount += markChangedLinesReviewed(hunkLines);
    }

    const reviewedLines = getReviewedLines(this.lines);
    this.onMarkReviewed(reviewedLines);
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private getCurrentHunkRange(): SelectionBounds | undefined {
    const selectedLine = this.lines[this.selected];
    if (!selectedLine?.filePath || !selectedLine.hunkLabel) return undefined;

    let start = this.selected;
    while (
      start > 0 &&
      this.lines[start - 1]?.filePath === selectedLine.filePath &&
      this.lines[start - 1]?.hunkLabel === selectedLine.hunkLabel
    ) {
      start--;
    }

    const end = this.getHunkEndIndex(this.selected);
    return end == null ? undefined : { start, end };
  }

  private wrapDiffContentSegments(
    content: string,
    prefix: string,
    continuationPrefix: string,
    width: number,
  ): string[] {
    const firstLineWidth = Math.max(1, width - visibleWidth(prefix));
    const continuationWidth = Math.max(
      1,
      width - visibleWidth(continuationPrefix),
    );

    if (!this.lineWrapEnabled) {
      return [`${prefix}${truncateToWidth(content, firstLineWidth)}`];
    }

    const firstSegments = wrapTextWithAnsi(content, firstLineWidth);
    if (firstSegments.length === 0) return [prefix];
    if (firstSegments.length === 1) return [`${prefix}${firstSegments[0]}`];

    const [firstSegment, ...remaining] = firstSegments;
    const wrapped = [`${prefix}${firstSegment}`];
    for (const segment of remaining) {
      for (const continuation of wrapTextWithAnsi(segment, continuationWidth)) {
        wrapped.push(`${continuationPrefix}${continuation}`);
      }
    }
    return wrapped;
  }

  private getContentHeight(): number {
    const terminalRows = this.tui.terminal?.rows ?? 24;
    return Math.max(6, terminalRows - HOST_CHROME_HEIGHT);
  }

  invalidate(): void {
    this.highlightedLineCache.clear();
    this.invalidateAnnotatedRows();
  }

  private invalidateHighlightsForVisibilityChange(): void {
    if (this.search.query) this.highlightedLineCache.clear();
  }

  dispose(): void {
    this.explanationController.dispose();
    this.clearAsk();
  }

  private rebuildLineIndexes(): void {
    this.lineIndexById = new Map();
    this.lines.forEach((line, index) => this.lineIndexById.set(line.id, index));
    this.explanationScopes = buildExplanationScopeIndex(this.lines);
    this.fileIndex = buildReviewFileIndex(this.lines);
    this.fileSidebar = buildReviewFileSidebar(this.fileIndex.sections);
    this.reviewedOverlayCount = this.lines.filter(
      (line) => line.reviewedOverlay,
    ).length;
    this.intralineDiffRanges = buildIntralineDiffRanges(this.lines, (line) =>
      this.getDisplayText(line),
    );
    this.multiSectionFilePaths.clear();
    let displayRow = 0;
    const seenFilePaths = new Set<string>();
    this.unifiedDisplayRowBySection = this.fileIndex.sections.map((section) => {
      if (seenFilePaths.has(section.filePath)) {
        this.multiSectionFilePaths.add(section.filePath);
      } else {
        seenFilePaths.add(section.filePath);
      }
      const start = displayRow;
      displayRow += this.getUnifiedSectionRowCount(section);
      return start;
    });
    this.search = new ReviewSearchState(this.lines, (lineIndex) =>
      this.isLineVisible(lineIndex),
    );
  }

  private reload(): void {
    if (!this.onReload) return;
    const reloaded = this.onReload(this.comments);
    if (!reloaded) return;

    const previousFilePath = this.getCurrentFileSection()?.filePath;
    const previousLine = this.lines[this.selected];
    const { diffRenderMode, lineWrapEnabled } = this.navigation;

    if (
      this.askScope ||
      this.askInputMode ||
      this.explanationController.getAskState()
    ) {
      this.clearAsk();
    }
    this.hideInlineExplanation();
    this.explanationController.clearExplanations();
    this.lines = reloaded.lines;
    this.comments = reloaded.comments;
    this.commentsRevision++;
    this.splitRowsBySection.clear();
    this.invalidate();
    this.rebuildLineIndexes();
    const existingFiles = new Set(
      this.fileIndex.sections.map((section) => section.filePath),
    );
    for (const filePath of this.reviewedFiles) {
      if (!existingFiles.has(filePath)) this.reviewedFiles.delete(filePath);
    }

    const restoredIndex = this.findRestoredLineIndex(
      previousFilePath,
      previousLine?.newLineNumber,
      previousLine?.oldLineNumber,
    );
    this.followSelectionScroll = true;
    this.navigation = new ReviewNavigationState(
      this.lines.length,
      restoredIndex,
    );
    this.navigation.diffRenderMode = diffRenderMode;
    this.navigation.lineWrapEnabled = lineWrapEnabled;
    this.focusedFilePath = this.focusModeEnabled
      ? (this.getCurrentFileSection()?.filePath ??
        this.fileIndex.sections[0]?.filePath)
      : undefined;
    this.ensureSelectedVisible();
    this.tui.requestRender(true);
  }

  private findRestoredLineIndex(
    previousFilePath?: string,
    previousNewLineNumber?: number,
    previousOldLineNumber?: number,
  ): number {
    if (previousFilePath) {
      if (previousNewLineNumber != null) {
        const index = this.lines.findIndex(
          (line) =>
            line.filePath === previousFilePath &&
            line.newLineNumber === previousNewLineNumber,
        );
        if (index >= 0) return index;
      }
      if (previousOldLineNumber != null) {
        const index = this.lines.findIndex(
          (line) =>
            line.filePath === previousFilePath &&
            line.oldLineNumber === previousOldLineNumber,
        );
        if (index >= 0) return index;
      }
      const section = this.fileIndex.sections.find(
        (candidate) => candidate.filePath === previousFilePath,
      );
      if (section) return section.firstCommentableLineIndex;
    }
    const firstCommentable = this.lines.findIndex((line) => line.commentable);
    return firstCommentable >= 0 ? firstCommentable : 0;
  }

  private startAskMode(): void {
    const scope = this.getCurrentHunkScope();
    if (!scope) return;
    this.clearAsk();
    this.askScope = scope;
    this.askAnchorIndex = this.selected;
    this.followSelectionScroll = true;
    this.askInputMode = true;
    this.inlineAnnotationsVisible = true;
    this.editor.setText("");
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private exitAskInputMode(): void {
    this.askInputMode = false;
    this.editor.setText("");
    if (!this.explanationController.getAskState()) {
      this.askScope = undefined;
      this.askAnchorIndex = undefined;
    }
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private clearAsk(): void {
    this.askInputMode = false;
    this.askScope = undefined;
    this.askAnchorIndex = undefined;
    this.explanationController.clearAsk();
    this.editor.setText("");
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private move(delta: number): void {
    const bounds = this.getNavigationBounds();
    if (!bounds || !this.navigation.move(delta, bounds)) return;
    this.followSelectionScroll = true;
    this.tui.requestRender();
  }

  private jumpToBoundary(boundary: "start" | "end"): void {
    const bounds = this.getNavigationBounds();
    if (!bounds) return;
    const result = this.navigation.jumpToIndex(
      boundary === "start" ? bounds.start : bounds.end,
    );
    if (!result.changed) return;
    this.followSelectionScroll = true;
    this.tui.requestRender();
  }

  private jumpFile(direction: 1 | -1): void {
    const files = this.fileIndex.sections;
    if (files.length === 0) return;
    const currentIndex = this.fileIndex.sectionIndexByLine[this.selected] ?? -1;
    const nextIndex =
      currentIndex >= 0
        ? Math.max(0, Math.min(files.length - 1, currentIndex + direction))
        : direction === 1
          ? 0
          : files.length - 1;
    const next = files[nextIndex];
    if (!next) return;
    this.selectFileSection(next);
  }

  // A directory row selects its first file, so every sidebar row is clickable.
  private getSidebarFileAtRow(rowIndex: number): ReviewFileSection | undefined {
    const rows = this.fileSidebar.rows;
    const entry = rows[rowIndex];
    if (entry?.kind === "file") return entry.file;
    if (entry?.kind !== "dir") return undefined;
    const next = rows[rowIndex + 1];
    return next?.kind === "file" ? next.file : undefined;
  }

  private selectFileSection(section: ReviewFileSection): void {
    if (this.focusedFilePath && this.focusedFilePath !== section.filePath) {
      this.focusedFilePath = section.filePath;
      this.invalidateHighlightsForVisibilityChange();
      this.invalidateAnnotatedRows();
    }
    this.followSelectionScroll = true;
    this.navigation.jumpToIndex(section.firstCommentableLineIndex);
    this.tui.requestRender();
  }

  private toggleCurrentFileFocus(): void {
    const current = this.getCurrentFileSection();
    if (!current) return;
    this.focusedFilePath =
      this.focusedFilePath === current.filePath ? undefined : current.filePath;
    this.focusModeEnabled = this.focusedFilePath != null;
    this.followSelectionScroll = true;
    this.ensureSelectedVisible();
    this.invalidateHighlightsForVisibilityChange();
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private toggleFileSidebar(): void {
    this.fileSidebarVisible = !this.fileSidebarVisible;
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private toggleDiffRenderMode(): void {
    this.navigation.toggleDiffRenderMode();
    this.followSelectionScroll = true;
    this.tui.requestRender(true);
  }

  private toggleLineWrap(): void {
    this.navigation.toggleLineWrap();
    this.followSelectionScroll = true;
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private toggleInlineAnnotations(): void {
    this.inlineAnnotationsVisible = !this.inlineAnnotationsVisible;
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private toggleHelp(): void {
    this.helpVisible = !this.helpVisible;
    this.tui.requestRender(true);
  }

  private hideInlineExplanation(): void {
    this.visibleExplanationKeys.clear();
    this.explanationAnchorByScope.clear();
  }

  private toggleExplanationPane(): void {
    const scope = this.getCurrentHunkScope();
    if (!scope) return;

    if (this.visibleExplanationKeys.has(scope.key)) {
      this.visibleExplanationKeys.delete(scope.key);
      this.explanationAnchorByScope.delete(scope.key);
    } else {
      this.visibleExplanationKeys.add(scope.key);
      this.explanationAnchorByScope.set(scope.key, this.selected);
      this.ensureCurrentExplanation();
      if (this.explanationController.isAvailable) {
        for (const key of this.visibleExplanationKeys) {
          if (!this.explanationController.explanations.has(key)) {
            this.visibleExplanationKeys.delete(key);
            this.explanationAnchorByScope.delete(key);
          }
        }
      }
    }

    this.invalidateAnnotatedRows();
    this.followSelectionScroll = true;
    this.tui.requestRender(true);
  }

  private getPageMoveAmount(): number {
    const contentHeight = this.getContentHeight();
    return Math.max(1, Math.floor(contentHeight / 2));
  }

  private extendSelection(delta: number): void {
    const anchorLine = this.navigation.selectionAnchor ?? this.selected;
    const bounds = this.getExtensionBoundsFor(anchorLine);
    if (!bounds || !this.navigation.extendSelection(delta, bounds)) return;
    this.followSelectionScroll = true;
    this.tui.requestRender();
  }

  private clearSelection(): void {
    if (!this.navigation.clearSelection()) return;
    this.tui.requestRender();
  }

  private hasSelection(): boolean {
    return this.navigation.hasSelection();
  }

  private getSelectionBounds(): SelectionBounds | undefined {
    return this.navigation.getSelectionBounds();
  }

  private getActiveCommentSelection(): SelectionBounds | undefined {
    const selection = this.getSelectionBounds();
    if (selection) return selection;
    const line = this.lines[this.selected];
    if (!line?.commentable) return undefined;
    return { start: this.selected, end: this.selected };
  }

  private getSelectionKey(start: number, end: number): string {
    return getSelectionKey(this.lines, start, end);
  }

  private formatSelectionLocation(selection: SelectionBounds): string {
    const startLine = this.lines[selection.start];
    const endLine = this.lines[selection.end];
    if (!startLine || !endLine) return "diff";

    // A draft never spans files, so the end only needs its line numbers.
    return formatCompactLocationRange(startLine, endLine);
  }

  private getCommentForSelection(
    selection: SelectionBounds | undefined,
  ): ReviewComment | undefined {
    if (!selection) return undefined;
    return this.comments.get(
      this.getSelectionKey(selection.start, selection.end),
    );
  }

  private getCommentKeysForLine(index: number): string[] {
    this.ensureCommentLineKeys();
    return this.commentLineKeys.get(index) ?? [];
  }

  private markCommentsChanged(): void {
    this.commentsRevision++;
    this.invalidateAnnotatedRows();
    this.onCommentsChanged?.(this.comments);
  }

  private ensureCommentLineKeys(): void {
    if (this.commentLineKeysRevision === this.commentsRevision) return;

    this.commentLineKeys = buildCommentLineKeys(
      this.comments,
      this.lineIndexById,
    );
    this.commentLineKeysRevision = this.commentsRevision;
  }

  private getPositionText(selectedLine?: ReviewLine): string {
    const visible = this.getVisibleLineIndexes();
    const visiblePosition = Math.max(0, visible.indexOf(this.selected)) + 1;
    const position = `${visiblePosition}/${Math.max(visible.length, 1)}`;
    const file = this.getCurrentFileSection();
    const filePosition = file
      ? `${this.fileIndex.sections.findIndex((section) => section.filePath === file.filePath) + 1}/${this.fileIndex.sections.length}`
      : undefined;
    return selectedLine?.filePath
      ? `${position}${filePosition ? ` • file ${filePosition}` : ""} ${selectedLine.filePath}`
      : position;
  }

  private getFooterText(
    selectedLine?: ReviewLine,
    workspaceSummary?: WorkspaceCommentSummary,
  ): string {
    if (this.search.mode) {
      return `Search: /${this.search.draftQuery} • Enter jump • Esc cancel`;
    }

    const selection = this.getSelectionBounds();
    if (selection && !this.isCommentableRange(selection.start, selection.end)) {
      const count = selection.end - selection.start + 1;
      return `Selected ${count} lines • cannot comment here`;
    }

    const searchStatus = this.search.getStatusText(this.selected);
    if (searchStatus) return searchStatus;

    if (selection) {
      const count = selection.end - selection.start + 1;
      return `Selected ${count} lines`;
    }

    const workspaceText = this.formatWorkspaceSummary(workspaceSummary, false);
    return workspaceText ? workspaceText.slice(3) : "";
  }

  private formatWorkspaceSummary(
    summary?: WorkspaceCommentSummary,
    includeVisible = true,
  ): string {
    if (!summary) return "";

    const parts: string[] = [];
    if (includeVisible && summary.visible > 0)
      parts.push(`${summary.visible} visible persisted`);
    if (summary.hiddenInCurrentFiles > 0) {
      parts.push(`${summary.hiddenInCurrentFiles} hidden in current files`);
    }
    if (summary.elsewhere > 0) parts.push(`${summary.elsewhere} elsewhere`);
    if (summary.stale > 0) parts.push(`${summary.stale} stale`);
    if (summary.orphaned > 0) parts.push(`${summary.orphaned} orphaned`);
    return parts.length > 0 ? ` • ${parts.join(" • ")}` : "";
  }

  private jumpHunk(direction: 1 | -1): void {
    let index = this.selected + direction;
    while (index >= 0 && index < this.lines.length) {
      if (this.isLineVisible(index) && this.lines[index]?.kind === "hunk") {
        this.selected = index;
        this.followSelectionScroll = true;
        this.tui.requestRender();
        return;
      }
      index += direction;
    }
  }

  private deleteAllComments(): void {
    if (this.comments.size === 0) return;
    this.comments.clear();
    this.markCommentsChanged();
    this.tui.requestRender();
  }

  private deleteComment(): void {
    const selection = this.getActiveCommentSelection();
    if (!selection) return;
    if (
      this.comments.delete(this.getSelectionKey(selection.start, selection.end))
    ) {
      this.markCommentsChanged();
    }
    this.tui.requestRender();
  }

  private startGlobalEditMode(): void {
    const existing = this.comments.get(GLOBAL_COMMENT_KEY);
    const line = this.lines[this.selected];
    this.globalCommentContext = line?.filePath
      ? {
          filePath: line.filePath,
          ...(line.hunkLabel ? { hunkLabel: line.hunkLabel } : {}),
        }
      : undefined;
    this.followSelectionScroll = true;
    this.inlineAnnotationsVisible = true;
    this.hideInlineExplanation();
    this.editMode = true;
    this.editingCommentKey = GLOBAL_COMMENT_KEY;
    this.editor.setText(existing?.text ?? "");
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  // Both ends must be commentable and in one file, or `c` has nothing to attach
  // the comment to.
  private isCommentableRange(start: number, end: number): boolean {
    const startLine = this.lines[start];
    const endLine = this.lines[end];
    return Boolean(
      startLine?.commentable &&
      endLine?.commentable &&
      startLine.filePath === endLine.filePath,
    );
  }

  private startEditMode(): void {
    const selection = this.getActiveCommentSelection();
    if (!selection) return;
    if (!this.isCommentableRange(selection.start, selection.end)) return;

    const existing = this.getCommentForSelection(selection);
    this.followSelectionScroll = true;
    this.inlineAnnotationsVisible = true;
    this.hideInlineExplanation();
    this.editMode = true;
    this.editingCommentKey = this.getSelectionKey(
      selection.start,
      selection.end,
    );
    this.editor.setText(existing?.text ?? "");
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private exitEditMode(): void {
    this.editMode = false;
    this.editingCommentKey = undefined;
    this.globalCommentContext = undefined;
    this.editor.setText("");
    this.invalidateAnnotatedRows();
    this.tui.requestRender(true);
  }

  private startSearchMode(): void {
    this.search.start();
    this.tui.requestRender();
  }

  private handleSearchInput(data: string): void {
    const result = this.search.handleInput(data, this.selected);
    if (result.selected != null) this.selected = result.selected;
    this.followSelectionScroll = true;
    this.tui.requestRender();
  }

  private clearSearch(): void {
    this.search.clear();
    this.tui.requestRender();
  }

  private jumpSearch(direction: 1 | -1): void {
    const result = this.search.jump(direction, this.selected);
    if (result.selected != null) this.selected = result.selected;
    this.followSelectionScroll = true;
    this.tui.requestRender();
  }

  private getSectionSplitRows(section: ReviewFileSection): SplitDiffRow[] {
    const cached = this.splitRowsBySection.get(section.startLineIndex);
    if (cached) return cached;

    const rows = buildSplitDiffRows(
      this.lines,
      section.startLineIndex,
      section.endLineIndex,
    );
    this.splitRowsBySection.set(section.startLineIndex, rows);
    return rows;
  }

  private getSelectedDisplayRow(width: number): number {
    if (this.canRenderLazyUnifiedRows()) {
      const resolved = this.resolveLazyUnifiedSectionForLine(this.selected);
      return resolved
        ? Math.max(
            0,
            resolved.sectionStart +
              this.selected -
              resolved.section.startLineIndex +
              1,
          )
        : 0;
    }
    this.getAnnotatedRows(width);
    return this.annotatedRowByLineIndex?.[this.selected] ?? 0;
  }

  private getDisplayRowCount(width: number): number {
    if (this.canRenderLazyUnifiedRows()) {
      if (this.focusedFilePath) {
        const focusedFile = this.getFocusedFileSection();
        return focusedFile ? this.getUnifiedSectionRowCount(focusedFile) : 0;
      }
      const lastSection = this.fileIndex.sections.length - 1;
      if (lastSection < 0) return 0;
      return (
        this.unifiedDisplayRowBySection[lastSection]! +
        this.getUnifiedSectionRowCount(this.fileIndex.sections[lastSection]!)
      );
    }
    return this.getAnnotatedRows(width).length;
  }

  private renderSplitDiffCell(
    cell: SplitDiffCell,
    width: number,
    side: "left" | "right",
    segmentIndex: number,
  ): string {
    const { line, index } = cell;
    const styled =
      this.getSplitDiffCellSegments(cell, width, side)[segmentIndex] ??
      " ".repeat(width);
    const selection = this.getSelectionBounds();
    const inSelection =
      selection != null && index >= selection.start && index <= selection.end;
    if (line.reviewedOverlay) {
      return this.applyReviewedBackground(styled, width);
    }
    if (index === this.selected || inSelection) {
      return this.applySelectedBackground(styled, width);
    }
    return this.applyDiffBackground(line, styled, width);
  }

  private ensureScroll(viewportHeight: number, width: number): void {
    // Passing the current scrollTop as the target row keeps the wheel position
    // and only clamps it; navigation.ensureScroll already clamps.
    this.navigation.ensureScroll(
      viewportHeight,
      this.followSelectionScroll
        ? this.getScrollTargetDisplayRow(width)
        : this.scrollTop,
      this.getDisplayRowCount(width),
    );
  }

  private getScrollTargetDisplayRow(width: number): number {
    if (this.editMode || this.askInputMode) {
      const editorRow = this.getAnnotatedRows(width).findIndex(
        (row) => row.kind === "editor",
      );
      if (editorRow >= 0) return editorRow;
    }

    return this.getSelectedDisplayRow(width);
  }

  private getDisplayText(line: ReviewLine): string {
    const raw =
      line.kind === "add" || line.kind === "remove" || line.kind === "context"
        ? line.text.slice(1)
        : line.text;
    return expandTabs(raw);
  }

  private applyDiffBackground(
    line: ReviewLine,
    styled: string,
    width: number,
  ): string {
    if (line.reviewedOverlay) {
      return this.applyReviewedBackground(styled, width);
    }

    if (line.kind === "add" || line.kind === "remove") {
      return this.applyLineBackground(
        line.kind === "add" ? "toolSuccessBg" : "toolErrorBg",
        styled,
        width,
      );
    }
    return styled;
  }

  private applyReviewedBackground(styled: string, width: number): string {
    const reviewedBg = "\x1b[48;2;38;68;92m";
    return `${reviewedBg}${stripAndRestoreBgAnsi(padToWidth(styled, width), reviewedBg)}\x1b[49m`;
  }

  private applySelectedBackground(styled: string, width: number): string {
    const selectedBgAnsi = this.getThemeBgAnsi("selectedBg");
    const padded = padToWidth(styled, width);
    return this.theme.bg(
      "selectedBg",
      selectedBgAnsi ? stripAndRestoreBgAnsi(padded, selectedBgAnsi) : padded,
    );
  }

  private applyLineBackground(
    token: "toolSuccessBg" | "toolErrorBg",
    styled: string,
    width: number,
  ): string {
    const baseBgAnsi = this.getThemeBgAnsi(token);
    const closed =
      baseBgAnsi && styled.includes("\x1b[48;") ? `${styled}\x1b[49m` : styled;
    const padded = padToWidth(closed, width);
    return this.theme.bg(
      token,
      baseBgAnsi ? restoreBgAfterReset(padded, baseBgAnsi) : padded,
    );
  }

  private getThemeBgAnsi(
    token: "toolSuccessBg" | "toolErrorBg" | "selectedBg",
  ): string | undefined {
    const getter = (this.theme as { getBgAnsi?: (color: string) => string })
      .getBgAnsi;
    return typeof getter === "function"
      ? getter.call(this.theme, token)
      : undefined;
  }

  private renderDiffRowContent(
    line: ReviewLine,
    prefix: string,
    index: number,
  ): string {
    switch (line.kind) {
      case "add":
        return `${this.theme.fg("toolDiffAdded", prefix)}${this.getHighlightedDisplayText(line, index)}`;
      case "remove":
        return `${this.theme.fg("toolDiffRemoved", prefix)}${this.getHighlightedDisplayText(line, index)}`;
      case "context":
        return `${this.theme.fg("toolDiffContext", prefix)}${this.getHighlightedDisplayText(line, index)}`;
      case "hunk":
        return this.theme.fg("accent", `${prefix}${this.getDisplayText(line)}`);
      default:
        return this.theme.fg("muted", `${prefix}${this.getDisplayText(line)}`);
    }
  }

  private getHighlightedDisplayText(line: ReviewLine, index: number): string {
    const code = this.getDisplayText(line);
    if (!code) return code;

    const lang = line.filePath ? getLanguageFromPath(line.filePath) : undefined;
    const cacheKey = `${line.id}\0${lang ?? ""}\0${this.search.getHighlightCacheKey()}\0${code}`;
    const cached = this.highlightedLineCache.get(cacheKey);
    if (cached != null) return cached;

    const searchHighlighted = this.getSearchHighlightedDisplayText(code, index);
    if (searchHighlighted) {
      this.highlightedLineCache.set(cacheKey, searchHighlighted);
      return searchHighlighted;
    }

    let highlighted = code;
    try {
      highlighted = highlightCode(code, lang)[0] ?? code;
    } catch {
      highlighted = code;
    }

    const intralineRange = this.intralineDiffRanges.get(index);
    if (
      intralineRange &&
      (line.kind === "add" || line.kind === "remove") &&
      !code.includes("\x1b")
    ) {
      const baseBgAnsi = this.getThemeBgAnsi(
        line.kind === "add" ? "toolSuccessBg" : "toolErrorBg",
      );
      const accentFgAnsi = (
        this.theme as { getFgAnsi?: (color: string) => string }
      ).getFgAnsi?.(line.kind === "add" ? "success" : "error");
      const intralineBg = deriveIntralineBgAnsi(baseBgAnsi, accentFgAnsi);
      if (intralineBg) {
        highlighted = applyAnsiBgToRange(
          highlighted,
          intralineRange.start,
          intralineRange.end,
          intralineBg,
        );
      }
    }
    this.highlightedLineCache.set(cacheKey, highlighted);
    return highlighted;
  }

  private getSearchHighlightedDisplayText(
    code: string,
    index: number,
  ): string | undefined {
    const matches = this.search.getMatchesForLine(index);
    if (matches.length === 0) return undefined;

    const activeMatch = this.search.getActiveMatch();
    let result = "";
    let cursor = 0;
    for (const match of matches) {
      result += code.slice(cursor, match.start);
      const text = code.slice(match.start, match.end);
      const isActive =
        activeMatch?.lineIndex === match.lineIndex &&
        activeMatch.start === match.start &&
        activeMatch.end === match.end;
      result += isActive
        ? this.theme.bg("selectedBg", this.theme.fg("warning", text))
        : this.theme.bg("selectedBg", this.theme.fg("accent", text));
      cursor = match.end;
    }
    result += code.slice(cursor);
    return result;
  }

  private renderDiffLine(
    line: ReviewLine,
    index: number,
    segmentIndex: number,
    width: number,
    selected: boolean,
    selection?: SelectionBounds,
  ): string {
    const styled =
      this.getDiffRowSegments(line, index, width)[segmentIndex] ??
      " ".repeat(width);
    const inSelection =
      selection != null && index >= selection.start && index <= selection.end;
    if (line.reviewedOverlay) {
      return this.applyReviewedBackground(styled, width);
    }
    if (selected || inSelection) {
      return this.applySelectedBackground(styled, width);
    }
    return this.applyDiffBackground(line, styled, width);
  }

  private ensureCurrentExplanation(): void {
    this.explanationController.ensure(this.getCurrentHunkScope());
  }

  private getCurrentHunkScope(): ExplanationScope | undefined {
    return this.explanationScopes[this.selected];
  }
}

function expandTabs(text: string, tabSize = 4): string {
  let result = "";
  let col = 0;
  for (const char of text) {
    if (char === "\t") {
      const spaces = tabSize - (col % tabSize);
      result += " ".repeat(spaces);
      col += spaces;
    } else {
      result += char;
      col++;
    }
  }
  return result;
}

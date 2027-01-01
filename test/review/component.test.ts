import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CURSOR_MARKER, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { ReviewComponent } from "../../src/review/component.ts";
import {
  buildCommentFromSelection,
  buildGlobalComment,
} from "../../src/review/comments.ts";
import type { DiffExplainer } from "../../src/explanation/explainer.ts";
import type {
  PersistedAsk,
  ReviewComment,
  ReviewLine,
  ReviewReloadResult,
  ReviewTheme,
  ReviewTui,
} from "../../src/review/types.ts";

function mouseEvent(
  overrides: Partial<TuiMouseEvent> & Pick<TuiMouseEvent, "type" | "x" | "y">,
): TuiMouseEvent {
  return {
    button: overrides.type === "wheel" ? "none" : "left",
    screenX: overrides.x,
    screenY: overrides.y,
    width: 100,
    height: 24,
    shift: false,
    alt: false,
    ctrl: false,
    ...(overrides.type === "click" ? { clickCount: 1 } : {}),
    ...overrides,
  };
}
function buildLines(count: number): ReviewLine[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `line-${index}`,
    kind: "context",
    text: ` line ${index}`,
    filePath: "src/example.ts",
    oldLineNumber: index + 1,
    newLineNumber: index + 1,
    commentable: true,
    hunkLabel: "@@ -1,40 +1,40 @@",
  }));
}

function buildMultiFileLines(): ReviewLine[] {
  return [
    {
      id: "a-meta",
      kind: "meta",
      text: "diff --git a/a.ts b/a.ts",
      filePath: "src/a.ts",
      commentable: false,
    },
    {
      id: "a-hunk",
      kind: "hunk",
      text: "@@ -1 +1 @@",
      filePath: "src/a.ts",
      commentable: false,
      hunkLabel: "@@ -1 +1 @@",
    },
    {
      id: "a-line",
      kind: "context",
      text: " alpha",
      filePath: "src/a.ts",
      oldLineNumber: 1,
      newLineNumber: 1,
      commentable: true,
      hunkLabel: "@@ -1 +1 @@",
    },
    {
      id: "b-meta",
      kind: "meta",
      text: "diff --git a/b.ts b/b.ts",
      filePath: "src/b.ts",
      commentable: false,
    },
    {
      id: "b-hunk",
      kind: "hunk",
      text: "@@ -1 +1 @@",
      filePath: "src/b.ts",
      commentable: false,
      hunkLabel: "@@ -1 +1 @@",
    },
    {
      id: "b-line",
      kind: "context",
      text: " beta",
      filePath: "src/b.ts",
      oldLineNumber: 1,
      newLineNumber: 1,
      commentable: true,
      hunkLabel: "@@ -1 +1 @@",
    },
  ];
}

// Sidebar entry drawn at viewport row `row` for the current 100x24 render.
function sidebarRowAt(component: ReviewComponent, row: number) {
  const height = (component as any).getContentHeight();
  const section = (component as any).getSidebarCurrentSection(height, 75);
  const scrollTop = (component as any).getFileSidebarScrollTop(section, height);
  return (component as any).fileSidebar.rows[scrollTop + row];
}

function buildManyFiles(count: number): ReviewLine[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `f-${index}`,
    kind: "context",
    text: ` line ${index}`,
    filePath: `file-${index}.ts`,
    oldLineNumber: 1,
    newLineNumber: 1,
    commentable: true,
    hunkLabel: "@@ -1 +1 @@",
  }));
}

function createComponent(
  lines: ReviewLine[],
  options: {
    explainer?: DiffExplainer;
    cachedAsk?: PersistedAsk;
    onAskChanged?: (ask?: PersistedAsk) => void;
    done?: (
      result: { action: "submit"; comments: any[] } | { action: "cancel" },
    ) => void;
    theme?: ReviewTheme;
    onMarkReviewed?: (reviewedLines: ReviewLine[]) => void;
    onReload?: (
      currentComments: Map<string, ReviewComment>,
    ) => ReviewReloadResult | undefined;
    renderRequests?: boolean[];
  } = {},
): ReviewComponent {
  const tui: ReviewTui = {
    requestRender: (force) => options.renderRequests?.push(force ?? false),
    terminal: { rows: 24, columns: 100 },
  };
  const theme: ReviewTheme =
    options.theme ??
    ({
      fg: (_token, text) => text,
      bg: (_token, text) => text,
    } as ReviewTheme);

  return new ReviewComponent(
    tui,
    theme,
    "test diff",
    lines,
    new Map(),
    options.done ?? (() => undefined),
    options.explainer,
    undefined,
    undefined,
    undefined,
    options.cachedAsk,
    options.onAskChanged,
    undefined,
    options.onMarkReviewed,
    options.onReload,
  );
}

describe("ReviewComponent", () => {
  it("clears all review comments with X, including other files and the overall comment", () => {
    const lines = buildMultiFileLines();
    const component = createComponent(lines);
    const state = component as any;
    const comments = [
      buildCommentFromSelection(lines, { start: 2, end: 2 }, "first"),
      buildCommentFromSelection(lines, { start: 1, end: 2 }, "range"),
      buildCommentFromSelection(lines, { start: 5, end: 5 }, "other file"),
      buildGlobalComment("overall"),
    ];
    for (const comment of comments) state.comments.set(comment.id, comment);
    let changes = 0;
    state.onCommentsChanged = () => changes++;
    state.selected = 0;
    component.render(100);

    component.handleInput("X");

    assert.equal(state.comments.size, 0);
    assert.equal(changes, 1);
    assert.equal(state.commentsRevision, 1);
    assert.ok(!component.render(100).some((row) => row.includes("first")));

    component.handleInput("X");
    assert.equal(changes, 1);
    assert.equal(state.commentsRevision, 1);
  });

  it("ignores X when there are no comments", () => {
    const component = createComponent([]);
    assert.doesNotThrow(() => component.handleInput("X"));
    assert.equal((component as any).commentsRevision, 0);
  });

  it("treats X as text when editing a comment", () => {
    const component = createComponent(buildLines(3));
    component.handleInput("c");
    component.handleInput("X");
    assert.equal((component as any).editor.getText(), "X");
    assert.equal((component as any).commentsRevision, 0);
  });

  it("supports PgUp and PgDown in the diff view", () => {
    const component = createComponent(buildLines(40));
    const page = Math.floor((component as any).getContentHeight() / 2);

    (component as any).selected = 10;
    component.handleInput("\x1b[5~");
    assert.equal((component as any).selected, 10 - page);

    component.handleInput("\x1b[6~");
    assert.equal((component as any).selected, 10);
  });

  it("navigates unfocused lines without building a visible-line index", () => {
    const component = createComponent(buildLines(40));
    const state = component as any;

    component.handleInput("f");
    state.selected = 10;
    state.getVisibleLineIndexes = () => {
      throw new Error("unfocused navigation should use direct line indexes");
    };

    component.handleInput("j");
    assert.equal(state.selected, 11);
    component.handleInput("k");
    assert.equal(state.selected, 10);
    component.handleInput("\x1b[6~");
    assert.equal(state.selected, 10 + Math.floor(state.getContentHeight() / 2));
    component.handleInput("g");
    assert.equal(state.selected, 0);
    component.handleInput("J");
    assert.equal(state.selected, 1);
    component.handleInput("K");
    assert.equal(state.selected, 0);
    component.handleInput("G");
    assert.equal(state.selected, 39);

    component.handleInput("j");
    assert.equal(state.selected, 39);
    component.handleInput("\x1b[6~");
    assert.equal(state.selected, 39);

    state.selected = 0;
    component.handleInput("k");
    assert.equal(state.selected, 0);
    component.handleInput("\x1b[5~");
    assert.equal(state.selected, 0);

    state.navigation.clearSelection();
    state.selected = 38;
    component.handleInput("J");
    assert.equal(state.selected, 39);
    component.handleInput("J");
    assert.equal(state.selected, 39);

    state.navigation.clearSelection();
    state.selected = 1;
    component.handleInput("K");
    assert.equal(state.selected, 0);
    component.handleInput("K");
    assert.equal(state.selected, 0);
  });

  it("lazily builds only visible rows in default focused unified mode", () => {
    const component = createComponent(buildLines(100));

    let output = component.render(100).join("\n");
    assert.equal((component as any).annotatedRows, undefined);
    assert.ok((component as any).highlightedLineCache.size < 100);
    assert.match(output, /src\/example\.ts.*\[focused\]/);
    assert.match(output, / line 0/);

    component.handleInput("G");
    output = component.render(100).join("\n");
    assert.equal((component as any).annotatedRows, undefined);
    assert.match(output, / line 99/);
  });

  it("renders all matching sections when a focused file spans non-contiguous sections", () => {
    const base = buildMultiFileLines();
    const lines = [
      ...base,
      {
        id: "a-second-meta",
        kind: "meta" as const,
        text: "diff --git a/a.ts b/a.ts",
        filePath: "src/a.ts",
        commentable: false,
      },
      {
        id: "a-second-line",
        kind: "add" as const,
        text: "+omega",
        filePath: "src/a.ts",
        newLineNumber: 20,
        commentable: true,
        hunkLabel: "@@ -20 +20 @@",
      },
    ];
    const component = createComponent(lines);

    const output = component.render(100).join("\n");
    assert.match(output, /alpha/);
    assert.match(output, /20 omega/);
    assert.doesNotMatch(output, /beta/);
  });

  it("builds split diff rows lazily per focused file section", () => {
    const component = createComponent(buildMultiFileLines());

    component.handleInput("v");
    let output = component.render(100).join("\n");
    assert.equal((component as any).splitRowsBySection.size, 1);
    assert.match(output, /alpha/);
    assert.doesNotMatch(output, /beta/);

    component.handleInput("]");
    output = component.render(100).join("\n");
    assert.equal((component as any).splitRowsBySection.size, 2);
    assert.match(output, /beta/);
    assert.doesNotMatch(output, /alpha/);
  });

  it("reuses cached annotated rows while navigating with an explanation open", async () => {
    let emitDelta: ((delta: string) => void) | undefined;
    let resolveExplain: ((text: string) => void) | undefined;
    const component = createComponent(buildLines(6), {
      explainer: {
        explain: (_scope, _question, callbacks) => {
          emitDelta = callbacks?.onDelta;
          return new Promise<string>((resolve) => {
            resolveExplain = resolve;
          });
        },
      },
    });

    component.handleInput("?");
    component.render(100);
    const firstRows = (component as any).annotatedRows;
    assert.ok(firstRows);

    component.handleInput("j");
    component.render(100);
    assert.equal((component as any).annotatedRows, firstRows);

    emitDelta?.("streaming explanation");
    const updatedOutput = component.render(100).join("\n");
    const streamingRows = (component as any).annotatedRows;
    assert.notEqual(streamingRows, firstRows);
    assert.match(updatedOutput, /streaming explanation/);

    resolveExplain?.("final explanation");
    await Promise.resolve();
    const finalOutput = component.render(100).join("\n");
    assert.notEqual((component as any).annotatedRows, streamingRows);
    assert.match(finalOutput, /final explanation/);
    component.dispose();
  });

  it("closes a superseded loading explanation pane when opening another hunk", () => {
    const component = createComponent(buildMultiFileLines(), {
      explainer: {
        explain: () => new Promise<string>(() => undefined),
      },
    });

    component.handleInput("?");
    assert.equal((component as any).visibleExplanationKeys.size, 1);

    component.handleInput("]");
    component.handleInput("?");
    assert.equal((component as any).visibleExplanationKeys.size, 1);
    component.handleInput("f");
    const output = component.render(100).join("\n");
    assert.doesNotMatch(output, /No explanation generated yet\./);
    component.dispose();
  });

  it("lazily builds only visible rows in unfocused unified mode", () => {
    const component = createComponent(buildLines(100));

    component.handleInput("f");
    component.render(100);

    assert.equal((component as any).annotatedRows, undefined);
    assert.ok((component as any).highlightedLineCache.size < 100);
  });

  it("renders all visible multi-file rows in lazy unified mode", () => {
    const component = createComponent(buildMultiFileLines());

    component.handleInput("f");
    const output = component.render(100).join("\n");

    assert.equal((component as any).annotatedRows, undefined);
    assert.match(output, /src\/a\.ts/);
    assert.match(output, / alpha/);
    assert.match(output, /src\/b\.ts/);
    assert.match(output, / beta/);
  });

  it("renders the ask editor inline at the selected line", () => {
    const component = createComponent(buildLines(6));

    (component as any).selected = 1;
    component.handleInput("a");
    const output = component.render(100);

    const selectedLineRow = output.findIndex((line) =>
      line.includes(" line 1"),
    );
    const nextLineRow = output.findIndex((line) => line.includes(" line 2"));
    const askRow = output.findIndex((line) =>
      line.includes("Ask about this hunk"),
    );

    assert.ok(selectedLineRow >= 0);
    assert.ok(askRow > selectedLineRow);
    assert.ok(askRow < nextLineRow);
  });

  it("renders the explanation pane inline at the selected line", () => {
    const component = createComponent(buildLines(6));

    (component as any).selected = 1;
    component.handleInput("?");
    const output = component.render(100);

    const selectedLineRow = output.findIndex((line) =>
      line.includes(" line 1"),
    );
    const nextLineRow = output.findIndex((line) => line.includes(" line 2"));
    const explanationRow = output.findIndex((line) =>
      line.includes("✨ Explanation"),
    );

    assert.ok(selectedLineRow >= 0);
    assert.ok(explanationRow > selectedLineRow);
    assert.ok(explanationRow < nextLineRow);
  });

  it("keeps ask answers pinned to the original line", async () => {
    const component = createComponent(buildLines(6), {
      explainer: { explain: async () => "answer" },
    });

    (component as any).selected = 1;
    component.handleInput("a");
    (component as any).editor.onSubmit?.("why?");
    await new Promise((resolve) => setTimeout(resolve, 0));

    (component as any).selected = 2;
    const output = component.render(100);

    const originalLineRow = output.findIndex((line) =>
      line.includes(" line 1"),
    );
    const movedToLineRow = output.findIndex((line) => line.includes(" line 2"));
    const answerRow = output.findIndex((line) => line.includes("💬 Answer"));

    assert.ok(answerRow > originalLineRow);
    assert.ok(answerRow < movedToLineRow);
  });

  it("keeps explanations pinned to the original line", () => {
    const component = createComponent(buildLines(6));

    (component as any).selected = 1;
    component.handleInput("?");
    (component as any).selected = 2;
    const output = component.render(100);

    const originalLineRow = output.findIndex((line) =>
      line.includes(" line 1"),
    );
    const movedToLineRow = output.findIndex((line) => line.includes(" line 2"));
    const explanationRow = output.findIndex((line) =>
      line.includes("✨ Explanation"),
    );

    assert.ok(explanationRow > originalLineRow);
    assert.ok(explanationRow < movedToLineRow);
  });

  it("restores a cached ask answer inline", () => {
    const component = createComponent(buildLines(6), {
      cachedAsk: {
        scopeKey: "hunk:src/example.ts:@@ -1,40 +1,40 @@:0:5",
        anchorLineId: "line-1",
        text: "cached answer",
      },
    });

    const output = component.render(100);
    const lineRow = output.findIndex((line) => line.includes(" line 1"));
    const answerRow = output.findIndex((line) => line.includes("💬 Answer"));

    assert.ok(answerRow > lineRow);
  });

  it("persists ask answers when they complete", async () => {
    let persistedAsk: PersistedAsk | undefined;
    const component = createComponent(buildLines(6), {
      explainer: { explain: async () => "answer" },
      onAskChanged: (ask) => {
        persistedAsk = ask;
      },
    });

    (component as any).selected = 1;
    component.handleInput("a");
    (component as any).editor.onSubmit?.("why?");
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(persistedAsk, {
      scopeKey: "hunk:src/example.ts:@@ -1,40 +1,40 @@:0:5",
      anchorLineId: "line-1",
      text: "answer",
    });
  });

  it("highlights the active search match within the line", () => {
    const theme: ReviewTheme = {
      fg: (token, text) => `<fg:${token}>${text}</fg:${token}>`,
      bg: (token, text) => `<bg:${token}>${text}</bg:${token}>`,
    } as ReviewTheme;

    const highlightedComponent = new ReviewComponent(
      { requestRender: () => undefined, terminal: { rows: 24, columns: 200 } },
      theme,
      "test diff",
      [
        {
          id: "match-line",
          kind: "context",
          text: " needle here needle",
          filePath: "src/example.ts",
          oldLineNumber: 1,
          newLineNumber: 1,
          commentable: true,
        },
      ],
      new Map(),
      () => undefined,
    );

    highlightedComponent.handleInput("t");
    (highlightedComponent as any).search.query = "needle";
    (highlightedComponent as any).search.jump(1, 0);
    const output = highlightedComponent.render(200).join("\n");

    assert.match(output, /<fg:warning>needle/);
    assert.match(output, /<fg:accent>needle/);
  });

  it("renders reviewed lines with a muted blue background", () => {
    const component = createComponent(
      [
        {
          id: "turn-meta",
          kind: "meta",
          text: "diff --git a/src/example.ts b/src/example.ts",
          filePath: "src/example.ts",
          commentable: false,
          reviewedOverlay: true,
        },
        {
          id: "turn-line",
          kind: "add",
          text: "+const changed = true;",
          filePath: "src/example.ts",
          newLineNumber: 1,
          commentable: true,
          reviewedOverlay: true,
        },
      ],
      {
        theme: {
          fg: (token, text) => `<fg:${token}>${text}</fg:${token}>`,
          bg: (token, text) => `<bg:${token}>${text}</bg:${token}>`,
        } as ReviewTheme,
      },
    );

    (component as any).selected = 0;
    const output = component.render(100).join("\n");
    for (const line of (component as any).lines) {
      Object.defineProperty(line, "reviewedOverlay", {
        configurable: true,
        get: () => {
          throw new Error("header rendering should use the cached count");
        },
      });
    }

    assert.match((component as any).getHeaderText(), /2 reviewed/);
    assert.match(output, /\x1b\[48;2;38;68;92m/);
    assert.doesNotMatch(output, /<bg:toolSuccessBg>/);
  });

  it("toggles the current hunk as reviewed with M", () => {
    let persisted: ReviewLine[] = [];
    const component = createComponent(
      [
        {
          id: "hunk-1",
          kind: "hunk",
          text: "@@ -1 +1 @@",
          filePath: "src/example.ts",
          commentable: false,
          hunkLabel: "@@ -1 +1 @@",
          reviewedOverlay: true,
        },
        {
          id: "changed-line-1",
          kind: "add",
          text: "+const changed = true;",
          filePath: "src/example.ts",
          newLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "hunk-2",
          kind: "hunk",
          text: "@@ -5 +5 @@",
          filePath: "src/example.ts",
          commentable: false,
          hunkLabel: "@@ -5 +5 @@",
        },
        {
          id: "changed-line-2",
          kind: "add",
          text: "+const other = true;",
          filePath: "src/example.ts",
          newLineNumber: 5,
          commentable: true,
          hunkLabel: "@@ -5 +5 @@",
        },
      ],
      {
        onMarkReviewed: (reviewedLines) => {
          persisted = reviewedLines;
        },
      },
    );

    component.handleInput("M");

    assert.match((component as any).getHeaderText(), /2 reviewed/);
    assert.equal((component as any).lines[1].reviewedOverlay, true);
    assert.equal((component as any).lines[3].reviewedOverlay, undefined);
    assert.deepEqual(
      persisted.map((line) => line.id),
      ["changed-line-1"],
    );

    component.handleInput("M");

    assert.doesNotMatch((component as any).getHeaderText(), /reviewed/);
    assert.equal((component as any).lines[1].reviewedOverlay, false);
    assert.deepEqual(persisted, []);
  });

  it("focuses the current file by default and toggles back to all files with f", () => {
    const component = createComponent(buildMultiFileLines());

    (component as any).selected = 2;
    component.handleInput("t");
    let output = component.render(100).join("\n");

    assert.match(output, /src\/a\.ts/);
    assert.doesNotMatch(output, /src\/b\.ts/);
    assert.match(output, /\[focused\]/);

    component.handleInput("f");
    output = component.render(100).join("\n");
    assert.match(output, /src\/a\.ts/);
    assert.match(output, /src\/b\.ts/);
    assert.doesNotMatch(output, /\[focused\]/);
  });

  it("exits directly on Esc while in default focus mode", () => {
    const results: unknown[] = [];
    const component = createComponent(buildMultiFileLines(), {
      done: (result) => results.push(result),
    });

    assert.equal((component as any).focusedFilePath, "src/a.ts");
    component.handleInput("\x1b");

    assert.deepEqual(results, [{ action: "cancel" }]);
    assert.equal((component as any).focusedFilePath, "src/a.ts");
  });

  it("moves selection into the first file section when leading lines have no filePath", () => {
    const component = createComponent([
      {
        id: "preamble",
        kind: "meta",
        text: "commit header",
        commentable: false,
      },
      {
        id: "file-meta",
        kind: "meta",
        text: "diff --git a/a.ts b/a.ts",
        filePath: "src/a.ts",
        commentable: false,
      },
    ]);

    assert.equal((component as any).focusedFilePath, "src/a.ts");
    assert.equal((component as any).selected, 1);

    component.handleInput("f");
    assert.equal((component as any).focusedFilePath, undefined);
  });

  it("keeps boundary and selection navigation inside the focused file", () => {
    const component = createComponent(buildMultiFileLines());
    const state = component as any;

    state.selected = 2;
    state.getVisibleLineIndexes = () => {
      throw new Error("focused navigation should use section bounds");
    };

    component.handleInput("g");
    assert.equal(state.selected, 0);
    component.handleInput("G");
    assert.equal(state.selected, 2);
    component.handleInput("K");
    assert.equal(state.selected, 1);
    component.handleInput("J");
    assert.equal(state.selected, 2);
  });

  it("jumps between files with bracket keys", () => {
    const component = createComponent(buildMultiFileLines());

    (component as any).selected = 2;
    component.handleInput("]");
    assert.equal((component as any).selected, 5);

    component.handleInput("[");
    assert.equal((component as any).selected, 2);
  });

  for (const focused of [false, true]) {
    it(`switches files with Chinese bracket keys with focus ${focused}`, () => {
      const component = createComponent(buildMultiFileLines());
      (component as any).selected = 2;
      if (!focused) component.handleInput("f");

      component.handleInput("】");
      assert.equal((component as any).selected, 5);
      assert.equal(
        (component as any).focusedFilePath,
        focused ? "src/b.ts" : undefined,
      );

      component.handleInput("【");
      assert.equal((component as any).selected, 2);
      assert.equal(
        (component as any).focusedFilePath,
        focused ? "src/a.ts" : undefined,
      );
    });
  }

  it("uses an incremental render when jumping between files", () => {
    const renderRequests: boolean[] = [];
    const component = createComponent(buildMultiFileLines(), {
      renderRequests,
    });

    (component as any).selected = 2;
    component.handleInput("]");

    assert.equal(renderRequests.at(-1), false);
  });

  it("jumps between files while keeping file focus", () => {
    const component = createComponent(buildMultiFileLines());

    (component as any).selected = 2;
    component.handleInput("]");

    assert.equal((component as any).selected, 5);
    assert.equal((component as any).focusedFilePath, "src/b.ts");

    component.handleInput("t");
    const output = component.render(100).join("\n");
    assert.match(output, /src\/b\.ts/);
    assert.doesNotMatch(output, /src\/a\.ts/);
    assert.match(output, /\[focused\]/);
  });

  it("switches the focused file with bracket keys", () => {
    const component = createComponent(buildMultiFileLines());

    (component as any).selected = 2;
    component.handleInput("t");
    component.handleInput("]");

    assert.equal((component as any).selected, 5);
    let output = component.render(100).join("\n");
    assert.doesNotMatch(output, /src\/a\.ts/);
    assert.match(output, /src\/b\.ts/);
    assert.match(output, /\[focused\]/);

    component.handleInput("[");
    assert.equal((component as any).selected, 2);
    output = component.render(100).join("\n");
    assert.match(output, /src\/a\.ts/);
    assert.doesNotMatch(output, /src\/b\.ts/);
  });

  it("keeps syntax highlighting cached when switching focused files", () => {
    const component = createComponent(buildMultiFileLines());

    component.handleInput("f");
    component.render(100);
    const cache = (component as any).highlightedLineCache as Map<
      string,
      string
    >;
    const initialSize = cache.size;

    (component as any).selected = 2;
    component.handleInput("f");
    component.handleInput("]");
    component.render(100);

    assert.equal(cache.size, initialSize);
  });

  it("caches focused rows while navigating without rebuilding visible indexes", () => {
    const component = createComponent(buildMultiFileLines());

    (component as any).selected = 2;
    component.render(100);
    const cachedRows = (component as any).annotatedRows;
    (component as any).getVisibleLineIndexes = () => {
      throw new Error(
        "focused navigation should not build visible line indexes",
      );
    };
    (component as any).fileIndex.sections.find = () => {
      throw new Error("focused navigation should use the selected section");
    };
    (component as any).fileIndex.sections.findIndex = () => {
      throw new Error("file navigation should use the selected section index");
    };
    component.handleInput("k");
    assert.equal((component as any).selected, 1);
    component.render(100);

    assert.strictEqual((component as any).annotatedRows, cachedRows);
  });

  it("uses the selected section index when jumping between files", () => {
    const component = createComponent(buildMultiFileLines());

    (component as any).selected = 2;
    (component as any).fileIndex.sections.findIndex = () => {
      throw new Error("file navigation should not scan sections");
    };

    component.handleInput("]");

    assert.equal((component as any).selected, 5);
  });

  it("sizes the file sidebar within its minimum and maximum widths", () => {
    const component = createComponent(buildMultiFileLines());

    assert.equal((component as any).getFileSidebarWidth(59), 0);
    assert.equal((component as any).getFileSidebarWidth(60), 20);
    assert.equal((component as any).getFileSidebarWidth(120), 30);
    assert.equal((component as any).getFileSidebarWidth(160), 40);
    assert.equal((component as any).getFileSidebarWidth(200), 50);
    assert.equal((component as any).getFileSidebarWidth(240), 50);
  });

  it("groups long paths by directory so filenames stay visible in narrow and wide sidebars", () => {
    const longPath = `src/${"nested/".repeat(12)}file.ts`;
    const lines = buildMultiFileLines().map((line) => ({
      ...line,
      filePath: longPath,
    }));
    const component = createComponent(lines);

    const narrowSidebar = (component as any)
      .renderFileSidebar(24, 2, 76)
      .join("\n");
    assert.match(narrowSidebar, /^…\/nested\/nested\/nested\/\s*$/m);
    assert.match(narrowSidebar, /^  file\.ts\s+\+0 -0 \*$/m);

    const wideSidebar = (component as any)
      .renderFileSidebar(60, 2, 40)
      .join("\n");
    assert.match(
      wideSidebar,
      /^…\/nested\/nested\/nested\/nested\/nested\/nested\/nested\/nested\/\s*$/m,
    );
    assert.match(wideSidebar, /^  file\.ts\s+\+0 -0 \*$/m);

    const longNameLines = buildMultiFileLines().map((line) => ({
      ...line,
      filePath: "src/very-long-component-filename.tsx",
    }));
    const longNameSidebar = (createComponent(longNameLines) as any)
      .renderFileSidebar(24, 2, 76)
      .join("\n");
    assert.match(longNameSidebar, /^  very-long-com.*….* \+0 -0 \*$/m);
    assert.doesNotMatch(longNameSidebar, /\.\.\./);
  });

  it("renders a toggleable file sidebar with the current file highlighted", () => {
    const component = createComponent(buildMultiFileLines(), {
      theme: {
        fg: (_token, text) => text,
        bg: (token, text) => `<bg:${token}>${text}</bg:${token}>`,
      } as ReviewTheme,
    });

    (component as any).selected = 2;
    let output = component.render(100).join("\n");
    assert.match(output, /^src\//m);
    assert.match(output, /<bg:selectedBg>  a\.ts\s+\+0 -0 \*<\/bg:selectedBg>/);
    assert.match(output, /^  b\.ts\s+\+0 -0/m);
    assert.doesNotMatch(output, /Files/);
    assert.match(output, /<bg:selectedBg> src\/a\.ts  \+0 -0/);

    component.handleInput("]");
    output = component.render(100).join("\n");
    assert.match(output, /<bg:selectedBg>  b\.ts\s+\+0 -0 \*<\/bg:selectedBg>/);
  });

  it("toggles a green reviewed checkmark on the current file in the sidebar with m", () => {
    const component = createComponent(buildMultiFileLines(), {
      theme: {
        fg: (token, text) =>
          token === "success" ? `\x1b[32m${text}\x1b[39m` : text,
        bg: (token, text) => `<bg:${token}>${text}</bg:${token}>`,
      } as ReviewTheme,
    });

    (component as any).selected = 2;
    component.handleInput("m");
    let output = component.render(100).join("\n");
    assert.match(output, /  \x1b\[32m✓\x1b\[39m a\.ts\s+/);
    assert.doesNotMatch(output, /  \x1b\[32m✓\x1b\[39m b\.ts\s+/);

    component.handleInput("]");
    output = component.render(100).join("\n");
    assert.match(output, /  \x1b\[32m✓\x1b\[39m a\.ts\s+/);

    component.handleInput("[");
    component.handleInput("m");
    output = component.render(100).join("\n");
    assert.doesNotMatch(output, /\x1b\[32m✓\x1b\[39m/);
  });

  it("renders intraline highlight and restores base background on paired lines", () => {
    const addBg = "\x1b[48;2;40;60;40m";
    const removeBg = "\x1b[48;2;60;40;40m";
    const component = createComponent(
      [
        {
          id: "h1",
          kind: "hunk",
          text: "@@ -1 +1 @@",
          filePath: "src/a.ts",
          commentable: false,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "r1",
          kind: "remove",
          text: "-const foo = bar();",
          filePath: "src/a.ts",
          oldLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "a1",
          kind: "add",
          text: "+const foo = baz();",
          filePath: "src/a.ts",
          newLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
      ],
      {
        theme: {
          fg: (_token: string, text: string) => text,
          bg: (token: string, text: string) =>
            `<bg:${token}>${text}</bg:${token}>`,
          getBgAnsi: (token: string) =>
            token === "toolSuccessBg" ? addBg : removeBg,
        } as unknown as ReviewTheme,
      },
    );

    (component as any).selected = 0;
    const output = component.render(100).join("\n");
    assert.match(
      output,
      /\x1b\[48;2;87;103;87m[\s\S]*z[\s\S]*\x1b\[48;2;40;60;40m/,
    );
    assert.match(
      output,
      /\x1b\[48;2;103;87;87m[\s\S]*r[\s\S]*\x1b\[48;2;60;40;40m/,
    );

    (component as any).selected = 1;
    const selectedOutput = component.render(100).join("\n");
    assert.doesNotMatch(selectedOutput, /\x1b\[48;2;103;87;87m/);

    (component as any).lines[1].reviewedOverlay = true;
    const reviewedOutput = component.render(100).join("\n");
    assert.doesNotMatch(reviewedOutput, /\x1b\[48;2;103;87;87m/);
    assert.match(reviewedOutput, /\x1b\[48;2;38;68;92m/);
  });

  it("closes intraline background before wrap padding and strips compound SGR on reviewed lines", () => {
    const addBg = "\x1b[48;2;40;60;40m";
    const removeBg = "\x1b[48;2;60;40;40m";
    const component = createComponent(
      [
        {
          id: "h1",
          kind: "hunk",
          text: "@@ -1 +1 @@",
          filePath: "src/a.ts",
          commentable: false,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "r1",
          kind: "remove",
          text: "-const msg = 'OLD_WORD_ONE OLD_WORD_TWO OLD_WORD_THREE';",
          filePath: "src/a.ts",
          oldLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "a1",
          kind: "add",
          text: "+const msg = 'NEW_WORD_ONE NEW_WORD_TWO NEW_WORD_THREE';",
          filePath: "src/a.ts",
          newLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
      ],
      {
        theme: {
          fg: (_token: string, text: string) => text,
          bg: (token: string, text: string) =>
            `<bg:${token}>${text}</bg:${token}>`,
          getBgAnsi: (token: string) =>
            token === "toolSuccessBg" ? addBg : removeBg,
        } as unknown as ReviewTheme,
      },
    );

    component.handleInput("w");
    const wrapped = component.render(52).join("\n");
    assert.doesNotMatch(wrapped, /\x1b\[48;2;103;87;87m[^\x1b]* {2,}\x1b\[49m/);

    (component as any).lines[1].reviewedOverlay = true;
    const reviewedWrapped = component.render(52).join("\n");
    assert.doesNotMatch(reviewedWrapped, /48;2;103;87;87/);
    assert.match(reviewedWrapped, /\x1b\[48;2;38;68;92m/);
  });

  it("does not emit trailing 49m reset when theme omits getBgAnsi", () => {
    const component = createComponent(
      [
        {
          id: "h1",
          kind: "hunk",
          text: "@@ -1 +1 @@",
          filePath: "src/a.ts",
          commentable: false,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "r1",
          kind: "remove",
          text: "-const foo = bar();",
          filePath: "src/a.ts",
          oldLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
        {
          id: "a1",
          kind: "add",
          text: "+const foo = baz();",
          filePath: "src/a.ts",
          newLineNumber: 1,
          commentable: true,
          hunkLabel: "@@ -1 +1 @@",
        },
      ],
      {
        theme: {
          fg: (_token: string, text: string) => text,
          bg: (token: string, text: string) =>
            `<bg:${token}>${text}</bg:${token}>`,
        } as ReviewTheme,
      },
    );

    const output = component.render(80).join("\n");
    assert.doesNotMatch(output, /\x1b\[49m {2,}<\/bg:/);
  });

  it("prunes deleted files from reviewedFiles on reload", () => {
    let lines = buildMultiFileLines();
    const component = createComponent(lines, {
      onReload: () => ({
        lines: lines.slice(3),
        comments: new Map(),
      }),
    });

    (component as any).selected = 2;
    component.handleInput("m");
    assert.equal((component as any).reviewedFiles.has("src/a.ts"), true);

    component.handleInput("r");
    assert.equal((component as any).reviewedFiles.has("src/a.ts"), false);
  });

  it("toggles line wrap for long diff lines", () => {
    const component = createComponent([
      {
        id: "long-line",
        kind: "context",
        text: ` ${"x".repeat(80)}`,
        filePath: "src/example.ts",
        oldLineNumber: 1,
        newLineNumber: 1,
        commentable: true,
        hunkLabel: "@@ -1 +1 @@",
      },
    ]);

    const unwrappedRows = (component as any)
      .getAnnotatedRows(30)
      .filter((row: any) => row.kind === "diff" && row.lineIndex === 0);
    assert.equal(unwrappedRows.length, 1);

    component.handleInput("w");

    const wrappedRows = (component as any)
      .getAnnotatedRows(30)
      .filter((row: any) => row.kind === "diff" && row.lineIndex === 0);
    assert.ok(wrappedRows.length > 1);
  });

  it("q clears an active selection before exiting", () => {
    let result:
      { action: "submit"; comments: any[] } | { action: "cancel" } | undefined;
    const component = createComponent(buildLines(6), {
      done: (next) => {
        result = next;
      },
    });

    (component as any).selected = 1;
    component.handleInput("J");
    assert.equal((component as any).hasSelection(), true);

    component.handleInput("q");
    assert.equal((component as any).hasSelection(), false);
    assert.equal(result, undefined);

    component.handleInput("q");
    assert.deepEqual(result, { action: "cancel" });
  });

  it("reloads diff lines in place on r while preserving focused file and line", () => {
    let reloadCount = 0;
    const component = createComponent(buildMultiFileLines(), {
      onReload: (currentComments) => {
        reloadCount++;
        const nextLines = buildMultiFileLines().map((line) =>
          line.id === "b-line" ? { ...line, text: " beta updated" } : line,
        );
        return { lines: nextLines, comments: new Map(currentComments) };
      },
    });

    component.handleInput("]");
    component.handleInput("v");
    component.handleInput("w");
    assert.equal((component as any).focusedFilePath, "src/b.ts");

    component.handleInput("r");
    assert.equal(reloadCount, 1);
    assert.equal((component as any).focusedFilePath, "src/b.ts");
    assert.equal((component as any).navigation.diffRenderMode, "split");
    assert.equal((component as any).navigation.lineWrapEnabled, true);
    const output = component.render(100).join("\n");
    assert.match(output, /beta updated/);
    assert.doesNotMatch(output, /alpha/);
  });

  it("preserves focus mode across empty reloads and clears stale explanations", () => {
    let empty = true;
    const component = createComponent(buildMultiFileLines(), {
      explainer: {
        explain: () => Promise.resolve("cached summary"),
      },
      onReload: () => ({
        lines: empty ? [] : buildMultiFileLines(),
        comments: new Map(),
      }),
    });

    component.handleInput("?");
    component.handleInput("r");
    assert.equal((component as any).focusedFilePath, undefined);
    assert.equal((component as any).explanationController.explanations.size, 0);

    empty = false;
    component.handleInput("r");
    assert.equal((component as any).focusedFilePath, "src/a.ts");
    component.dispose();
  });

  it("extends the selection on ctrl+click without opening the editor", () => {
    const component = createComponent(buildLines(20));
    component.render(100);

    // bodyRow 2 => y 3
    component.handleMouse(mouseEvent({ type: "click", x: 40, y: 3 }));
    const anchorLine = (component as any).selected;
    assert.equal((component as any).editMode, false);

    component.handleMouse(
      mouseEvent({ type: "click", x: 40, y: 6, ctrl: true }),
    );
    const selectedLine = (component as any).selected;
    assert.ok(selectedLine > anchorLine);
    assert.deepEqual((component as any).navigation.getSelectionBounds(), {
      start: anchorLine,
      end: selectedLine,
    });

    // Adjusting the range stays quiet; `c` opens the editor for it.
    assert.equal((component as any).editMode, false);
    component.handleInput("c");
    assert.equal((component as any).editMode, true);
    assert.equal(
      (component as any).editingCommentKey,
      (component as any).getSelectionKey(anchorLine, selectedLine),
    );
  });

  it("keeps a ctrl+click range inside the anchor file", () => {
    const component = createComponent(buildMultiFileLines());
    component.render(100);
    // Leave focus mode so every file is on screen and a cross-file click is
    // actually possible.
    component.handleInput("f");
    const width = 100;
    const contentWidth = width - (component as any).getFileSidebarWidth(width);
    const bLineRow = (component as any)
      .getAnnotatedRows(contentWidth)
      .findIndex((row: any) => row.kind === "diff" && row.lineIndex === 5);
    assert.ok(bLineRow >= 0, "expected the b.ts line to be rendered");

    // Cursor sits on the a.ts line; ctrl+click targets the b.ts line.
    (component as any).navigation.jumpToIndex(2);
    component.handleMouse(
      mouseEvent({
        type: "click",
        x: width - contentWidth + 10,
        y: bLineRow + 1,
        ctrl: true,
      }),
    );

    // A click in another file cannot join the range, so it jumps there and
    // leaves no selection behind.
    assert.equal(
      (component as any).lines[(component as any).selected].id,
      "b-line",
    );
    assert.equal((component as any).getSelectionBounds(), undefined);
    (component as any).navigation.jumpToIndex(2);
    component.handleInput("c");
    assert.equal((component as any).editMode, true);
  });

  it("collapses the range when the cursor moves without extending", () => {
    const component = createComponent(buildMultiFileLines());
    component.render(100);
    component.handleInput("f");

    (component as any).navigation.jumpToIndex(1);
    component.handleInput("J");
    assert.equal((component as any).hasSelection(), true);

    // `j` moves the cursor, it does not extend the range.
    component.handleInput("j");
    assert.equal((component as any).hasSelection(), false);
    assert.equal((component as any).getSelectionBounds(), undefined);
    assert.ok((component as any).selected > 2);
  });

  it("says when a selection cannot take a comment", () => {
    const component = createComponent(buildMultiFileLines());
    component.render(100);

    // From the a.ts code line up into its hunk header: one file, not commentable.
    (component as any).navigation.jumpToIndex(2);
    component.handleInput("K");

    assert.deepEqual((component as any).getSelectionBounds(), {
      start: 1,
      end: 2,
    });
    assert.match(
      component.render(100).at(-1)!,
      /Selected 2 lines • cannot comment here$/,
    );

    // A commentable range keeps the terse footer.
    (component as any).navigation.clearSelection();
    (component as any).navigation.jumpToIndex(2);
    (component as any).navigation.extendSelectionTo(2);
    assert.doesNotMatch(component.render(100).at(-1)!, /cannot comment here/);
  });

  it("shows an invalid range warning while search is active", () => {
    const component = createComponent(buildMultiFileLines());
    component.render(100);
    component.handleInput("/");
    for (const char of "alpha") component.handleInput(char);
    component.handleInput("\r");
    assert.match(component.render(100).at(-1)!, /Search \/alpha/);
    component.handleInput("K");

    assert.match(component.render(100).at(-1)!, /cannot comment here/);
  });

  it("clears a range when ctrl+click returns to its anchor", () => {
    const component = createComponent(buildLines(20));
    component.render(100);
    component.handleMouse(mouseEvent({ type: "click", x: 40, y: 3 }));
    component.handleMouse(
      mouseEvent({ type: "click", x: 40, y: 6, ctrl: true }),
    );
    component.handleMouse(
      mouseEvent({ type: "click", x: 40, y: 3, ctrl: true }),
    );

    assert.equal((component as any).getSelectionBounds(), undefined);
    assert.doesNotMatch(component.render(100).at(-1)!, /Selected/);
  });
  it("keeps a typed range draft when clicking elsewhere", () => {
    const component = createComponent(buildLines(20));
    component.render(100);

    component.handleMouse(mouseEvent({ type: "click", x: 40, y: 3 }));
    component.handleMouse(
      mouseEvent({ type: "click", x: 40, y: 6, ctrl: true }),
    );
    component.handleInput("c");
    component.handleInput("keep me");

    // A non-empty draft is never discarded by an outside click.
    component.handleMouse(mouseEvent({ type: "click", x: 40, y: 10 }));
    assert.equal((component as any).editMode, true);
    assert.equal((component as any).editor.getText(), "keep me");
  });

  it("leaves no selection when ctrl+click cannot move the cursor", () => {
    const component = createComponent(buildLines(20));
    component.render(100);

    component.handleMouse(mouseEvent({ type: "click", x: 40, y: 3 }));
    const clickedLine = (component as any).selected;
    // Same line: nothing moves, so no phantom one-line selection appears.
    component.handleMouse(
      mouseEvent({ type: "click", x: 40, y: 3, ctrl: true }),
    );

    assert.equal((component as any).selected, clickedLine);
    assert.equal((component as any).hasSelection(), false);
    assert.equal((component as any).getSelectionBounds(), undefined);
    assert.doesNotMatch(component.render(100).at(-1)!, /Selected/);
  });

  it("switches files when clicking the left sidebar, with dir headers selecting their first file", () => {
    const component = createComponent(buildMultiFileLines());
    component.render(100);

    // Row 0 is the "src/" header (bodyRow 0 => y = 1): it selects a.ts.
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 5, y: 1 })),
      { handled: true },
    );
    assert.equal((component as any).focusedFilePath, "src/a.ts");
    assert.equal(
      (component as any).lines[(component as any).selected].filePath,
      "src/a.ts",
    );

    // Row 2 in sidebar is "b.ts" (bodyRow 2 => y = 3)
    const result = component.handleMouse(
      mouseEvent({ type: "click", x: 5, y: 3 }),
    );
    assert.deepEqual(result, { handled: true });
    assert.equal((component as any).focusedFilePath, "src/b.ts");
    const output = component.render(100).join("\n");
    assert.match(output, /beta/);
    assert.doesNotMatch(output, /alpha/);
  });

  it("switches files when clicking a file entry in a scrolled sidebar", () => {
    const lines = buildManyFiles(30);
    const component = createComponent(lines);
    // Select file-20 so the sidebar scrolls down
    component.handleInput("f"); // unfocus
    (component as any).navigation.jumpToIndex(20);
    component.render(100);

    const targetFile = sidebarRowAt(component, 2);
    assert.equal(targetFile.kind, "file");

    const result = component.handleMouse(
      mouseEvent({ type: "click", x: 5, y: 3 }),
    );
    assert.deepEqual(result, { handled: true });
    assert.equal(
      (component as any).selected,
      targetFile.file.firstCommentableLineIndex,
    );
  });

  it("keeps sidebar clicks on the drawn file after wheel scrolling the sidebar", () => {
    const lines = buildManyFiles(30);
    const component = createComponent(lines);
    component.handleInput("f"); // leave focus mode so every file is listed
    component.render(100);

    // Wheel down so file-0 leaves the viewport; the sidebar follows it.
    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: 20 }),
    );
    component.render(100);

    const drawnRow = sidebarRowAt(component, 2);
    assert.equal(drawnRow.kind, "file");

    // Clicking the row that is drawn there must select that same file.
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 5, y: 3 })),
      { handled: true },
    );
    assert.equal(
      (component as any).selected,
      drawnRow.file.firstCommentableLineIndex,
    );
  });

  it("keeps the sidebar on the owning file when an inline explanation fills the viewport", async () => {
    const lines: ReviewLine[] = [
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `a${index}`,
        kind: "context" as const,
        text: ` alpha ${index}`,
        filePath: "a.ts",
        oldLineNumber: index + 1,
        newLineNumber: index + 1,
        commentable: true,
        hunkLabel: "@@ -1,20 +1,20 @@",
      })),
      {
        id: "b-meta",
        kind: "meta",
        text: "diff --git a/b.ts b/b.ts",
        filePath: "b.ts",
        commentable: false,
      },
      {
        id: "b-hunk",
        kind: "hunk",
        text: "@@ -1 +1 @@",
        filePath: "b.ts",
        commentable: false,
        hunkLabel: "@@ -1 +1 @@",
      },
      ...Array.from({ length: 25 }, (_, index) => ({
        id: `b${index}`,
        kind: "context" as const,
        text: ` beta ${index}`,
        filePath: "b.ts",
        oldLineNumber: index + 1,
        newLineNumber: index + 1,
        commentable: true,
        hunkLabel: "@@ -1,25 +1,25 @@",
      })),
    ];
    const component = createComponent(lines, {
      explainer: {
        // Tall enough that the inline box covers the whole 19-row viewport.
        explain: () =>
          Promise.resolve(
            Array.from({ length: 30 }, (_, index) => `line ${index}`).join(
              "\n",
            ),
          ),
      },
    });
    component.handleInput("f"); // leave focus mode: non-lazy rendering path

    // Open the explanation for the last line of a.ts, then jump into b.ts.
    (component as any).navigation.jumpToIndex(19);
    component.handleInput("?");
    component.handleInput("]");
    await new Promise((resolve) => setTimeout(resolve, 0)); // let the explanation finish
    component.render(100);
    assert.equal((component as any).getCurrentFileSection()?.filePath, "b.ts");

    const rows = (component as any).getAnnotatedRows(75) as Array<{
      kind: string;
    }>;
    const explanationRow = rows.findIndex((row) => row.kind === "explanation");
    assert.ok(explanationRow > 0);

    // Wheel until the explanation box is the top row. The wheel path is what
    // detaches the viewport from the cursor; setting scrollTop directly would be
    // undone by the selection follow on the next render.
    const delta = explanationRow - (component as any).scrollTop;
    assert.notEqual(delta, 0);
    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: delta }),
    );
    component.render(100);
    assert.equal((component as any).scrollTop, explanationRow);
    assert.equal(
      ((component as any).getAnnotatedRows(75) as Array<{ kind: string }>)[
        explanationRow
      ]?.kind,
      "explanation",
    );

    // The box belongs to a.ts, so a.ts must own the highlight, not the file
    // whose rows happen to follow it.
    assert.equal(
      (component as any).getSidebarCurrentSection(
        (component as any).getContentHeight(),
        75,
      )?.filePath,
      "a.ts",
    );
  });

  it("shows the overall comment editor after wheel scrolling away from the top", () => {
    const component = createComponent(buildLines(60));
    component.render(100);
    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: 20 }),
    );
    component.render(100);

    component.handleInput("C");
    assert.match(component.render(100).join("\n"), /Draft overall diff note/);
  });

  it("shows the overall comment editor after keyboard navigation", () => {
    const component = createComponent(buildLines(60));
    component.render(100);
    component.handleInput("G");
    component.render(100);

    component.handleInput("C");
    assert.match(component.render(100).join("\n"), /Draft overall diff note/);
  });

  it("captures the selected file and hunk when opening an overall comment", () => {
    const lines = buildMultiFileLines();
    const component = createComponent(lines);
    component.render(100);
    component.handleInput("C");
    (component as any).navigation.jumpToIndex(3);
    (component as any).editor.onSubmit?.("Overall feedback");

    const comment = (component as any).comments.get("__global_diff_comment__");
    assert.equal(comment.global, true);
    assert.deepEqual(comment.context, {
      filePath: "src/a.ts",
      hunkLabel: "@@ -1 +1 @@",
    });

    (component as any).navigation.jumpToIndex(3);
    component.handleInput("C");
    (component as any).editor.onSubmit?.("Updated feedback");
    assert.deepEqual(
      (component as any).comments.get("__global_diff_comment__").context,
      {
        filePath: "src/b.ts",
      },
    );
  });

  it("omits overall context when the selected line has no file", () => {
    const component = createComponent([
      { id: "notice", kind: "meta", text: "notice", commentable: false },
    ]);
    component.handleInput("C");
    (component as any).editor.onSubmit?.("Overall feedback");
    assert.equal(
      (component as any).comments.get("__global_diff_comment__").context,
      undefined,
    );
  });

  it("scrolls with wheel without snapping back on redraw, help, sidebar toggle, or unbound keys", () => {
    const component = createComponent(buildLines(60));
    component.render(100);
    assert.equal((component as any).scrollTop, 0);

    const wheelDown = component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: 5 }),
    );
    assert.deepEqual(wheelDown, { handled: true });
    assert.equal((component as any).scrollTop, 5);

    component.render(100);
    assert.equal((component as any).scrollTop, 5);

    // Toggling help, sidebar, or pressing an unbound key must preserve wheel scrollTop.
    component.handleInput("h");
    component.render(100);
    assert.equal((component as any).scrollTop, 5);
    component.handleInput("h");
    component.handleInput("t");
    component.render(100);
    assert.equal((component as any).scrollTop, 5);
    component.handleInput("t"); // restore sidebar before testing sidebar wheel
    component.handleInput(" ");
    component.render(100);
    assert.equal((component as any).scrollTop, 5);

    // Wheel over the sidebar consumes the event without scrolling the diff.
    assert.deepEqual(
      component.handleMouse(
        mouseEvent({ type: "wheel", x: 5, y: 5, wheelDelta: 5 }),
      ),
      { handled: true, render: false },
    );
    assert.equal((component as any).scrollTop, 5);

    // Wheel at boundary still consumes the event so it does not leak to Pi's transcript.
    assert.deepEqual(
      component.handleMouse(
        mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: -100 }),
      ),
      { handled: true },
    );
    assert.equal((component as any).scrollTop, 0);

    assert.deepEqual(
      component.handleMouse(
        mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: -1 }),
      ),
      { handled: true, render: false },
    );
  });

  it("leaves press, drag, release, and right-click unhandled for terminal selection", () => {
    const component = createComponent(buildLines(20));
    component.render(100);

    for (const type of ["press", "drag", "release"] as const) {
      assert.equal(
        component.handleMouse(mouseEvent({ type, x: 40, y: 3 })),
        undefined,
      );
    }
    assert.equal(
      component.handleMouse(
        mouseEvent({ type: "click", button: "right", x: 40, y: 3 }),
      ),
      undefined,
    );
  });

  it("blocks mouse clicks and wheel events during help, edit, ask, and search modes", () => {
    const component = createComponent(buildLines(20), {
      explainer: { explain: () => Promise.resolve("ok") },
    });
    component.render(100);

    // Help mode
    component.handleInput("h");
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 40, y: 4 })),
      { handled: true, render: false },
    );
    assert.deepEqual(
      component.handleMouse(
        mouseEvent({ type: "wheel", x: 40, y: 4, wheelDelta: 2 }),
      ),
      { handled: true, render: false },
    );
    component.handleInput("h");

    // Search mode
    component.handleInput("/");
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 40, y: 4 })),
      { handled: true, render: false },
    );
    assert.equal((component as any).editMode, false);
    component.handleInput("\x1b"); // Esc exits search mode

    // Ask mode
    component.handleInput("a");
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 40, y: 4 })),
      { handled: true, render: false },
    );
    assert.equal((component as any).editMode, false);
    component.handleInput("\x1b");

    // Edit mode
    component.handleInput("c");
    assert.deepEqual(
      component.handleMouse(
        mouseEvent({ type: "wheel", x: 40, y: 4, wheelDelta: 2 }),
      ),
      { handled: true, render: false },
    );
  });

  it("selects the clicked diff line without opening the comment editor, including after wheel scroll", () => {
    const component = createComponent(buildLines(40));
    component.render(100);

    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: 10 }),
    );
    // scrollTop = 10, bodyRow 3 (y=4) => displayRow 13 => lineIndex 12
    const clickResult = component.handleMouse(
      mouseEvent({ type: "click", x: 35, y: 4 }),
    );

    assert.deepEqual(clickResult, { handled: true });
    assert.equal((component as any).selected, 12);
    assert.equal((component as any).editMode, false);
    assert.equal((component as any).comments.size, 0);
    const output = component.render(100).join("\n");
    assert.doesNotMatch(output, /Draft note/);
  });

  it("selects non-commentable lines on click without opening the comment editor", () => {
    const lines = buildLines(6);
    lines[2] = { ...lines[2]!, kind: "hunk", commentable: false };
    const component = createComponent(lines);
    component.render(100);

    // bodyRow 0 = file header, bodyRow 1 = line 0, bodyRow 3 = hunk line 2
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 35, y: 4 })),
      { handled: true },
    );
    assert.equal((component as any).selected, 2);
    assert.equal((component as any).editMode, false);
  });

  it("selects the right line when clicking a wrapped segment", () => {
    const lines = buildLines(6);
    lines[1] = { ...lines[1]!, text: ` ${"x".repeat(300)}` };
    const component = createComponent(lines);
    component.handleInput("w"); // wrap long lines: one line now spans several display rows
    component.render(100);

    const rows = (component as any).getAnnotatedRows(75) as Array<{
      kind: string;
      lineIndex?: number;
    }>;
    const segments = rows
      .map((row, displayRow) => ({ row, displayRow }))
      .filter(({ row }) => row.kind === "diff" && row.lineIndex === 1);
    assert.ok(segments.length >= 3);
    const secondSegment = segments[1]!;

    // y = display row + 1 because row 0 is the status line.
    assert.deepEqual(
      component.handleMouse(
        mouseEvent({ type: "click", x: 35, y: secondSegment.displayRow + 1 }),
      ),
      { handled: true },
    );
    assert.equal((component as any).selected, 1);
  });

  it("selects the clicked line in a second section of a multi-section focused file", () => {
    const lines: ReviewLine[] = [
      {
        id: "a1-line",
        kind: "context",
        text: " first",
        filePath: "src/a.ts",
        oldLineNumber: 1,
        newLineNumber: 1,
        commentable: true,
        hunkLabel: "@@ -1 +1 @@",
      },
      {
        id: "b-line",
        kind: "context",
        text: " middle",
        filePath: "src/b.ts",
        oldLineNumber: 1,
        newLineNumber: 1,
        commentable: true,
        hunkLabel: "@@ -1 +1 @@",
      },
      {
        id: "a2-line",
        kind: "context",
        text: " second",
        filePath: "src/a.ts",
        oldLineNumber: 10,
        newLineNumber: 10,
        commentable: true,
        hunkLabel: "@@ -10 +10 @@",
      },
    ];
    const component = createComponent(lines);
    component.render(100);

    // bodyRow 0 = file-header, bodyRow 1 = a1-line (idx 0), bodyRow 2 = file-header, bodyRow 3 = a2-line (idx 2)
    const clickResult = component.handleMouse(
      mouseEvent({ type: "click", x: 35, y: 4 }),
    );
    assert.deepEqual(clickResult, { handled: true });
    assert.equal((component as any).selected, 2);
    assert.equal((component as any).editMode, false);
  });

  it("tracks the on-screen file in split diff mode", () => {
    const component = createComponent(buildManyFiles(30));
    component.handleInput("f"); // leave focus mode so the sidebar lists every file
    component.handleInput("v"); // split diff mode renders split rows, not diff rows
    component.render(100);

    const rows = (component as any).getAnnotatedRows(75) as Array<{
      kind: string;
      file?: { filePath: string };
    }>;
    const splitRow = rows.findIndex(
      (row, index) => index > 5 && row.kind === "split",
    );
    assert.ok(splitRow > 0);
    const owningHeader = rows
      .slice(0, splitRow)
      .reverse()
      .find((row) => row.kind === "file-header");
    assert.ok(owningHeader?.file);

    // Wheel so a split row sits at the top of the viewport: the sidebar must
    // walk up to that row's file header, not fall back to the selected file.
    const delta = splitRow - (component as any).scrollTop;
    assert.notEqual(delta, 0);
    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: delta }),
    );
    component.render(100);
    assert.equal((component as any).scrollTop, splitRow);
    assert.equal(
      (component as any).getSidebarCurrentSection(
        (component as any).getContentHeight(),
        75,
      )?.filePath,
      owningHeader!.file!.filePath,
    );

    // Clicking the sidebar row drawn under the cursor still opens that file.
    const drawnRow = sidebarRowAt(component, 2);
    assert.equal(drawnRow.kind, "file");
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 5, y: 3 })),
      { handled: true },
    );
    assert.equal(
      (component as any).selected,
      drawnRow.file.firstCommentableLineIndex,
    );
  });

  it("selects the clicked side and ignores the divider in split diff mode", () => {
    const lines: ReviewLine[] = [
      {
        id: "meta",
        kind: "meta",
        text: "diff --git a/a.ts b/a.ts",
        filePath: "src/a.ts",
        commentable: false,
      },
      {
        id: "hunk",
        kind: "hunk",
        text: "@@ -1 +1 @@",
        filePath: "src/a.ts",
        commentable: false,
        hunkLabel: "@@ -1 +1 @@",
      },
      {
        id: "rem",
        kind: "remove",
        text: "-old",
        filePath: "src/a.ts",
        oldLineNumber: 1,
        commentable: true,
        hunkLabel: "@@ -1 +1 @@",
      },
      {
        id: "add",
        kind: "add",
        text: "+new",
        filePath: "src/a.ts",
        newLineNumber: 1,
        commentable: true,
        hunkLabel: "@@ -1 +1 @@",
      },
    ];
    const component = createComponent(lines);
    component.handleInput("v"); // switch to split mode
    component.render(100);

    // bodyRow 0 = file-header, bodyRow 1 = meta (full), bodyRow 2 = hunk (full), bodyRow 3 = split(rem | add)
    // sidebarWidth=25, contentWidth=75, leftWidth=36, divider=[61..63]
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 62, y: 4 })),
      { handled: true, render: false },
    );
    assert.equal((component as any).editMode, false);

    // Click right side (add, index 3)
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 70, y: 4 })),
      { handled: true },
    );
    assert.equal((component as any).selected, 3);
    assert.equal((component as any).editMode, false);

    // Click left side (rem, index 2)
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 35, y: 4 })),
      { handled: true },
    );
    assert.equal((component as any).selected, 2);
    assert.equal((component as any).editMode, false);
  });

  it("keeps the footer inside the host dock so the search prompt stays visible", () => {
    const component = createComponent(buildLines(20));
    component.render(100);

    // The footer must fit the rows the fullscreen dock leaves us, otherwise the
    // last rendered line (the prompt) is the row that gets clipped.
    const rendered = component.render(100).length;
    const terminalRows = (component as any).tui.terminal.rows;
    assert.ok(
      rendered <= terminalRows - 1,
      `review rendered ${rendered} lines into ${terminalRows} terminal rows`,
    );

    component.handleInput("/");
    component.handleInput("b");
    assert.match(
      component.render(100).at(-1)!,
      /Search: \/b • Enter jump • Esc cancel/,
    );
  });

  it("emits the IME cursor marker on the inline editor only while focused", () => {
    const component = createComponent(buildLines(20));
    (component as any).focused = true;
    component.render(100);

    component.handleInput("c");
    let output = component.render(100);
    const markerRow = output.findIndex((line) => line.includes(CURSOR_MARKER));
    assert.ok(markerRow >= 0, "expected a cursor marker while editing");
    // The marker must sit on the editor box body, next to the fake cursor it positions.
    assert.ok(output[markerRow]!.includes("│"));
    assert.ok(output[markerRow]!.includes("\u001b_pi:fc\u0007"));

    component.handleInput("\x1b");
    output = component.render(100);
    assert.equal(
      output.some((line) => line.includes(CURSOR_MARKER)),
      false,
    );

    // A dialog that lost focus must not claim the terminal cursor.
    (component as any).focused = false;
    component.handleInput("c");
    output = component.render(100);
    assert.equal(
      output.some((line) => line.includes(CURSOR_MARKER)),
      false,
    );
  });

  it("auto-closes an empty inline comment editor on outside click while preserving non-empty drafts", () => {
    const component = createComponent(buildLines(20));
    component.render(100);

    // `c` opens the editor on line 0; the editor box renders below it.
    component.handleInput("c");
    assert.equal((component as any).editMode, true);
    component.render(100);
    const rowFor = (lineIndex: number) =>
      (
        (component as any).getAnnotatedRows(75) as Array<{
          kind: string;
          lineIndex?: number;
        }>
      ).findIndex((row) => row.kind === "diff" && row.lineIndex === lineIndex) +
      1;

    // Clicking the editor box keeps the empty draft open.
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 35, y: 3 })),
      { handled: true, render: false },
    );
    assert.equal((component as any).selected, 0);
    assert.equal((component as any).editMode, true);

    // Clicking another diff line selects it and closes the empty draft.
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 35, y: rowFor(2) })),
      { handled: true },
    );
    assert.equal((component as any).selected, 2);
    assert.equal((component as any).editMode, false);

    // Reopen on line 2 and type; clicking elsewhere must NOT discard the draft.
    component.handleInput("c");
    component.handleInput("keep me");
    assert.equal((component as any).editMode, true);
    assert.deepEqual(
      component.handleMouse(mouseEvent({ type: "click", x: 35, y: 2 })),
      { handled: true, render: false },
    );
    assert.equal((component as any).selected, 2);
    assert.equal((component as any).editMode, true);
    assert.equal((component as any).editor.getText(), "keep me");
  });

  it("moves the sidebar highlight to the file visible after wheel scrolling past the selected file", () => {
    const lines = buildManyFiles(30);
    const component = createComponent(lines, {
      theme: {
        fg: (_token, text) => text,
        bg: (token, text) => `<bg:${token}>${text}</bg:${token}>`,
      } as ReviewTheme,
    });
    component.handleInput("f"); // leave focus mode so every file is shown
    component.render(100);
    assert.equal((component as any).selected, 0);

    const sidebarCurrentPath = () =>
      (component as any).getSidebarCurrentSection(
        (component as any).getContentHeight(),
        75,
      )?.filePath;
    assert.equal(sidebarCurrentPath(), "file-0.ts");

    // Wheel down 25 rows: rows 25..43 are visible. Row 25 is file-12's diff line,
    // so file-0 has scrolled completely off screen and the highlight must move.
    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: 25 }),
    );
    component.render(100);
    assert.equal((component as any).scrollTop, 25);
    assert.equal(sidebarCurrentPath(), "file-12.ts");

    // The rendered sidebar highlights the file that owns the top visible row.
    const highlighted = (component as any)
      .renderFileSidebar(25, (component as any).getContentHeight(), 75)
      .filter((row: string) => row.includes("<bg:selectedBg>"));
    assert.equal(highlighted.length, 1);
    assert.match(highlighted[0], /file-12\.ts/);
  });

  it("keeps the sidebar highlight on the selected file while its rows stay on screen", () => {
    const lines = buildManyFiles(30);
    const component = createComponent(lines);
    component.handleInput("f");
    component.render(100);

    (component as any).navigation.jumpToIndex(5);
    component.handleMouse(
      mouseEvent({ type: "wheel", x: 40, y: 5, wheelDelta: 2 }),
    );
    component.render(100);

    // file-5's row is still inside the viewport, so the highlight stays on it
    // instead of jumping to the file at the top of the screen.
    assert.equal(
      (component as any).getSidebarCurrentSection(
        (component as any).getContentHeight(),
        75,
      )?.filePath,
      "file-5.ts",
    );
  });
});

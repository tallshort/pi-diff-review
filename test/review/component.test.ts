import assert from "node:assert/strict";
import { describe, it } from "node:test";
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

    (component as any).selected = 10;
    component.handleInput("\x1b[5~");
    assert.equal((component as any).selected, 1);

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
    assert.equal(state.selected, 19);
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

  it("sizes the file sidebar as a percentage of the terminal width", () => {
    const component = createComponent(buildMultiFileLines());

    assert.equal((component as any).getFileSidebarWidth(59), 0);
    assert.equal((component as any).getFileSidebarWidth(120), 30);
    assert.equal((component as any).getFileSidebarWidth(200), 50);
  });

  it("groups long paths by directory so filenames stay visible in narrow and wide sidebars", () => {
    const longPath = `src/${"nested/".repeat(12)}file.ts`;
    const lines = buildMultiFileLines().map((line) => ({
      ...line,
      filePath: longPath,
    }));
    const component = createComponent(lines);

    const narrowSidebar = (component as any)
      .renderFileSidebar(24, 2)
      .join("\n");
    assert.match(narrowSidebar, /^…\/nested\/nested\/nested\/\s*$/m);
    assert.match(narrowSidebar, /^  file\.ts\s+\+0 -0 \*$/m);

    const wideSidebar = (component as any).renderFileSidebar(60, 2).join("\n");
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
      .renderFileSidebar(24, 2)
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
});

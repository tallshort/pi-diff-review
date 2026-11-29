import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildReviewFileIndex,
  buildReviewFileSidebar,
  type ReviewFileSection,
} from "../../src/review/files.ts";
import type { ReviewLine } from "../../src/review/types.ts";

describe("buildReviewFileIndex", () => {
  it("groups lines into file sections and tracks counts", () => {
    const lines: ReviewLine[] = [
      {
        id: "0",
        kind: "meta",
        text: "diff --git",
        filePath: "a.ts",
        commentable: false,
      },
      {
        id: "1",
        kind: "hunk",
        text: "@@",
        filePath: "a.ts",
        commentable: false,
        hunkLabel: "@@",
      },
      {
        id: "2",
        kind: "remove",
        text: "-old",
        filePath: "a.ts",
        oldLineNumber: 1,
        commentable: true,
        hunkLabel: "@@",
      },
      {
        id: "3",
        kind: "add",
        text: "+new",
        filePath: "a.ts",
        newLineNumber: 1,
        commentable: true,
        hunkLabel: "@@",
      },
      {
        id: "4",
        kind: "meta",
        text: "diff --git",
        filePath: "b.ts",
        commentable: false,
      },
      {
        id: "5",
        kind: "context",
        text: " same",
        filePath: "b.ts",
        oldLineNumber: 1,
        newLineNumber: 1,
        commentable: true,
        hunkLabel: "@@",
      },
    ];

    const index = buildReviewFileIndex(lines);

    assert.equal(index.sections.length, 2);
    assert.deepEqual(index.sections[0], {
      filePath: "a.ts",
      startLineIndex: 0,
      endLineIndex: 3,
      firstCommentableLineIndex: 2,
      additions: 1,
      deletions: 1,
      hunks: 1,
    });
    assert.deepEqual(index.sections[1], {
      filePath: "b.ts",
      startLineIndex: 4,
      endLineIndex: 5,
      firstCommentableLineIndex: 5,
      additions: 0,
      deletions: 0,
      hunks: 0,
    });
    assert.deepEqual(index.sectionIndexByLine, [0, 0, 0, 0, 1, 1]);
  });
});

describe("buildReviewFileSidebar", () => {
  const makeSection = (filePath: string): ReviewFileSection => ({
    filePath,
    startLineIndex: 0,
    endLineIndex: 0,
    firstCommentableLineIndex: 0,
    additions: 1,
    deletions: 0,
    hunks: 1,
  });

  it("groups contiguous directory runs without reordering files", () => {
    const sections = [
      makeSection("README.md"),
      makeSection("src/a.ts"),
      makeSection("src/b.ts"),
      makeSection("src/sub/c.ts"),
      makeSection("src/z.ts"),
      makeSection("tsconfig.json"),
    ];

    const sidebar = buildReviewFileSidebar(sections);

    assert.deepEqual(
      sidebar.rows.map((row) =>
        row.kind === "dir" ? `dir:${row.dirPath}` : `file:${row.label}`,
      ),
      [
        "file:README.md",
        "dir:src/",
        "file:  a.ts",
        "file:  b.ts",
        "dir:src/sub/",
        "file:  c.ts",
        "dir:src/",
        "file:  z.ts",
        "file:tsconfig.json",
      ],
    );
    assert.deepEqual(sidebar.rowIndexBySectionIndex, [0, 2, 3, 5, 7, 8]);
  });

  it("does not duplicate directory headers for trailing-slash paths", () => {
    const sidebar = buildReviewFileSidebar([makeSection("foo/bar/")]);

    assert.deepEqual(
      sidebar.rows.map((row) =>
        row.kind === "dir" ? `dir:${row.dirPath}` : `file:${row.label}`,
      ),
      ["file:foo/bar/"],
    );
    assert.deepEqual(sidebar.rowIndexBySectionIndex, [0]);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCommentFromSelection,
  carryOverRemovedLineComments,
  formatCommentCount,
} from "../../src/review/comments.ts";
import type { ReviewComment, ReviewLine } from "../../src/review/types.ts";

describe("formatCommentCount", () => {
  it("formats singular and plural comment counts", () => {
    assert.equal(formatCommentCount(1), "1 comment");
    assert.equal(formatCommentCount(2), "2 comments");
    assert.equal(formatCommentCount(1, "stale"), "1 stale comment");
    assert.equal(formatCommentCount(2, "orphaned"), "2 orphaned comments");
  });
});

describe("carryOverRemovedLineComments", () => {
  it("preserves single removed-line comments with canonical keys and mixed-side ranges", () => {
    const oldLines: ReviewLine[] = [
      {
        id: "old-0",
        kind: "remove",
        text: "-before",
        filePath: "src/a.ts",
        oldLineNumber: 10,
        commentable: true,
      },
      {
        id: "old-1",
        kind: "add",
        text: "+after",
        filePath: "src/a.ts",
        newLineNumber: 10,
        commentable: true,
      },
    ];
    const single = buildCommentFromSelection(
      oldLines,
      { start: 0, end: 0 },
      "single removed",
    );
    const mixed = buildCommentFromSelection(
      oldLines,
      { start: 0, end: 1 },
      "mixed range",
    );
    const reverseMixed = buildCommentFromSelection(
      [
        {
          id: "old-2",
          kind: "add",
          text: "+before-removed",
          filePath: "src/a.ts",
          newLineNumber: 9,
          commentable: true,
        },
        oldLines[0]!,
      ],
      { start: 0, end: 1 },
      "new to removed range",
    );
    const previous = new Map<string, ReviewComment>([
      [single.id, single],
      [mixed.id, mixed],
      [reverseMixed.id, reverseMixed],
    ]);

    const nextLines: ReviewLine[] = [
      {
        id: "new-4",
        kind: "add",
        text: "+before-removed",
        filePath: "src/a.ts",
        newLineNumber: 9,
        commentable: true,
      },
      {
        id: "new-5",
        kind: "remove",
        text: "-before",
        filePath: "src/a.ts",
        oldLineNumber: 10,
        commentable: true,
      },
      {
        id: "new-6",
        kind: "add",
        text: "+after",
        filePath: "src/a.ts",
        newLineNumber: 10,
        commentable: true,
      },
    ];
    const target = new Map<string, ReviewComment>();
    carryOverRemovedLineComments(previous, nextLines, target);

    assert.equal(target.get("new-5:new-5")?.text, "single removed");
    assert.equal(target.get("new-5:new-6")?.text, "mixed range");
    assert.equal(target.get("new-5:new-6")?.endLineId, "new-6");
    assert.equal(target.get("new-4:new-5")?.text, "new to removed range");
  });
});

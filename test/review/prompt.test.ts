import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildReviewPrompt,
  formatCommentLocation,
  formatCommentRange,
  formatLocation,
} from "../../src/review/prompt.ts";
import type { ReviewComment } from "../../src/review/types.ts";

describe("formatLocation", () => {
  it("formats new, old, and unchanged line locations", () => {
    assert.equal(
      formatLocation({ filePath: "a.ts", newLineNumber: 10 }),
      "a.ts:new:10",
    );
    assert.equal(
      formatLocation({ filePath: "a.ts", oldLineNumber: 9 }),
      "a.ts:old:9",
    );
    assert.equal(
      formatLocation({ filePath: "a.ts", oldLineNumber: 5, newLineNumber: 5 }),
      "a.ts:5",
    );
    assert.equal(
      formatLocation({ filePath: "a.ts", oldLineNumber: 4, newLineNumber: 5 }),
      "a.ts:old:4/new:5",
    );
  });
});

describe("comment locations", () => {
  it("keeps the file name on both ends for prompts and drops it in the view", () => {
    const comment = {
      id: "a:2-a:5",
      filePath: "src/a.ts",
      text: "note",
      startLineId: "l2",
      endLineId: "l5",
      startOldLineNumber: 2,
      endOldLineNumber: 5,
      lineText: "",
    } as ReviewComment;

    assert.equal(
      formatCommentLocation(comment),
      "src/a.ts:old:2 -> src/a.ts:old:5",
    );
    assert.equal(formatCommentRange(comment), "src/a.ts:old:2 -> old:5");
  });
});

describe("buildReviewPrompt", () => {
  it("builds a review prompt with location, feedback, and diff excerpt", () => {
    const comments: ReviewComment[] = [
      {
        id: "line-1:line-1",
        filePath: "src/example.ts",
        text: "Please cover this branch with a test.",
        startLineId: "line-1",
        endLineId: "line-1",
        startNewLineNumber: 42,
        endNewLineNumber: 42,
        lineText: "+if (enabled) return value;",
      },
    ];

    const prompt = buildReviewPrompt(comments, "`git diff main...HEAD`");

    assert.match(
      prompt,
      /Address this local code review feedback for `git diff main\.\.\.HEAD`\./,
    );
    assert.match(
      prompt,
      /`src\/example\.ts:new:42` — Please cover this branch with a test\./,
    );
    assert.match(prompt, /```diff\n\+if \(enabled\) return value;\n```/);
    assert.match(
      prompt,
      /Please apply the feedback and summarize what changed\./,
    );
  });

  it("adds optional file and hunk context as reference for overall feedback", () => {
    const comment: ReviewComment = {
      id: "__global_diff_comment__",
      filePath: "Overall diff",
      text: "Check error handling.",
      global: true,
      startLineId: "__global_diff_comment__",
      endLineId: "__global_diff_comment__",
      lineText: "",
      context: { filePath: "src/a.ts", hunkLabel: "@@ -1 +1 @@" },
    };
    const prompt = buildReviewPrompt([comment], "diff");
    assert.match(prompt, /`Overall diff` — Check error handling\./);
    assert.match(prompt, /reference only; the comment remains overall/);
    assert.match(prompt, /"filePath":"src\/a\.ts","hunkLabel":"@@ -1 \+1 @@"/);
    comment.context = { filePath: "src/a.ts" };
    assert.match(
      buildReviewPrompt([comment], "diff"),
      /"filePath":"src\/a\.ts"/,
    );
    assert.doesNotMatch(buildReviewPrompt([comment], "diff"), /hunkLabel/);
  });

  it("formats overall diff comments", () => {
    const prompt = buildReviewPrompt(
      [
        {
          id: "__global_diff_comment__",
          filePath: "Overall diff",
          text: "Please add a changelog note.",
          global: true,
          startLineId: "__global_diff_comment__",
          endLineId: "__global_diff_comment__",
          lineText: "",
        },
      ],
      "the current unstaged git diff",
    );

    assert.match(prompt, /`Overall diff` — Please add a changelog note\./);
  });
});

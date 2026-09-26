import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatCommentCount } from "../../src/review/comments.ts";

describe("formatCommentCount", () => {
  it("formats singular and plural comment counts", () => {
    assert.equal(formatCommentCount(1), "1 comment");
    assert.equal(formatCommentCount(2), "2 comments");
    assert.equal(formatCommentCount(1, "stale"), "1 stale comment");
    assert.equal(formatCommentCount(2, "orphaned"), "2 orphaned comments");
  });
});

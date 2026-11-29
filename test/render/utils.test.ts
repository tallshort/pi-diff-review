import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { truncatePathLeftToWidth } from "../../src/render/utils.ts";

describe("truncatePathLeftToWidth", () => {
  it("aligns left-truncated paths to slash boundaries and preserves graphemes", () => {
    assert.equal(
      truncatePathLeftToWidth("src/nested/auth/components/", 20),
      "…/auth/components/",
    );
    assert.equal(
      truncatePathLeftToWidth("dir/cafe\u0301/", 8),
      "…/cafe\u0301/",
    );
    assert.equal(truncatePathLeftToWidth("dir/👨‍👩‍👧‍👦/sub/", 9), "…/👨‍👩‍👧‍👦/sub/");
  });

  it("keeps single overlong segments readable without collapsing to a bare slash", () => {
    assert.equal(
      truncatePathLeftToWidth("src/verylongdirectoryname/", 14),
      "…irectoryname/",
    );
  });
});

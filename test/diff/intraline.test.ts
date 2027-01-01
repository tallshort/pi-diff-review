import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyAnsiBgToRange,
  buildIntralineDiffRanges,
  computeChangedRanges,
  deriveIntralineBgAnsi,
  restoreBgAfterReset,
  stripAndRestoreBgAnsi,
} from "../../src/diff/intraline.ts";
import type { ReviewLine } from "../../src/review/types.ts";

describe("computeChangedRanges", () => {
  it("highlights only the changed middle segment", () => {
    assert.deepEqual(
      computeChangedRanges("const foo = bar();", "const foo = baz();"),
      {
        oldRange: { start: 14, end: 15 },
        newRange: { start: 14, end: 15 },
      },
    );
  });

  it("handles pure insertions without emitting an empty old range", () => {
    assert.deepEqual(computeChangedRanges("const a = 1;", "const ab = 1;"), {
      oldRange: undefined,
      newRange: { start: 7, end: 8 },
    });
  });

  it("skips identical and completely unrelated lines", () => {
    assert.equal(computeChangedRanges("same", "same"), undefined);
    assert.equal(computeChangedRanges("alpha", "12345"), undefined);
  });

  it("does not split UTF-16 surrogate pairs at prefix/suffix boundaries", () => {
    assert.deepEqual(computeChangedRanges("ok 😀!", "ok 😁!"), {
      oldRange: { start: 3, end: 5 },
      newRange: { start: 3, end: 5 },
    });
  });
});

describe("buildIntralineDiffRanges", () => {
  it("pairs contiguous remove/add blocks within the same file", () => {
    const lines: ReviewLine[] = [
      {
        id: "r1",
        kind: "remove",
        text: "-const count = 1;",
        filePath: "a.ts",
        commentable: true,
      },
      {
        id: "a1",
        kind: "add",
        text: "+const count = 2;",
        filePath: "a.ts",
        commentable: true,
      },
      {
        id: "r2",
        kind: "remove",
        text: "-const cross = 1;",
        filePath: "a.ts",
        commentable: true,
      },
      {
        id: "a2",
        kind: "add",
        text: "+const cross = 2;",
        filePath: "b.ts",
        commentable: true,
      },
    ];
    const ranges = buildIntralineDiffRanges(lines, (line) =>
      line.text.slice(1),
    );
    assert.deepEqual(ranges.get(0), { start: 14, end: 15 });
    assert.deepEqual(ranges.get(1), { start: 14, end: 15 });
    assert.equal(ranges.get(2), undefined);
    assert.equal(ranges.get(3), undefined);
  });
});

describe("deriveIntralineBgAnsi", () => {
  it("brightens dark theme backgrounds and darkens light theme backgrounds", () => {
    assert.equal(
      deriveIntralineBgAnsi("\x1b[48;2;40;60;40m"),
      "\x1b[48;2;87;103;87m",
    );
    assert.equal(
      deriveIntralineBgAnsi("\x1b[48;2;230;255;236m"),
      "\x1b[48;2;184;204;189m",
    );
  });

  it("blends toward theme accent fg when available to preserve hue", () => {
    assert.equal(
      deriveIntralineBgAnsi("\x1b[48;2;40;50;40m", "\x1b[38;2;80;200;120m"),
      "\x1b[48;2;51;92;62m",
    );
    assert.equal(
      deriveIntralineBgAnsi("\x1b[48;2;58;40;40m", "\x1b[38;2;230;100;100m"),
      "\x1b[48;2;106;57;57m",
    );
    assert.equal(
      deriveIntralineBgAnsi("\x1b[48;2;230;255;236m", "\x1b[38;2;26;127;55m"),
      "\x1b[48;2;179;223;191m",
    );
  });

  it("returns undefined when theme bg is not truecolor RGB", () => {
    assert.equal(deriveIntralineBgAnsi(undefined), undefined);
    assert.equal(deriveIntralineBgAnsi("\x1b[48;5;22m"), undefined);
    assert.equal(deriveIntralineBgAnsi("\x1b[41m"), undefined);
  });
});

describe("applyAnsiBgToRange", () => {
  it("applies background only to visible characters and survives compound resets", () => {
    const styled = "a\x1b[31mb\x1b[22;49mc\x1b[0;32md\x1b[38;5;49me\x1b[49mf";
    const result = applyAnsiBgToRange(styled, 1, 5, "\x1b[48;2;46;96;60m");
    assert.equal(
      result,
      "a\x1b[31m\x1b[48;2;46;96;60mb\x1b[22;49m\x1b[48;2;46;96;60mc\x1b[0;32m\x1b[48;2;46;96;60md\x1b[38;5;49me\x1b[49m\x1b[49mf",
    );
  });
});

describe("restoreBgAfterReset", () => {
  it("re-applies base background after 0, empty, 49, and compound resets", () => {
    const base = "\x1b[48;2;40;60;40m";
    assert.equal(
      restoreBgAfterReset("a\x1b[0m...\x1b[0m\x1b[49mb\x1b[38;5;49mc", base),
      `a\x1b[0m${base}...\x1b[0m${base}\x1b[49m${base}b\x1b[38;5;49mc`,
    );
  });
});

describe("stripAndRestoreBgAnsi", () => {
  it("strips background from compound SGR while keeping foreground codes", () => {
    const reviewed = "\x1b[48;2;38;68;92m";
    assert.equal(
      stripAndRestoreBgAnsi(
        "\x1b[38;5;2;48;2;103;87;87mtext\x1b[0m!",
        reviewed,
      ),
      `\x1b[38;5;2m${reviewed}text\x1b[0m${reviewed}!`,
    );
  });

  it("preserves extended underline color (58) and strips indexed/named backgrounds", () => {
    const reviewed = "\x1b[48;2;38;68;92m";
    assert.equal(
      stripAndRestoreBgAnsi("\x1b[58;5;49mx\x1b[48;5;22;41my", reviewed),
      `\x1b[58;5;49mx${reviewed}y`,
    );
    assert.equal(
      restoreBgAfterReset("\x1b[58;5;49mx", reviewed),
      "\x1b[58;5;49mx",
    );
  });
});

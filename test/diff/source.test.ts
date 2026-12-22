import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  capDiffFilePatches,
  formatSpawnError,
  getDiff,
  MAX_FILE_PATCH_BYTES,
  parseDiffSource,
} from "../../src/diff/source.ts";

describe("parseDiffSource", () => {
  it("defaults to the unstaged git diff including untracked files", () => {
    assert.deepEqual(parseDiffSource(""), {
      label: "unstaged git diff",
      promptLabel: "the current unstaged git diff",
      args: [],
      includeUntracked: true,
    });
  });

  it("supports --no-untracked and explicit --untracked / --include-untracked", () => {
    assert.deepEqual(parseDiffSource("--no-untracked"), {
      label: "unstaged git diff",
      promptLabel: "the current unstaged git diff",
      args: [],
    });
    assert.deepEqual(parseDiffSource("--cached --untracked"), {
      label: "git diff --cached",
      promptLabel: "`git diff --cached`",
      args: ["--cached"],
      includeUntracked: true,
    });
    assert.equal(parseDiffSource("-- src/index.ts").includeUntracked, true);
    assert.equal(
      parseDiffSource("HEAD --include-untracked").includeUntracked,
      true,
    );
    assert.throws(
      () => parseDiffSource("--untracked --no-untracked"),
      /Cannot combine --untracked and --no-untracked/,
    );
  });

  it("tokenizes git diff args with whitespace and quotes", () => {
    assert.deepEqual(
      parseDiffSource("--cached -- src/'file name.ts' \"other file.ts\""),
      {
        label: "git diff --cached -- src/'file name.ts' \"other file.ts\"",
        promptLabel:
          "`git diff --cached -- src/'file name.ts' \"other file.ts\"`",
        args: ["--cached", "--", "src/file name.ts", "other file.ts"],
      },
    );
  });

  it("supports escaped spaces outside single quotes", () => {
    assert.deepEqual(parseDiffSource("-- path\\ with\\ spaces.ts").args, [
      "--",
      "path with spaces.ts",
    ]);
  });

  it("preserves literal @ in pathspecs after --", () => {
    assert.deepEqual(
      parseDiffSource("main...HEAD -- @types/index.ts '@file name.ts'").args,
      ["main...HEAD", "--", "@types/index.ts", "@file name.ts"],
    );
  });

  it("extracts turn-based mode without passing it to git diff", () => {
    assert.deepEqual(parseDiffSource("--cached --turn-based -- src/a.ts"), {
      label: "git diff --cached -- src/a.ts with turn-based review overlay",
      promptLabel: "`git diff --cached -- src/a.ts`",
      args: ["--cached", "--", "src/a.ts"],
      turnBased: true,
    });
  });

  it("preserves git revision syntax outside --", () => {
    assert.deepEqual(parseDiffSource("@~1").args, ["@~1"]);
    assert.deepEqual(parseDiffSource("@{upstream}").args, ["@{upstream}"]);
  });

  it("throws for unterminated quotes", () => {
    assert.throws(
      () => parseDiffSource("-- 'unterminated"),
      /Unterminated ' quote/,
    );
  });
});

describe("getDiff", () => {
  it("selects a literal leading @ pathspec, not a similarly named path", () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-diff-review-at-"));
    try {
      execFileSync("git", ["init"], { cwd, stdio: "ignore" });
      mkdirSync(join(cwd, "@types"));
      mkdirSync(join(cwd, "types"));
      writeFileSync(join(cwd, "@types", "global.d.ts"), "correct\n");
      writeFileSync(join(cwd, "types", "global.d.ts"), "wrong\n");
      const diff = getDiff(cwd, parseDiffSource("-- @types/global.d.ts"));
      assert.match(diff, /\+correct/);
      assert.doesNotMatch(diff, /\+wrong/);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });
  it("returns git diff output", () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-diff-review-"));
    try {
      execFileSync("git", ["init"], { cwd, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], {
        cwd,
      });
      execFileSync("git", ["config", "user.name", "Test User"], { cwd });
      execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd });
      writeFileSync(join(cwd, "example.txt"), "before\n");
      execFileSync("git", ["add", "example.txt"], { cwd });
      execFileSync("git", ["commit", "-m", "initial"], {
        cwd,
        stdio: "ignore",
      });
      writeFileSync(join(cwd, "example.txt"), "after\n");

      const diff = getDiff(cwd, parseDiffSource(""));

      assert.match(diff, /diff --git a\/example\.txt b\/example\.txt/);
      assert.match(diff, /-before/);
      assert.match(diff, /\+after/);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });

  it("includes untracked non-ignored files by default and respects --no-untracked and pathspecs", () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-diff-review-"));
    try {
      execFileSync("git", ["init"], { cwd, stdio: "ignore" });
      writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
      writeFileSync(join(cwd, "ignored.txt"), "skip me\n");
      writeFileSync(join(cwd, "brand-new.ts"), "export const x = 1;\n");
      writeFileSync(join(cwd, "other.ts"), "export const y = 2;\n");

      const defaultDiff = getDiff(cwd, parseDiffSource(""));
      assert.match(defaultDiff, /\+export const x = 1;/);
      assert.match(defaultDiff, /\+export const y = 2;/);
      assert.doesNotMatch(defaultDiff, /skip me/);

      const withoutUntracked = getDiff(cwd, parseDiffSource("--no-untracked"));
      assert.equal(withoutUntracked, "");

      const scopedDiff = getDiff(cwd, parseDiffSource("-- brand-new.ts"));
      assert.match(scopedDiff, /\+export const x = 1;/);
      assert.doesNotMatch(scopedDiff, /export const y = 2;/);

      const nestedDir = join(cwd, "nested");
      mkdirSync(nestedDir);
      const fromSubdir = getDiff(nestedDir, parseDiffSource(""));
      assert.match(fromSubdir, /\+export const x = 1;/);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });

  it("skips oversized untracked files above the 4 MiB per-file safety limit", () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-diff-review-"));
    try {
      execFileSync("git", ["init"], { cwd, stdio: "ignore" });
      writeFileSync(join(cwd, "small.ts"), "export const ok = true;\n");
      writeFileSync(
        join(cwd, "huge.txt"),
        Buffer.alloc(MAX_FILE_PATCH_BYTES + 1024, "x"),
      );

      const diff = getDiff(cwd, parseDiffSource(""));
      assert.match(diff, /\+export const ok = true;/);
      assert.match(diff, /diff --git a\/huge\.txt b\/huge\.txt/);
      assert.match(diff, /exceeds 4 MiB safety limit\./);
      assert.ok(Buffer.byteLength(diff, "utf8") < 10_000);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });

  it("caps oversized tracked file sections while keeping smaller files intact", () => {
    const smallSection = [
      "diff --git a/small.ts b/small.ts",
      "--- a/small.ts",
      "+++ b/small.ts",
      "@@ -1 +1 @@",
      "+ok",
      "",
    ].join("\n");
    const bigSection = [
      "diff --git a/big.ts b/big.ts",
      "--- a/big.ts",
      "+++ b/big.ts",
      "@@ -1 +1,10 @@",
      ...Array.from(
        { length: 10 },
        (_, index) => `+line-${index}-${"a".repeat(30)}`,
      ),
      "",
    ].join("\n");

    const capped = capDiffFilePatches(`${smallSection}${bigSection}`, 220);

    assert.match(capped, /\+ok/);
    assert.match(capped, /diff --git a\/big\.ts b\/big\.ts/);
    assert.match(capped, /Diff truncated at .* safety limit\./);
    assert.doesNotMatch(capped, /\+line-9-/);
  });

  it("caps single-line multi-byte UTF-8 patches cleanly within maxFileBytes", () => {
    const singleLine = `+${"👨‍👩‍👧‍👦".repeat(12)}`;
    const maxFileBytes = 100;
    const capped = capDiffFilePatches(singleLine, maxFileBytes);

    assert.ok(Buffer.byteLength(capped, "utf8") <= maxFileBytes);
    assert.doesNotMatch(capped, /\uFFFD/);
    assert.match(capped, /Diff truncated at .* safety limit\./);
  });

  it("formats ETIMEDOUT git errors clearly", () => {
    const error = Object.assign(new Error("timed out"), { code: "ETIMEDOUT" });
    assert.equal(formatSpawnError(error), "Git command timed out after 30s.");
  });

  it("throws a friendly git error", () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-diff-review-"));
    try {
      assert.throws(
        () => getDiff(cwd, parseDiffSource("")),
        /not a git repository/i,
      );
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });
});

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { getDiff, parseDiffSource } from "../../src/diff/source.ts";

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
    assert.equal(parseDiffSource("-- @src/index.ts").includeUntracked, true);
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

  it("strips pi @ path prefixes after --", () => {
    assert.deepEqual(
      parseDiffSource("main...HEAD -- @src/index.ts @'file name.ts'").args,
      ["main...HEAD", "--", "src/index.ts", "file name.ts"],
    );
  });

  it("extracts turn-based mode without passing it to git diff", () => {
    assert.deepEqual(parseDiffSource("--cached --turn-based -- @src/a.ts"), {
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

      const scopedDiff = getDiff(cwd, parseDiffSource("-- @brand-new.ts"));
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

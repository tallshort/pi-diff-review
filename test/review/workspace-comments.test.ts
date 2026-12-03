import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it } from "node:test";
import { buildCommentFromSelection } from "../../src/review/comments.ts";
import type { ReviewLine } from "../../src/review/types.ts";
import { WorkspaceCommentStore } from "../../src/review/workspace-comments.ts";

function buildLines(filePath: string, texts: string[]): ReviewLine[] {
  return texts.map((text, index) => ({
    id: `line-${index}`,
    kind: "context" as const,
    text: ` ${text}`,
    filePath,
    newLineNumber: index + 1,
    commentable: true,
  }));
}

function withTempRepo(
  files: Record<string, string>,
  run: (cwd: string) => void,
): void {
  const cwd = realpathSync(
    mkdtempSync(join(tmpdir(), "pi-diff-review-store-")),
  );
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(cwd, relativePath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, "utf8");
    }
    run(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe("WorkspaceCommentStore", () => {
  it("persists file comments and marks them stale after the file changes", () => {
    withTempRepo({ "src/example.ts": "one\ntwo\nthree\n" }, (cwd) => {
      const store = new WorkspaceCommentStore(cwd);
      const lines = buildLines("src/example.ts", ["one", "two", "three"]);
      store.syncFromComments(lines, [
        buildCommentFromSelection(lines, { start: 1, end: 1 }, "check this"),
      ]);

      let summary = store.summarize(lines);
      assert.equal(summary.visible, 1);
      assert.equal(summary.stale, 0);

      writeFileSync(
        join(cwd, "src", "example.ts"),
        "zero\none\ntwo\nthree\n",
        "utf8",
      );
      const movedLines = buildLines("src/example.ts", [
        "zero",
        "one",
        "two",
        "three",
      ]);
      summary = store.summarize(movedLines);
      assert.equal(summary.visible, 1);
      assert.equal(summary.stale, 1);

      const visible = [...store.getVisibleComments(movedLines).values()];
      assert.equal(visible[0]?.startNewLineNumber, 3);
      assert.equal(visible[0]?.text, "check this");
    });
  });

  it("removes submitted and relocated stale comments without deleting unsubmitted, hidden, or orphaned comments", () => {
    const files = {
      "src/example.ts": "one\ntwo\nthree\nfour\nfive\nsix\n",
      "src/hidden-shift.ts": "keep-a\ntarget-shift\nkeep-b\n",
      "src/orphaned.ts": "stay-1\ngone-soon\nstay-2\n",
      "src/other.ts": "alpha\nbeta\n",
    } as const;
    const linesFor = (path: keyof typeof files) =>
      buildLines(path, files[path].trimEnd().split("\n"));

    withTempRepo(files, (cwd) => {
      const store = new WorkspaceCommentStore(cwd);
      const exampleLines = linesFor("src/example.ts");
      const shiftLines = linesFor("src/hidden-shift.ts");
      const orphanLines = linesFor("src/orphaned.ts");
      const otherLines = linesFor("src/other.ts");

      store.syncFromComments(
        [...exampleLines, ...shiftLines, ...orphanLines, ...otherLines],
        [
          buildCommentFromSelection(
            exampleLines,
            { start: 1, end: 1 },
            "submitted stale comment",
          ),
          buildCommentFromSelection(
            exampleLines,
            { start: 5, end: 5 },
            "hidden unsubmitted comment",
          ),
          buildCommentFromSelection(
            shiftLines,
            { start: 1, end: 1 },
            "unsubmitted shifted comment",
          ),
          buildCommentFromSelection(
            orphanLines,
            { start: 1, end: 1 },
            "unsubmitted orphaned comment",
          ),
          buildCommentFromSelection(
            otherLines,
            { start: 0, end: 0 },
            "other file unsubmitted comment",
          ),
        ],
      );

      // Shift src/example.ts line 2 -> line 3 and resolve visible subset
      writeFileSync(
        join(cwd, "src", "example.ts"),
        "zero\none\ntwo\nthree\nfour\nfive\nsix\n",
        "utf8",
      );
      const movedSubset = buildLines("src/example.ts", [
        "zero",
        "one",
        "two",
        "three",
      ]);
      const submittedVisible = [
        ...store.getVisibleComments(movedSubset).values(),
      ];
      assert.equal(submittedVisible.length, 1);
      assert.equal(submittedVisible[0]?.startNewLineNumber, 3);

      // Relocate hidden-shift.ts line 2 -> line 4 while a brand-new comment is submitted at line 2
      writeFileSync(
        join(cwd, "src", "hidden-shift.ts"),
        "inserted-1\ninserted-2\nkeep-a\ntarget-shift\nkeep-b\n",
        "utf8",
      );
      // Orphan orphaned.ts while a brand-new comment is submitted at its old line 2
      writeFileSync(
        join(cwd, "src", "orphaned.ts"),
        "completely\nunrelated\ncontent\n",
        "utf8",
      );

      const removedIds = store.removeComments([
        ...submittedVisible,
        buildCommentFromSelection(
          shiftLines,
          { start: 1, end: 1 },
          "new comment at line 2",
        ),
        buildCommentFromSelection(
          orphanLines,
          { start: 1, end: 1 },
          "new comment at old orphan line 2",
        ),
      ]);

      assert.deepEqual([...removedIds], ["src/example.ts:2-2"]);

      const remainingTexts = store
        .list()
        .map((record) => record.text)
        .sort();
      assert.deepEqual(remainingTexts, [
        "hidden unsubmitted comment",
        "other file unsubmitted comment",
        "unsubmitted orphaned comment",
        "unsubmitted shifted comment",
      ]);
    });
  });
});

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
import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { runDiffReviewCommand, runViewCommand } from "../../src/index.ts";
import { getCachedComments } from "../../src/review/cache.ts";
import { buildCommentFromSelection } from "../../src/review/comments.ts";
import type {
  ReviewComment,
  ReviewLine,
  ReviewTheme,
  ReviewTui,
} from "../../src/review/types.ts";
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

async function withGitRepo(
  files: Record<string, string>,
  run: (cwd: string) => Promise<void>,
): Promise<void> {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "pi-diff-review-cmd-")));
  try {
    execFileSync("git", ["init"], { cwd, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], {
      cwd,
      stdio: "ignore",
    });
    execFileSync("git", ["config", "user.name", "Test User"], {
      cwd,
      stdio: "ignore",
    });
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(cwd, relativePath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, "utf8");
    }
    execFileSync("git", ["add", "."], { cwd, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "initial"], { cwd, stdio: "ignore" });
    await run(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

type InputAction = string | (() => void);

function createHarness(cwd: string) {
  const entries: Array<{
    type: string;
    customType: string;
    data: { cacheKey?: string; comments?: ReviewComment[] };
  }> = [];
  const sentMessages: string[] = [];
  let queuedInputs: InputAction[] = ["q"];

  const pi = {
    appendEntry(
      customType: string,
      data: { cacheKey?: string; comments?: ReviewComment[] },
    ) {
      entries.push({ type: "custom", customType, data });
    },
    sendUserMessage(message: string) {
      sentMessages.push(message);
    },
  } as unknown as ExtensionAPI;

  const tui: ReviewTui = {
    requestRender: () => {},
    terminal: { rows: 24, columns: 100 },
  };
  const theme = {
    fg: (_token: string, text: string) => text,
    bg: (_token: string, text: string) => text,
  } as ReviewTheme;

  const ctx = {
    cwd,
    sessionManager: {
      getEntries: () => entries,
    },
    ui: {
      notify: () => {},
      custom: async <T>(
        factory: (
          t: ReviewTui,
          th: ReviewTheme,
          keys: unknown,
          done: (result: T) => void,
        ) => { handleInput(data: string): void },
      ) => {
        let result: T | undefined;
        const component = factory(tui, theme, {}, (value) => {
          result ??= value;
        });
        for (const action of queuedInputs) {
          if (result !== undefined) break;
          if (typeof action === "function") action();
          else component.handleInput(action);
        }
        if (result === undefined) component.handleInput("q");
        return result!;
      },
    },
  } as unknown as ExtensionCommandContext;

  const setInputs = (...inputs: InputAction[]) => {
    queuedInputs = inputs;
  };

  const getCacheKeys = () => [
    ...new Set(
      entries
        .filter((e) => e.customType === "pi-diff-review-cache")
        .map((e) => e.data.cacheKey)
        .filter((k): k is string => Boolean(k)),
    ),
  ];

  const getNonEmptyCacheKeys = () =>
    getCacheKeys().filter((key) => getCachedComments(ctx, key).size > 0);

  return {
    pi,
    ctx,
    entries,
    sentMessages,
    setInputs,
    getCacheKeys,
    getNonEmptyCacheKeys,
  };
}

describe("review command submit comment clearing", () => {
  it("clears both session cache and submitted workspace comments on Enter while preserving drafts on q/Esc", async () => {
    await withGitRepo(
      {
        "src/example.ts": "one\ntwo\nthree\n",
        "src/other.ts": "alpha\nbeta\n",
      },
      async (cwd) => {
        const store = new WorkspaceCommentStore(cwd);
        const exampleLines = buildLines("src/example.ts", [
          "one",
          "two",
          "three",
        ]);
        const otherLines = buildLines("src/other.ts", ["alpha", "beta"]);
        store.syncFromComments(
          [...exampleLines, ...otherLines],
          [
            buildCommentFromSelection(
              exampleLines,
              { start: 1, end: 1 },
              "fix line two",
            ),
            buildCommentFromSelection(
              otherLines,
              { start: 0, end: 0 },
              "other file draft",
            ),
          ],
        );

        const { pi, ctx, sentMessages, setInputs, getNonEmptyCacheKeys } =
          createHarness(cwd);

        // Edit in /view and cancel via `q` -> preserves both session cache and workspace store
        setInputs("j", "c", ..."session draft", "\r", "q");
        await runViewCommand(pi, "src/example.ts", ctx);
        assert.equal(sentMessages.length, 0);
        assert.equal(store.list().length, 2);
        assert.equal(getNonEmptyCacheKeys().length, 1);

        // Reopen and submit via Enter -> clears session cache + submitted workspace comment
        setInputs("\r");
        await runViewCommand(pi, "src/example.ts", ctx);
        assert.equal(sentMessages.length, 1);
        assert.match(sentMessages[0]!, /session draft/);
        assert.deepEqual(getNonEmptyCacheKeys(), []);
        assert.deepEqual(
          store.list().map((record) => record.text),
          ["other file draft"],
        );

        // Reopening and pressing Enter does not re-send previously submitted comment
        setInputs("\r");
        await runViewCommand(pi, "src/example.ts", ctx);
        assert.equal(sentMessages.length, 1);
      },
    );
  });

  it("clears session caches across mid-session r reloads (including global/removed comments) and across /diff -> /view", async () => {
    await withGitRepo(
      {
        "src/example.ts": "line1\nline2\nline3\n",
        "src/other.ts": "alpha\nbeta\n",
      },
      async (cwd) => {
        const store = new WorkspaceCommentStore(cwd);
        const otherLines = buildLines("src/other.ts", ["alpha", "beta"]);
        store.syncFromComments(otherLines, [
          buildCommentFromSelection(
            otherLines,
            { start: 1, end: 1 },
            "other file draft",
          ),
        ]);

        const examplePath = join(cwd, "src", "example.ts");
        writeFileSync(examplePath, "line1-changed\nline2\nline3\n", "utf8");

        const {
          pi,
          ctx,
          entries,
          sentMessages,
          setInputs,
          getCacheKeys,
          getNonEmptyCacheKeys,
        } = createHarness(cwd);

        // 1) Open /diff, comment removed line1 + added `+line1-changed` + overall comment, exit via Esc
        setInputs(
          "c",
          ..."removed note",
          "\r",
          "j",
          "c",
          ..."diff comment",
          "\r",
          "C",
          ..."overall note",
          "\r",
          "\x1b",
        );
        await runDiffReviewCommand(pi, "", ctx);
        assert.equal(sentMessages.length, 0);
        assert.equal(getNonEmptyCacheKeys().length, 1);

        // 2) Submit added line comment via /view -> scrubs /view AND matching comment from /diff cache + workspace store
        setInputs("\r");
        await runViewCommand(pi, "src/example.ts", ctx);
        assert.equal(sentMessages.length, 1);
        assert.match(sentMessages[0]!, /diff comment/);
        assert.deepEqual(
          store.list().map((r) => r.text),
          ["other file draft"],
        );
        // Removed-line & global comments stayed in /diff cache only (never shown in /view)
        const diffKey = getNonEmptyCacheKeys()[0]!;
        assert.deepEqual(
          [...getCachedComments(ctx, diffKey).values()]
            .map((c) => c.text)
            .sort(),
          ["overall note", "removed note"],
        );

        // 3) Reopen /diff, mutate disk mid-session, press `r` reload (creating a 2nd distinct cache key), then Enter submit
        const keyCountBeforeReload = getCacheKeys().length;
        setInputs(
          () => {
            writeFileSync(
              examplePath,
              "line1-reloaded\nline2\nline3\n",
              "utf8",
            );
          },
          "r",
          "\r",
        );
        await runDiffReviewCommand(pi, "", ctx);
        assert.equal(sentMessages.length, 2);
        assert.match(sentMessages[1]!, /overall note/);
        assert.match(sentMessages[1]!, /removed note/);
        assert.ok(getCacheKeys().length > keyCountBeforeReload);

        // Both pre-reload and post-reload cache keys are cleared (no global/removed resurrection)
        assert.deepEqual(getNonEmptyCacheKeys(), []);
        assert.deepEqual(
          store.list().map((r) => r.text),
          ["other file draft"],
        );

        // 4) Reopening /diff and pressing Enter does not re-send old comments
        const entriesBeforeReopen = entries.length;
        setInputs("\r");
        await runDiffReviewCommand(pi, "", ctx);
        assert.equal(sentMessages.length, 2);
        assert.equal(entries.length, entriesBeforeReopen);
      },
    );
  });
});

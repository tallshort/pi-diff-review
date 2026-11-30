import { createHash } from "node:crypto";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { getDiff, parseDiffSource } from "./diff/source.ts";
import { parseDiff } from "./diff/parser.ts";
import { applyReviewedOverlay } from "./diff/turn-based-overlay.ts";
import { PiModelDiffExplainer } from "./explanation/explainer.ts";
import {
  getLastReviewSnapshot,
  getCachedAsk,
  getCachedComments,
  getCachedExplanations,
  persistLastReviewSnapshot,
  persistCachedAsk,
  persistCachedComments,
  persistCachedExplanations,
} from "./review/cache.ts";
import {
  carryOverRemovedLineComments,
  formatCommentCount,
  GLOBAL_COMMENT_KEY,
} from "./review/comments.ts";
import { ReviewComponent } from "./review/component.ts";
import { buildReviewPrompt, buildViewReviewPrompt } from "./review/prompt.ts";
import type {
  ReviewComment,
  ReviewLine,
  ReviewResult,
  WorkspaceCommentSummary,
} from "./review/types.ts";
import { WorkspaceCommentStore } from "./review/workspace-comments.ts";
import { parseViewFiles } from "./view/parser.ts";
import { parseViewSource, resolveViewFiles } from "./view/source.ts";

function getReviewCacheKey(cwd: string, label: string, text: string): string {
  const hash = createHash("sha256").update(text).digest("hex");
  return `${cwd}\0${label}\0${hash}`;
}

function getReviewScopeKey(cwd: string, args: string[]): string {
  return `${cwd}\0diff\0${JSON.stringify(args)}`;
}

export function registerDiffReviewCommand(pi: ExtensionAPI): void {
  pi.registerCommand("diff", {
    description: "Review a git diff in a custom TUI (/diff [git diff args])",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      let source;
      let diffText: string;
      try {
        source = parseDiffSource(args);
        diffText = getDiff(ctx.cwd, source);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Unable to read diff: ${message}`, "error");
        return;
      }

      if (!diffText.trim()) {
        ctx.ui.notify(`No changes to review for ${source.label}.`, "info");
        return;
      }

      const turnBasedScopeKey = source.turnBased
        ? getReviewScopeKey(ctx.cwd, source.args)
        : undefined;
      const loadDiffSnapshot = (text: string) => {
        const lines = text.trim() ? parseDiff(text) : [];
        let marked: number | undefined;
        if (turnBasedScopeKey && lines.length > 0) {
          const previousLines = getLastReviewSnapshot(ctx, turnBasedScopeKey);
          if (previousLines)
            marked = applyReviewedOverlay(lines, previousLines);
        }
        return {
          lines,
          cacheKey: getReviewCacheKey(ctx.cwd, source.label, text),
          marked,
        };
      };

      const initial = loadDiffSnapshot(diffText);
      if (turnBasedScopeKey) {
        if (initial.marked != null) {
          ctx.ui.notify(
            `Marked ${initial.marked} reviewed line${initial.marked === 1 ? "" : "s"}.`,
            "info",
          );
        } else {
          ctx.ui.notify(
            "No reviewed baseline found. Press M to toggle the current hunk as reviewed.",
            "info",
          );
        }
      }
      await openReview(pi, ctx, {
        title: source.label,
        promptLabel: source.promptLabel,
        cacheKey: initial.cacheKey,
        reviewLines: initial.lines,
        markReviewed:
          turnBasedScopeKey == null
            ? undefined
            : (reviewedLines) =>
                persistLastReviewSnapshot(pi, turnBasedScopeKey, reviewedLines),
        reload: () => loadDiffSnapshot(getDiff(ctx.cwd, source)),
        buildPrompt: (comments) =>
          buildReviewPrompt(comments, source.promptLabel),
      });
    },
  });
}

export function registerViewCommand(pi: ExtensionAPI): void {
  pi.registerCommand("view", {
    description:
      "Review one or more files or folders in a custom TUI (/view <paths...>)",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      let source;
      let files: string[];
      try {
        source = parseViewSource(args);
        files = resolveViewFiles(ctx.cwd, source);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Unable to open view: ${message}`, "error");
        return;
      }

      if (files.length === 0) {
        ctx.ui.notify(
          "No viewable text files matched the requested paths.",
          "info",
        );
        return;
      }

      const workspaceStore = new WorkspaceCommentStore(ctx.cwd);
      const buildViewSnapshot = (viewFiles: string[]) => {
        const lines = parseViewFiles(workspaceStore.rootPath, viewFiles);
        const contentKey = lines.map((line) => line.text).join("\n");
        return {
          lines,
          cacheKey: getReviewCacheKey(ctx.cwd, source.label, contentKey),
        };
      };
      const initial = buildViewSnapshot(files);

      await openReview(pi, ctx, {
        title: source.label,
        promptLabel: source.promptLabel,
        cacheKey: initial.cacheKey,
        reviewLines: initial.lines,
        workspaceStore,
        reload: () => buildViewSnapshot(resolveViewFiles(ctx.cwd, source)),
        buildPrompt: (comments) =>
          buildViewReviewPrompt(comments, source.promptLabel),
      });
    },
  });
}

type OpenReviewOptions = {
  title: string;
  promptLabel: string;
  cacheKey: string;
  reviewLines: ReviewLine[];
  buildPrompt: (comments: ReviewComment[]) => string;
  markReviewed?: (reviewedLines: ReviewLine[]) => void;
  reload: () => { lines: ReviewLine[]; cacheKey: string };
  workspaceStore?: WorkspaceCommentStore;
};

async function openReview(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  options: OpenReviewOptions,
): Promise<void> {
  const workspaceStore =
    options.workspaceStore ?? new WorkspaceCommentStore(ctx.cwd);
  let currentLines = options.reviewLines;
  let currentCacheKey = options.cacheKey;
  const cachedComments = getCachedComments(ctx, currentCacheKey);
  const comments = workspaceStore.getVisibleComments(currentLines);
  for (const [id, comment] of cachedComments) comments.set(id, comment);

  const explanations = getCachedExplanations(ctx, currentCacheKey);
  const ask = getCachedAsk(ctx, currentCacheKey);
  notifyRestoredState(
    ctx,
    cachedComments.size,
    explanations.size,
    Boolean(ask),
  );
  let workspaceSummary = workspaceStore.summarize(currentLines);
  notifyWorkspaceSummary(ctx, workspaceSummary);

  const handleReload = (currentComments: Map<string, ReviewComment>) => {
    let reloaded: { lines: ReviewLine[]; cacheKey: string };
    try {
      reloaded = options.reload();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(`Unable to reload: ${message}`, "error");
      return undefined;
    }
    currentLines = reloaded.lines;
    currentCacheKey = reloaded.cacheKey;
    const nextComments = workspaceStore.getVisibleComments(currentLines);
    const globalComment = currentComments.get(GLOBAL_COMMENT_KEY);
    if (globalComment) {
      nextComments.set(GLOBAL_COMMENT_KEY, globalComment);
    }
    carryOverRemovedLineComments(currentComments, currentLines, nextComments);
    persistCachedComments(pi, currentCacheKey, nextComments.values());
    workspaceSummary = workspaceStore.summarize(currentLines);
    ctx.ui.notify(
      currentLines.length === 0
        ? `Reloaded: no changes to review for ${options.title}.`
        : "Reloaded changes from disk.",
      "info",
    );
    return { lines: currentLines, comments: nextComments };
  };

  const result = await ctx.ui.custom<ReviewResult>(
    (tui, theme, _keys, done) =>
      new ReviewComponent(
        tui,
        theme,
        options.title,
        currentLines,
        comments,
        done,
        new PiModelDiffExplainer(ctx),
        (updatedComments) => {
          persistCachedComments(pi, currentCacheKey, updatedComments.values());
          workspaceStore.syncFromComments(
            currentLines,
            updatedComments.values(),
          );
          workspaceSummary = workspaceStore.summarize(currentLines);
        },
        explanations,
        (updatedExplanations) =>
          persistCachedExplanations(pi, currentCacheKey, updatedExplanations),
        ask,
        (updatedAsk) => persistCachedAsk(pi, currentCacheKey, updatedAsk),
        () => workspaceSummary,
        options.markReviewed
          ? (reviewedLines) => options.markReviewed?.(reviewedLines)
          : undefined,
        handleReload,
      ),
  );

  handleReviewResult(
    pi,
    ctx,
    { ...options, cacheKey: currentCacheKey },
    result,
  );
}

function notifyRestoredState(
  ctx: ExtensionCommandContext,
  commentCount: number,
  explanationCount: number,
  hasAsk: boolean,
): void {
  if (commentCount > 0) {
    ctx.ui.notify(
      `Restored ${commentCount} cached review comment${commentCount === 1 ? "" : "s"}.`,
      "info",
    );
  }
  if (explanationCount > 0) {
    ctx.ui.notify(
      `Restored ${explanationCount} cached explanation${explanationCount === 1 ? "" : "s"}.`,
      "info",
    );
  }
  if (hasAsk) ctx.ui.notify("Restored cached ask answer.", "info");
}

function notifyWorkspaceSummary(
  ctx: ExtensionCommandContext,
  summary: WorkspaceCommentSummary,
): void {
  const visibilityMessage = joinMessages(
    summary.hiddenInCurrentFiles > 0
      ? `${formatCommentCount(summary.hiddenInCurrentFiles)} hidden in current files`
      : undefined,
    summary.elsewhere > 0
      ? `${formatCommentCount(summary.elsewhere)} elsewhere in the workspace`
      : undefined,
  );
  if (visibilityMessage) ctx.ui.notify(visibilityMessage, "info");

  const staleMessage = joinMessages(
    summary.stale > 0 ? formatCommentCount(summary.stale, "stale") : undefined,
    summary.orphaned > 0
      ? formatCommentCount(summary.orphaned, "orphaned")
      : undefined,
  );
  if (staleMessage) ctx.ui.notify(staleMessage, "warning");
}

function joinMessages(...messages: Array<string | undefined>): string {
  return messages
    .filter((message): message is string => Boolean(message))
    .join(" • ");
}

function handleReviewResult(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  options: OpenReviewOptions,
  result: ReviewResult | undefined,
): void {
  if (!result || result.action !== "submit") return;
  if (result.comments.length === 0) {
    ctx.ui.notify("No review comments to send.", "info");
    persistCachedComments(pi, options.cacheKey, []);
    return;
  }
  persistCachedComments(pi, options.cacheKey, []);
  pi.sendUserMessage(options.buildPrompt(result.comments));
}

import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import type {
  PersistedAsk,
  ReviewComment,
  ReviewLine,
  ReviewSnapshotLine,
} from "./types.ts";
import { getReviewCommentPersistentId } from "./workspace-comments.ts";

const REVIEW_COMMENT_CACHE_ENTRY = "pi-diff-review-cache";
const REVIEW_EXPLANATION_CACHE_ENTRY = "pi-diff-review-explanation-cache";
const REVIEW_ASK_CACHE_ENTRY = "pi-diff-review-ask-cache";
const REVIEW_SNAPSHOT_CACHE_ENTRY = "pi-diff-review-snapshot-cache";

type ReviewCommentCacheEntry = {
  cacheKey: string;
  comments: ReviewComment[];
  updatedAt: number;
};

type ReviewExplanationCacheEntry = {
  cacheKey: string;
  explanations: Record<string, string>;
  updatedAt: number;
};

type ReviewAskCacheEntry = {
  cacheKey: string;
  ask?: PersistedAsk;
  updatedAt: number;
};

type ReviewSnapshotCacheEntry = {
  scopeKey: string;
  lines: ReviewSnapshotLine[];
  updatedAt: number;
};

function getLatestCommentEntries(
  ctx: ExtensionCommandContext,
): Map<string, ReviewCommentCacheEntry> {
  const latestByKey = new Map<string, ReviewCommentCacheEntry>();
  for (const entry of ctx.sessionManager.getEntries()) {
    if (
      entry.type !== "custom" ||
      entry.customType !== REVIEW_COMMENT_CACHE_ENTRY
    ) {
      continue;
    }

    const data = entry.data as Partial<ReviewCommentCacheEntry> | undefined;
    if (typeof data?.cacheKey !== "string" || !Array.isArray(data.comments)) {
      continue;
    }

    const updatedAt = data.updatedAt ?? 0;
    const previous = latestByKey.get(data.cacheKey);
    if (!previous || updatedAt >= previous.updatedAt) {
      latestByKey.set(data.cacheKey, {
        cacheKey: data.cacheKey,
        comments: data.comments,
        updatedAt,
      });
    }
  }
  return latestByKey;
}

export function getCachedComments(
  ctx: ExtensionCommandContext,
  cacheKey: string,
): Map<string, ReviewComment> {
  const latest = getLatestCommentEntries(ctx).get(cacheKey);
  return new Map(
    (latest?.comments ?? []).map((comment) => [comment.id, comment]),
  );
}

export function persistCachedComments(
  pi: ExtensionAPI,
  cacheKey: string,
  comments: Iterable<ReviewComment>,
): void {
  pi.appendEntry(REVIEW_COMMENT_CACHE_ENTRY, {
    cacheKey,
    comments: [...comments],
    updatedAt: Date.now(),
  } satisfies ReviewCommentCacheEntry);
}

function getCacheScrubKey(comment: ReviewComment): string | undefined {
  const persistentId = getReviewCommentPersistentId(comment);
  if (persistentId) return persistentId;
  if (comment.global) return `global:${comment.text}`;
  if (
    comment.filePath &&
    comment.startOldLineNumber != null &&
    comment.endOldLineNumber != null
  ) {
    return `removed:${comment.filePath.replace(/\\/g, "/")}:${comment.startOldLineNumber}-${comment.endOldLineNumber}:${comment.lineText}`;
  }
  return undefined;
}

export function clearSubmittedCachedComments(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  clearedCacheKeys: Iterable<string>,
  submittedComments: Iterable<ReviewComment>,
  clearedPersistentIds?: ReadonlySet<string>,
): void {
  const clearedKeys = new Set(clearedCacheKeys);
  for (const cacheKey of clearedKeys) {
    persistCachedComments(pi, cacheKey, []);
  }

  const scrubKeys = new Set(clearedPersistentIds);
  for (const comment of submittedComments) {
    const key = getCacheScrubKey(comment);
    if (key) scrubKeys.add(key);
  }
  if (scrubKeys.size === 0) return;

  for (const entry of getLatestCommentEntries(ctx).values()) {
    if (clearedKeys.has(entry.cacheKey)) continue;
    const remaining = entry.comments.filter((comment) => {
      const key = getCacheScrubKey(comment);
      return !key || !scrubKeys.has(key);
    });
    if (remaining.length !== entry.comments.length) {
      persistCachedComments(pi, entry.cacheKey, remaining);
    }
  }
}

export function getCachedExplanations(
  ctx: ExtensionCommandContext,
  cacheKey: string,
): Map<string, string> {
  let latest: ReviewExplanationCacheEntry | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    if (
      entry.type !== "custom" ||
      entry.customType !== REVIEW_EXPLANATION_CACHE_ENTRY
    ) {
      continue;
    }

    const data = entry.data as Partial<ReviewExplanationCacheEntry> | undefined;
    if (
      data?.cacheKey !== cacheKey ||
      !data.explanations ||
      typeof data.explanations !== "object" ||
      Array.isArray(data.explanations)
    ) {
      continue;
    }

    if (!latest || (data.updatedAt ?? 0) >= latest.updatedAt) {
      latest = {
        cacheKey: data.cacheKey,
        explanations: Object.fromEntries(
          Object.entries(data.explanations).filter(
            (entry): entry is [string, string] =>
              typeof entry[0] === "string" && typeof entry[1] === "string",
          ),
        ),
        updatedAt: data.updatedAt ?? 0,
      };
    }
  }

  return new Map(Object.entries(latest?.explanations ?? {}));
}

export function persistCachedExplanations(
  pi: ExtensionAPI,
  cacheKey: string,
  explanations: Map<string, string>,
): void {
  pi.appendEntry(REVIEW_EXPLANATION_CACHE_ENTRY, {
    cacheKey,
    explanations: Object.fromEntries(explanations),
    updatedAt: Date.now(),
  } satisfies ReviewExplanationCacheEntry);
}

export function getCachedAsk(
  ctx: ExtensionCommandContext,
  cacheKey: string,
): PersistedAsk | undefined {
  let latest: ReviewAskCacheEntry | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    if (
      entry.type !== "custom" ||
      entry.customType !== REVIEW_ASK_CACHE_ENTRY
    ) {
      continue;
    }

    const data = entry.data as Partial<ReviewAskCacheEntry> | undefined;
    if (data?.cacheKey !== cacheKey) continue;

    const ask = data.ask;
    const validAsk =
      ask &&
      typeof ask === "object" &&
      typeof ask.scopeKey === "string" &&
      typeof ask.anchorLineId === "string" &&
      typeof ask.text === "string"
        ? ask
        : undefined;

    if (!latest || (data.updatedAt ?? 0) >= latest.updatedAt) {
      latest = {
        cacheKey: data.cacheKey,
        ask: validAsk,
        updatedAt: data.updatedAt ?? 0,
      };
    }
  }

  return latest?.ask;
}

export function persistCachedAsk(
  pi: ExtensionAPI,
  cacheKey: string,
  ask?: PersistedAsk,
): void {
  pi.appendEntry(REVIEW_ASK_CACHE_ENTRY, {
    cacheKey,
    ask,
    updatedAt: Date.now(),
  } satisfies ReviewAskCacheEntry);
}

export function getLastReviewSnapshot(
  ctx: ExtensionCommandContext,
  scopeKey: string,
): ReviewSnapshotLine[] | undefined {
  let latest: ReviewSnapshotCacheEntry | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    if (
      entry.type !== "custom" ||
      entry.customType !== REVIEW_SNAPSHOT_CACHE_ENTRY
    ) {
      continue;
    }

    const data = entry.data as Partial<ReviewSnapshotCacheEntry> | undefined;
    if (data?.scopeKey !== scopeKey || !Array.isArray(data.lines)) continue;

    const lines = data.lines.filter(isReviewSnapshotLine);
    if (!latest || (data.updatedAt ?? 0) >= latest.updatedAt) {
      latest = {
        scopeKey: data.scopeKey,
        lines,
        updatedAt: data.updatedAt ?? 0,
      };
    }
  }

  return latest?.lines;
}

export function persistLastReviewSnapshot(
  pi: ExtensionAPI,
  scopeKey: string,
  lines: ReviewLine[] | ReviewSnapshotLine[],
): void {
  pi.appendEntry(REVIEW_SNAPSHOT_CACHE_ENTRY, {
    scopeKey,
    lines: lines.map((line) => ({
      kind: line.kind,
      text: line.text,
      filePath: line.filePath,
      oldLineNumber: line.oldLineNumber,
      newLineNumber: line.newLineNumber,
    })),
    updatedAt: Date.now(),
  } satisfies ReviewSnapshotCacheEntry);
}

function isReviewSnapshotLine(value: unknown): value is ReviewSnapshotLine {
  if (!value || typeof value !== "object") return false;
  const line = value as Partial<ReviewSnapshotLine>;
  return (
    typeof line.kind === "string" &&
    typeof line.text === "string" &&
    (line.filePath == null || typeof line.filePath === "string") &&
    (line.oldLineNumber == null || typeof line.oldLineNumber === "number") &&
    (line.newLineNumber == null || typeof line.newLineNumber === "number")
  );
}

import type { ReviewComment } from "./types.ts";

type LineNumbers = {
  filePath?: string;
  oldLineNumber?: number;
  newLineNumber?: number;
};

export function formatLocation(line: LineNumbers): string {
  const file = line.filePath ?? "(unknown file)";
  const numbers = formatLineNumbers(line);
  return numbers ? `${file}:${numbers}` : file;
}

/** Line numbers without the file path, for callers already naming the file. */
function formatLineNumbers(line: LineNumbers): string {
  const { oldLineNumber: oldNumber, newLineNumber: newNumber } = line;
  if (oldNumber != null && newNumber != null) {
    return oldNumber === newNumber
      ? `${newNumber}`
      : `old:${oldNumber}/new:${newNumber}`;
  }
  if (newNumber != null) return `new:${newNumber}`;
  if (oldNumber != null) return `old:${oldNumber}`;
  return "";
}

/** "start -> end" naming the file once, for the diff view. */
export function formatCompactLocationRange(
  start: LineNumbers,
  end: LineNumbers,
): string {
  const startText = formatLocation(start);
  const endText = formatLineNumbers(end);
  // A range starts at a located line; an end without numbers adds nothing.
  if (!endText || startText === formatLocation(end)) return startText;
  return `${startText} -> ${endText}`;
}

function commentNumbers(comment: ReviewComment, atEnd: boolean): LineNumbers {
  return {
    filePath: comment.filePath,
    oldLineNumber: atEnd
      ? comment.endOldLineNumber
      : comment.startOldLineNumber,
    newLineNumber: atEnd
      ? comment.endNewLineNumber
      : comment.startNewLineNumber,
  };
}

/** Fully qualified location for prompts, where the reader has no context. */
export function formatCommentLocation(comment: ReviewComment): string {
  if (comment.global) return "Overall diff";
  const start = formatLocation(commentNumbers(comment, false));
  const end = formatLocation(commentNumbers(comment, true));
  return start === end ? start : `${start} -> ${end}`;
}

/** Compact location for the diff view, where the file name is already around. */
export function formatCommentRange(comment: ReviewComment): string {
  if (comment.global) return "Overall diff";
  return formatCompactLocationRange(
    commentNumbers(comment, false),
    commentNumbers(comment, true),
  );
}

export function buildReviewPrompt(
  comments: ReviewComment[],
  promptLabel: string,
): string {
  return buildCommentPrompt(
    comments,
    `Address this local code review feedback for ${promptLabel}.`,
    "diff",
  );
}

export function buildViewReviewPrompt(
  comments: ReviewComment[],
  promptLabel: string,
): string {
  return buildCommentPrompt(
    comments,
    `Address this code review feedback for ${promptLabel}.`,
    "ts",
  );
}

function buildCommentPrompt(
  comments: ReviewComment[],
  intro: string,
  codeFenceLanguage: string,
): string {
  const body = comments
    .map((comment) => {
      const location = formatCommentLocation(comment);
      const excerpt = comment.lineText.trim()
        ? `\n  Excerpt:\n\n\`\`\`${codeFenceLanguage}\n${comment.lineText}\n\`\`\``
        : "";
      const context =
        comment.global && comment.context
          ? `\n  Context when the comment editor was opened (reference only; the comment remains overall unless its text specifies otherwise): ${JSON.stringify(comment.context)}`
          : "";
      return `- \`${location}\` — ${comment.text}${context}${excerpt}`;
    })
    .join("\n");

  return `${intro}\n\n## Review comments\n${body}\n\nPlease apply the feedback and summarize what changed.`;
}

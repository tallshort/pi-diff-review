import type { ReviewLine } from "../review/types.ts";

export type IntralineRange = {
  start: number;
  end: number;
};

const TRUECOLOR_BG_PATTERN = /\x1b\[48;2;(\d+);(\d+);(\d+)m/;
const TRUECOLOR_FG_PATTERN = /\x1b\[38;2;(\d+);(\d+);(\d+)m/;

/**
 * Pairs contiguous remove/add runs (same order as split view) and returns the
 * changed character slice for each line using common prefix/suffix trimming.
 */
export function buildIntralineDiffRanges(
  lines: ReviewLine[],
  getText: (line: ReviewLine) => string,
): Map<number, IntralineRange> {
  const ranges = new Map<number, IntralineRange>();
  let index = 0;

  while (index < lines.length) {
    const filePath = lines[index]?.filePath;
    if (lines[index]?.kind !== "remove" && lines[index]?.kind !== "add") {
      index++;
      continue;
    }

    const removals: number[] = [];
    const additions: number[] = [];

    while (
      index < lines.length &&
      lines[index]?.kind === "remove" &&
      lines[index]?.filePath === filePath
    ) {
      removals.push(index++);
    }
    while (
      index < lines.length &&
      lines[index]?.kind === "add" &&
      lines[index]?.filePath === filePath
    ) {
      additions.push(index++);
    }

    const pairCount = Math.min(removals.length, additions.length);
    for (let offset = 0; offset < pairCount; offset++) {
      const oldIndex = removals[offset]!;
      const newIndex = additions[offset]!;
      const diff = computeChangedRanges(
        getText(lines[oldIndex]!),
        getText(lines[newIndex]!),
      );
      if (!diff) continue;
      if (diff.oldRange) ranges.set(oldIndex, diff.oldRange);
      if (diff.newRange) ranges.set(newIndex, diff.newRange);
    }
  }

  return ranges;
}

export function computeChangedRanges(
  oldText: string,
  newText: string,
): { oldRange?: IntralineRange; newRange?: IntralineRange } | undefined {
  if (oldText === newText) return undefined;

  let prefix = 0;
  const minLength = Math.min(oldText.length, newText.length);
  while (prefix < minLength && oldText[prefix] === newText[prefix]) {
    prefix++;
  }
  if (prefix > 0 && isHighSurrogate(oldText.charCodeAt(prefix - 1))) {
    prefix--;
  }

  let suffix = 0;
  const maxSuffix = minLength - prefix;
  while (
    suffix < maxSuffix &&
    oldText[oldText.length - 1 - suffix] ===
      newText[newText.length - 1 - suffix]
  ) {
    suffix++;
  }
  if (
    suffix > 0 &&
    isLowSurrogate(oldText.charCodeAt(oldText.length - suffix))
  ) {
    suffix--;
  }

  // Skip highlighting completely unrelated rewritten lines.
  if (prefix === 0 && suffix === 0) return undefined;

  const oldEnd = oldText.length - suffix;
  const newEnd = newText.length - suffix;
  return {
    oldRange: oldEnd > prefix ? { start: prefix, end: oldEnd } : undefined,
    newRange: newEnd > prefix ? { start: prefix, end: newEnd } : undefined,
  };
}

/**
 * Derives a stronger same-hue truecolor background from a theme bg ANSI code.
 * When `accentFgAnsi` is a 24-bit RGB foreground code, blends toward it so the
 * highlight keeps its hue instead of washing out toward gray on dark themes.
 * Returns undefined when the theme does not emit a 24-bit RGB background.
 */
export function deriveIntralineBgAnsi(
  baseBgAnsi: string | undefined,
  accentFgAnsi?: string,
): string | undefined {
  const match = baseBgAnsi?.match(TRUECOLOR_BG_PATTERN);
  if (!match) return undefined;

  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  const fgMatch = accentFgAnsi?.match(TRUECOLOR_FG_PATTERN);
  if (fgMatch) {
    const weight = luminance < 128 ? 0.28 : 0.25;
    const blend = (base: number, target: number) =>
      Math.max(0, Math.min(255, Math.round(base + (target - base) * weight)));
    return `\x1b[48;2;${blend(r, Number(fgMatch[1]))};${blend(g, Number(fgMatch[2]))};${blend(b, Number(fgMatch[3]))}m`;
  }

  const adjust = (channel: number) =>
    luminance < 128
      ? Math.min(255, Math.round(channel + (255 - channel) * 0.22))
      : Math.round(channel * 0.8);

  return `\x1b[48;2;${adjust(r)};${adjust(g)};${adjust(b)}m`;
}

/**
 * Applies `bgAnsi` to visible characters in `[start, end)` while preserving
 * existing ANSI foreground styling and surviving compound SGR resets.
 */
export function applyAnsiBgToRange(
  text: string,
  start: number,
  end: number,
  bgAnsi: string,
): string {
  if (start >= end || !text || !bgAnsi) return text;

  const csiPattern = /\x1b\[([0-9;]*)([A-Za-z])/g;
  let result = "";
  let visibleIndex = 0;
  let inside = false;
  let cursor = 0;

  const pushPlain = (chunk: string) => {
    for (let i = 0; i < chunk.length; i++) {
      if (!inside && visibleIndex === start) {
        result += bgAnsi;
        inside = true;
      }
      result += chunk[i]!;
      visibleIndex++;
      if (inside && visibleIndex === end) {
        result += "\x1b[49m";
        inside = false;
      }
    }
  };

  let match: RegExpExecArray | null;
  while ((match = csiPattern.exec(text)) !== null) {
    if (match.index > cursor) {
      pushPlain(text.slice(cursor, match.index));
    }
    const seq = match[0];
    result += seq;
    if (inside && match[2] === "m" && hasBgReset(match[1] ?? "")) {
      result += bgAnsi;
    }
    cursor = match.index + seq.length;
  }

  if (cursor < text.length) {
    pushPlain(text.slice(cursor));
  }
  if (inside) {
    result += "\x1b[49m";
  }
  return result;
}

/**
 * Re-applies `restoreBgAnsi` after any SGR sequence that resets background
 * (`0`, empty, or `49`), including compound sequences such as `\x1b[22;49m`
 * or `\x1b[0;31m`.
 */
export function restoreBgAfterReset(
  text: string,
  restoreBgAnsi: string,
): string {
  if (!text || !restoreBgAnsi) return text;
  return text.replace(/\x1b\[([0-9;]*)m/g, (seq, params: string) =>
    hasBgReset(params) ? `${seq}${restoreBgAnsi}` : seq,
  );
}

/**
 * Strips background SGR parameters (including inside compound sequences emitted
 * by `wrapTextWithAnsi`) and re-applies `restoreBgAnsi` after bg removals or
 * resets so reviewed overlays stay uniform across wrapped lines.
 */
export function stripAndRestoreBgAnsi(
  text: string,
  restoreBgAnsi: string,
): string {
  if (!text) return text;
  return text.replace(/\x1b\[([0-9;]*)m/g, (_seq, params: string) => {
    const rawParts = params === "" ? ["0"] : params.split(";");
    const kept: string[] = [];
    let needsRestore = false;

    for (let i = 0; i < rawParts.length; i++) {
      const part = rawParts[i]!;
      const code = part === "" ? 0 : Number(part);

      if (code === 0) {
        kept.push("0");
        needsRestore = true;
      } else if (
        code === 49 ||
        (code >= 40 && code <= 47) ||
        (code >= 100 && code <= 107)
      ) {
        needsRestore = true;
      } else if (code === 48) {
        needsRestore = true;
        const mode = Number(rawParts[i + 1]);
        i += mode === 2 ? 4 : mode === 5 ? 2 : 0;
      } else if (code === 38 || code === 58) {
        const mode = Number(rawParts[i + 1]);
        const span = mode === 2 ? 5 : mode === 5 ? 3 : 1;
        kept.push(...rawParts.slice(i, i + span));
        i += span - 1;
      } else {
        kept.push(part);
      }
    }

    const rebuilt = kept.length > 0 ? `\x1b[${kept.join(";")}m` : "";
    return needsRestore ? `${rebuilt}${restoreBgAnsi}` : rebuilt;
  });
}

function hasBgReset(params: string): boolean {
  if (params === "") return true;
  const parts = params.split(";");
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const code = part === "" ? 0 : Number(part);
    if (code === 0 || code === 49) return true;
    if (code === 38 || code === 48 || code === 58) {
      const mode = Number(parts[i + 1]);
      i += mode === 2 ? 4 : mode === 5 ? 2 : 0;
    }
  }
  return false;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

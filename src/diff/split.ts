import type {
  ReviewLine,
  SplitDiffCell,
  SplitDiffRow,
} from "../review/types.ts";

export function buildSplitDiffRows(
  lines: ReviewLine[],
  startIndex = 0,
  endIndex = lines.length - 1,
): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let index = Math.max(0, startIndex);
  const limit = Math.min(lines.length - 1, endIndex);

  while (index <= limit) {
    const line = lines[index]!;

    if (line.kind === "remove" || line.kind === "add") {
      const removals: SplitDiffCell[] = [];
      const additions: SplitDiffCell[] = [];

      while (index <= limit && lines[index]?.kind === "remove") {
        removals.push({ line: lines[index]!, index });
        index++;
      }
      while (index <= limit && lines[index]?.kind === "add") {
        additions.push({ line: lines[index]!, index });
        index++;
      }

      const count = Math.max(removals.length, additions.length);
      for (let offset = 0; offset < count; offset++) {
        rows.push({
          kind: "split",
          left: removals[offset],
          right: additions[offset],
        });
      }
      continue;
    }

    if (line.kind === "context") {
      const cell = { line, index };
      rows.push({ kind: "split", left: cell, right: cell });
    } else {
      rows.push({ kind: "full", cell: { line, index } });
    }
    index++;
  }

  return rows;
}

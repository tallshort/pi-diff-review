import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

export function padToWidth(text: string, width: number): string {
  const visible = visibleWidth(text);
  if (visible >= width) return truncateToWidth(text, width);
  return text + " ".repeat(width - visible);
}

export function truncatePathLeftToWidth(path: string, width: number): string {
  if (width <= 0) return "";
  const total = visibleWidth(path);
  if (total <= width) return path;

  let tail = sliceByColumn(path, total - (width - 1), width - 1, true);
  const boundaryIndex = tail.indexOf("/");
  if (boundaryIndex >= 0 && boundaryIndex < tail.length - 1) {
    tail = tail.slice(boundaryIndex);
  }

  return `…${tail}`;
}

export function lineNumberCell(value?: number): string {
  return value == null ? "    " : String(value).padStart(4, " ");
}

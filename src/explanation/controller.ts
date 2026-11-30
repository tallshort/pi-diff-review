import type {
  DiffExplainer,
  ExplanationScope,
  ExplanationState,
} from "./explainer.ts";
import type { ReviewLine, ReviewTui } from "../review/types.ts";

const LOADING_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export type ExplanationScopeIndex = ReadonlyArray<ExplanationScope | undefined>;

export function buildExplanationScopeIndex(
  lines: ReviewLine[],
): ExplanationScopeIndex {
  const scopes: Array<ExplanationScope | undefined> = new Array(lines.length);

  indexHunkScopes(lines, scopes);
  indexFileScopes(lines, scopes);

  return scopes;
}

export function getCurrentHunkScope(
  lines: ReviewLine[],
  selected: number,
): ExplanationScope | undefined {
  return buildExplanationScopeIndex(lines)[selected];
}

function indexHunkScopes(
  lines: ReviewLine[],
  scopes: Array<ExplanationScope | undefined>,
): void {
  let start = 0;
  while (start < lines.length) {
    const line = lines[start];
    if (!line?.filePath || !line.hunkLabel) {
      start++;
      continue;
    }

    const end = findRangeEnd(
      lines,
      start,
      (candidate) =>
        candidate.filePath === line.filePath &&
        candidate.hunkLabel === line.hunkLabel,
    );
    const scope: ExplanationScope = {
      key: `hunk:${line.filePath}:${line.hunkLabel}:${start}:${end}`,
      kind: "hunk",
      title: `${line.filePath} ${line.hunkLabel}`,
      filePath: line.filePath,
      diffText: joinScopeLines(lines, start, end),
    };
    fillScopeRange(scopes, start, end, scope);
    start = end + 1;
  }
}

function indexFileScopes(
  lines: ReviewLine[],
  scopes: Array<ExplanationScope | undefined>,
): void {
  let start = 0;
  while (start < lines.length) {
    const line = lines[start];
    if (!line?.filePath || !line.commentable) {
      start++;
      continue;
    }

    const end = findRangeEnd(
      lines,
      start,
      (candidate) =>
        candidate.filePath === line.filePath && candidate.commentable,
    );
    const scope: ExplanationScope = {
      key: `file:${line.filePath}:${start}:${end}`,
      kind: "file",
      title: line.filePath,
      filePath: line.filePath,
      diffText: joinScopeLines(lines, start, end, true),
    };
    fillScopeRange(scopes, start, end, scope, true);
    start = end + 1;
  }
}

function findRangeEnd(
  lines: ReviewLine[],
  start: number,
  belongsToRange: (line: ReviewLine) => boolean,
): number {
  let end = start;
  while (end + 1 < lines.length && belongsToRange(lines[end + 1]!)) end++;
  return end;
}

function joinScopeLines(
  lines: ReviewLine[],
  start: number,
  end: number,
  stripContextPrefix = false,
): string {
  return lines
    .slice(start, end + 1)
    .map((line) =>
      stripContextPrefix ? line.text.replace(/^ /, "") : line.text,
    )
    .join("\n");
}

function fillScopeRange(
  scopes: Array<ExplanationScope | undefined>,
  start: number,
  end: number,
  scope: ExplanationScope,
  onlyEmpty = false,
): void {
  for (let index = start; index <= end; index++) {
    if (!onlyEmpty || !scopes[index]) scopes[index] = scope;
  }
}

export class ExplanationController {
  readonly explanations = new Map<string, ExplanationState>();
  private abortController?: AbortController;
  private requestId = 0;
  private askState: ExplanationState | undefined;
  private askAbortController?: AbortController;
  private askRequestId = 0;
  private loadingFrame = 0;
  private loadingTimer?: ReturnType<typeof setInterval>;
  private revision = 0;

  constructor(
    private readonly tui: ReviewTui,
    private readonly explainer?: DiffExplainer,
    cachedExplanations: Map<string, string> = new Map(),
    private readonly onExplanationsChanged?: (
      explanations: Map<string, string>,
    ) => void,
    cachedAskText?: string,
    private readonly onAskChanged?: (state?: ExplanationState) => void,
  ) {
    for (const [key, text] of cachedExplanations) {
      const trimmed = text.trim();
      if (trimmed)
        this.explanations.set(key, { status: "ready", text: trimmed });
    }

    const trimmedAskText = cachedAskText?.trim();
    if (trimmedAskText) {
      this.askState = { status: "ready", text: trimmedAskText };
    }
  }

  get isAvailable(): boolean {
    return this.explainer != null;
  }

  getState(scope: ExplanationScope | undefined): ExplanationState | undefined {
    return scope ? this.explanations.get(scope.key) : undefined;
  }

  getLoadingFrame(): string {
    return LOADING_FRAMES[this.loadingFrame % LOADING_FRAMES.length] ?? "⠋";
  }

  getRevision(): number {
    return this.revision;
  }

  ask(scope: ExplanationScope, question: string): void {
    if (!this.explainer) return;
    this.askAbortController?.abort();
    const controller = new AbortController();
    this.askAbortController = controller;
    const requestId = ++this.askRequestId;
    let text = "";
    this.setAskState({ status: "loading", text });
    this.startLoadingTimer();

    void this.explainer
      .explain(scope, question, {
        signal: controller.signal,
        onDelta: (delta) => {
          if (requestId !== this.askRequestId) return;
          text += delta;
          this.setAskState({ status: "loading", text });
          this.tui.requestRender();
        },
      })
      .then((finalText) => {
        if (requestId !== this.askRequestId) return;
        this.setAskState({
          status: "ready",
          text: finalText.trim() || text.trim() || "No answer returned.",
        });
      })
      .catch((error) => {
        if (requestId !== this.askRequestId) return;
        if (controller.signal.aborted) return;
        this.setAskState({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        if (requestId !== this.askRequestId) return;
        this.stopLoadingTimerIfIdle();
        this.tui.requestRender();
      });

    this.tui.requestRender();
  }

  getAskState(): ExplanationState | undefined {
    return this.askState;
  }

  clearAsk(): void {
    this.askRequestId++;
    this.askAbortController?.abort();
    this.askAbortController = undefined;
    this.setAskState(undefined);
    this.stopLoadingTimerIfIdle();
  }

  ensure(scope: ExplanationScope | undefined): void {
    if (!scope || !this.explainer) return;
    if (this.explanations.has(scope.key)) return;

    this.abortController?.abort();
    for (const [key, state] of this.explanations) {
      if (state.status === "loading") this.explanations.delete(key);
    }
    const controller = new AbortController();
    this.abortController = controller;
    const requestId = ++this.requestId;
    let text = "";

    this.setExplanationState(scope.key, { status: "loading", text });
    this.startLoadingTimer();

    void this.explainer
      .explain(scope, undefined, {
        signal: controller.signal,
        onDelta: (delta) => {
          if (requestId !== this.requestId) return;
          text += delta;
          this.setExplanationState(scope.key, { status: "loading", text });
          this.tui.requestRender();
        },
      })
      .then((finalText) => {
        if (requestId !== this.requestId) return;
        this.setExplanationState(scope.key, {
          status: "ready",
          text: finalText.trim() || text.trim() || "No explanation returned.",
        });
        this.emitExplanationsChanged();
      })
      .catch((error) => {
        if (requestId !== this.requestId) return;
        if (controller.signal.aborted) return;
        this.setExplanationState(scope.key, {
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        if (requestId !== this.requestId) return;
        this.stopLoadingTimerIfIdle();
        this.tui.requestRender();
      });

    this.tui.requestRender();
  }

  private setAskState(next: ExplanationState | undefined): void {
    if (next !== undefined || this.askState !== undefined) {
      this.askState = next;
      this.revision++;
    }
    this.onAskChanged?.(next);
  }

  private setExplanationState(key: string, next: ExplanationState): void {
    this.explanations.set(key, next);
    this.revision++;
  }

  clearExplanations(): void {
    this.requestId++;
    this.abortController?.abort();
    this.abortController = undefined;
    if (this.explanations.size > 0) {
      this.explanations.clear();
      this.revision++;
    }
    this.stopLoadingTimerIfIdle();
  }

  dispose(): void {
    this.requestId++;
    this.askRequestId++;
    this.abortController?.abort();
    this.askAbortController?.abort();
    this.stopLoadingTimer();
  }

  private emitExplanationsChanged(): void {
    if (!this.onExplanationsChanged) return;

    const readyExplanations = new Map<string, string>();
    for (const [key, explanation] of this.explanations) {
      if (explanation.status === "ready") {
        readyExplanations.set(key, explanation.text);
      }
    }
    this.onExplanationsChanged(readyExplanations);
  }

  private startLoadingTimer(): void {
    if (this.loadingTimer) return;
    this.loadingTimer = setInterval(() => {
      this.loadingFrame++;
      this.revision++;
      this.tui.requestRender();
    }, 120);
  }

  private stopLoadingTimerIfIdle(): void {
    const hasLoading =
      [...this.explanations.values()].some((e) => e.status === "loading") ||
      this.askState?.status === "loading";
    if (!hasLoading) this.stopLoadingTimer();
  }

  private stopLoadingTimer(): void {
    if (!this.loadingTimer) return;
    clearInterval(this.loadingTimer);
    this.loadingTimer = undefined;
  }
}

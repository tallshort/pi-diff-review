import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildExplanationScopeIndex,
  ExplanationController,
  getCurrentHunkScope,
} from "../../src/explanation/controller.ts";
import type {
  DiffExplainer,
  ExplanationScope,
} from "../../src/explanation/explainer.ts";
import type { ReviewLine } from "../../src/review/types.ts";

function line(
  id: string,
  text: string,
  hunkLabel?: string,
  filePath = "src/app.ts",
): ReviewLine {
  return {
    id,
    kind: text.startsWith("+")
      ? "add"
      : text.startsWith("-")
        ? "remove"
        : "context",
    text,
    filePath,
    hunkLabel,
    commentable: true,
  };
}

describe("getCurrentHunkScope", () => {
  it("returns the selected contiguous hunk scope", () => {
    const lines = [
      line("a", " before", "@@ -1 +1 @@"),
      line("b", "-old", "@@ -2 +2 @@"),
      line("c", "+new", "@@ -2 +2 @@"),
      line("d", " after", "@@ -3 +3 @@"),
    ];

    const scope = getCurrentHunkScope(lines, 1);

    assert.equal(scope?.key, "hunk:src/app.ts:@@ -2 +2 @@:1:2");
    assert.equal(scope?.title, "src/app.ts @@ -2 +2 @@");
    assert.equal(scope?.diffText, "-old\n+new");
  });

  it("returns undefined for lines without file or hunk metadata", () => {
    assert.equal(
      getCurrentHunkScope(
        [{ id: "meta", kind: "meta", text: "diff --git", commentable: false }],
        0,
      ),
      undefined,
    );
  });
  it("builds one shared scope per contiguous hunk", () => {
    const lines = [
      line("a", "-old", "@@ -1 +1 @@"),
      line("b", "+new", "@@ -1 +1 @@"),
      line("c", " next", "@@ -2 +2 @@"),
    ];

    const scopes = buildExplanationScopeIndex(lines);

    assert.strictEqual(scopes[0], scopes[1]);
    assert.notStrictEqual(scopes[1], scopes[2]);
    assert.equal(scopes[0]?.diffText, "-old\n+new");
  });

  it("builds file scopes for contiguous lines without hunk metadata", () => {
    const lines = [
      line("a", " first"),
      line("b", " second"),
      line("c", " third", undefined, "src/other.ts"),
    ];

    const scopes = buildExplanationScopeIndex(lines);

    assert.strictEqual(scopes[0], scopes[1]);
    assert.equal(scopes[0]?.key, "file:src/app.ts:0:1");
    assert.equal(scopes[0]?.diffText, "first\nsecond");
    assert.equal(scopes[2]?.key, "file:src/other.ts:2:2");
  });
});

describe("ExplanationController", () => {
  const scope: ExplanationScope = {
    key: "hunk:src/app.ts:@@ -1 +1 @@:0:1",
    kind: "hunk",
    title: "src/app.ts @@ -1 +1 @@",
    filePath: "src/app.ts",
    diffText: "-old\n+new",
  };

  it("restores ready explanations from cache", () => {
    const controller = new ExplanationController(
      { requestRender: () => undefined },
      undefined,
      new Map([[scope.key, "cached explanation"]]),
    );

    assert.deepEqual(controller.getState(scope), {
      status: "ready",
      text: "cached explanation",
    });
  });

  it("emits ready explanations after generation finishes", async () => {
    let changed: Map<string, string> | undefined;
    const explainer: DiffExplainer = {
      async explain(_scope, _question, options) {
        options?.onDelta?.("partial ");
        return "final explanation";
      },
    };
    const controller = new ExplanationController(
      { requestRender: () => undefined },
      explainer,
      new Map(),
      (explanations) => {
        changed = explanations;
      },
    );

    controller.ensure(scope);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(controller.getState(scope), {
      status: "ready",
      text: "final explanation",
    });
    assert.equal(changed?.get(scope.key), "final explanation");
    controller.dispose();
  });

  it("bumps revision, stops idle timer, and ignores late updates after clearAsk", async () => {
    let emitDelta: ((delta: string) => void) | undefined;
    let resolveAsk: ((text: string) => void) | undefined;
    const explainer: DiffExplainer = {
      explain(_scope, _question, options) {
        emitDelta = options?.onDelta;
        return new Promise<string>((resolve) => {
          resolveAsk = resolve;
        });
      },
    };
    const controller = new ExplanationController(
      { requestRender: () => undefined },
      explainer,
    );

    const initialRevision = controller.getRevision();
    controller.ask(scope, "why?");
    assert.ok(controller.getRevision() > initialRevision);
    assert.notEqual((controller as any).loadingTimer, undefined);

    const loadingRevision = controller.getRevision();
    controller.clearAsk();
    assert.equal(controller.getAskState(), undefined);
    assert.ok(controller.getRevision() > loadingRevision);
    assert.equal((controller as any).loadingTimer, undefined);

    const clearedRevision = controller.getRevision();
    emitDelta?.("late delta");
    resolveAsk?.("late final");
    await Promise.resolve();
    assert.equal(controller.getAskState(), undefined);
    assert.equal(controller.getRevision(), clearedRevision);
    controller.dispose();
  });

  it("cleans up superseded loading explanation so the loading timer stops when idle", async () => {
    const resolvers: Array<(text: string) => void> = [];
    const explainer: DiffExplainer = {
      explain() {
        return new Promise<string>((resolve) => {
          resolvers.push(resolve);
        });
      },
    };
    const otherScope: ExplanationScope = {
      ...scope,
      key: "hunk:src/app.ts:@@ -5 +5 @@:4:5",
    };
    const controller = new ExplanationController(
      { requestRender: () => undefined },
      explainer,
    );

    controller.ensure(scope);
    assert.equal(controller.getState(scope)?.status, "loading");

    controller.ensure(otherScope);
    assert.equal(controller.getState(scope), undefined);
    assert.equal(controller.getState(otherScope)?.status, "loading");

    resolvers[1]?.("second ready");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(controller.getState(otherScope)?.status, "ready");
    assert.equal((controller as any).loadingTimer, undefined);
    controller.dispose();
  });
});

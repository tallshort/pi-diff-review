import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertPublicBenchmarkResult } from "../../benchmark/privacy.js";

describe("assertPublicBenchmarkResult", () => {
  it("accepts anonymous benchmark metadata", () => {
    assert.doesNotThrow(() =>
      assertPublicBenchmarkResult({
        id: "constant-navigation",
        label: "With O(1) navigation",
        sourceTimestamp: "2026-09-24T15:12:26+08:00",
      }),
    );
  });

  it("rejects refs, relative paths, and abbreviated commit hashes", () => {
    for (const description of [
      "origin/main",
      "See (origin/main).",
      "src/review/component.ts",
      "Read src/review/component.ts, then continue",
      "revision c545b15",
      "HEAD",
      "Compare with HEAD~1",
    ]) {
      assert.throws(() => assertPublicBenchmarkResult({ description }));
    }
  });

  it("rejects exact private refs supplied by the manifest", () => {
    assert.throws(() =>
      assertPublicBenchmarkResult({ description: "Built from branch-ref." }, [
        "branch-ref",
      ]),
    );
  });

  it("rejects private manifest keys", () => {
    assert.throws(() => assertPublicBenchmarkResult({ ref: "main" }));
  });
});

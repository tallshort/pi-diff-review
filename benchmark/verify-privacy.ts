import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertPublicBenchmarkResult } from "./privacy.js";

try {
  const file = process.argv[2];
  if (!file) throw new Error("Missing result path");
  const value = JSON.parse(readFileSync(resolve(file), "utf8")) as unknown;
  const manifestFile = process.argv[3];
  const privateValues = manifestFile
    ? (() => {
        const manifest = JSON.parse(
          readFileSync(resolve(manifestFile), "utf8"),
        ) as {
          baseline: { ref: string };
          milestones: Array<{ ref: string }>;
        };
        return [manifest.baseline, ...manifest.milestones].map(
          (entry) => entry.ref,
        );
      })()
    : [];
  assertPublicBenchmarkResult(value, privateValues);
  process.stdout.write("Privacy verification passed.\n");
} catch {
  process.stderr.write("Privacy verification failed.\n");
  process.exitCode = 1;
}

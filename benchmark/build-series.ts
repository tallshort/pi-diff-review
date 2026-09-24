import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assertPublicBenchmarkResult } from "./privacy.js";

type Entry = {
  id: string;
  label: string;
  ref: string;
  sourceTimestamp: string;
  description?: string;
};
type Manifest = {
  schemaVersion: 1;
  baseline: Entry;
  milestones: Entry[];
};
type Run = {
  schemaVersion: 1;
  implementation: string;
  environment: Record<string, string | number>;
  scenarios: Array<{ id: string; size: unknown }>;
};

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index < 0 ? undefined : process.argv[index + 1];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function loadRun(directory: string, entry: Entry): Run {
  const run = JSON.parse(
    readFileSync(join(directory, `${entry.id}.json`), "utf8"),
  ) as Run;
  if (run.schemaVersion !== 1 || run.implementation !== entry.id) {
    throw new Error("Run does not match milestone manifest");
  }
  return run;
}

try {
  const manifest = JSON.parse(
    readFileSync(resolve(argument("--manifest")), "utf8"),
  ) as Manifest;
  if (manifest.schemaVersion !== 1 || manifest.milestones.length === 0) {
    throw new Error("Invalid milestone manifest");
  }
  const runsDirectory = resolve(argument("--runs"));
  const baselineRun = loadRun(runsDirectory, manifest.baseline);
  const datasetShape = JSON.stringify(
    baselineRun.scenarios.map(({ id, size }) => ({ id, size })),
  );
  const milestoneRuns = manifest.milestones.map((entry) => {
    const run = loadRun(runsDirectory, entry);
    const shape = JSON.stringify(
      run.scenarios.map(({ id, size }) => ({ id, size })),
    );
    if (shape !== datasetShape)
      throw new Error("Benchmark datasets do not match");
    return { entry, run };
  });

  const withoutRef = (entry: Entry, run: Run) => ({
    id: entry.id,
    label: entry.label,
    sourceTimestamp: entry.sourceTimestamp,
    ...(entry.description ? { description: entry.description } : {}),
    scenarios: run.scenarios,
  });
  const result = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    privacy: {
      containsRepositoryPaths: false,
      containsCommitRefs: false,
      containsDiffContent: false,
    },
    environment: baselineRun.environment,
    baseline: withoutRef(manifest.baseline, baselineRun),
    milestones: milestoneRuns.map(({ entry, run }) => withoutRef(entry, run)),
  };
  assertPublicBenchmarkResult(
    result,
    [manifest.baseline, ...manifest.milestones].map((entry) => entry.ref),
  );
  const output = resolve(argument("--output"));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(
    `Wrote one baseline and ${result.milestones.length} anonymized milestones.\n`,
  );
} catch {
  process.stderr.write("Unable to build benchmark series.\n");
  process.exitCode = 1;
}

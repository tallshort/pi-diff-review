import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

type Metric = {
  medianMs: number;
  p95Ms: number;
  meanMs: number;
  operationsPerSample: number;
};
type Run = {
  schemaVersion: number;
  environment: Record<string, string | number>;
  scenarios: Array<{
    id: string;
    size: Record<string, number>;
    metrics: Record<string, Metric>;
  }>;
};

function arg(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index < 0 ? undefined : process.argv[index + 1];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const round = (value: number) => Number(value.toFixed(4));

try {
  const baseline = JSON.parse(
    readFileSync(resolve(arg("--baseline")), "utf8"),
  ) as Run;
  const current = JSON.parse(
    readFileSync(resolve(arg("--current")), "utf8"),
  ) as Run;
  if (baseline.schemaVersion !== 1 || current.schemaVersion !== 1) {
    throw new Error("Unsupported result schema");
  }
  const speedups: Record<string, number[]> = {};
  const scenarios = current.scenarios.map((currentScenario) => {
    const baselineScenario = baseline.scenarios.find(
      (entry) => entry.id === currentScenario.id,
    );
    if (!baselineScenario) throw new Error("Scenario mismatch");
    if (
      JSON.stringify(baselineScenario.size) !==
      JSON.stringify(currentScenario.size)
    ) {
      throw new Error("Dataset mismatch");
    }
    const metrics = Object.fromEntries(
      Object.entries(currentScenario.metrics).map(([name, currentMetric]) => {
        const baselineMetric = baselineScenario.metrics[name];
        if (!baselineMetric) throw new Error("Metric mismatch");
        const speedup = baselineMetric.medianMs / currentMetric.medianMs;
        (speedups[name] ??= []).push(speedup);
        return [
          name,
          {
            baselineMedianMs: round(baselineMetric.medianMs),
            currentMedianMs: round(currentMetric.medianMs),
            baselineP95Ms: round(baselineMetric.p95Ms),
            currentP95Ms: round(currentMetric.p95Ms),
            improvementPercent: round(
              ((baselineMetric.medianMs - currentMetric.medianMs) /
                baselineMetric.medianMs) *
                100,
            ),
            speedup: round(speedup),
            operationsPerSample: currentMetric.operationsPerSample,
          },
        ];
      }),
    );
    return { id: currentScenario.id, size: currentScenario.size, metrics };
  });

  const aggregateMedianSpeedup = Object.fromEntries(
    Object.entries(speedups).map(([name, values]) => {
      const geometricMean = Math.exp(
        values.reduce((sum, value) => sum + Math.log(value), 0) / values.length,
      );
      return [name, round(geometricMean)];
    }),
  );
  const result = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    privacy: {
      containsRepositoryPaths: false,
      containsCommitRefs: false,
      containsDiffContent: false,
    },
    environment: current.environment,
    interpretation:
      "Positive improvementPercent and speedup above 1.0 favor the current implementation.",
    aggregateMedianSpeedup,
    scenarios,
  };
  const output = resolve(arg("--output"));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(
    `Wrote an anonymized comparison for ${scenarios.length} scenarios.\n`,
  );
} catch {
  process.stderr.write("Unable to compare benchmark results.\n");
  process.exitCode = 1;
}

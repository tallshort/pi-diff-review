import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type ComparisonMetric = {
  baselineMedianMs: number;
  currentMedianMs: number;
  improvementPercent: number;
  speedup: number;
};
type Result = {
  generatedAt: string;
  environment: Record<string, string | number>;
  aggregateMedianSpeedup: Record<string, number>;
  scenarios: Array<{
    id: string;
    size: { reviewLines: number; changedLines: number; files: number };
    metrics: Record<string, ComparisonMetric>;
  }>;
};

const input = process.argv[2];
const output = process.argv[3];
if (!input || !output) {
  process.stderr.write("Usage: render-report.ts <result.json> <report.md>\n");
  process.exit(2);
}

const result = JSON.parse(readFileSync(resolve(input), "utf8")) as Result;
const lines = [
  "# Benchmark comparison",
  "",
  `Generated: ${result.generatedAt}`,
  "",
  "The dataset is anonymized: no repository paths, commit refs, file paths, diff content, or commit messages are included.",
  "",
  `Environment: Node ${result.environment.node}, ${result.environment.platform}/${result.environment.arch}, ${result.environment.samples} samples after ${result.environment.warmups} warmups.`,
  "",
  "## Aggregate median speedup",
  "",
  "| Metric | Speedup |",
  "| --- | ---: |",
  ...Object.entries(result.aggregateMedianSpeedup).map(
    ([name, speedup]) => `| ${name} | ${speedup.toFixed(2)}× |`,
  ),
  "",
  "## Key scenarios",
  "",
  "| Scenario | Review lines | Changed lines | Files | Initial baseline | Initial current | Initial speedup | Move speedup | Focused speedup |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...result.scenarios.map((scenario) => {
    const initial = scenario.metrics.initialRender;
    const move = scenario.metrics.continuousMove;
    const focused = scenario.metrics.focusedMove;
    const focusedSpeedup = focused ? `${focused.speedup.toFixed(2)}×` : "n/a";
    return `| ${scenario.id} | ${scenario.size.reviewLines} | ${scenario.size.changedLines} | ${scenario.size.files} | ${initial.baselineMedianMs.toFixed(2)} ms | ${initial.currentMedianMs.toFixed(2)} ms | ${initial.speedup.toFixed(2)}× | ${move.speedup.toFixed(2)}× | ${focusedSpeedup} |`;
  }),
  "",
  "Speedups above 1.0 favor the current implementation. Treat sub-millisecond differences as noise unless repeated runs show the same trend.",
  "",
];
writeFileSync(resolve(output), lines.join("\n"));
process.stdout.write("Wrote anonymized Markdown benchmark summary.\n");

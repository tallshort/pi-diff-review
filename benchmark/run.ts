import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { parseDiff } from "../src/diff/parser.ts";
import { ReviewComponent } from "../src/review/component.ts";
import type {
  ReviewLine,
  ReviewTheme,
  ReviewTui,
} from "../src/review/types.ts";

type Metric = {
  medianMs: number;
  p95Ms: number;
  meanMs: number;
  operationsPerSample: number;
};
type Scenario = { id: string; base: string; target: string };
const shaPattern = /^[0-9a-f]{40}$/;
let blackhole = 0;

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  const value = index < 0 ? undefined : process.argv[index + 1];
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing ${name}`);
}

function positiveInt(name: string, fallback: number): number {
  const value = Number(arg(name, String(fallback)));
  if (!Number.isInteger(value) || value <= 0)
    throw new Error(`Invalid ${name}`);
  return value;
}

function loadDiff(repo: string, { base, target }: Scenario): string {
  if (!shaPattern.test(base) || !shaPattern.test(target))
    throw new Error("Invalid refs");
  return execFileSync(
    "git",
    [
      "-C",
      repo,
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--unified=3",
      base,
      target,
      "--",
    ],
    {
      encoding: "utf8",
      maxBuffer: 512 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

function component(lines: ReviewLine[], width: number): ReviewComponent {
  const tui: ReviewTui = {
    requestRender: () => undefined,
    terminal: { rows: 40, columns: width },
  };
  const theme = {
    fg: (_: string, text: string) => text,
    bg: (_: string, text: string) => text,
  } as ReviewTheme;
  return new ReviewComponent(
    tui,
    theme,
    "benchmark",
    lines,
    new Map(),
    () => undefined,
  );
}

function stats(values: number[], operations: number): Metric {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number) =>
    sorted[
      Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)
    ]!;
  return {
    medianMs: at(0.5),
    p95Ms: at(0.95),
    meanMs: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    operationsPerSample: operations,
  };
}

function measure(
  run: () => number,
  samples: number,
  warmups: number,
  operations = 1,
): Metric {
  for (let index = 0; index < warmups; index++) run();
  const values: number[] = [];
  for (let index = 0; index < samples; index++) {
    (globalThis as { gc?: () => void }).gc?.();
    values.push(run());
  }
  return stats(values, operations);
}

function batch(
  setup: () => ReviewComponent,
  operations: number,
  action: (instance: ReviewComponent, index: number) => void,
): number {
  const instance = setup();
  instance.render(120);
  const started = performance.now();
  for (let index = 0; index < operations; index++) action(instance, index);
  const elapsed = performance.now() - started;
  blackhole += elapsed;
  return elapsed / operations;
}

function scenario(
  diff: string,
  samples: number,
  warmups: number,
  width: number,
) {
  const lines = parseDiff(diff);
  const files = new Set(
    lines.flatMap((line) => (line.filePath ? [line.filePath] : [])),
  ).size;
  const changedLines = lines.filter(
    (line) => line.kind === "add" || line.kind === "remove",
  ).length;
  const setup = () => component(lines, width);
  const moves = Math.max(20, Math.min(100, lines.length * 2));
  const renderAction = (instance: ReviewComponent) => {
    blackhole += instance.render(width).length;
  };
  const inputAction =
    (even: string, odd: string) =>
    (instance: ReviewComponent, index: number) => {
      instance.handleInput(index % 2 === 0 ? even : odd);
      renderAction(instance);
    };
  const metrics: Record<string, Metric> = {
    initialRender: measure(
      () => {
        const started = performance.now();
        renderAction(setup());
        return performance.now() - started;
      },
      samples,
      warmups,
    ),
    repeatedRender: measure(
      () => batch(setup, 30, renderAction),
      samples,
      warmups,
      30,
    ),
    continuousMove: measure(
      () => batch(setup, moves, inputAction("j", "k")),
      samples,
      warmups,
      moves,
    ),
    pageMove: measure(
      () => batch(setup, 20, inputAction("\x1b[6~", "\x1b[5~")),
      samples,
      warmups,
      20,
    ),
    selectionExtend: measure(
      () => batch(setup, moves, inputAction("J", "K")),
      samples,
      warmups,
      moves,
    ),
    boundaryJump: measure(
      () => batch(setup, 20, inputAction("G", "g")),
      samples,
      warmups,
      20,
    ),
  };
  if (files > 1) {
    metrics.fileJump = measure(
      () => batch(setup, 20, inputAction("]", "[")),
      samples,
      warmups,
      20,
    );
    metrics.focusedFileJump = measure(
      () => {
        const instance = setup();
        instance.handleInput("f");
        return batch(() => instance, 20, inputAction("]", "["));
      },
      samples,
      warmups,
      20,
    );
  }
  if (files > 0) {
    metrics.focusedMove = measure(
      () => {
        const instance = setup();
        instance.handleInput("f");
        return batch(() => instance, moves, inputAction("j", "k"));
      },
      samples,
      warmups,
      moves,
    );
  }
  return {
    size: {
      diffBytes: Buffer.byteLength(diff),
      reviewLines: lines.length,
      changedLines,
      files,
    },
    metrics,
  };
}

const originalWarn = console.warn;
const originalError = console.error;
try {
  const repo = resolve(arg("--repo"));
  const output = resolve(arg("--output"));
  const label = arg("--label");
  const samples = positiveInt("--samples", 10);
  const warmups = positiveInt("--warmups", 3);
  const width = positiveInt("--width", 120);
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(label)) throw new Error("Invalid label");
  const manifest = JSON.parse(
    readFileSync(resolve(arg("--manifest")), "utf8"),
  ) as {
    schemaVersion: number;
    scenarios: Scenario[];
  };
  if (manifest.schemaVersion !== 1 || !manifest.scenarios.length)
    throw new Error("Invalid manifest");
  console.warn = () => undefined;
  console.error = () => undefined;
  const scenarios = manifest.scenarios.map((entry) => ({
    id: entry.id,
    ...scenario(loadDiff(repo, entry), samples, warmups, width),
  }));
  console.warn = originalWarn;
  console.error = originalError;
  const result = {
    schemaVersion: 1,
    implementation: label,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      width,
      terminalRows: 40,
      samples,
      warmups,
    },
    scenarios,
  };
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(
    `Completed ${scenarios.length} anonymized scenarios for ${label}.\n`,
  );
} catch {
  console.warn = originalWarn;
  console.error = originalError;
  process.stderr.write("Benchmark failed without reporting private inputs.\n");
  process.exitCode = 1;
}
void blackhole;

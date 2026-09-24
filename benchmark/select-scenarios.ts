import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

interface Candidate {
  base: string;
  target: string;
  changedLines: number;
}

interface ScenarioManifest {
  schemaVersion: 1;
  selection: {
    window: string;
    algorithm: string;
  };
  scenarios: Array<{
    id: "small" | "medium" | "large" | "month";
    base: string;
    target: string;
  }>;
}

function argument(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (value) return value;
  if (fallback != null) return fallback;
  throw new Error(`Missing required argument ${name}`);
}

function git(repo: string, args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function changedLines(repo: string, base: string, target: string): number {
  const output = git(repo, [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--numstat",
    base,
    target,
    "--",
  ]);
  let total = 0;
  for (const line of output.split("\n")) {
    if (!line) continue;
    const [added, removed] = line.split("\t", 3);
    if (/^\d+$/.test(added ?? "")) total += Number(added);
    if (/^\d+$/.test(removed ?? "")) total += Number(removed);
  }
  return total;
}

function choose(
  candidates: Candidate[],
  quantile: number,
  used: Set<string>,
): Candidate {
  const preferred = Math.round((candidates.length - 1) * quantile);
  for (let distance = 0; distance < candidates.length; distance++) {
    for (const index of [preferred - distance, preferred + distance]) {
      const candidate = candidates[index];
      if (!candidate) continue;
      const key = `${candidate.base}:${candidate.target}`;
      if (!used.has(key)) {
        used.add(key);
        return candidate;
      }
    }
  }
  throw new Error("Not enough distinct commit pairs for benchmark scenarios");
}

try {
  const repo = resolve(argument("--repo"));
  const output = resolve(
    argument("--output", "benchmark/.private/scenarios.json"),
  );
  const window = argument("--window", "1 month ago");
  const commits = git(repo, [
    "rev-list",
    `--since=${window}`,
    "--no-merges",
    "HEAD",
  ])
    .split("\n")
    .filter(Boolean);

  const candidates: Candidate[] = [];
  for (const target of commits) {
    const base = git(repo, ["rev-parse", `${target}^`]);
    const total = changedLines(repo, base, target);
    if (total > 0) candidates.push({ base, target, changedLines: total });
  }
  candidates.sort((a, b) => a.changedLines - b.changedLines);
  if (candidates.length < 3) {
    throw new Error("The selected window has fewer than three usable commits");
  }

  const used = new Set<string>();
  const small = choose(candidates, 0.2, used);
  const medium = choose(candidates, 0.5, used);
  const large = choose(candidates, 0.9, used);
  const oldestTarget = commits.at(-1)!;
  const monthBase = git(repo, ["rev-parse", `${oldestTarget}^`]);
  const monthTarget = git(repo, ["rev-parse", "HEAD"]);

  const manifest: ScenarioManifest = {
    schemaVersion: 1,
    selection: {
      window,
      algorithm:
        "20th, 50th, and 90th percentiles by changed lines plus window aggregate",
    },
    scenarios: [
      { id: "small", base: small.base, target: small.target },
      { id: "medium", base: medium.base, target: medium.target },
      { id: "large", base: large.base, target: large.target },
      { id: "month", base: monthBase, target: monthTarget },
    ],
  };

  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, {
    mode: 0o600,
  });
  process.stdout.write(
    `Selected ${manifest.scenarios.length} anonymized scenarios. Private refs were written to the ignored manifest.\n`,
  );
} catch {
  process.stderr.write(
    "Unable to select benchmark scenarios. Verify the repository and revision window.\n",
  );
  process.exitCode = 1;
}

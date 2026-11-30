import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import type { DiffSource } from "../review/types.ts";
import { tokenizeShellArgs } from "../shared/args.ts";

export function parseDiffSource(args: string): DiffSource {
  const trimmed = args.trim();
  const { gitArgs, turnBased, untracked } = parseDiffArgs(trimmed);
  const includeUntracked =
    untracked ?? (gitArgs.length === 0 || gitArgs[0] === "--");

  const hasCustomFlags = turnBased || untracked !== undefined;
  const gitDiffLabel =
    gitArgs.length === 0
      ? "unstaged git diff"
      : `git diff ${hasCustomFlags ? gitArgs.join(" ") : trimmed}`;
  const promptLabel =
    gitArgs.length === 0
      ? "the current unstaged git diff"
      : `\`${gitDiffLabel}\``;
  const label = turnBased
    ? `${gitDiffLabel} with turn-based review overlay`
    : gitDiffLabel;

  return {
    label,
    promptLabel,
    args: gitArgs,
    ...(turnBased ? { turnBased: true } : {}),
    ...(includeUntracked ? { includeUntracked: true } : {}),
  };
}

function parseDiffArgs(input: string): {
  gitArgs: string[];
  turnBased: boolean;
  untracked?: boolean;
} {
  try {
    const tokens = tokenizeShellArgs(input);
    const { args, turnBased, untracked } = extractDiffReviewFlags(tokens);
    return {
      gitArgs: normalizeDiffPathspecs(args),
      turnBased,
      untracked,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(/in arguments$/, "in git diff args"));
  }
}

function extractDiffReviewFlags(tokens: string[]): {
  args: string[];
  turnBased: boolean;
  untracked?: boolean;
} {
  const args: string[] = [];
  let turnBased = false;
  let untracked: boolean | undefined;
  let passthrough = false;

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token === "--") {
      passthrough = true;
      args.push(token);
      continue;
    }

    if (!passthrough && token === "--turn-based") {
      if (turnBased) {
        throw new Error("--turn-based can only be provided once");
      }
      turnBased = true;
      continue;
    }

    if (
      !passthrough &&
      (token === "--untracked" ||
        token === "--include-untracked" ||
        token === "--no-untracked")
    ) {
      const next = token !== "--no-untracked";
      if (untracked !== undefined && untracked !== next) {
        throw new Error("Cannot combine --untracked and --no-untracked");
      }
      untracked = next;
      continue;
    }

    args.push(token);
  }

  return { args, turnBased, untracked };
}

function normalizeDiffPathspecs(args: string[]): string[] {
  const separatorIndex = args.indexOf("--");
  if (separatorIndex < 0) return args;

  return args.map((arg, index) =>
    index > separatorIndex && arg.startsWith("@") ? arg.slice(1) : arg,
  );
}

export const DIFF_MAX_BUFFER_BYTES = 128 * 1024 * 1024;
export const MAX_FILE_PATCH_BYTES = 4 * 1024 * 1024;
export const DIFF_SAFETY_LIMIT_LINE_PATTERN =
  /^Diff (?:truncated at|skipped: untracked file \([^)]+\) exceeds) [^\n]+ safety limit\.$/m;
const GIT_TIMEOUT_MS = 30_000;

export function getDiff(cwd: string, source: DiffSource): string {
  const mainDiff = capDiffFilePatches(
    runGit(cwd, ["diff", "--no-color", "--unified=3", ...source.args]),
  );
  if (!source.includeUntracked) return mainDiff;

  const untrackedDiff = getUntrackedDiff(cwd, source.args);
  if (!untrackedDiff) return mainDiff;
  if (!mainDiff.trim()) return untrackedDiff;
  return `${mainDiff.replace(/\n*$/, "")}\n${untrackedDiff}`;
}

export function capDiffFilePatches(
  diffText: string,
  maxFileBytes = MAX_FILE_PATCH_BYTES,
): string {
  if (!diffText || Buffer.byteLength(diffText, "utf8") <= maxFileBytes) {
    return diffText;
  }

  const notice = `Diff truncated at ${formatBytes(maxFileBytes)} safety limit.`;
  const contentBudget = Math.max(
    0,
    maxFileBytes - Buffer.byteLength(`\n${notice}\n`, "utf8"),
  );
  return diffText
    .split(/(?=^diff --git )/m)
    .filter(Boolean)
    .map((section) => {
      const buffer = Buffer.from(section, "utf8");
      if (buffer.byteLength <= maxFileBytes) return section;

      const newlineIndex = buffer.lastIndexOf(0x0a, contentBudget);
      const end = newlineIndex > 0 ? newlineIndex : contentBudget;
      const truncated = new TextDecoder()
        .decode(buffer.subarray(0, end), { stream: true })
        .replace(/\n*$/, "");
      return truncated ? `${truncated}\n${notice}\n` : `${notice}\n`;
    })
    .join("");
}

function getUntrackedDiff(cwd: string, diffArgs: string[]): string {
  const separatorIndex = diffArgs.indexOf("--");
  const pathspecArgs =
    separatorIndex >= 0 ? diffArgs.slice(separatorIndex) : [];
  const repoRoot = runGit(cwd, ["rev-parse", "--show-toplevel"]).trim() || cwd;
  const lsCwd = pathspecArgs.length > 1 ? cwd : repoRoot;
  const lsArgs = [
    "ls-files",
    "--full-name",
    "--others",
    "--exclude-standard",
    "-z",
    ...pathspecArgs,
  ];
  const files = runGit(lsCwd, lsArgs).split("\0").filter(Boolean);
  const patches: string[] = [];
  for (const file of files) {
    let fileSize: number | undefined;
    try {
      fileSize = statSync(join(repoRoot, file)).size;
    } catch {}
    if (fileSize != null && fileSize > MAX_FILE_PATCH_BYTES) {
      patches.push(
        [
          `diff --git a/${file} b/${file}`,
          "new file mode 100644",
          "--- /dev/null",
          `+++ b/${file}`,
          `Diff skipped: untracked file (${formatBytes(fileSize)}) exceeds ${formatBytes(MAX_FILE_PATCH_BYTES)} safety limit.`,
        ].join("\n"),
      );
      continue;
    }

    const patch = runGit(
      repoRoot,
      [
        "diff",
        "--no-index",
        "--no-color",
        "--unified=3",
        "--",
        "/dev/null",
        file,
      ],
      [0, 1],
    );
    if (patch.trim()) {
      patches.push(capDiffFilePatches(patch).replace(/\n*$/, ""));
    }
  }
  return patches.length > 0 ? `${patches.join("\n")}\n` : "";
}

function runGit(cwd: string, args: string[], allowedStatuses = [0]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: DIFF_MAX_BUFFER_BYTES,
    timeout: GIT_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (result.error) {
    throw new Error(formatSpawnError(result.error));
  }

  if (result.status == null || !allowedStatuses.includes(result.status)) {
    const stderr = result.stderr.trim();
    const termination = result.signal
      ? `terminated with signal ${result.signal}`
      : `exited with status ${result.status}`;
    throw new Error(stderr || `git ${args.join(" ")} ${termination}.`);
  }

  return result.stdout;
}

export function formatSpawnError(error: Error & { code?: string }): string {
  if (error.code === "ENOBUFS") {
    return `Diff output exceeded the ${formatBytes(DIFF_MAX_BUFFER_BYTES)} safety limit. Try reviewing a smaller diff or narrowing with git diff pathspecs.`;
  }
  if (error.code === "ETIMEDOUT") {
    return `Git command timed out after ${GIT_TIMEOUT_MS / 1000}s.`;
  }

  return error.message;
}

function formatBytes(bytes: number): string {
  const mib = bytes / 1024 / 1024;
  return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
}

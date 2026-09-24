import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const forbiddenKeys = new Set([
  "base",
  "target",
  "commit",
  "commitHash",
  "diff",
  "filePath",
  "repository",
  "repositoryPath",
  "repo",
  "sha",
]);
const fullCommit = /\b[0-9a-f]{40}\b/i;
const absolutePath = /(?:^|["'\s])(?:\/[A-Za-z0-9_.-]+){2,}|[A-Za-z]:\\/;
const diffContent = /diff --git|^@@ |^\+\+\+ |^--- /m;

function inspect(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => inspect(entry, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (forbiddenKeys.has(key))
        throw new Error(`Forbidden key at ${path}.${key}`);
      inspect(entry, `${path}.${key}`);
    }
    return;
  }
  if (typeof value === "string") {
    if (
      fullCommit.test(value) ||
      absolutePath.test(value) ||
      diffContent.test(value)
    ) {
      throw new Error(`Potential private content at ${path}`);
    }
  }
}

try {
  const file = process.argv[2];
  if (!file) throw new Error("Missing result path");
  const raw = readFileSync(resolve(file), "utf8");
  if (fullCommit.test(raw) || absolutePath.test(raw) || diffContent.test(raw)) {
    throw new Error("Potential private content in result");
  }
  if (file.endsWith(".json")) inspect(JSON.parse(raw), "result");
  process.stdout.write("Privacy verification passed.\n");
} catch {
  process.stderr.write("Privacy verification failed.\n");
  process.exitCode = 1;
}

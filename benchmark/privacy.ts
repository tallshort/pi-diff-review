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
  "ref",
  "sha",
]);

const commitHash = /\b[0-9a-f]{7,40}\b/i;
const absolutePath = /(?:^|["'\s])(?:\/[A-Za-z0-9_.-]+){2,}|[A-Za-z]:\\/;
const relativePathOrRef =
  /(?:^|[^A-Za-z0-9_.-])(?:\.{0,2}[\\/]|[A-Za-z0-9_.-]+[\\/])[A-Za-z0-9_.\\/-]+(?=$|[^A-Za-z0-9_.\\/-])/;
const diffContent = /diff --git|^@@ |^\+\+\+ |^--- /m;
const symbolicHead = /\b(?:HEAD|ORIG_HEAD|FETCH_HEAD|MERGE_HEAD)(?:[~^]\d*)?\b/;

function inspect(value: unknown, path: string, privateValues: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      inspect(entry, `${path}[${index}]`, privateValues),
    );
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (forbiddenKeys.has(key)) {
        throw new Error(`Forbidden key at ${path}.${key}`);
      }
      inspect(entry, `${path}.${key}`, privateValues);
    }
    return;
  }
  if (
    typeof value === "string" &&
    (commitHash.test(value) ||
      absolutePath.test(value) ||
      relativePathOrRef.test(value) ||
      symbolicHead.test(value) ||
      diffContent.test(value) ||
      privateValues.some((privateValue) => value.includes(privateValue)))
  ) {
    throw new Error(`Potential private content at ${path}`);
  }
}

export function assertPublicBenchmarkResult(
  value: unknown,
  privateValues: string[] = [],
): void {
  inspect(
    value,
    "result",
    privateValues.filter((privateValue) => privateValue.length > 0),
  );
}

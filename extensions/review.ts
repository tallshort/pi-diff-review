import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";

type ReviewModule = Pick<
  typeof import("../src/index.ts"),
  "runDiffReviewCommand" | "runViewCommand"
>;

export function registerLazyReviewCommands(
  pi: ExtensionAPI,
  importModule: () => Promise<ReviewModule> = () => import("../src/index.ts"),
): void {
  let modulePromise: Promise<ReviewModule> | undefined;

  const loadReviewModule = () => {
    modulePromise ??= importModule().catch((error) => {
      modulePromise = undefined;
      throw error;
    });
    return modulePromise;
  };

  const runLazy = async (
    ctx: ExtensionCommandContext,
    run: (mod: ReviewModule) => Promise<void>,
  ) => {
    let mod: ReviewModule;
    try {
      mod = await loadReviewModule();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(`Unable to load diff review: ${message}`, "error");
      return;
    }
    await run(mod);
  };

  pi.registerCommand("diff", {
    description: "Review a git diff in a custom TUI (/diff [git diff args])",
    handler: (args, ctx) =>
      runLazy(ctx, (mod) => mod.runDiffReviewCommand(pi, args, ctx)),
  });

  pi.registerCommand("view", {
    description:
      "Review one or more files or folders in a custom TUI (/view <paths...>)",
    handler: (args, ctx) =>
      runLazy(ctx, (mod) => mod.runViewCommand(pi, args, ctx)),
  });
}

export default function (pi: ExtensionAPI): void {
  registerLazyReviewCommands(pi);
}

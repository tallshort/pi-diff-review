import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { registerLazyReviewCommands } from "../../extensions/review.ts";

type RegisteredCommand = {
  description: string;
  handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
};

function createFakeExtensionAPI() {
  const commands = new Map<string, RegisteredCommand>();
  const pi = {
    registerCommand(name: string, command: RegisteredCommand) {
      commands.set(name, command);
    },
  } as unknown as ExtensionAPI;
  return { pi, commands };
}

function createFakeContext() {
  const notifications: Array<{ message: string; level: string }> = [];
  const ctx = {
    cwd: process.cwd(),
    ui: {
      notify(message: string, level: string) {
        notifications.push({ message, level });
      },
    },
  } as unknown as ExtensionCommandContext;
  return { ctx, notifications };
}

describe("registerLazyReviewCommands", () => {
  it("registers /diff and /view without loading the review module eagerly", () => {
    const { pi, commands } = createFakeExtensionAPI();
    let loads = 0;

    registerLazyReviewCommands(pi, async () => {
      loads++;
      return {
        runDiffReviewCommand: async () => {},
        runViewCommand: async () => {},
      };
    });

    assert.deepEqual([...commands.keys()], ["diff", "view"]);
    assert.equal(loads, 0);
  });

  it("loads the module once on first command invocation and reuses it across calls", async () => {
    const { pi, commands } = createFakeExtensionAPI();
    const { ctx } = createFakeContext();
    let loads = 0;
    const calls: Array<{ command: string; args: string }> = [];

    registerLazyReviewCommands(pi, async () => {
      loads++;
      return {
        runDiffReviewCommand: async (_pi, args) => {
          calls.push({ command: "diff", args });
        },
        runViewCommand: async (_pi, args) => {
          calls.push({ command: "view", args });
        },
      };
    });

    await commands.get("diff")!.handler("--staged", ctx);
    await commands.get("view")!.handler("README.md", ctx);
    await commands.get("diff")!.handler("", ctx);

    assert.equal(loads, 1);
    assert.deepEqual(calls, [
      { command: "diff", args: "--staged" },
      { command: "view", args: "README.md" },
      { command: "diff", args: "" },
    ]);
  });

  it("notifies on load failure and retries loading on subsequent invocations", async () => {
    const { pi, commands } = createFakeExtensionAPI();
    const { ctx, notifications } = createFakeContext();
    let attempts = 0;
    let ran = false;

    registerLazyReviewCommands(pi, async () => {
      attempts++;
      if (attempts === 1) {
        throw new Error("boom");
      }
      return {
        runDiffReviewCommand: async () => {
          ran = true;
        },
        runViewCommand: async () => {},
      };
    });

    await commands.get("diff")!.handler("", ctx);
    assert.equal(ran, false);
    assert.deepEqual(notifications, [
      { message: "Unable to load diff review: boom", level: "error" },
    ]);

    await commands.get("diff")!.handler("", ctx);
    assert.equal(attempts, 2);
    assert.equal(ran, true);
  });
});

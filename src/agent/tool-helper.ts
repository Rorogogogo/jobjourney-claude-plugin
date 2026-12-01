// A short-lived child of the desktop service for work that needs Playwright: discovery runs,
// job-site logins and the browser check. Playwright cannot be unloaded from a Node process, so
// running it here keeps the desktop service small; this process exits when the work is done.
//
// Protocol (Node IPC): the parent sends one HelperRequest; the helper sends HelperEvents and exits.

import { registerLocalScrapingTools } from "../tools/local-scraping.js";

export type HelperRequest =
  | { op: "tool"; name: string; args: Record<string, unknown> }
  | {
      op: "schedule";
      id: number;
      keyword: string;
      location: string;
      source: string;
      runMode: string;
      sources: string | null;
      pages?: number | null;
    };

export type HelperEvent =
  | { type: "progress"; progress: number; total?: number; message?: string }
  | { type: "result"; text: string }
  | { type: "error"; message: string };

interface ToolDef {
  name: string;
  execute(args: Record<string, unknown>, context: unknown): Promise<unknown>;
}

function send(event: HelperEvent): Promise<void> {
  return new Promise((resolve) => {
    if (!process.send) return resolve();
    process.send(event, () => resolve());
  });
}

async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
  const tools = new Map<string, ToolDef>();
  registerLocalScrapingTools({ addTool: (def: ToolDef) => tools.set(def.name, def) } as never);
  const tool = tools.get(name);
  if (!tool) throw new Error(`unknown tool ${name}`);
  let progress = 0;
  let total: number | undefined;
  const context = {
    session: undefined,
    reportProgress: async (p: { progress: number; total?: number }) => {
      progress = p.progress;
      total = p.total;
      await send({ type: "progress", progress, total });
    },
    streamContent: async (content: { text?: string }) => {
      if (content.text) await send({ type: "progress", progress, total, message: content.text.trimEnd() });
    },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  };
  const result = await tool.execute(args, context);
  return typeof result === "string" ? result : JSON.stringify(result);
}

async function runSchedule(req: Extract<HelperRequest, { op: "schedule" }>): Promise<string> {
  const { AgentScheduler } = await import("./scheduler.js");
  await new AgentScheduler().runScheduledJobInProcess(
    req.id,
    req.keyword,
    req.location,
    req.source,
    req.runMode,
    req.sources,
    req.pages,
  );
  return "done";
}

// Exit through process.exit so Playwright closes the browsers it started.
process.on("SIGTERM", () => process.exit(1));

process.once("message", (req: HelperRequest) => {
  void (async () => {
    try {
      const text = req.op === "tool" ? await runTool(req.name, req.args) : await runSchedule(req);
      await send({ type: "result", text });
    } catch (error) {
      await send({ type: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      // Let fire-and-forget work (the post-scrape notice, opening the browser) finish, then exit.
      process.disconnect?.();
      setTimeout(() => process.exit(0), 60_000).unref();
    }
  })();
});

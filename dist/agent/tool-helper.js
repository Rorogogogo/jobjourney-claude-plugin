// A short-lived child of the desktop service for work that needs Playwright: discovery runs,
// job-site logins and the browser check. Playwright cannot be unloaded from a Node process, so
// running it here keeps the desktop service small; this process exits when the work is done.
//
// Protocol (Node IPC): the parent sends one HelperRequest; the helper sends HelperEvents and exits.
import { registerLocalScrapingTools } from "../tools/local-scraping.js";
function send(event) {
    return new Promise((resolve) => {
        if (!process.send)
            return resolve();
        process.send(event, () => resolve());
    });
}
async function runTool(name, args) {
    const tools = new Map();
    registerLocalScrapingTools({ addTool: (def) => tools.set(def.name, def) });
    const tool = tools.get(name);
    if (!tool)
        throw new Error(`unknown tool ${name}`);
    let progress = 0;
    let total;
    const context = {
        session: undefined,
        reportProgress: async (p) => {
            progress = p.progress;
            total = p.total;
            await send({ type: "progress", progress, total });
        },
        streamContent: async (content) => {
            if (content.text)
                await send({ type: "progress", progress, total, message: content.text.trimEnd() });
        },
        log: { debug() { }, info() { }, warn() { }, error() { } },
    };
    const result = await tool.execute(args, context);
    return typeof result === "string" ? result : JSON.stringify(result);
}
async function runSchedule(req) {
    const { AgentScheduler } = await import("./scheduler.js");
    await new AgentScheduler().runScheduledJobInProcess(req.id, req.keyword, req.location, req.source, req.runMode, req.sources, req.pages);
    return "done";
}
// Exit through process.exit so Playwright closes the browsers it started.
process.on("SIGTERM", () => process.exit(1));
process.once("message", (req) => {
    void (async () => {
        try {
            const text = req.op === "tool" ? await runTool(req.name, req.args) : await runSchedule(req);
            await send({ type: "result", text });
        }
        catch (error) {
            await send({ type: "error", message: error instanceof Error ? error.message : String(error) });
        }
        finally {
            // Let fire-and-forget work (the post-scrape notice, opening the browser) finish, then exit.
            process.disconnect?.();
            setTimeout(() => process.exit(0), 60_000).unref();
        }
    })();
});

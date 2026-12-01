import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { endpointPath, readEndpoint, startIpcServer } from "../../src/agent/ipc-server.js";

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

function register(server: { addTool(def: unknown): void }) {
  server.addTool({
    name: "echo",
    parameters: z.object({ text: z.string(), loud: z.boolean().optional().default(false) }),
    execute: async (args: { text: string; loud: boolean }, ctx: { reportProgress(p: unknown): Promise<void>; streamContent(c: unknown): Promise<void> }) => {
      await ctx.reportProgress({ progress: 1, total: 2 });
      await ctx.streamContent({ type: "text", text: "halfway\n" });
      return args.loud ? args.text.toUpperCase() : args.text;
    },
  });
  server.addTool({
    name: "boom",
    parameters: z.object({}),
    execute: async () => {
      throw new Error("it broke");
    },
  });
}

async function start(port: number) {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "jj-ipc-"));
  homes.push(homeDir);
  const result = await startIpcServer({ homeDir, port, register, inProcess: true });
  return { homeDir, result };
}

async function call(port: number, token: string, tool: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/v1/tools/${tool}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, events: res.status === 200 ? text.trim().split("\n").map((l) => JSON.parse(l)) : text };
}

describe("desktop service endpoint", () => {
  it("writes a private endpoint file and streams progress then the result", async () => {
    const { homeDir, result } = await start(47681);
    expect(result.status).toBe("listening");
    if (result.status !== "listening") return;
    const ep = readEndpoint(homeDir)!;
    if (process.platform !== "win32") expect(statSync(endpointPath(homeDir)).mode & 0o777).toBe(0o600);

    const { events } = await call(ep.port, ep.token, "echo", { arguments: { text: "hi", loud: true } });
    expect(events).toEqual([
      { type: "progress", progress: 1, total: 2 },
      { type: "progress", progress: 1, total: 2, message: "halfway" },
      { type: "result", text: "HI" },
    ]);
    const failed = await call(ep.port, ep.token, "boom", { arguments: {} });
    expect(failed.events).toEqual([{ type: "error", message: "it broke" }]);
    await result.close();
    expect(readEndpoint(homeDir)).toBeNull();
  });

  it("refuses a wrong token, a browser origin and unknown tools", async () => {
    const { result } = await start(47682);
    if (result.status !== "listening") throw new Error("not listening");
    const { port, token } = result.endpoint;
    expect((await call(port, "nope", "echo", {})).status).toBe(401);
    expect((await call(port, token, "echo", {}, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call(port, token, "missing", {})).status).toBe(404);
    await result.close();
  });

  it("a second service on the same port finds the first instead of starting", async () => {
    const first = await start(47683);
    if (first.result.status !== "listening") throw new Error("not listening");
    const second = await startIpcServer({ homeDir: first.homeDir, port: 47683, register, inProcess: true });
    expect(second.status).toBe("already-running");
    await first.result.close();
  });

  it("passes session credentials on", async () => {
    const homeDir = mkdtempSync(path.join(os.tmpdir(), "jj-ipc-"));
    homes.push(homeDir);
    const seen: string[] = [];
    const result = await startIpcServer({ homeDir, port: 47684, register, inProcess: true, onCredentials: (u, k) => seen.push(`${u} ${k}`) });
    if (result.status !== "listening") throw new Error("not listening");
    await call(47684, result.endpoint.token, "echo", { arguments: { text: "x" }, credentials: { apiUrl: "https://api", apiKey: "jj_1" } });
    expect(seen).toEqual(["https://api jj_1"]);
    await result.close();
  });
});

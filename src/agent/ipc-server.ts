// The desktop service's local endpoint. Each MCP session (the Rust `jobjourney-mcp` binary)
// forwards discovery, schedule and login tools here, so one process on the machine owns the
// browser, the scheduler and the SQLite database.
//
// Loopback only, on a fixed port so that a second service cannot start beside the first (the
// port is the lock). Calls need the token in ~/.jobjourney/desktop.json, readable by the user only.
// Requests that look like they come from a web page (an Origin header, a foreign Host) are refused.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { getJobJourneyPaths } from "../config/paths.js";
import { registerLocalScrapingTools } from "../tools/local-scraping.js";
import { PLUGIN_VERSION } from "../version.js";
import { HELPER_TOOLS, runInHelper } from "./helper-process.js";

export const DEFAULT_DESKTOP_PORT = 47615;
const MAX_BODY_BYTES = 1_000_000;

interface ToolDef {
  name: string;
  parameters: { parse(input: unknown): Record<string, unknown> };
  execute(args: Record<string, unknown>, context: unknown): Promise<unknown>;
}

export interface Endpoint {
  port: number;
  token: string;
  pid: number;
  version: string;
}

export interface IpcServerOptions {
  homeDir?: string;
  port?: number;
  /** A session passed the API URL and key it runs with; the newest one wins. */
  onCredentials?: (apiUrl: string, apiKey: string) => void;
  /** Tool registry; tests pass their own. */
  register?: (server: { addTool(def: ToolDef): void }) => void;
  /** Run every tool in this process (tests); otherwise browser work goes to a helper. */
  inProcess?: boolean;
}

export type StartResult =
  | { status: "listening"; endpoint: Endpoint; close(): Promise<void> }
  | { status: "already-running"; endpoint: Endpoint };

export function endpointPath(homeDir?: string): string {
  return path.join(getJobJourneyPaths(homeDir).dataDir, "desktop.json");
}

export function readEndpoint(homeDir?: string): Endpoint | null {
  try {
    return JSON.parse(readFileSync(endpointPath(homeDir), "utf-8")) as Endpoint;
  } catch {
    return null;
  }
}

export async function isServiceHealthy(endpoint: Endpoint): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${endpoint.port}/v1/health`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startIpcServer(options: IpcServerOptions = {}): Promise<StartResult> {
  const port = options.port ?? (Number(process.env.JOBJOURNEY_DESKTOP_PORT) || DEFAULT_DESKTOP_PORT);
  const tools = new Map<string, ToolDef>();
  const register = options.register ?? ((server) => registerLocalScrapingTools(server as never));
  register({ addTool: (def) => tools.set(def.name, def) });

  const token = randomBytes(32).toString("base64url");
  const endpoint: Endpoint = { port, token, pid: process.pid, version: PLUGIN_VERSION };
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

  const server = http.createServer((req, res) => {
    const deny = (status: number, message: string) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    };
    if (req.headers.origin || !allowedHosts.has(req.headers.host ?? "")) return deny(403, "forbidden");
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ") || !sameToken(auth.slice(7), token)) return deny(401, "unauthorized");

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/v1/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ version: PLUGIN_VERSION, pid: process.pid }));
      return;
    }
    const match = /^\/v1\/tools\/([a-z_]+)$/.exec(url.pathname);
    if (req.method !== "POST" || !match) return deny(404, "not found");
    const tool = tools.get(match[1]);
    if (!tool) return deny(404, `unknown tool ${match[1]}`);

    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        deny(413, "too large");
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (res.headersSent) return;
      void runTool(tool, Buffer.concat(chunks).toString("utf-8"), res, options);
    });
  });

  const listening = await new Promise<boolean>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    server.listen(port, "127.0.0.1", () => resolve(true));
  });

  if (!listening) {
    const existing = readEndpoint(options.homeDir);
    if (existing && existing.port === port && (await isServiceHealthy(existing))) {
      return { status: "already-running", endpoint: existing };
    }
    throw new Error(
      `Port ${port} on 127.0.0.1 is used by another program. Set JOBJOURNEY_DESKTOP_PORT to a free port for both the desktop service and the MCP server.`,
    );
  }

  const file = endpointPath(options.homeDir);
  mkdirSync(path.dirname(file), { recursive: true });
  rmSync(file, { force: true });
  writeFileSync(file, JSON.stringify(endpoint, null, 2), { mode: 0o600 });

  return {
    status: "listening",
    endpoint,
    close: () =>
      new Promise<void>((resolve) => {
        const current = readEndpoint(options.homeDir);
        if (current?.token === token) rmSync(file, { force: true });
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

async function runTool(
  tool: ToolDef,
  body: string,
  res: http.ServerResponse,
  options: IpcServerOptions,
): Promise<void> {
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const send = (event: Record<string, unknown>) => {
    if (!res.writableEnded) res.write(JSON.stringify(event) + "\n");
  };

  try {
    const request = (body ? JSON.parse(body) : {}) as {
      arguments?: unknown;
      credentials?: { apiUrl?: string; apiKey?: string };
    };
    const creds = request.credentials;
    if (creds?.apiUrl && creds.apiKey) options.onCredentials?.(creds.apiUrl, creds.apiKey);

    const args = tool.parameters.parse(request.arguments ?? {});
    if (!options.inProcess && HELPER_TOOLS.has(tool.name)) {
      const run = runInHelper({ op: "tool", name: tool.name, args }, (event) => {
        if (event.type === "progress") send(event);
      });
      // The session went away (cancelled or closed): stop the scrape and its browser.
      res.on("close", () => {
        if (!res.writableFinished) run.cancel();
      });
      send({ type: "result", text: await run.result });
      return;
    }

    let progress = 0;
    let total: number | undefined;
    const context = {
      session: undefined,
      reportProgress: async (p: { progress: number; total?: number }) => {
        progress = p.progress;
        total = p.total;
        send({ type: "progress", progress, total });
      },
      streamContent: async (content: { type: string; text?: string }) => {
        if (content.text) send({ type: "progress", progress, total, message: content.text.trimEnd() });
      },
      log: { debug() {}, info() {}, warn() {}, error() {} },
    };
    const result = await tool.execute(args, context);
    send({ type: "result", text: typeof result === "string" ? result : JSON.stringify(result) });
  } catch (error) {
    send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    res.end();
  }
}

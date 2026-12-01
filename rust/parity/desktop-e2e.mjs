// End to end: two Rust sessions in a scratch home share one desktop service, which runs the
// local tools. Prints each result and the processes' memory.
//
//   node rust/parity/desktop-e2e.mjs <rust binary> <dist/agent/index.js>
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const [bin, entry] = process.argv.slice(2);
const home = mkdtempSync(path.join(os.tmpdir(), "jj-e2e-"));
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  JOBJOURNEY_DESKTOP_ENTRY: path.resolve(entry),
  JOBJOURNEY_DESKTOP_PORT: "47699",
  JOBJOURNEY_API_URL: "http://127.0.0.1:9",
  JOBJOURNEY_API_KEY: "jj_e2e",
};

function session() {
  const child = spawn(bin, [], { env, stdio: ["pipe", "pipe", "inherit"] });
  let buf = "";
  const pending = new Map();
  const progress = [];
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (msg.method === "notifications/progress") progress.push(msg.params);
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let id = 0;
  const call = (method, params) =>
    new Promise((resolve) => {
      const mid = ++id;
      pending.set(mid, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: mid, method, params }) + "\n");
    });
  const tool = async (name, args = {}) => {
    const r = await call("tools/call", { name, arguments: args, _meta: { progressToken: `p${id}` } });
    return r.error ? `PROTOCOL ERROR ${r.error.message}` : (r.result.isError ? "ERROR " : "") + r.result.content[0].text;
  };
  return { child, call, tool, progress };
}

const rss = (pid) => Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf-8" }).trim());

const a = session();
await a.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
console.log("A list_schedules ->", await a.tool("list_schedules"));
const desktop = JSON.parse(readFileSync(path.join(home, ".jobjourney", "desktop.json"), "utf-8"));
const mode = (readFileSync && (await import("node:fs")).statSync(path.join(home, ".jobjourney", "desktop.json")).mode) & 0o777;
console.log(`desktop service pid ${desktop.pid}, port ${desktop.port}, file mode ${mode.toString(8)}`);
console.log("A schedule_jobs ->", await a.tool("schedule_jobs", { keyword: "rust", location: "Sydney", time: "09:30", pages: 2, sources: ["seek"] }));

const b = session();
await b.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
console.log("B list_schedules ->", await b.tool("list_schedules"));
const again = JSON.parse(readFileSync(path.join(home, ".jobjourney", "desktop.json"), "utf-8"));
console.log("B reused the same service:", again.pid === desktop.pid);
console.log("B toggle_schedule ->", await b.tool("toggle_schedule", { id: 1, enabled: false }));
console.log("B check_login_status ->", await b.tool("check_login_status"));
console.log("B get_latest_discovery_report ->", await b.tool("get_latest_discovery_report"));
console.log("B delete_all_schedules ->", await b.tool("delete_all_schedules"));
console.log("B login_jobsite (unknown site) ->", await b.tool("login_jobsite", { site: "nowhere" }));
console.log("B toggle_schedule (bad args) ->", await b.tool("toggle_schedule", { id: "x", enabled: true }));

await new Promise((r) => setTimeout(r, 1500));
const agents = execFileSync("ps", ["-ax", "-o", "pid=,command="], { encoding: "utf-8" }).split("\n").filter((l) => l.includes(path.resolve(entry)));
console.log(`desktop service processes: ${agents.length}`);
console.log(`RSS KB: session A ${rss(a.child.pid)}, session B ${rss(b.child.pid)}, desktop service ${rss(desktop.pid)}`);

a.child.stdin.end();
b.child.stdin.end();
await new Promise((r) => setTimeout(r, 500));
console.log("sessions exited:", a.child.exitCode, b.child.exitCode);
process.kill(desktop.pid, "SIGTERM");
await new Promise((r) => setTimeout(r, 800));
let gone = false;
try { process.kill(desktop.pid, 0); } catch { gone = true; }
let fileGone = false;
try { readFileSync(path.join(home, ".jobjourney", "desktop.json")); } catch { fileGone = true; }
console.log("desktop service stopped:", gone, "desktop.json removed:", fileGone);
rmSync(home, { recursive: true, force: true });

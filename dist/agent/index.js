import { execFileSync } from "node:child_process";
import { AgentScheduler } from "./scheduler.js";
import { readHeartbeat, writeHeartbeat } from "./heartbeat.js";
import { startIpcServer } from "./ipc-server.js";
import { createSignalRClient } from "./signalr-client.js";
import { startSignalRSupervisor } from "./signalr-supervisor.js";
// The desktop service: runs schedules, answers the web app over SignalR, and serves the local
// tools to every MCP session on this machine (ipc-server.ts). One per machine.
const RECONCILE_INTERVAL_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
/**
 * An older plugin version's agent runs schedules too, but does not hold the port. Stop it so a
 * schedule does not run twice. Only a process that is recognisably that agent is stopped.
 */
function stopLegacyAgent(homeDir) {
    const heartbeat = readHeartbeat(homeDir);
    if (!heartbeat || heartbeat.pid === process.pid)
        return;
    if (Date.now() - new Date(heartbeat.updatedAt).getTime() > 60_000)
        return;
    if (process.platform === "win32")
        return;
    try {
        process.kill(heartbeat.pid, 0);
        const command = execFileSync("ps", ["-p", String(heartbeat.pid), "-o", "command="], { encoding: "utf-8" });
        if (/node/.test(command) && /agent[\\/]index\.js/.test(command)) {
            process.kill(heartbeat.pid, "SIGTERM");
            console.log(`[agent] stopped the older agent (pid ${heartbeat.pid})`);
        }
    }
    catch {
        // Not running, or not ours.
    }
}
async function main() {
    console.log("[agent] starting jobjourney-agent");
    const homeDir = process.env.JOBJOURNEY_HOME;
    let signalrSupervisor = null;
    const connectSignalR = (apiUrl, apiKey) => {
        signalrSupervisor = startSignalRSupervisor(() => createSignalRClient({ apiUrl, apiKey }), {
            logError: (error) => {
                console.error("[agent] Failed to connect SignalR:", error);
            },
        });
    };
    // The port is the lock: claim it before the scheduler starts, so two services never run the
    // same schedule.
    const ipc = await startIpcServer({
        homeDir,
        onCredentials: (apiUrl, apiKey) => {
            const changed = process.env.JOBJOURNEY_API_URL !== apiUrl || process.env.JOBJOURNEY_API_KEY !== apiKey;
            process.env.JOBJOURNEY_API_URL = apiUrl;
            process.env.JOBJOURNEY_API_KEY = apiKey;
            if (!changed && signalrSupervisor)
                return;
            void signalrSupervisor?.stop().catch(() => { });
            connectSignalR(apiUrl, apiKey);
        },
    });
    if (ipc.status === "already-running") {
        console.log(`[agent] already running (pid ${ipc.endpoint.pid}); exiting`);
        return;
    }
    console.log(`[agent] serving local tools on 127.0.0.1:${ipc.endpoint.port}`);
    stopLegacyAgent(homeDir);
    const scheduler = new AgentScheduler();
    // Initial reconciliation
    scheduler.reconcile();
    writeHeartbeat(homeDir);
    // Periodic reconciliation
    setInterval(() => {
        try {
            scheduler.reconcile();
        }
        catch (error) {
            console.error("[agent] reconciliation error:", error);
        }
    }, RECONCILE_INTERVAL_MS);
    // Periodic heartbeat
    setInterval(() => {
        try {
            writeHeartbeat(homeDir);
        }
        catch (error) {
            console.error("[agent] heartbeat error:", error);
        }
    }, HEARTBEAT_INTERVAL_MS);
    // SignalR connection to backend
    const apiUrl = process.env.JOBJOURNEY_API_URL;
    const apiKey = process.env.JOBJOURNEY_API_KEY;
    if (apiUrl && apiKey) {
        connectSignalR(apiUrl, apiKey);
    }
    else {
        console.log("[agent] JOBJOURNEY_API_URL or JOBJOURNEY_API_KEY not set; SignalR starts when a session passes them");
    }
    // Graceful shutdown
    const shutdown = () => {
        console.log("[agent] shutting down");
        scheduler.stop();
        void signalrSupervisor?.stop().catch(() => { });
        void ipc.close().finally(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    console.log("[agent] running, reconcile every", RECONCILE_INTERVAL_MS / 1000, "s");
}
main().catch((error) => {
    console.error("[agent] fatal:", error);
    process.exit(1);
});

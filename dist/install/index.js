// `npx jobjourney-claude-plugin install`: switch MCP hosts from the Node server (one npx and one
// Node process per session, ~100 MB) to the native binary (~10 MB per session), and set up the
// shared desktop service that runs discovery, schedules and logins.
//
//   install            install this version and point existing JobJourney host entries at it
//   install --dry-run  show what would change
//   install --revert   point host entries back at `npx -y jobjourney-claude-plugin@latest`
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_VERSION } from "../version.js";
import { PACKAGE, findClaudeCodeEntries, rewriteCodexToml, rewriteMcpServers, toNative, toNpx, } from "./hosts.js";
const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
function log(line = "") {
    process.stdout.write(line + "\n");
}
export function platformKey(platform = process.platform, arch = process.arch) {
    return `${platform}-${arch}`;
}
function binaryName() {
    return process.platform === "win32" ? "jobjourney-mcp.exe" : "jobjourney-mcp";
}
function dataDir() {
    const home = process.env.JOBJOURNEY_HOME || os.homedir();
    return path.join(home, ".jobjourney");
}
/**
 * Copies the binary for this machine to one stable path, ~/.jobjourney/bin/jobjourney-mcp, so
 * host configs (and launchers such as keymule that approve a program by path) survive upgrades.
 * The binary it replaces is kept as jobjourney-mcp.previous for rollback.
 */
function installBinary(dryRun) {
    const source = path.join(pkgRoot, "native", platformKey(), binaryName());
    if (!existsSync(source)) {
        throw new Error(`This package has no native binary for ${platformKey()}. Supported: ${listPlatforms().join(", ") || "none"}. ` +
            `Keep using the npx configuration.`);
    }
    const dir = path.join(dataDir(), "bin");
    const target = path.join(dir, binaryName());
    if (dryRun)
        return target;
    mkdirSync(dir, { recursive: true });
    const tmp = `${target}.tmp-${process.pid}`;
    copyFileSync(source, tmp);
    chmodSync(tmp, 0o755);
    if (process.platform === "darwin")
        spawnSync("xattr", ["-d", "com.apple.quarantine", tmp], { stdio: "ignore" });
    const version = spawnSync(tmp, ["--version"], { encoding: "utf-8" });
    if (version.status !== 0) {
        rmSync(tmp, { force: true });
        throw new Error(`The binary did not run here: ${version.stderr || version.error?.message || "unknown error"}`);
    }
    const previous = path.join(dir, process.platform === "win32" ? "jobjourney-mcp.previous.exe" : "jobjourney-mcp.previous");
    if (existsSync(target)) {
        // Windows can rename a running executable but not replace it; elsewhere this is atomic too.
        rmSync(previous, { force: true });
        renameSync(target, previous);
    }
    renameSync(tmp, target);
    return target;
}
function listPlatforms() {
    try {
        return readdirSync(path.join(pkgRoot, "native"));
    }
    catch {
        return [];
    }
}
/**
 * The desktop service runs on Node from a private copy of this package and its dependencies, so
 * clearing the npx cache does not break it.
 */
function installRuntime(dryRun) {
    const runtime = path.join(dataDir(), "runtime", PLUGIN_VERSION);
    const entry = path.join(runtime, "node_modules", PACKAGE, "dist", "agent", "index.js");
    if (dryRun)
        return entry;
    const parent = path.dirname(pkgRoot);
    const skip = (src) => {
        const rel = path.relative(pkgRoot, src);
        return !(rel === "native" || rel.startsWith(`native${path.sep}`) || rel === "rust" || rel.startsWith(`rust${path.sep}`) || rel === ".git" || rel.startsWith(`.git${path.sep}`));
    };
    rmSync(runtime, { recursive: true, force: true });
    mkdirSync(path.join(runtime, "node_modules"), { recursive: true });
    if (path.basename(parent) === "node_modules") {
        // npx / npm: dependencies sit next to the package.
        for (const name of readdirSync(parent)) {
            const src = path.join(parent, name);
            const dest = path.join(runtime, "node_modules", name);
            if (name === PACKAGE)
                cpSync(src, dest, { recursive: true, filter: skip, dereference: true });
            else
                cpSync(src, dest, { recursive: true, dereference: true });
        }
    }
    else {
        // A source checkout: dependencies are inside it.
        cpSync(pkgRoot, path.join(runtime, "node_modules", PACKAGE), { recursive: true, filter: skip, dereference: true });
    }
    if (!existsSync(entry))
        throw new Error(`The desktop service is missing from the copy: ${entry}`);
    return entry;
}
/** Keeps this version and the newest other one, for rollback. */
function pruneOldVersions(dir) {
    try {
        const others = readdirSync(dir)
            .filter((v) => v !== PLUGIN_VERSION)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        for (const v of others.slice(0, -1))
            rmSync(path.join(dir, v), { recursive: true, force: true });
    }
    catch {
        // nothing to prune
    }
}
/** Stops a running desktop service of another version; the next session starts this one. */
function restartDesktopService(dryRun) {
    try {
        const endpoint = JSON.parse(readFileSync(path.join(dataDir(), "desktop.json"), "utf-8"));
        if (endpoint.version === PLUGIN_VERSION)
            return null;
        if (!dryRun)
            process.kill(endpoint.pid, "SIGTERM");
        return `stopped desktop service ${endpoint.version} (pid ${endpoint.pid}); the next session starts ${PLUGIN_VERSION}`;
    }
    catch {
        return null;
    }
}
function backup(file) {
    copyFileSync(file, `${file}.jobjourney-backup`);
}
function readJson(file) {
    try {
        return JSON.parse(readFileSync(file, "utf-8"));
    }
    catch {
        return null;
    }
}
function writeJson(file, value) {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
    renameSync(tmp, file);
}
function claudeDesktopConfig() {
    if (process.platform === "darwin")
        return path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
    if (process.platform === "win32")
        return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
    return path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json");
}
/** Hosts that keep `{ mcpServers }` in a JSON file: edited in place, with a backup. */
function updateJsonHost(label, file, rewrite, dryRun) {
    const config = readJson(file);
    if (!config)
        return [];
    const changes = rewriteMcpServers(config.mcpServers, rewrite, `${label} (${file})`);
    if (changes.length && !dryRun) {
        backup(file);
        writeJson(file, config);
    }
    return changes;
}
function updateCodex(rewrite, dryRun) {
    const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml");
    if (!existsSync(file))
        return [];
    const { toml, changes } = rewriteCodexToml(readFileSync(file, "utf-8"), rewrite, `Codex (${file})`);
    if (changes.length && !dryRun) {
        backup(file);
        const tmp = `${file}.tmp-${process.pid}`;
        writeFileSync(tmp, toml);
        renameSync(tmp, file);
    }
    return changes;
}
function hasClaudeCli() {
    return spawnSync("claude", ["--version"], { stdio: "ignore" }).status === 0;
}
/**
 * Claude Code rewrites ~/.claude.json while it runs, so entries change through its CLI
 * (`claude mcp remove` + `claude mcp add-json`), never by editing the file.
 */
function updateClaudeCode(rewrite, dryRun) {
    const file = path.join(os.homedir(), ".claude.json");
    const config = readJson(file);
    if (!config)
        return { changes: [], manual: [] };
    const changes = [];
    const manual = [];
    const cli = "claude";
    // On Windows the CLI is a .cmd script, which Node only runs through a shell; print the commands.
    const canRun = !dryRun && process.platform !== "win32" && hasClaudeCli();
    for (const found of findClaudeCodeEntries(config)) {
        const after = rewrite(found.entry);
        if (JSON.stringify(after) === JSON.stringify(found.entry))
            continue;
        const where = found.scope === "user" ? "Claude Code (user)" : `Claude Code (project ${found.project})`;
        changes.push({ where, name: found.name, before: found.entry, after });
        const json = JSON.stringify({ type: "stdio", ...after });
        const cwd = found.project && existsSync(found.project) ? found.project : os.homedir();
        if (canRun) {
            const remove = spawnSync(cli, ["mcp", "remove", found.name, "-s", found.scope], { cwd, encoding: "utf-8" });
            const add = spawnSync(cli, ["mcp", "add-json", found.name, json, "-s", found.scope], { cwd, encoding: "utf-8" });
            if (remove.status !== 0 || add.status !== 0) {
                manual.push(`cd ${JSON.stringify(cwd)} && claude mcp remove ${found.name} -s ${found.scope} && claude mcp add-json ${found.name} '${json}' -s ${found.scope}`);
            }
        }
        else if (!dryRun) {
            manual.push(`cd ${JSON.stringify(cwd)} && claude mcp remove ${found.name} -s ${found.scope} && claude mcp add-json ${found.name} '${json}' -s ${found.scope}`);
        }
    }
    return { changes, manual };
}
function redact(entry) {
    const env = entry.env ? Object.fromEntries(Object.entries(entry.env).map(([k, v]) => [k, /KEY|TOKEN|SECRET/i.test(k) && v ? "•••" : v])) : undefined;
    return JSON.stringify({ command: entry.command, args: entry.args, ...(env ? { env } : {}) });
}
export async function runInstall(argv) {
    const options = { dryRun: argv.includes("--dry-run"), revert: argv.includes("--revert") };
    log(`JobJourney MCP ${PLUGIN_VERSION}${options.dryRun ? " (dry run: nothing is changed)" : ""}`);
    let rewrite;
    if (options.revert) {
        rewrite = toNpx;
    }
    else {
        const binary = installBinary(options.dryRun);
        log(`- binary: ${binary}`);
        const desktopEntry = installRuntime(options.dryRun);
        log(`- desktop service: ${desktopEntry} (runs on ${process.execPath})`);
        if (!options.dryRun) {
            writeJson(path.join(dataDir(), "install.json"), {
                version: PLUGIN_VERSION,
                binary,
                node: process.execPath,
                desktopEntry,
                installedAt: new Date().toISOString(),
            });
            pruneOldVersions(path.join(dataDir(), "runtime"));
        }
        const restarted = restartDesktopService(options.dryRun);
        if (restarted)
            log(`- ${restarted}`);
        rewrite = (entry) => toNative(entry, binary);
    }
    const changes = [];
    const claude = updateClaudeCode(rewrite, options.dryRun);
    changes.push(...claude.changes);
    changes.push(...updateJsonHost("Claude Desktop", claudeDesktopConfig(), rewrite, options.dryRun));
    changes.push(...updateJsonHost("Cursor", path.join(os.homedir(), ".cursor", "mcp.json"), rewrite, options.dryRun));
    changes.push(...updateCodex(rewrite, options.dryRun));
    log("");
    if (changes.length === 0) {
        log("No JobJourney MCP entries found to update.");
        if (!options.revert) {
            log("Add one, for example in Claude Code:");
            log(`  claude mcp add jobjourney -e JOBJOURNEY_API_URL=https://server.jobjourney.me -e JOBJOURNEY_API_KEY=<your key> -- ${JSON.stringify(path.join(dataDir(), "bin", binaryName()))}`);
        }
    }
    else {
        log(options.dryRun ? "Would update:" : "Updated:");
        for (const c of changes)
            log(`- ${c.where}, "${c.name}"\n    before: ${redact(c.before)}\n    after:  ${redact(c.after)}`);
    }
    if (claude.manual.length) {
        log("");
        log("Run these to update Claude Code (the claude CLI was not available or refused):");
        for (const m of claude.manual)
            log(`  ${m.replace(/("JOBJOURNEY_API_KEY":")[^"]*/g, "$1<your key>")}`);
    }
    if (changes.length && !options.dryRun) {
        log("");
        log("Restart the host apps (or start a new session) to use it. Backups: *.jobjourney-backup next to each file.");
        if (!options.revert)
            log(`To go back: npx -y ${PACKAGE}@${PLUGIN_VERSION} install --revert`);
    }
    return 0;
}
/** `npx jobjourney-claude-plugin desktop`: run the desktop service in the foreground. */
export async function runDesktop() {
    await import("../agent/index.js");
}

// How each MCP host stores the JobJourney server entry, and how to point it at the native
// binary (or back at npx). Pure functions over file contents; install/index.ts does the IO.
export const PACKAGE = "jobjourney-claude-plugin";
/** The npx launcher an entry goes back to on --revert. */
export const NPX_ENTRY = { command: "npx", args: ["-y", `${PACKAGE}@latest`] };
/** An entry that runs this plugin: through npx/node, or already the native binary. */
export function isJobJourneyEntry(name, entry) {
    if (!entry || typeof entry !== "object")
        return false;
    const e = entry;
    if (typeof e.command !== "string")
        return false;
    const words = [e.command, ...(Array.isArray(e.args) ? e.args : [])].join(" ");
    return words.includes(PACKAGE) || /jobjourney-mcp(\.exe)?$/.test(e.command) || (name === "jobjourney" && /dist[\\/]index\.js/.test(words));
}
/** The entry rewritten to launch `binary` directly. Keeps env and any host-specific fields. */
export function toNative(entry, binary) {
    const { args: _args, env, ...rest } = entry;
    const cleanEnv = { ...(env ?? {}) };
    delete cleanEnv.TRANSPORT; // stdio only; the binary ignores it
    return { ...rest, command: binary, args: [], ...(Object.keys(cleanEnv).length ? { env: cleanEnv } : {}) };
}
export function toNpx(entry) {
    const { args: _args, ...rest } = entry;
    return { ...rest, ...NPX_ENTRY };
}
/** `{ mcpServers: { name: entry } }` (Claude Desktop, Cursor, project `.mcp.json`). */
export function rewriteMcpServers(servers, rewrite, where) {
    const changes = [];
    if (!servers || typeof servers !== "object")
        return changes;
    for (const [name, entry] of Object.entries(servers)) {
        if (!isJobJourneyEntry(name, entry))
            continue;
        const after = rewrite(entry);
        if (JSON.stringify(after) === JSON.stringify(entry))
            continue;
        servers[name] = after;
        changes.push({ where, name, before: entry, after });
    }
    return changes;
}
/** Claude Code's ~/.claude.json: user scope at the top, local scope per project. */
export function findClaudeCodeEntries(config) {
    const found = [];
    const top = config.mcpServers;
    for (const [name, entry] of Object.entries(top ?? {})) {
        if (isJobJourneyEntry(name, entry))
            found.push({ scope: "user", name, entry });
    }
    const projects = config.projects;
    for (const [project, settings] of Object.entries(projects ?? {})) {
        for (const [name, entry] of Object.entries(settings?.mcpServers ?? {})) {
            if (isJobJourneyEntry(name, entry))
                found.push({ scope: "local", project, name, entry });
        }
    }
    return found;
}
// ── Codex: ~/.codex/config.toml ─────────────────────────────────────────────
function tomlString(value) {
    return JSON.stringify(value); // a TOML basic string is a JSON string for these characters
}
function tomlArray(values) {
    return `[${values.map(tomlString).join(", ")}]`;
}
/**
 * Rewrites `command` and `args` of each `[mcp_servers.<name>]` table that runs this plugin.
 * Other lines (env tables, comments, other servers) are left as they are.
 */
export function rewriteCodexToml(toml, rewrite, where) {
    const lines = toml.split("\n");
    const changes = [];
    const header = /^\s*\[mcp_servers\.("?)([A-Za-z0-9_-]+)\1\]\s*$/;
    for (let i = 0; i < lines.length; i++) {
        const m = header.exec(lines[i]);
        if (!m)
            continue;
        const name = m[2];
        let end = i + 1;
        while (end < lines.length && !/^\s*\[/.test(lines[end]))
            end++;
        let commandLine = -1;
        let argsLine = -1;
        let command = "";
        let args = [];
        for (let j = i + 1; j < end; j++) {
            const c = /^\s*command\s*=\s*(".*")\s*$/.exec(lines[j]);
            if (c) {
                commandLine = j;
                command = JSON.parse(c[1]);
            }
            const a = /^\s*args\s*=\s*(\[.*\])\s*$/.exec(lines[j]);
            if (a) {
                argsLine = j;
                try {
                    args = JSON.parse(a[1]);
                }
                catch {
                    args = [];
                }
            }
        }
        const before = { command, args };
        if (commandLine < 0 || !isJobJourneyEntry(name, before))
            continue;
        const after = rewrite(before);
        if (after.command === command && JSON.stringify(after.args ?? []) === JSON.stringify(args))
            continue;
        lines[commandLine] = `command = ${tomlString(after.command)}`;
        const argsText = `args = ${tomlArray(after.args ?? [])}`;
        if (argsLine >= 0)
            lines[argsLine] = argsText;
        else
            lines.splice(commandLine + 1, 0, argsText);
        changes.push({ where, name, before, after: { command: after.command, args: after.args ?? [] } });
    }
    return { toml: lines.join("\n"), changes };
}

// How each MCP host stores the JobJourney server entry, and how to point it at the native
// binary (or back at npx). Pure functions over file contents; install/index.ts does the IO.

export interface ServerEntry {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  [key: string]: unknown;
}

export const PACKAGE = "jobjourney-claude-plugin";
/** The npx launcher an entry goes back to on --revert. */
export const NPX_ENTRY = { command: "npx", args: ["-y", `${PACKAGE}@latest`] };

/** An entry that runs this plugin: through npx/node, or already the native binary. */
export function isJobJourneyEntry(name: string, entry: unknown): entry is ServerEntry {
  if (!entry || typeof entry !== "object") return false;
  const e = entry as ServerEntry;
  if (typeof e.command !== "string") return false;
  const words = [e.command, ...(Array.isArray(e.args) ? e.args : [])].join(" ");
  return (
    words.includes(PACKAGE) ||
    /jobjourney-mcp(\.exe)?(\s|$)/.test(words) ||
    (name === "jobjourney" && /dist[\\/]index\.js/.test(words))
  );
}

/**
 * A launcher in front of the server, `<wrapper> ... -- <server command>` (e.g.
 * `keymule exec jobjourney -- npx -y jobjourney-claude-plugin`, which injects the API key):
 * the part up to and including `--`, kept as it is. `null` when the entry runs the server directly.
 */
export function wrapperOf(entry: ServerEntry): { command: string; args: string[] } | null {
  const args = Array.isArray(entry.args) ? entry.args : [];
  const sep = args.indexOf("--");
  if (sep < 0) return null;
  const inner = args.slice(sep + 1).join(" ");
  const runsUs = inner.includes(PACKAGE) || /jobjourney-mcp(\.exe)?(\s|$)/.test(inner) || /dist[\\/]index\.js/.test(inner);
  return runsUs ? { command: entry.command, args: args.slice(0, sep + 1) } : null;
}

function withServer(entry: ServerEntry, server: string[]): Pick<ServerEntry, "command" | "args"> {
  const wrapper = wrapperOf(entry);
  if (wrapper) return { command: wrapper.command, args: [...wrapper.args, ...server] };
  return { command: server[0], args: server.slice(1) };
}

/** The entry rewritten to launch `binary` directly. Keeps env, a launcher like `keymule exec`,
 * and any host-specific fields. */
export function toNative(entry: ServerEntry, binary: string): ServerEntry {
  const { args: _args, command: _command, env, ...rest } = entry;
  const cleanEnv = { ...(env ?? {}) };
  delete cleanEnv.TRANSPORT; // stdio only; the binary ignores it
  return { ...rest, ...withServer(entry, [binary]), ...(Object.keys(cleanEnv).length ? { env: cleanEnv } : {}) };
}

export function toNpx(entry: ServerEntry): ServerEntry {
  const { args: _args, command: _command, ...rest } = entry;
  return { ...rest, ...withServer(entry, [NPX_ENTRY.command, ...NPX_ENTRY.args]) };
}

export interface Change {
  /** Where: a file and, for Claude Code, the scope. */
  where: string;
  name: string;
  before: ServerEntry;
  after: ServerEntry;
}

/** `{ mcpServers: { name: entry } }` (Claude Desktop, Cursor, project `.mcp.json`). */
export function rewriteMcpServers(
  servers: Record<string, unknown> | undefined,
  rewrite: (entry: ServerEntry) => ServerEntry,
  where: string,
): Change[] {
  const changes: Change[] = [];
  if (!servers || typeof servers !== "object") return changes;
  for (const [name, entry] of Object.entries(servers)) {
    if (!isJobJourneyEntry(name, entry)) continue;
    const after = rewrite(entry);
    if (JSON.stringify(after) === JSON.stringify(entry)) continue;
    servers[name] = after;
    changes.push({ where, name, before: entry, after });
  }
  return changes;
}

/** Claude Code's ~/.claude.json: user scope at the top, local scope per project. */
export function findClaudeCodeEntries(config: Record<string, unknown>): Array<{
  scope: "user" | "local";
  project?: string;
  name: string;
  entry: ServerEntry;
}> {
  const found: Array<{ scope: "user" | "local"; project?: string; name: string; entry: ServerEntry }> = [];
  const top = config.mcpServers as Record<string, unknown> | undefined;
  for (const [name, entry] of Object.entries(top ?? {})) {
    if (isJobJourneyEntry(name, entry)) found.push({ scope: "user", name, entry });
  }
  const projects = config.projects as Record<string, { mcpServers?: Record<string, unknown> }> | undefined;
  for (const [project, settings] of Object.entries(projects ?? {})) {
    for (const [name, entry] of Object.entries(settings?.mcpServers ?? {})) {
      if (isJobJourneyEntry(name, entry)) found.push({ scope: "local", project, name, entry });
    }
  }
  return found;
}

// ── Codex: ~/.codex/config.toml ─────────────────────────────────────────────

function tomlString(value: string): string {
  return JSON.stringify(value); // a TOML basic string is a JSON string for these characters
}

function tomlArray(values: string[]): string {
  return `[${values.map(tomlString).join(", ")}]`;
}

/**
 * Rewrites `command` and `args` of each `[mcp_servers.<name>]` table that runs this plugin.
 * Other lines (env tables, comments, other servers) are left as they are.
 */
export function rewriteCodexToml(
  toml: string,
  rewrite: (entry: ServerEntry) => ServerEntry,
  where: string,
): { toml: string; changes: Change[] } {
  const lines = toml.split("\n");
  const changes: Change[] = [];
  const header = /^\s*\[mcp_servers\.("?)([A-Za-z0-9_-]+)\1\]\s*$/;
  for (let i = 0; i < lines.length; i++) {
    const m = header.exec(lines[i]);
    if (!m) continue;
    const name = m[2];
    let end = i + 1;
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
    let commandLine = -1;
    let argsLine = -1;
    let command = "";
    let args: string[] = [];
    for (let j = i + 1; j < end; j++) {
      const c = /^\s*command\s*=\s*(".*")\s*$/.exec(lines[j]);
      if (c) {
        commandLine = j;
        command = JSON.parse(c[1]) as string;
      }
      const a = /^\s*args\s*=\s*(\[.*\])\s*$/.exec(lines[j]);
      if (a) {
        argsLine = j;
        try {
          args = JSON.parse(a[1]) as string[];
        } catch {
          args = [];
        }
      }
    }
    const before: ServerEntry = { command, args };
    if (commandLine < 0 || !isJobJourneyEntry(name, before)) continue;
    const after = rewrite(before);
    if (after.command === command && JSON.stringify(after.args ?? []) === JSON.stringify(args)) continue;
    lines[commandLine] = `command = ${tomlString(after.command)}`;
    const argsText = `args = ${tomlArray(after.args ?? [])}`;
    if (argsLine >= 0) lines[argsLine] = argsText;
    else lines.splice(commandLine + 1, 0, argsText);
    changes.push({ where, name, before, after: { command: after.command, args: after.args ?? [] } });
  }
  return { toml: lines.join("\n"), changes };
}

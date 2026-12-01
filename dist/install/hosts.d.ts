export interface ServerEntry {
    command: string;
    args?: string[];
    env?: Record<string, string>;
    [key: string]: unknown;
}
export declare const PACKAGE = "jobjourney-claude-plugin";
/** The npx launcher an entry goes back to on --revert. */
export declare const NPX_ENTRY: {
    command: string;
    args: string[];
};
/** An entry that runs this plugin: through npx/node, or already the native binary. */
export declare function isJobJourneyEntry(name: string, entry: unknown): entry is ServerEntry;
/**
 * A launcher in front of the server, `<wrapper> ... -- <server command>` (e.g.
 * `keymule exec jobjourney -- npx -y jobjourney-claude-plugin`, which injects the API key):
 * the part up to and including `--`, kept as it is. `null` when the entry runs the server directly.
 */
export declare function wrapperOf(entry: ServerEntry): {
    command: string;
    args: string[];
} | null;
/** The entry rewritten to launch `binary` directly. Keeps env, a launcher like `keymule exec`,
 * and any host-specific fields. */
export declare function toNative(entry: ServerEntry, binary: string): ServerEntry;
export declare function toNpx(entry: ServerEntry): ServerEntry;
export interface Change {
    /** Where: a file and, for Claude Code, the scope. */
    where: string;
    name: string;
    before: ServerEntry;
    after: ServerEntry;
}
/** `{ mcpServers: { name: entry } }` (Claude Desktop, Cursor, project `.mcp.json`). */
export declare function rewriteMcpServers(servers: Record<string, unknown> | undefined, rewrite: (entry: ServerEntry) => ServerEntry, where: string): Change[];
/** Claude Code's ~/.claude.json: user scope at the top, local scope per project. */
export declare function findClaudeCodeEntries(config: Record<string, unknown>): Array<{
    scope: "user" | "local";
    project?: string;
    name: string;
    entry: ServerEntry;
}>;
/**
 * Rewrites `command` and `args` of each `[mcp_servers.<name>]` table that runs this plugin.
 * Other lines (env tables, comments, other servers) are left as they are.
 */
export declare function rewriteCodexToml(toml: string, rewrite: (entry: ServerEntry) => ServerEntry, where: string): {
    toml: string;
    changes: Change[];
};

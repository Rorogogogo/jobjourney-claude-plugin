import { describe, expect, it } from "vitest";
import {
  findClaudeCodeEntries,
  isJobJourneyEntry,
  rewriteCodexToml,
  rewriteMcpServers,
  toNative,
  toNpx,
} from "../../src/install/hosts.js";

const BIN = "/Users/a/.jobjourney/bin/4.1.0/jobjourney-mcp";
const npxEntry = {
  command: "npx",
  args: ["-y", "jobjourney-claude-plugin@latest"],
  env: { JOBJOURNEY_API_URL: "https://server.jobjourney.me", JOBJOURNEY_API_KEY: "jj_x", TRANSPORT: "stdio" },
};

describe("isJobJourneyEntry", () => {
  it("recognises npx, node and native entries, not other servers", () => {
    expect(isJobJourneyEntry("jobjourney", npxEntry)).toBe(true);
    expect(isJobJourneyEntry("jj", { command: BIN, args: [] })).toBe(true);
    expect(isJobJourneyEntry("jobjourney", { command: "node", args: ["/plugin/dist/index.js"] })).toBe(true);
    expect(isJobJourneyEntry("github", { command: "npx", args: ["-y", "@github/mcp"] })).toBe(false);
    expect(isJobJourneyEntry("x", { url: "https://example.com/mcp" })).toBe(false);
  });
});

describe("toNative / toNpx", () => {
  it("launches the binary directly and keeps the env, minus TRANSPORT", () => {
    expect(toNative(npxEntry, BIN)).toEqual({
      command: BIN,
      args: [],
      env: { JOBJOURNEY_API_URL: "https://server.jobjourney.me", JOBJOURNEY_API_KEY: "jj_x" },
    });
  });

  it("keeps host-specific fields", () => {
    expect(toNative({ ...npxEntry, type: "stdio", disabled: false }, BIN)).toMatchObject({ type: "stdio", disabled: false });
  });

  it("reverts to npx", () => {
    expect(toNpx({ command: BIN, args: [], env: { A: "1" } })).toEqual({
      command: "npx",
      args: ["-y", "jobjourney-claude-plugin@latest"],
      env: { A: "1" },
    });
  });
});

describe("launchers in front of the server", () => {
  const wrapped = {
    command: "keymule",
    args: ["exec", "jobjourney", "--env", "JOBJOURNEY_API_KEY", "--", "npx", "-y", "jobjourney-claude-plugin"],
    env: { JOBJOURNEY_API_URL: "https://server.jobjourney.me" },
  };

  it("keeps keymule exec and swaps only the server command", () => {
    const native = toNative(wrapped, BIN);
    expect(native).toEqual({
      command: "keymule",
      args: ["exec", "jobjourney", "--env", "JOBJOURNEY_API_KEY", "--", BIN],
      env: { JOBJOURNEY_API_URL: "https://server.jobjourney.me" },
    });
    expect(isJobJourneyEntry("jobjourney", native)).toBe(true);
    expect(toNpx(native)).toEqual({ ...wrapped, args: [...wrapped.args.slice(0, 5), "npx", "-y", "jobjourney-claude-plugin@latest"] });
  });

  it("leaves a launcher for another server alone", () => {
    expect(isJobJourneyEntry("x", { command: "keymule", args: ["exec", "notion", "--", "npx", "notion-mcp"] })).toBe(false);
  });
});

describe("rewriteMcpServers", () => {
  it("rewrites only JobJourney entries and reports each change", () => {
    const servers: Record<string, unknown> = { jobjourney: { ...npxEntry }, other: { command: "uvx", args: ["x"] } };
    const changes = rewriteMcpServers(servers, (e) => toNative(e, BIN), "Cursor");
    expect(changes).toHaveLength(1);
    expect((servers.jobjourney as { command: string }).command).toBe(BIN);
    expect(servers.other).toEqual({ command: "uvx", args: ["x"] });
    expect(rewriteMcpServers(servers, (e) => toNative(e, BIN), "Cursor")).toHaveLength(0);
  });
});

describe("findClaudeCodeEntries", () => {
  it("finds user and per-project entries", () => {
    const found = findClaudeCodeEntries({
      mcpServers: { jobjourney: npxEntry },
      projects: { "/repo": { mcpServers: { jj: { command: "npx", args: ["jobjourney-claude-plugin"] }, x: { command: "y" } } } },
    });
    expect(found.map((f) => [f.scope, f.project ?? null, f.name])).toEqual([
      ["user", null, "jobjourney"],
      ["local", "/repo", "jj"],
    ]);
  });
});

describe("rewriteCodexToml", () => {
  const toml = [
    'model = "o4"',
    "",
    "[mcp_servers.jobjourney]",
    'command = "npx"',
    'args = ["-y", "jobjourney-claude-plugin@latest"]',
    "",
    "[mcp_servers.jobjourney.env]",
    'JOBJOURNEY_API_KEY = "jj_x"',
    "",
    "[mcp_servers.other]",
    'command = "uvx"',
    'args = ["other"]',
  ].join("\n");

  it("rewrites command and args of the JobJourney table only", () => {
    const { toml: out, changes } = rewriteCodexToml(toml, (e) => toNative(e, BIN), "Codex");
    expect(changes).toHaveLength(1);
    expect(out).toContain(`command = "${BIN}"`);
    expect(out).toContain("args = []");
    expect(out).toContain('JOBJOURNEY_API_KEY = "jj_x"');
    expect(out).toContain('command = "uvx"');
  });

  it("adds args when the table had none, and is idempotent", () => {
    const noArgs = '[mcp_servers.jj]\ncommand = "/x/jobjourney-claude-plugin/dist/index.js"\n';
    const once = rewriteCodexToml(noArgs, (e) => toNative(e, BIN), "Codex");
    expect(once.toml).toBe(`[mcp_servers.jj]\ncommand = "${BIN}"\nargs = []\n`);
    expect(rewriteCodexToml(once.toml, (e) => toNative(e, BIN), "Codex").changes).toHaveLength(0);
  });
});

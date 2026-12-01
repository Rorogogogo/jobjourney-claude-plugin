# The native MCP server

From 4.1 the package ships `jobjourney-mcp`, a native binary that MCP hosts launch directly,
next to the Node server it replaces. The Node server is still what `npx jobjourney-claude-plugin`
runs; `npx jobjourney-claude-plugin install` switches a machine to the binary.

## Why

Measured on macOS, idle, before this change (2026-11-29): every host session ran an `npm exec`
wrapper (40-74 MB) and a Node server (33-71 MB), and each server loaded Playwright and SQLite at
start-up. Three Claude Code sessions held 292 MB. The background agent idled at 111 MB.

| Process | Before | After |
|---|---|---|
| Per host session | ~100 MB (npm exec + Node) | ~10 MB (`jobjourney-mcp`) |
| Desktop service (the agent), idle | 111 MB | 51 MB |
| Desktop service after discovery or a login | 111 MB + Playwright | ~72 MB |
| Browser helper | inside each session | a child process that exits when done |

Measured with release builds on macOS arm64 (`rust/parity/desktop-e2e.mjs` prints them).

## How it fits together

```text
Claude Code / Codex / Claude Desktop / Cursor
  └─ stdio ─ jobjourney-mcp (one per session, Rust)
               ├─ HTTPS ─ JobJourney API             63 account tools, check_for_updates
               └─ loopback ─ desktop service (one per machine, Node)
                               ├─ schedules, SignalR, ~/.jobjourney/jobs.db
                               └─ helper process (Playwright) for discovery, logins, browser check
```

- **The binary** serves the same 74 tools as the Node server: the same names, descriptions and
  input schemas (`rust/tools.json`, captured from 4.0). The 10 discovery, schedule and login tools
  are forwarded to the desktop service.
- **The desktop service** is the old background agent. It holds `127.0.0.1:47615` (the port is
  the lock: a second service finds the first and exits) and writes `~/.jobjourney/desktop.json`
  with its port and a random token, readable by the user only. Requests need the token; requests
  with a browser `Origin` or a foreign `Host` are refused. The first session that needs it starts
  it; it stops an older agent so schedules never run twice. `JOBJOURNEY_DESKTOP_PORT` changes the
  port.
- **The helper** runs Playwright work in a child process, because Node cannot unload Playwright
  once loaded. It exits when the work is done; cancelling the tool call stops it and its browser.

## Install, upgrade, go back

```bash
npx -y jobjourney-claude-plugin@latest install            # or: install --dry-run
npx -y jobjourney-claude-plugin@latest install --revert   # back to npx
```

`install`:

1. copies the binary for this machine to `~/.jobjourney/bin/jobjourney-mcp` (one path for every
   version, so configs and launchers that approve a program by path keep working; the binary it
   replaces stays as `jobjourney-mcp.previous`);
2. copies the package and its dependencies to `~/.jobjourney/runtime/<version>/` for the desktop
   service (so clearing the npx cache does not break it), and records the Node that ran the
   installer in `~/.jobjourney/install.json`;
3. stops a desktop service of another version (the next session starts the new one);
4. points every existing JobJourney entry at the binary, keeping its environment (API URL and key)
   and any launcher in front of the server (`keymule exec jobjourney -- ...` stays, only the part
   after `--` changes):
   Claude Code (user and project scopes, through `claude mcp remove` + `claude mcp add-json`),
   Claude Desktop, Cursor (`~/.cursor/mcp.json`) and Codex (`~/.codex/config.toml`). Files are
   backed up as `*.jobjourney-backup`. On Windows the Claude Code commands are printed to run.

It keeps the previous binary and runtime for rollback. Run `install` again after
upgrading Node to a new major version (the desktop service's SQLite module is built for it).

Platforms: macOS arm64 and x64, Linux x64 and arm64 (static musl builds), Windows x64.

## Not covered yet

- **HTTP transport** (`TRANSPORT=httpStream`, OAuth): stays on the Node server.
- **The Claude Code plugin** (`.mcp.json` with `${PLUGIN_ROOT}`): still starts the Node server;
  the manifest cannot pick a binary per platform.
- **The desktop service in Rust**: it is one process per machine, so it matters less; the plan's
  30 MB idle target for it needs the Rust port (plan section 10.3, steps 6-9).

## Compatibility ledger

Every API tool was compared with the Node server: `rust/parity/run.mjs` calls all of them (80
cases, including error paths) on both servers against one mock API and compares the text returned
and the requests sent. The intentional differences:

| Change | Why |
|---|---|
| Dates print as `2026-11-29` and `2026-11-29 15:04` (local time) | Node printed the machine's locale format (`29/11/2026` or `11/29/2026`), which an agent cannot read reliably |
| `discover_jobs` no longer lists `career_discovery` as required | It has a default; zod's schema export marked it required |
| Progress for `discover_jobs` comes as `notifications/progress` | FastMCP's `streamContent` is not part of MCP; the non-standard `streamingHint` annotation is gone |
| Without `JOBJOURNEY_API_KEY`, account tools say the key is missing and how to create one | The Node server logged an authentication error to stderr, and its tools then failed with unrelated errors (`fetch failed`) |
| `check_for_updates` suggests `npx -y jobjourney-claude-plugin@latest install` | That is how the binary is upgraded |
| The `logging` capability is not advertised | Neither server sent log messages; MCP deprecates it |

# jobjourney-mcp

The [JobJourney](https://jobjourney.me) MCP server as a small native binary (about 10 MB of
memory per session). MCP hosts such as Claude Code, Codex, Claude Desktop and Cursor launch it
directly over stdio.

```sh
cargo install jobjourney-mcp
```

Most people don't need this crate: `npx jobjourney-claude-plugin install` downloads the same
binary for your platform and adds it to your MCP hosts.

## Configuration

| Variable | |
|---|---|
| `JOBJOURNEY_API_KEY` | your JobJourney API key (required for account tools) |
| `JOBJOURNEY_API_URL` | set to `https://server.jobjourney.me` (the default, `http://localhost:5015`, is for local development) |

Example for Claude Code:

```sh
claude mcp add jobjourney \
  -e JOBJOURNEY_API_URL=https://server.jobjourney.me \
  -e JOBJOURNEY_API_KEY=... \
  -- jobjourney-mcp
```

## Tools

The binary serves 74 tools. The 63 account tools (jobs, documents, profile, cover letters,
interviews, coffee chats and more) call the JobJourney API directly. Job discovery, schedules
and job-site logins run in the JobJourney desktop service, which needs Node and the npm package
`jobjourney-claude-plugin`. Without it, those tools tell you how to set it up.

Design notes: [docs/rust-mcp.md](https://github.com/Rorogogogo/jobjourney-claude-plugin/blob/master/docs/rust-mcp.md).

License: AGPL-3.0-only.

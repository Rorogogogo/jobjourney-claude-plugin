# 🚀 JobJourney Claude Plugin

> A production-ready MCP server for JobJourney with AI job-search tools, local job discovery, and scheduled scraping from Claude.

[![npm version](https://img.shields.io/npm/v/jobjourney-claude-plugin)](https://www.npmjs.com/package/jobjourney-claude-plugin)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE) [![Commercial License](https://img.shields.io/badge/license-Commercial-orange.svg)](COMMERCIAL.md)
![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)
![Protocol](https://img.shields.io/badge/protocol-MCP-7c3aed)
[![GitHub stars](https://img.shields.io/github/stars/Rorogogogo/jobjourney-claude-plugin?style=social)](https://github.com/Rorogogogo/jobjourney-claude-plugin)

---

## ✨ What It Does

- 🤖 **AI job-search workflows** for resume fit scoring, cover letters, and CV generation
- 🗂️ **Application tracking** with saved jobs, notes, status changes, starring, search, and dashboard analytics
- 🔍 **Local job discovery** with a canonical discovery engine that stores results in local SQLite
- 🌐 **Mixed scraping strategy**: LinkedIn uses direct HTTP guest scraping, while blocked sites like SEEK use Playwright
- 🏢 **ATS expansion** for supported providers like Greenhouse and Lever after discovery
- ⏰ **Scheduled discovery** through the background agent and MCP tools
- 💾 **Local storage** for jobs, runs, schedules, and discovery reports in `~/.jobjourney/jobs.db`

---

## 📸 Demo

Use it naturally from Claude:

> "Use `discover_jobs` with keyword `full stack`, location `Sydney`, sources `linkedin` and `seek`, pages `1`."

> "Use `search_jobs` and show me the latest LinkedIn roles in Sydney."

> "Use `schedule_discovery` to run every day at 9am for backend jobs in Melbourne."

> "Evaluate how well my resume matches this job and draft a cover letter."

If you want product screenshots or GIFs later, this is the right place to add them.

---

## 📦 Installation

### Recommended: the native server (less memory)

Add JobJourney to your host as below (Option A or B), then switch it to the native binary:

```bash
npx -y jobjourney-claude-plugin@latest install
```

Each session then runs one small native process (about 10 MB) instead of npx plus Node (about
100 MB), and one shared background service handles discovery, schedules and logins. `install`
updates the JobJourney entries it finds in Claude Code, Claude Desktop, Cursor and Codex and keeps
your API key. `install --dry-run` shows the changes; `install --revert` goes back to npx. Details:
[docs/rust-mcp.md](docs/rust-mcp.md).

### Option A: Claude Code

```bash
claude mcp add jobjourney \
  -e JOBJOURNEY_API_URL=https://server.jobjourney.me \
  -e JOBJOURNEY_API_KEY=jj_your_api_key_here \
  -e TRANSPORT=stdio \
  -- npx -y jobjourney-claude-plugin@latest
```

### Option B: Claude Desktop

Add this to your Claude Desktop config file (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "jobjourney": {
      "command": "npx",
      "args": ["-y", "jobjourney-claude-plugin@latest"],
      "env": {
        "JOBJOURNEY_API_URL": "https://server.jobjourney.me",
        "JOBJOURNEY_API_KEY": "jj_your_api_key_here",
        "TRANSPORT": "stdio"
      }
    }
  }
}
```

### Playwright prerequisite

For local browser-backed sources like SEEK, install a browser once:

```bash
npx playwright install chromium
```

---

## 🚀 Quick Start

### 1. Connect the plugin

```bash
claude mcp add jobjourney \
  -e JOBJOURNEY_API_URL=https://server.jobjourney.me \
  -e JOBJOURNEY_API_KEY=jj_your_api_key_here \
  -e TRANSPORT=stdio \
  -- npx -y jobjourney-claude-plugin@latest
```

### 2. Log in to browser-backed sites when needed

From Claude:

```text
Use login_jobsite with site "seek"
```

### 3. Run discovery

From Claude:

```text
Use discover_jobs with keyword "full stack", location "Sydney", sources ["linkedin", "seek"], pages 1
```

### 4. Query the stored results

```text
Use search_jobs with source "linkedin" and limit 5
```

### 5. Schedule it

```text
Use schedule_discovery with keyword "full stack", location "Sydney", time "09:00", sources ["linkedin", "seek"]
```

---

## 🔍 Source Support

| Source | Status | Transport | Notes |
|---|---|---|---|
| `linkedin` | Active | HTTP guest scraping | Primary supported LinkedIn path |
| `seek` | Active | Playwright | Local browser session support |
| `indeed` | Planned | Playwright | Not implemented yet |
| `jora` | Planned | Playwright | Not implemented yet |

| ATS | Support |
|---|---|
| `greenhouse` | Detect + expand |
| `lever` | Detect + expand |
| `workday` | Detect only |
| `smartrecruiters` | Detect only |
| `ashby` | Detect only |

---

## 🧠 How Local Discovery Works

The local discovery engine lives under `src/discovery` and uses one canonical job model across all sources.

### LinkedIn

1. Fetch guest search results
2. Fetch guest job detail HTML for each posting
3. Extract description, metadata, and external apply URL
4. Detect ATS from the external URL
5. Expand supported ATS companies

### SEEK

1. Launch Playwright
2. Use the browser-backed source flow
3. Normalize results into the same canonical job schema

### Storage

Local runs are stored in:

- jobs DB: `~/.jobjourney/jobs.db`
- agent heartbeat: `~/.jobjourney/agent-heartbeat.json`

The database stores:

- discovered jobs
- scrape/discovery runs
- schedules

---

## 🛠 Key Tools

This MCP exposes a broad JobJourney toolset. For local discovery, these are the most important ones:

| Tool | What it does |
|---|---|
| `discover_jobs` | Run the canonical multi-source discovery engine and store results locally |
| `search_jobs` | Query jobs already stored in local SQLite |
| `schedule_discovery` | Schedule recurring local discovery runs |
| `get_latest_discovery_report` | Show the latest discovery batch summary |
| `scrape_jobs` | Legacy one-off local scrape path |
| `login_jobsite` | Save browser login state for supported sites |
| `check_login_status` | Confirm browser login state |

For applying to jobs (see [Applying to jobs](#-applying-to-jobs)):

| Tool | What it does |
|---|---|
| `list_application_candidates` | Saved jobs to apply to, with fit score, apply URL, already-applied state and what is missing |
| `get_application_context` | The job, profile facts, unknown facts, the CV to upload and the cover letter for one job |
| `record_application_outcome` | Record a prepared, submitted, failed, blocked or uncertain attempt; a confirmed submission marks the job Applied |

And the broader platform also includes:

- job tracking
- AI fit evaluation
- cover letter and CV generation
- dashboard analytics
- coffee chat networking
- profile and document management

---

## 📝 Applying to jobs

The plugin doesn't drive application forms. Your agent (Claude Code with Chrome, Codex with computer use, or any host with browser tools) opens the form with its own tools and your permission. JobJourney supplies the context and records the result:

1. `list_application_candidates` to pick jobs, or `save_job` for a new listing.
2. `get_application_context` for the job: apply URL, profile facts, the CV download URL and the cover letter. Facts the profile doesn't have are listed as unknown, so the agent asks you instead of guessing.
3. The agent fills in the form and asks you before the final submit.
4. `record_application_outcome` with what happened. Only a submission the agent saw confirmed, or that you confirm, marks the job Applied. Other outcomes add a note and keep the status.

Without browser tools, the agent can still prepare everything and record the outcome after you apply yourself.

### Upgrading from 3.x

4.0 removes the plugin's own form-filling browser tools: `open_application_page`, `extract_form_fields`, `fill_form_field`, `select_form_option`, `upload_resume`, `click_element`, `take_page_screenshot` and `close_browser`. Use the workflow above instead. `set_default_cv` and the browser-based discovery and login tools stay. To keep the old tools, pin 3.x: `npx -y jobjourney-claude-plugin@3`.

---

## 🏗 Architecture

```text
src/
  index.ts                # FastMCP server entrypoint
  tools/                  # MCP tool registration
  discovery/              # Canonical local discovery engine
    core/                 # orchestration and job types
    sources/              # linkedin guest, seek browser, planned sources
    ats/                  # ATS detection and supported crawlers
    analysis/             # salary, tech stack, PR, experience enrichment
    fallback/             # optional company career-page probing
    storage/              # discovery persistence adapters
    parity/               # TS vs Python parity harness
  scraper/                # legacy browser scraper layer, being phased down
  storage/sqlite/         # SQLite repos and migrations
  agent/                  # background scheduling agent
  config/                 # path and runtime config
```

Built with FastMCP, TypeScript, Zod, Playwright, and SQLite.

---

## ⚙️ Environment Variables

| Variable | Description | Default |
|---|---|---|
| `JOBJOURNEY_API_URL` | JobJourney backend base URL | `https://server.jobjourney.me` |
| `JOBJOURNEY_API_KEY` | API key for backend-authenticated features | - |
| `TRANSPORT` | MCP transport: `stdio` or `httpStream` | `stdio` |
| `PORT` | HTTP port when `TRANSPORT=httpStream` | `8080` |

---

## 🧪 Development

```bash
git clone https://github.com/Rorogogogo/jobjourney-claude-plugin.git
cd jobjourney-claude-plugin
npm install
npx playwright install chromium
npm run build
npm test
npm run typecheck
```

Useful local commands:

```bash
npm run start
npm run agent
npm run parity:discovery
npm run parity:live-smoke
```

---

## 🤝 Contributing

Contributions are welcome. Useful contribution areas right now:

- tightening the canonical `src/discovery` architecture
- implementing `indeed` and `jora`
- improving live parity coverage
- reducing remaining legacy surface in `src/scraper`

Standard flow:

```bash
git checkout -b feature/my-change
npm test
npm run typecheck
git commit -m "feat: my change"
```

---

## 🔗 Links

- [Website](https://jobjourney.me)
- [npm package](https://www.npmjs.com/package/jobjourney-claude-plugin)
- [GitHub repository](https://github.com/Rorogogogo/jobjourney-claude-plugin)
- [Issues](https://github.com/Rorogogogo/jobjourney-claude-plugin/issues)

---

## 📄 License

[AGPL-3.0](LICENSE) + [Commercial](COMMERCIAL.md) © JobJourney

## License

This project is **dual-licensed**:

- 🆓 **AGPL-3.0** — free for personal use, open-source forks, and projects themselves open-sourced under a compatible license. See [LICENSE](LICENSE).
- 💼 **Commercial license** — required for closed-source products, proprietary internal tools, or paid / hosted services where AGPL-3.0's copyleft and network-use obligations don't fit. See [COMMERCIAL.md](COMMERCIAL.md).

### Do I need a commercial license?

| Use case | License |
|---|---|
| Personal use / running locally | AGPL-3.0 (free) |
| Forking and publishing under AGPL-3.0 | AGPL-3.0 (free) |
| Bundling into a closed-source product | **Commercial** |
| Hosting a modified version as a SaaS without publishing source | **Commercial** |
| Internal company tool not open-sourced | **Commercial** |

For a commercial license, contact **Robert Wang** at **xwang.robert@gmail.com** — see [COMMERCIAL.md](COMMERCIAL.md) for what to include in your request.

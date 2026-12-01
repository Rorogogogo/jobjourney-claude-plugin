import { z } from "zod";
import { openDatabase } from "../storage/sqlite/db.js";
import { SchedulesRepo } from "../storage/sqlite/schedules-repo.js";
import { ScrapeRunsRepo } from "../storage/sqlite/scrape-runs-repo.js";
import { ensureAgentRunning } from "../agent/process.js";
import { hasCookies } from "../scraper/core/cookies.js";
import { getActiveDiscoverySourceNames } from "../discovery/sources/registry.js";
import { DiscoveryJobsRepo } from "../discovery/storage/discovery-jobs-repo.js";
import { PLUGIN_NAME, PLUGIN_VERSION } from "../version.js";
import { onScrapeComplete } from "./post-scrape.js";
// Playwright, the browser helpers and the discovery engine load on first use: the desktop
// service registers these tools at start-up and would otherwise hold them in memory while idle.
const runDiscovery = async (...args) => (await import("../discovery/core/run-discovery.js")).runDiscovery(...args);
async function loginToSite(site) {
    return (await import("../scraper/core/browser.js")).loginToSite(site);
}
export function registerLocalScrapingTools(server, deps = {}) {
    const runDiscoveryImpl = deps.runDiscovery ?? runDiscovery;
    const getActiveDiscoverySourceNamesImpl = deps.getActiveDiscoverySourceNames ?? getActiveDiscoverySourceNames;
    const openDatabaseImpl = deps.openDatabase ?? openDatabase;
    const ensureAgentRunningImpl = deps.ensureAgentRunning ?? ensureAgentRunning;
    const loginToSiteImpl = deps.loginToSite ?? loginToSite;
    const hasCookiesImpl = deps.hasCookies ?? hasCookies;
    const checkPlaywrightReadyImpl = deps.checkPlaywrightReady ?? checkPlaywrightReady;
    const checkForUpdatesImpl = deps.checkForUpdates ?? checkForUpdates;
    const discoveryLogger = (_payload) => {
        // intentionally silent — console.error corrupts stdio MCP transport
    };
    server.addTool({
        name: "check_for_updates",
        description: "Check whether a newer published version of the local JobJourney plugin is available and show the update command.",
        parameters: z.object({}),
        execute: async () => {
            const result = await checkForUpdatesImpl();
            const latestVersion = result.latestVersion || "unavailable";
            const updateAvailable = result.error
                ? "unknown"
                : result.updateAvailable
                    ? "yes"
                    : "no";
            return [
                "# Plugin Update Status",
                `- Current version: ${result.currentVersion}`,
                `- Latest version: ${latestVersion}`,
                `- Update available: ${updateAvailable}`,
                result.error ? `- Check status: ${result.error}` : "",
                result.updateAvailable
                    ? "- Update command: claude mcp remove jobjourney && claude mcp add jobjourney -e JOBJOURNEY_API_URL=https://server.jobjourney.me -e JOBJOURNEY_API_KEY=jj_your_api_key_here -e TRANSPORT=stdio -- npx -y jobjourney-claude-plugin"
                    : "",
            ]
                .filter(Boolean)
                .join("\n");
        },
    });
    server.addTool({
        name: "setup_local_scraping",
        description: "Prepare the local scraping environment. Initializes local SQLite, checks Playwright/browser readiness, starts the background agent if needed, reports login status for supported sites, and returns the next recommended commands.",
        parameters: z.object({}),
        execute: async () => {
            const db = openDatabaseImpl();
            try {
                const dbPath = getDatabasePath(db);
                const agentStarted = ensureAgentRunningImpl();
                const playwright = await checkPlaywrightReadyImpl();
                const seekLoggedIn = hasCookiesImpl("seek");
                const linkedinLoggedIn = hasCookiesImpl("linkedin");
                const missingSteps = [
                    ...(playwright.ready ? [] : ["Run: npx playwright install chromium"]),
                    ...(seekLoggedIn ? [] : ['Use login_jobsite with site "seek"']),
                ];
                return [
                    "# Local Scraping Setup",
                    "",
                    `- Database: ready (${dbPath})`,
                    `- Agent: ${agentStarted ? "started" : "already running"}`,
                    `- Playwright: ${playwright.ready ? "ready" : "not ready"}`,
                    playwright.details ? `- Playwright details: ${playwright.details}` : "",
                    "",
                    "## Login Status",
                    `- seek: ${seekLoggedIn ? "login saved" : "login required"}`,
                    `- linkedin: ${linkedinLoggedIn ? "login saved (optional for guest discovery)" : "not logged in (optional for guest discovery)"}`,
                    "",
                    "## Next Steps",
                    ...(missingSteps.length ? missingSteps.map((step) => `- ${step}`) : ["- Local scraping is ready."]),
                    '- Use discover_jobs with keyword "full stack", location "Sydney", sources ["linkedin", "seek"], pages 1',
                ]
                    .filter(Boolean)
                    .join("\n");
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "discover_jobs",
        description: "Find jobs for the user by scraping live listings from job sites (LinkedIn, SEEK, Jora, etc.). This is the primary tool for job searching — always use this when the user wants to find, search, or look for jobs. Enriches results with ATS detection, expands career pages, stores results locally, then opens the web app for visualization.",
        annotations: { streamingHint: true },
        parameters: z.object({
            keyword: z.string().describe("Job search keyword, e.g. 'full stack'"),
            location: z.string().describe("Job location, e.g. 'Sydney'"),
            sources: z
                .array(z.string())
                .optional()
                .describe(`Discovery sources to run. Defaults to active sources: ${getActiveDiscoverySourceNamesImpl().join(", ")}`),
            pages: z
                .number()
                .describe("Number of pages to fetch per source (max 30). IMPORTANT: Always ask the user how many pages they want to scrape before calling this tool."),
            career_discovery: z
                .boolean()
                .optional()
                .default(false)
                .describe("When LinkedIn hides external apply URLs, probe company career pages to find ATS links (Greenhouse, Lever, etc.). Disabled by default because it probes many URLs and can cause timeouts in MCP clients."),
        }),
        execute: async (args, context) => {
            const db = openDatabaseImpl();
            try {
                ensureAgentRunningImpl();
                const selectedSources = args.sources?.length
                    ? args.sources
                    : getActiveDiscoverySourceNamesImpl();
                const runsRepo = new ScrapeRunsRepo(db);
                const run = runsRepo.createRun({
                    keyword: args.keyword,
                    location: args.location,
                    source: "discover",
                    runMode: "discover",
                    sources: selectedSources.join(","),
                });
                let jobsSoFar = 0;
                const totalPages = Math.min(args.pages ?? 30, 30);
                const stream = context?.streamContent?.bind(context);
                const report = context?.reportProgress?.bind(context);
                const sendProgress = (message) => {
                    if (stream) {
                        void stream({ type: "text", text: message + "\n" });
                    }
                    context?.log?.info?.(message);
                };
                const progressLogger = (payload) => {
                    discoveryLogger(payload);
                    const event = payload.event;
                    switch (event) {
                        case "discovery_source_start":
                            sendProgress(`🔍 Starting ${payload.source} discovery: "${payload.keyword}" in ${payload.location} (${payload.pages} pages)`);
                            void report?.({ progress: 0, total: totalPages });
                            break;
                        case "discovery_source_page":
                            sendProgress(`📄 ${payload.source}: page ${payload.page}/${payload.totalPages} — ${payload.jobsFound} jobs found so far`);
                            void report?.({ progress: payload.page, total: totalPages });
                            break;
                        case "discovery_source_success":
                            jobsSoFar += payload.discoveredJobs || 0;
                            sendProgress(`✅ ${payload.source}: found ${payload.discoveredJobs} jobs from search pages`);
                            void report?.({ progress: totalPages, total: totalPages });
                            break;
                        case "discovery_ats_expand_start":
                            sendProgress(`🏢 Expanding ${payload.atsType} jobs for ${payload.companyIdentifier}...`);
                            break;
                        case "discovery_ats_expand_success":
                            jobsSoFar += payload.discoveredJobs || 0;
                            sendProgress(`✅ ${payload.atsType}/${payload.companyIdentifier}: added ${payload.discoveredJobs} jobs (total so far: ${jobsSoFar})`);
                            break;
                        case "career_discovery_probe":
                            sendProgress(`🌐 Probing career page: ${payload.probeUrl}`);
                            break;
                        case "career_discovery_result":
                            if (payload.outcome === "ats_detected") {
                                sendProgress(`🎯 Found ${payload.atsType} ATS for ${payload.company} via career page`);
                            }
                            break;
                        case "discovery_source_error":
                            sendProgress(`❌ ${payload.source} failed: ${payload.error}`);
                            break;
                        case "discovery_run_complete":
                            if (payload.crossPlatformDuplicatesRemoved > 0) {
                                sendProgress(`🔄 Removed ${payload.crossPlatformDuplicatesRemoved} cross-platform duplicates`);
                            }
                            break;
                    }
                };
                try {
                    const repo = new DiscoveryJobsRepo(db);
                    let persistedCount = 0;
                    const result = await runDiscoveryImpl({
                        keyword: args.keyword,
                        location: args.location,
                        sources: selectedSources,
                        pages: totalPages,
                        careerDiscovery: args.career_discovery ?? false,
                    }, {
                        logger: progressLogger,
                        onJobsBatch: (batchJobs) => {
                            repo.upsertJobs(batchJobs, {
                                keyword: args.keyword,
                                location: args.location,
                                runId: run.id,
                            });
                            persistedCount += batchJobs.length;
                            sendProgress(`💾 Saved ${persistedCount} jobs to database so far`);
                        },
                    });
                    // Persist any jobs not already saved by onJobsBatch (e.g. if caller
                    // doesn't support the callback, or deduplication left stragglers).
                    if (result.jobs.length > persistedCount) {
                        repo.upsertJobs(result.jobs, {
                            keyword: args.keyword,
                            location: args.location,
                            runId: run.id,
                        });
                    }
                    runsRepo.finishRun(run.id, {
                        status: "success",
                        jobCount: result.jobs.length,
                    });
                    // Post-scrape: notify backend + open browser
                    void onScrapeComplete({
                        runId: run.id,
                        keyword: args.keyword,
                        location: args.location,
                        sources: selectedSources,
                        totalJobs: result.jobs.length,
                        jobs: result.jobs.map((j) => ({
                            title: j.title,
                            company: j.company,
                            location: j.location,
                        })),
                    });
                    return JSON.stringify({
                        runId: run.id,
                        keyword: args.keyword,
                        location: args.location,
                        totalJobs: result.jobs.length,
                        successfulSources: result.sources,
                        failedSources: result.failedSources,
                        expandedCompanies: result.expandedCompanies,
                        jobs: result.jobs.map((job) => ({
                            id: job.id,
                            title: job.title,
                            company: job.company,
                            location: job.location,
                            source: job.source,
                            jobUrl: job.jobUrl,
                            externalUrl: job.externalUrl,
                            atsType: job.atsType,
                            postedAt: job.postedAt,
                        })),
                    }, null, 2);
                }
                catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    runsRepo.finishRun(run.id, {
                        status: "error",
                        error: message,
                    });
                    throw error;
                }
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "schedule_jobs",
        description: "Schedule recurring job discovery. The jobjourney-agent will run the discovery engine daily at the requested time across all specified sources and store results locally.",
        parameters: z.object({
            keyword: z.string().describe("Job search keyword, e.g. 'full stack'"),
            location: z.string().describe("Job location, e.g. 'Sydney'"),
            time: z.string().describe("Daily time to run in HH:mm format, e.g. '09:00'"),
            pages: z
                .number()
                .optional()
                .describe("Number of pages to fetch per source (max 30, default 30). IMPORTANT: Always ask the user how many pages they want to scrape before calling this tool."),
            sources: z
                .array(z.string())
                .optional()
                .describe(`Sources to discover from. Defaults to active sources: ${getActiveDiscoverySourceNamesImpl().join(", ")}`),
        }),
        execute: async (args) => {
            const [hourStr, minuteStr] = args.time.split(":");
            const hour = parseInt(hourStr, 10);
            const minute = parseInt(minuteStr, 10);
            if (isNaN(hour) || isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
                return `Invalid time format: ${args.time}. Use HH:mm (e.g. '09:00').`;
            }
            const cronExpr = `${minute} ${hour} * * *`;
            const selectedSources = args.sources?.length
                ? args.sources
                : getActiveDiscoverySourceNamesImpl();
            const sourceList = selectedSources.join(",");
            const db = openDatabaseImpl();
            try {
                const repo = new SchedulesRepo(db);
                const pages = Math.min(args.pages ?? 30, 30);
                const schedule = repo.create({
                    keyword: args.keyword,
                    location: args.location,
                    source: "discover",
                    sources: sourceList,
                    pages,
                    runMode: "discover",
                    cron: cronExpr,
                });
                ensureAgentRunningImpl();
                return [
                    `Scheduled "${args.keyword}" in ${args.location} every day at ${args.time}.`,
                    `Sources: ${selectedSources.join(", ")}`,
                    `Pages: ${pages}`,
                    `Schedule ID: ${schedule.id}`,
                    `Cron: ${cronExpr}`,
                    `The jobjourney-agent background process will execute this automatically.`,
                ].join("\n");
            }
            finally {
                db.close();
            }
        },
    });
    // ── Schedule management tools ───────────────────────────────────────
    server.addTool({
        name: "list_schedules",
        description: "List all scheduled job discovery cron jobs, including disabled ones. Shows schedule ID, keyword, location, sources, cron expression, enabled status, and last run time.",
        parameters: z.object({}),
        execute: async () => {
            const db = openDatabaseImpl();
            try {
                const repo = new SchedulesRepo(db);
                const schedules = repo.list(false);
                if (schedules.length === 0) {
                    return "No schedules found. Use schedule_jobs to create one.";
                }
                return schedules
                    .map((s) => {
                    const status = s.enabled ? "✅ enabled" : "❌ disabled";
                    const lastRun = s.last_run_at ?? "never";
                    return [
                        `ID: ${s.id} [${status}]`,
                        `  Keyword: ${s.keyword}`,
                        `  Location: ${s.location}`,
                        `  Sources: ${s.sources ?? s.source}`,
                        `  Pages: ${s.pages ?? 30}`,
                        `  Cron: ${s.cron}`,
                        `  Last run: ${lastRun}`,
                        `  Created: ${s.created_at}`,
                    ].join("\n");
                })
                    .join("\n\n");
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "toggle_schedule",
        description: "Enable or disable a scheduled job discovery cron job by its ID. The agent will pick up changes on its next reconcile cycle (within 60 seconds).",
        parameters: z.object({
            id: z.number().describe("Schedule ID to toggle"),
            enabled: z.boolean().describe("true to enable, false to disable"),
        }),
        execute: async (args) => {
            const db = openDatabaseImpl();
            try {
                const repo = new SchedulesRepo(db);
                const changed = repo.toggle(args.id, args.enabled);
                if (!changed) {
                    return `Schedule ID ${args.id} not found.`;
                }
                return `Schedule ${args.id} ${args.enabled ? "enabled" : "disabled"}. The agent will update within 60 seconds.`;
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "delete_schedule",
        description: "Permanently delete a scheduled job discovery cron job by its ID. Use list_schedules to see available IDs.",
        parameters: z.object({
            id: z.number().describe("Schedule ID to delete"),
        }),
        execute: async (args) => {
            const db = openDatabaseImpl();
            try {
                const repo = new SchedulesRepo(db);
                const deleted = repo.delete(args.id);
                if (!deleted) {
                    return `Schedule ID ${args.id} not found.`;
                }
                return `Schedule ${args.id} deleted. The agent will stop the cron task within 60 seconds.`;
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "delete_all_schedules",
        description: "Permanently delete ALL scheduled job discovery cron jobs. Use with caution.",
        parameters: z.object({}),
        execute: async () => {
            const db = openDatabaseImpl();
            try {
                const repo = new SchedulesRepo(db);
                const count = repo.deleteAll();
                return count > 0
                    ? `Deleted ${count} schedule(s). The agent will stop all cron tasks within 60 seconds.`
                    : "No schedules to delete.";
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "get_latest_discovery_report",
        description: "Show a summary of the most recent discovery run, including sources, job count, and the top stored jobs for that run.",
        parameters: z.object({}),
        execute: async () => {
            const db = openDatabaseImpl();
            try {
                const runsRepo = new ScrapeRunsRepo(db);
                const latestRun = runsRepo.getLatestDiscoveryRun();
                if (!latestRun) {
                    return "No discovery runs found. Run discover_jobs or schedule_jobs first.";
                }
                const jobs = db
                    .prepare(`SELECT title, company, location, source, COALESCE(job_url, url) AS job_url, external_url, ats_type
             FROM jobs
             WHERE run_id = ?
             ORDER BY rowid ASC
             LIMIT 10`)
                    .all(latestRun.id);
                const lines = jobs.map((job) => [
                    `## ${job.title}`,
                    `- Company: ${job.company}`,
                    `- Location: ${job.location}`,
                    `- Source: ${job.source}`,
                    `- ATS: ${job.ats_type ?? "unknown"}`,
                    `- Job URL: ${job.job_url}`,
                    `- External URL: ${job.external_url ?? ""}`,
                ].join("\n"));
                return [
                    "# Latest Discovery Run",
                    `- Keyword: ${latestRun.keyword}`,
                    `- Location: ${latestRun.location}`,
                    `- Sources: ${(latestRun.sources ?? latestRun.source).split(",").join(", ")}`,
                    `- Status: ${latestRun.status}`,
                    `- Job count: ${latestRun.job_count ?? 0}`,
                    `- Started: ${latestRun.started_at}`,
                    latestRun.finished_at ? `- Finished: ${latestRun.finished_at}` : "",
                    "",
                    ...lines,
                ]
                    .filter(Boolean)
                    .join("\n\n");
            }
            finally {
                db.close();
            }
        },
    });
    server.addTool({
        name: "login_jobsite",
        description: "Open a browser window for the user to log in to a job site (SEEK or LinkedIn). Saves cookies so future scrapes can access full job details including descriptions, salary, and applied status. Run this once per site before scraping.",
        parameters: z.object({
            site: z
                .string()
                .describe("Job site to log in to: 'seek' or 'linkedin'"),
        }),
        execute: async (args) => {
            return await loginToSiteImpl(args.site);
        },
    });
    server.addTool({
        name: "check_login_status",
        description: "Check if cookies exist for job sites. Shows which sites have saved login sessions.",
        parameters: z.object({}),
        execute: async () => {
            const sites = ["seek", "linkedin"];
            const status = sites.map((s) => `- ${s}: ${hasCookiesImpl(s) ? "logged in (cookies saved)" : "not logged in"}`);
            return ["# Login Status", "", ...status].join("\n");
        },
    });
}
async function checkPlaywrightReady() {
    let browser;
    try {
        const { chromium } = await import("playwright");
        browser = await chromium.launch({ headless: true });
        return {
            ready: true,
            details: "Chromium launch check succeeded.",
        };
    }
    catch (error) {
        return {
            ready: false,
            details: error instanceof Error ? error.message : String(error),
        };
    }
    finally {
        await browser?.close();
    }
}
function getDatabasePath(db) {
    const databases = db.prepare("PRAGMA database_list").all();
    return databases.find((entry) => entry.name === "main")?.file || "unknown";
}
async function checkForUpdates() {
    try {
        const response = await fetch(`https://registry.npmjs.org/${PLUGIN_NAME}/latest`);
        if (!response.ok) {
            throw new Error(`Registry responded with ${response.status}`);
        }
        const data = (await response.json());
        const latestVersion = data.version ?? "";
        return {
            currentVersion: PLUGIN_VERSION,
            latestVersion,
            updateAvailable: Boolean(latestVersion && latestVersion !== PLUGIN_VERSION),
            error: "",
        };
    }
    catch (error) {
        return {
            currentVersion: PLUGIN_VERSION,
            latestVersion: "",
            updateAvailable: false,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

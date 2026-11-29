import { spawn } from "node:child_process";
import { apiCall } from "../api.js";

export interface ScrapeResult {
  runId: number;
  keyword: string;
  location: string;
  sources: string[];
  totalJobs: number;
  jobs: Array<{ title: string; company: string; location: string }>;
}

interface BrowserCodeResponse {
  data?: { code?: string; expiresAt?: string } | null;
}

export async function onScrapeComplete(result: ScrapeResult): Promise<void> {
  try {
    const apiKey = process.env.JOBJOURNEY_API_KEY;

    // 1. Notify backend
    if (apiKey) {
      try {
        await apiCall(
          "/api/v2/scrape-runs/complete",
          {
            method: "POST",
            body: JSON.stringify({
              runId: String(result.runId),
              keyword: result.keyword,
              location: result.location,
              sources: result.sources,
              totalJobs: result.totalJobs,
              topJobs: result.jobs.slice(0, 5).map((j) => ({
                title: j.title,
                company: j.company,
                location: j.location,
              })),
            }),
          },
          apiKey,
        );
      } catch {
        // silently ignore — console.error corrupts stdio MCP transport
      }
    }

    // 2. A one-time code that signs the browser in. Never a session token: a URL lands in
    //    browser history and logs. Without a code the page opens and asks the user to sign in.
    let signInCode: string | null = null;
    if (apiKey) {
      try {
        const data = (await apiCall(
          "/api/v2/auth/browser-codes",
          { method: "POST" },
          apiKey,
        )) as BrowserCodeResponse;
        signInCode = data.data?.code ?? null;
      } catch {
        // graceful fallback — open browser without auto-login
      }
    }

    // 3. Open browser (detached so it survives regardless of parent state)
    const clientUrl = "https://www.jobjourney.me";
    const params = new URLSearchParams({
      runId: String(result.runId),
      source: "local",
    });
    if (signInCode) {
      params.set("signInCode", signInCode);
    }
    const url = `${clientUrl}/job-market?${params.toString()}`;

    const cmd =
      process.platform === "darwin"
        ? "open"
        : process.platform === "win32"
          ? "cmd"
          : "xdg-open";
    const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];

    const child = spawn(cmd, args, {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  } catch {
    // never let post-scrape errors propagate — they would become unhandled rejections
  }
}

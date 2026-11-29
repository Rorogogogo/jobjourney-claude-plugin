import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spawn = vi.fn(() => ({ unref: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));

const { onScrapeComplete } = await import("../../src/tools/post-scrape.js");

const result = {
  runId: 7,
  keyword: "rust",
  location: "Sydney",
  sources: ["linkedin"],
  totalJobs: 1,
  jobs: [{ title: "Engineer", company: "Acme", location: "Sydney" }],
};

function openedUrl(): URL {
  const args = spawn.mock.calls[0][1] as string[];
  return new URL(args[args.length - 1]);
}

function mockApi(browserCode: Response) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path === "/api/v2/auth/browser-codes") return browserCode;
      return new Response(JSON.stringify({ errorCode: null }), { status: 200 });
    })
  );
  return calls;
}

beforeEach(() => {
  spawn.mockClear();
  vi.stubEnv("JOBJOURNEY_API_KEY", "jj_test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("onScrapeComplete", () => {
  it("opens the web app with a one-time sign-in code, never a session token", async () => {
    const calls = mockApi(new Response(JSON.stringify({ data: { code: "one-time", expiresAt: "x" } }), { status: 200 }));

    await onScrapeComplete(result);

    expect(calls).toContain("/api/v2/auth/browser-codes");
    expect(calls).not.toContain("/api/v2/auth/exchange-api-key");
    const url = openedUrl();
    expect(url.pathname).toBe("/job-market");
    expect(url.searchParams.get("signInCode")).toBe("one-time");
    expect(url.searchParams.get("runId")).toBe("7");
    expect(url.searchParams.has("token")).toBe(false);
  });

  it("opens the page without signing in when the API has no codes yet", async () => {
    mockApi(new Response("not found", { status: 404 }));

    await onScrapeComplete(result);

    const url = openedUrl();
    expect(url.searchParams.has("signInCode")).toBe(false);
    expect(url.searchParams.has("token")).toBe(false);
  });
});

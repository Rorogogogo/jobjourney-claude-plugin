import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyUrl,
  hasApplied,
  missingPreparation,
  nextStatus,
  profileFacts,
  recordOutcome,
  registerApplicationTools,
  type ApiJob,
} from "../../src/tools/applications.js";
import { registerJobTools } from "../../src/tools/jobs.js";
import { registerDashboardTools } from "../../src/tools/dashboard.js";
import { registerAiTools } from "../../src/tools/ai.js";
import { registerCoffeeChatTools } from "../../src/tools/coffee-chat.js";
import { registerNotificationTools } from "../../src/tools/notifications.js";
import { registerProfileTools } from "../../src/tools/profile.js";
import { registerDocumentTools } from "../../src/tools/documents.js";
import { registerSubscriptionTools } from "../../src/tools/subscription.js";
import { registerCommentTools } from "../../src/tools/comments.js";
import { registerCvTools } from "../../src/tools/cv.js";
import { registerScrapingTools } from "../../src/tools/scraping.js";
import { registerAnalyticsTools } from "../../src/tools/analytics.js";
import { registerLocalScrapingTools } from "../../src/tools/local-scraping.js";

function fakeServer() {
  const tools = new Map<string, any>();
  return { tools, server: { addTool: (d: any) => tools.set(d.name, d) } as any };
}

const auth = { apiKey: "jj_test" };

function job(overrides: Partial<ApiJob> = {}): ApiJob {
  return {
    id: "job-1",
    name: "Backend Engineer",
    companyName: "Acme",
    jobUrl: "https://boards.greenhouse.io/acme/jobs/1",
    status: 1,
    createdOnUtc: "2026-11-01T00:00:00Z",
    notes: [],
    ...overrides,
  };
}

type Call = { url: string; method: string; body?: string };

function mockApi(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({ url, method, body: init.body as string | undefined });
      const path = new URL(url).pathname;
      const key = `${method} ${path}`;
      if (!(key in routes)) return new Response(`no route ${key}`, { status: 404 });
      return new Response(JSON.stringify(routes[key]), { status: 200 });
    })
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("tool registry", () => {
  it("has the 71 retained tools plus 3 application tools, and none of the retired browser tools", () => {
    const { tools, server } = fakeServer();
    for (const register of [
      registerJobTools,
      registerDashboardTools,
      registerAiTools,
      registerCoffeeChatTools,
      registerNotificationTools,
      registerProfileTools,
      registerDocumentTools,
      registerSubscriptionTools,
      registerCommentTools,
      registerCvTools,
      registerScrapingTools,
      registerAnalyticsTools,
      registerLocalScrapingTools,
      registerApplicationTools,
    ]) {
      register(server);
    }

    expect(tools.size).toBe(74);
    for (const retired of [
      "open_application_page",
      "extract_form_fields",
      "fill_form_field",
      "select_form_option",
      "upload_resume",
      "click_element",
      "take_page_screenshot",
      "close_browser",
    ]) {
      expect(tools.has(retired)).toBe(false);
    }
    for (const kept of ["set_default_cv", "list_application_candidates", "get_application_context", "record_application_outcome"]) {
      expect(tools.has(kept)).toBe(true);
    }
  });
});

describe("job helpers", () => {
  it("treats the save_job placeholder URL as no apply URL", () => {
    expect(applyUrl(job({ jobUrl: "https://jobjourney.me/manual/1732" }))).toBeNull();
    expect(applyUrl(job())).toBe("https://boards.greenhouse.io/acme/jobs/1");
  });

  it("counts applied and later stages as applied", () => {
    expect(hasApplied(job({ status: 1 }))).toBe(false);
    expect(hasApplied(job({ status: "3" }))).toBe(true);
    expect(hasApplied(job({ status: 6 }))).toBe(true);
    expect(hasApplied(job({ status: 0, appliedOnUtc: "2026-11-02T00:00:00Z" }))).toBe(true);
  });

  it("lists what is missing before applying", () => {
    expect(missingPreparation(job({ jobUrl: null }), undefined)).toEqual([
      "application URL",
      "CV (upload one in JobJourney)",
      "cover letter (generate_cover_letter can draft one)",
      "fit evaluation (evaluate_job_fit)",
    ]);
    expect(
      missingPreparation(job({ coverLetterText: "Dear", matchScore: 80 }), { id: "cv", name: "CV", fileUrl: "https://x" })
    ).toEqual([]);
  });
});

describe("profileFacts", () => {
  it("lists unknown facts instead of guessing, and leaves out voluntary answers by default", () => {
    const { facts, unknown, voluntary } = profileFacts(
      { firstName: "Sam", email: "sam@example.com", workAuthorization: "", gender: "x", requiresSponsorship: false },
      false
    );
    expect(facts.workAuthorization).toBeNull();
    expect(facts.requiresSponsorship).toBe(false);
    expect(unknown).toContain("work authorization");
    expect(unknown).toContain("salary expectation");
    expect(unknown).not.toContain("sponsorship requirement");
    expect(voluntary).toBeUndefined();
    expect(profileFacts({ gender: "x" }, true).voluntary?.gender).toBe("x");
  });
});

describe("nextStatus", () => {
  it("moves only a confirmed submission forward, and never moves a later stage back", () => {
    expect(nextStatus({ outcome: "submitted", confirmation: "observed_confirmation" }, 1)).toBe(2);
    expect(nextStatus({ outcome: "submitted", confirmation: "user_confirmed" }, 0)).toBe(2);
    expect(nextStatus({ outcome: "submitted", confirmation: "user_confirmed" }, 3)).toBeNull();
    expect(nextStatus({ outcome: "submitted" }, 1)).toBeNull();
    expect(nextStatus({ outcome: "failed" }, 1)).toBeNull();
    expect(nextStatus({ outcome: "outcome_unknown" }, 1)).toBeNull();
  });
});

describe("recordOutcome", () => {
  it("sets Applied, then adds an attempt note carrying the idempotency key", async () => {
    const calls = mockApi({
      "GET /api/v2/jobs/job-1": { data: job() },
      "PUT /api/v2/jobs/job-1/status/2": { errorCode: null },
      "POST /api/v2/jobs/job-1/notes": { data: { id: "note-9" } },
    });

    const receipt = await recordOutcome(
      {
        job_id: "job-1",
        outcome: "submitted",
        confirmation: "observed_confirmation",
        idempotency_key: "cc-2026-11-29-acme",
        evidence: "Thanks for applying page",
        host: "Claude Code",
      },
      auth
    );

    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /api/v2/jobs/job-1",
      "PUT /api/v2/jobs/job-1/status/2",
      "POST /api/v2/jobs/job-1/notes",
    ]);
    const note = JSON.parse(calls[2].body!).content as string;
    expect(note).toContain("Application attempt: submitted (observed confirmation)");
    expect(note).toContain("Not verified by JobJourney");
    expect(note).toContain("[jj-attempt cc-2026-11-29-acme]");
    expect(receipt).toMatchObject({ duplicate: false, statusChanged: true, status: "Applied", attemptNoteId: "note-9" });
  });

  it("records a repeated report once", async () => {
    const calls = mockApi({
      "GET /api/v2/jobs/job-1": {
        data: job({
          status: 2,
          notes: [{ id: "note-9", content: "Application attempt: submitted\n[jj-attempt k1]", createdOnUtc: "2026-11-29T00:00:00Z" }],
        }),
      },
    });

    const receipt = await recordOutcome(
      { job_id: "job-1", outcome: "submitted", confirmation: "user_confirmed", idempotency_key: "k1" },
      auth
    );
    expect(calls).toHaveLength(1);
    expect(receipt).toMatchObject({ duplicate: true, attemptNoteId: "note-9", statusChanged: false });

    await expect(
      recordOutcome({ job_id: "job-1", outcome: "failed", idempotency_key: "k1" }, auth)
    ).rejects.toThrow(/already recorded outcome 'submitted'/);
  });

  it("keeps the status for a failed attempt and says evidence is absent", async () => {
    const calls = mockApi({
      "GET /api/v2/jobs/job-1": { data: job({ status: 4 }) },
      "POST /api/v2/jobs/job-1/notes": { data: { id: "n" } },
    });
    const receipt = await recordOutcome({ job_id: "job-1", outcome: "failed", idempotency_key: "k2", details: "CAPTCHA" }, auth);
    expect(calls.some((c) => c.url.includes("/status/"))).toBe(false);
    expect(JSON.parse(calls[1].body!).content).toContain("Evidence: none provided");
    expect(receipt).toMatchObject({ status: "Final Interview", statusChanged: false, evidence: "absent" });
  });

  it("refuses an unconfirmed submission without calling the API", async () => {
    const calls = mockApi({});
    await expect(recordOutcome({ job_id: "job-1", outcome: "submitted", idempotency_key: "k3" }, auth)).rejects.toThrow(
      /outcome_unknown/
    );
    expect(calls).toHaveLength(0);
  });
});

describe("get_application_context", () => {
  it("returns the job, profile facts, unknowns and the primary CV", async () => {
    mockApi({
      "GET /api/v2/jobs/job-1": { data: job({ coverLetterText: "Dear Acme", matchScore: 82 }) },
      "GET /api/v2/profile": { data: { firstName: "Sam", phoneNumber: "0400 000 000", disabilityStatus: "no" } },
      "GET /api/v2/documents/cvs": {
        items: [
          { id: "cv-a", name: "Old CV", isPrimary: false, fileUrl: "https://files/a" },
          { id: "cv-b", name: "Main CV.pdf", isPrimary: true, fileUrl: "https://files/b", fileType: "pdf" },
        ],
      },
    });
    const { tools, server } = fakeServer();
    registerApplicationTools(server);

    const out = JSON.parse(await tools.get("get_application_context").execute({ job_id: "job-1" }, { session: auth }));
    expect(out.job.applyUrl).toBe("https://boards.greenhouse.io/acme/jobs/1");
    expect(out.documents.cv).toMatchObject({ id: "cv-b", downloadUrl: "https://files/b" });
    expect(out.documents.otherCvs).toEqual([{ id: "cv-a", name: "Old CV" }]);
    expect(out.documents.coverLetter.text).toBe("Dear Acme");
    expect(out.profile.phone).toBe("0400 000 000");
    expect(out.unknownProfileFacts).toContain("work authorization");
    expect(out.voluntaryDisclosures).toBeUndefined();
    expect(out.contextRevision).toMatch(/^[0-9a-f]{16}$/);
  });
});

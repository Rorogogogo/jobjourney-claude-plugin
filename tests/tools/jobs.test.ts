import { afterEach, describe, expect, it, vi } from "vitest";
import { registerJobTools } from "../../src/tools/jobs.js";

function tools() {
  const map = new Map<string, any>();
  registerJobTools({ addTool: (d: any) => map.set(d.name, d) } as any);
  return map;
}

afterEach(() => vi.unstubAllGlobals());

describe("save_job", () => {
  it("posts the form to POST /api/v2/jobs and reports the new ID", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ isSuccess: true, data: { id: "job-9" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    const text = await tools().get("save_job").execute({ title: "Engineer", company: "Acme" }, { session: { apiKey: "k" } });

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).pathname).toBe("/api/v2/jobs");
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("Name")).toBe("Engineer");
    expect(text).toContain("ID: job-9");
  });

  it("reports an empty error answer instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 405 })));
    const text = await tools().get("save_job").execute({ title: "Engineer", company: "Acme" }, { session: { apiKey: "k" } });
    expect(text).toBe("Failed to save job: API error 405");
  });
});

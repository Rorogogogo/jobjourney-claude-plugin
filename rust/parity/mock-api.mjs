// A fake JobJourney API for the parity check: canned /api/v2 answers, every request recorded.
import http from "node:http";

const job = {
  id: "11111111-1111-1111-1111-111111111111", name: "Rust Engineer", companyName: "Acme",
  location: "Sydney", status: 1, isStarred: true, jobUrl: "https://acme.example/jobs/1",
  description: "x".repeat(520), requiredSkills: "Rust, SQL", employmentTypes: "Full-time",
  workArrangement: "Hybrid", createdOnUtc: "2026-11-20T03:04:05Z", statusUpdatedOnUtc: "2026-11-21T03:04:05Z",
  editedOnUtc: "2026-11-22T03:04:05Z", matchScore: 82, salary: "$150k", isPRRequired: false,
  coverLetterText: "Dear Acme", coverLetterGeneratedOnUtc: "2026-11-23T00:00:00Z",
  notes: [
    { id: "n1", content: "Call back Monday", createdOnUtc: "2026-11-24T05:00:00Z" },
    { id: "n2", content: "Application attempt: failed\nEvidence: none provided\n[jj-attempt key-1]", createdOnUtc: "2026-11-25T05:00:00Z" },
  ],
};
const job2 = { ...job, id: "22222222-2222-2222-2222-222222222222", name: "Go Dev", status: "3", isStarred: false, jobUrl: "https://jobjourney.me/manual/1", matchScore: null, notes: [], coverLetterText: null, location: null };
const ok = (data) => ({ errorCode: null, message: "", isSuccess: true, data });
const page = (items, extra = {}) => ({ errorCode: null, message: "", isSuccess: true, items, totalCount: items.length, page: 1, pageSize: 10, ...extra });
const cv = { id: "cv1", name: "Main CV", createdOnUtc: "2026-10-01T00:00:00Z", updatedOnUtc: "2026-10-02T00:00:00Z", isPrimary: true, fileUrl: "https://files.example/cv1.pdf", fileType: "pdf", fileSizeBytes: 1234, webViewLink: "https://drive.example/cv1" };
const cv2 = { id: "cv2", name: "Old CV", createdOnUtc: "2026-09-01T00:00:00Z", isPrimary: false, fileUrl: null };
const profile = {
  firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", title: "Engineer", location: "Sydney",
  bio: "Writes code", phoneNumber: "+61 400 000 000", workAuthorization: "Citizen", requiresSponsorship: false,
  salaryMin: 140000, salaryCurrency: "AUD", noticePeriod: "", gender: "female",
  skills: [{ name: "Rust" }, { name: "SQL" }],
  employmentHistory: [{ companyName: "Babbage", title: "Analyst", company: "Babbage", position: "Analyst", startDate: "2020-01-01", bulletPoints: ["Built engines", null, " "] }],
  education: [{ institution: "London", degree: "BSc", fieldOfStudy: "Maths", field: "Maths" }],
  projects: [{ name: "Engine", description: "y".repeat(100) }],
};

const routes = [
  ["POST", /^\/api\/v2\/jobs$/, () => ok({ id: job.id })],
  ["GET", /^\/api\/v2\/jobs\?/, (u) => (u.includes("searchText=none") ? page([]) : page([job, job2], { totalCount: 7 }))],
  ["GET", /^\/api\/v2\/jobs\/missing$/, () => [404, { errorCode: "NOT_FOUND", message: "Job not found", isSuccess: false }]],
  ["GET", /^\/api\/v2\/jobs\/2222/, () => ok(job2)],
  ["GET", /^\/api\/v2\/jobs\/[^/]+\/cv-evaluation$/, () => ok({ overallScore: 77, summary: "Good", strengths: ["Rust"], weaknesses: [], recommendations: ["Learn Go"] })],
  ["GET", /^\/api\/v2\/jobs\/[^/]+\/cover-letter$/, () => ok("Dear hiring manager")],
  ["GET", /^\/api\/v2\/jobs\/[^/?]+$/, () => ok(job)],
  ["PUT", /^\/api\/v2\/jobs\/[^/]+\/status\/\d$/, () => ok(null)],
  ["DELETE", /^\/api\/v2\/jobs\/[^/]+$/, () => ok(null)],
  ["PUT", /^\/api\/v2\/jobs\/[^/]+\/star$/, () => ok(null)],
  ["POST", /^\/api\/v2\/jobs\/[^/]+\/notes$/, () => ok({ id: "note-new", content: "c" })],
  ["PUT", /^\/api\/v2\/jobs\/[^/]+\/notes\/[^/]+$/, () => ok(null)],
  ["DELETE", /^\/api\/v2\/jobs\/[^/]+\/notes\/[^/]+$/, () => ok(null)],
  ["POST", /^\/api\/v2\/jobs\/bulk\/\w+$/, () => ok(null)],
  ["GET", /^\/api\/v2\/dashboard\/statistics$/, () => ok({ jobStatistics: { total: 10, applied: 4, initialInterview: 2, finalInterview: 1, offer: 1, rejected: 2, starred: 3, savedOnly: 1 }, scrapingMetrics: { totalJobsScraped: 500 }, documentStatistics: { totalCvs: 2, totalCoverLetters: 5 }, portfolioMetrics: { visitCount: 42 } })],
  ["POST", /^\/api\/v2\/ai\/job-fit-evaluations$/, () => ok({ overallScore: 88.5, summary: "Strong", strengths: ["a", "b"], weaknesses: ["c"], recommendations: [] })],
  ["POST", /^\/api\/v2\/ai\/cover-letters$/, () => ok("Generated letter")],
  ["POST", /^\/api\/v2\/ai\/coffee-chat-suggestions$/, () => ok(["Hi there", "Hello"])],
  ["POST", /^\/api\/v2\/cv\/generate$/, () => ok({ url: "x" })],
  ["POST", /^\/api\/v2\/cv\/generate-and-store$/, () => ok({ id: "doc9", name: "Tailored CV" })],
  ["GET", /^\/api\/v2\/profile$/, () => ok(profile)],
  ["PUT", /^\/api\/v2\/profile\/\w+$/, () => ok(null)],
  ["GET", /^\/api\/v2\/portfolios\/nobody$/, () => ok(null)],
  ["GET", /^\/api\/v2\/portfolios\/[^/]+$/, () => ok({ displayName: "Ada L", headline: "Engineer", bio: "Bio", skills: [{ name: "Rust" }], employments: [{ companyName: "B", title: "A" }], educations: [], projects: [{ name: "P", url: "https://p.example" }] })],
  ["GET", /^\/api\/v2\/documents\/cvs$/, () => page([cv, cv2])],
  ["GET", /^\/api\/v2\/documents\/cover-letters$/, () => page([])],
  ["GET", /^\/api\/v2\/documents\/[^/]+$/, () => ok({ id: "cv1", name: "Main CV", type: "Cv", createdOnUtc: "2026-10-01T00:00:00Z", content: "Body" })],
  ["DELETE", /^\/api\/v2\/documents\/[^/]+$/, () => ok(null)],
  ["PUT", /^\/api\/v2\/documents\/[^/]+\/name$/, () => ok(null)],
  ["PUT", /^\/api\/v2\/documents\/[^/]+\/primary$/, () => ok({ name: "Main CV" })],
  ["GET", /^\/api\/v2\/coffee-chats\/profiles\?/, () => page([{ userId: "u1", displayName: "Grace", headline: "", industry: "Tech", helpTopics: [], yearsExperience: 12 }, { userId: "u2", displayName: "Linus" }], { totalCount: 0 })],
  ["POST", /^\/api\/v2\/coffee-chats\/requests$/, () => ok(null)],
  ["GET", /^\/api\/v2\/coffee-chats\/requests\/sent$/, () => ok([{ id: "r1", receiverDisplayName: "Grace", status: "Pending", message: "m".repeat(90), createdOnUtc: "2026-11-01T00:00:00Z", scheduledDateUtc: "2026-12-05T01:30:00Z" }])],
  ["GET", /^\/api\/v2\/coffee-chats\/requests\/received$/, () => ok([])],
  ["GET", /^\/api\/v2\/coffee-chats\/my-profile$/, () => ok({ displayName: "Ada", helpTopics: ["CVs"], yearsExperience: 0, isAvailable: false })],
  ["POST", /^\/api\/v2\/coffee-chats\/my-profile$/, () => ok(null)],
  ["DELETE", /^\/api\/v2\/coffee-chats\/my-profile$/, () => ok(null)],
  ["PUT", /^\/api\/v2\/coffee-chats\/requests\/[^/]+$/, () => ok(null)],
  ["GET", /^\/api\/v2\/coffee-chats\/requests\/[^/]+\/messages$/, () => ok([{ id: "m1", content: "Hi", senderDisplayName: "Grace", createdOnUtc: "2026-11-02T10:00:00Z" }])],
  ["POST", /^\/api\/v2\/coffee-chats\/requests\/[^/]+\/messages$/, () => ok(null)],
  ["GET", /^\/api\/v2\/coffee-chats\/stats$/, () => ok({ totalSent: 3, accepted: 1 })],
  ["GET", /^\/api\/v2\/comments\?/, () => page([{ id: "c1", content: "z".repeat(160), authorDisplayName: "", createdOnUtc: "2026-11-03T00:00:00Z", replyCount: 2 }])],
  ["GET", /^\/api\/v2\/comments\/[^/]+\/thread$/, () => ok({ id: "c1", content: "Root", authorDisplayName: "Ada", createdOnUtc: "2026-11-03T00:00:00Z", replies: [{ id: "c2", content: "Reply", createdOnUtc: "2026-11-04T00:00:00Z" }] })],
  ["POST", /^\/api\/v2\/comments$/, () => ok({ id: "c9" })],
  ["PUT", /^\/api\/v2\/comments\/[^/]+$/, () => ok(null)],
  ["DELETE", /^\/api\/v2\/comments\/[^/]+$/, () => ok(null)],
  ["GET", /^\/api\/v2\/notifications\?/, () => page([{ id: "x1", message: "New match", isRead: false, createdOnUtc: "2026-11-05T00:00:00Z" }, { id: "x2", message: "Old", isRead: true, createdOnUtc: "2026-11-06T00:00:00Z" }], { unreadCount: 1 })],
  ["PUT", /^\/api\/v2\/notifications\/read-all$/, () => ok(null)],
  ["GET", /^\/api\/v2\/notifications\/count$/, () => ok(4)],
  ["PUT", /^\/api\/v2\/notifications\/[^/]+\/read$/, () => ok(null)],
  ["DELETE", /^\/api\/v2\/notifications\/[^/]+$/, () => ok(null)],
  ["GET", /^\/api\/v2\/subscriptions\/status$/, () => ({ errorCode: null, message: "Pro until 2027-01-01", isSuccess: true })],
  ["GET", /^\/api\/v2\/subscriptions\/plans$/, () => page([{ name: "Free" }, { name: "Pro", price: 9.5, interval: "month", features: ["AI"], description: "Everything" }])],
  ["GET", /^\/api\/v2\/subscriptions\/features\/CvEvaluation$/, () => ok({ hasAccess: true })],
  ["GET", /^\/api\/v2\/subscriptions\/features\/\w+$/, () => ({ errorCode: null, message: "Upgrade to Pro", isSuccess: true, data: { hasAccess: false } })],
  ["GET", /^\/api\/v2\/subscriptions\/payments$/, () => ok({ subscriptionHistory: [{ id: "p1", amount: 9.5, status: "paid", transactionDateOnUtc: "2026-10-10T00:00:00Z", description: "Pro" }, { id: "p2", amount: 0 }] })],
  ["GET", /^\/api\/v2\/scraping-statistics$/, () => page([{ id: "s1", jobTitle: "Dev", location: "Sydney", platforms: "seek", jobsFound: 10, totalScrapedCount: 20, createdOnUtc: "2026-11-07T00:00:00Z" }])],
  ["GET", /^\/api\/v2\/scraping-statistics\/aggregated$/, () => ok({ jobsFound: 99 })],
  ["GET", /^\/api\/v2\/profile\/portfolio\/visits$/, () => ok({ totalVisits: 50, visitsThisWeek: 5 })],
  ["GET", /^\/api\/v2\/report-tracking\/analytics\/[^/]+$/, () => ok({ views: 3, sources: { direct: 2 } })],
];

export function startMockApi() {
  const log = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const ct = req.headers["content-type"] || "";
      let recorded = body;
      if (ct.startsWith("multipart/form-data")) {
        // Field names and values only; boundaries differ.
        recorded = [...body.matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)/g)].map((m) => `${m[1]}=${m[2]}`).join("&");
      } else if (body) {
        try { recorded = JSON.parse(body); } catch { /* keep text */ }
      }
      log.push({ method: req.method, url: req.url, key: req.headers["x-api-key"] ?? null, multipart: ct.startsWith("multipart/form-data"), body: recorded });
      const route = routes.find(([m, re]) => m === req.method && re.test(req.url));
      let status = 200, payload = route ? route[2](req.url) : { errorCode: "NOT_FOUND", message: `No mock for ${req.method} ${req.url}`, isSuccess: false };
      if (!route) status = 404;
      if (Array.isArray(payload)) [status, payload] = payload;
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}`, log, close: () => server.close() })));
}

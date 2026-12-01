// Parity check: every API-backed tool, called with the same arguments on the TypeScript server and
// the Rust server against one mock API. Compares the text each returns and the requests each sends.
//
//   node rust/parity/run.mjs <ts dist/index.js> <rust binary>
import { spawn } from "node:child_process";
import { startMockApi } from "./mock-api.mjs";

const J1 = "11111111-1111-1111-1111-111111111111";
const J2 = "22222222-2222-2222-2222-222222222222";
const cases = [
  ["save_job", { title: "Dev", company: "Acme", location: "Sydney", job_url: "https://a.example/1", status: "applied", is_starred: true }],
  ["save_job", { title: "Dev", company: "Acme" }],
  ["get_jobs", {}],
  ["get_jobs", { search: "rust dev", status: "applied", starred_only: true, limit: 5 }],
  ["get_jobs", { search: "none" }],
  ["get_job_details", { job_id: J1 }],
  ["get_job_details", { job_id: J2 }],
  ["get_job_details", { job_id: "missing" }],
  ["update_job_status", { job_id: J1, status: "offered" }],
  ["update_job_status", { job_id: J1, status: "hired" }],
  ["delete_job", { job_id: J1 }],
  ["star_job", { job_id: J1, is_starred: false }],
  ["add_job_note", { job_id: J1, content: "note" }],
  ["update_job_note", { job_id: J1, note_id: "n1", content: "new" }],
  ["delete_job_note", { job_id: J1, note_id: "n1" }],
  ["get_job_evaluation", { job_id: J1 }],
  ["get_job_cover_letter", { job_id: J1 }],
  ["bulk_update_jobs", { job_ids: [J1, J2], action: "proceed" }],
  ["get_dashboard_stats", {}],
  ["evaluate_job_fit", { job_title: "Dev", company: "Acme", description: "desc", job_id: J1 }],
  ["evaluate_job_fit", { job_title: "Dev", description: "desc" }],
  ["generate_cover_letter", { job_title: "Dev", description: "desc", required_skills: "Rust", job_id: J1 }],
  ["generate_coffee_chat_suggestions", { receiver_id: "u1" }],
  ["generate_cv", { template: "modern", job_title: "Dev" }],
  ["generate_and_store_cv", { name: "Tailored" }],
  ["get_profile", {}],
  ["update_profile_basic", { first_name: "Ada", bio: "" }],
  ["update_profile_skills", { skills: [{ name: "Rust" }] }],
  ["update_profile_employment", { employments: [{ companyName: "A", title: "B" }] }],
  ["update_profile_education", { educations: [{ institution: "U", degree: "BSc" }] }],
  ["update_profile_projects", { projects: [{ name: "P" }] }],
  ["update_profile_references", { references: [{ name: "R" }] }],
  ["update_full_profile", { headline: "H", skills: [{ name: "Go" }] }],
  ["get_public_portfolio", { identifier: "ada" }],
  ["get_public_portfolio", { identifier: "nobody" }],
  ["get_documents", {}],
  ["get_documents", { type: "cover-letters" }],
  ["get_document", { document_id: "cv1" }],
  ["delete_document", { document_id: "cv1", type: "cv" }],
  ["rename_document", { document_id: "cv1", name: "New" }],
  ["set_default_cv", { document_id: "cv1" }],
  ["find_coffee_contacts", { search: "eng", industry: "Tech", help_topics: ["cv", "interview prep"], limit: 3 }],
  ["send_coffee_chat_request", { receiver_id: "u1", message: "Hello, could we chat about Rust?" }],
  ["get_coffee_chat_requests", {}],
  ["get_coffee_chat_requests", { direction: "received" }],
  ["get_my_coffee_profile", {}],
  ["update_coffee_profile", { headline: "H", help_topics: ["cv"], years_experience: 0, is_available: false }],
  ["delete_coffee_profile", {}],
  ["respond_coffee_chat", { request_id: "r1", action: "decline" }],
  ["get_coffee_chat_messages", { request_id: "r1" }],
  ["send_coffee_chat_message", { request_id: "r1", content: "Hi" }],
  ["get_coffee_chat_stats", {}],
  ["get_community_comments", { page: 2 }],
  ["get_comment_thread", { comment_id: "c1" }],
  ["create_comment", { content: "Hi", parent_id: "c1" }],
  ["update_comment", { comment_id: "c1", content: "Edit" }],
  ["delete_comment", { comment_id: "c1" }],
  ["get_notifications", { limit: 2 }],
  ["mark_notifications_read", {}],
  ["get_unread_notification_count", {}],
  ["mark_notification_read", { notification_id: "x1" }],
  ["delete_notification", { notification_id: "x1" }],
  ["get_subscription_status", {}],
  ["get_subscription_plans", {}],
  ["check_feature_access", { feature_name: "CvEvaluation" }],
  ["check_feature_access", { feature_name: "JobsAnalysis" }],
  ["get_payment_history", {}],
  ["get_scraping_stats", {}],
  ["get_scraping_stats_aggregated", {}],
  ["get_portfolio_visits", {}],
  ["get_portfolio_analytics", { report_slug: "ada" }],
  ["list_application_candidates", {}],
  ["list_application_candidates", { job_ids: [J1, J2], min_match_score: 50 }],
  ["get_application_context", { job_id: J1 }],
  ["get_application_context", { job_id: J2, cv_id: "cv2", include_voluntary_disclosures: true }],
  ["get_application_context", { job_id: J1, cv_id: "nope" }],
  ["record_application_outcome", { job_id: J1, outcome: "failed", idempotency_key: "key-1" }],
  ["record_application_outcome", { job_id: J1, outcome: "submitted", idempotency_key: "key-1", confirmation: "user_confirmed" }],
  ["record_application_outcome", { job_id: J1, outcome: "submitted", idempotency_key: "key-2" }],
  ["record_application_outcome", { job_id: J1, outcome: "submitted", idempotency_key: "key-3", confirmation: "observed_confirmation", observed_at: "2026-11-30T01:02:03Z", evidence: "Thanks!", host: "Codex", confirmation_reference: "R1", details: "d", context_revision: "abc" }],
];

function client(cmd, args, env) {
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  let stderr = "";
  const pending = new Map();
  child.stderr.on("data", (d) => (stderr += d));
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let id = 0;
  const call = (method, params) =>
    new Promise((resolve) => {
      const mid = ++id;
      pending.set(mid, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: mid, method, params }) + "\n");
    });
  const notify = (method) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
  return { call, notify, child, stderr: () => stderr };
}

async function runAll(label, cmd, args) {
  const mock = await startMockApi();
  const c = client(cmd, args, { JOBJOURNEY_API_URL: mock.url, JOBJOURNEY_API_KEY: "jj_parity", TRANSPORT: "stdio", TZ: "Australia/Sydney" });
  const init = await c.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "parity", version: "1" } });
  c.notify("notifications/initialized");
  const list = await c.call("tools/list", {});
  const results = [];
  for (const [name, args] of cases) {
    const before = mock.log.length;
    const res = await c.call("tools/call", { name, arguments: args });
    const requests = mock.log.slice(before);
    results.push({ name, args, res, requests });
  }
  c.child.stdin.end();
  mock.close();
  return { label, init: init.result, tools: list.result?.tools ?? [], results };
}

function normalize(v) {
  return JSON.stringify(v)
    .replace(/manual\/\d+/g, "manual/<ms>")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, "<now>")
    .replace(/\u202f/g, " ")
    // Dates: the TypeScript server printed the machine's locale format; Rust prints ISO dates.
    .replace(/\d{1,2}\/\d{1,2}\/\d{4}(, \d{1,2}:\d\d:\d\d ?[AaPp][Mm])?/g, "<date>")
    .replace(/\d{4}-\d\d-\d\d \d\d:\d\d(?!:)/g, "<date>")
    .replace(/(?<![\dT:-])\d{4}-\d\d-\d\d(?![\dT])/g, "<date>");
}

function outcome(r) {
  if (r.res.error) return { protocolError: r.res.error.message.replace(/^MCP error -?\d+: /, "") };
  return { isError: Boolean(r.res.result.isError), text: r.res.result.content.map((c) => c.text).join("\n") };
}

const [tsEntry, rustBin] = process.argv.slice(2);
const ts = await runAll("ts", process.execPath, [tsEntry]);
const rs = await runAll("rust", rustBin, []);

let failures = 0;
const tsNames = ts.tools.map((t) => t.name).sort();
const rsNames = rs.tools.map((t) => t.name).sort();
if (JSON.stringify(tsNames) !== JSON.stringify(rsNames)) {
  failures++;
  console.log("TOOL LIST DIFFERS", tsNames.filter((n) => !rsNames.includes(n)), rsNames.filter((n) => !tsNames.includes(n)));
}
for (const t of ts.tools) {
  const r = rs.tools.find((x) => x.name === t.name);
  if (r && (r.description !== t.description)) { failures++; console.log(`DESCRIPTION ${t.name}`); }
}
for (let i = 0; i < cases.length; i++) {
  const a = ts.results[i], b = rs.results[i];
  const oa = outcome(a), ob = outcome(b);
  const reqA = normalize(a.requests.map(({ key, ...r }) => r));
  const reqB = normalize(b.requests.map(({ key, ...r }) => r));
  const same = normalize(oa) === normalize(ob) && reqA === reqB;
  if (!same) {
    failures++;
    console.log(`\n✗ ${a.name} ${JSON.stringify(a.args)}`);
    if (normalize(oa) !== normalize(ob)) {
      console.log("  ts  :", JSON.stringify(oa).slice(0, 1500));
      console.log("  rust:", JSON.stringify(ob).slice(0, 1500));
    }
    if (reqA !== reqB) {
      console.log("  ts requests  :", reqA.slice(0, 800));
      console.log("  rust requests:", reqB.slice(0, 800));
    }
  }
}
const keys = rs.results.flatMap((r) => r.requests.map((q) => q.key));
if (keys.some((k) => k !== "jj_parity")) { failures++; console.log("Rust sent a request without the API key"); }
console.log(`\n${cases.length - failures} of ${cases.length} cases match (${failures} differences)`);
process.exit(failures ? 1 : 0);

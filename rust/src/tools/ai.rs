use serde_json::{Map, Value, json};

use super::jobs::evaluation_lines;
use super::{Args, Ctx, J, ToolResult};
use crate::api::{data, error_code};
use crate::fmt::num;

fn job_body(a: &Args<'_>) -> Map<String, Value> {
    let mut job = Map::new();
    job.insert("name".into(), json!(a.req("job_title")));
    for (key, arg) in [
        ("companyName", "company"),
        ("description", "description"),
        ("requiredSkills", "required_skills"),
    ] {
        if let Some(v) = a.v(arg) {
            job.insert(key.into(), v.clone());
        }
    }
    job
}

fn failure(prefix: &str, envelope: &Value) -> Option<String> {
    error_code(envelope)
        .map(|code| format!("{prefix}: {}", envelope.text("message").unwrap_or(code)))
}

pub async fn evaluate_job_fit(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut job = job_body(a);
    if let Some(id) = a.s("job_id") {
        job.insert("id".into(), json!(id));
    }
    let res = ctx
        .api
        .post(
            "/api/v2/ai/job-fit-evaluations",
            Some(&json!({ "job": job })),
        )
        .await?;
    if let Some(f) = failure("Evaluation failed", &res) {
        return Ok(f);
    }
    let Some(eval) = data(res) else {
        return Ok("No evaluation data returned.".into());
    };
    let title = format!(
        "Job Fit Evaluation: {}{}",
        a.req("job_title"),
        a.s("company")
            .map(|c| format!(" at {c}"))
            .unwrap_or_default()
    );
    Ok(evaluation_lines(title, &eval, ["+", "-", "*"]))
}

pub async fn generate_cover_letter(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut body = json!({ "job": job_body(a) });
    if let Some(id) = a.s("job_id") {
        body["jobId"] = json!(id);
    }
    let res = ctx
        .api
        .post("/api/v2/ai/cover-letters", Some(&body))
        .await?;
    if let Some(f) = failure("Cover letter generation failed", &res) {
        return Ok(f);
    }
    Ok(match data(res) {
        Some(Value::String(s)) if !s.is_empty() => s,
        Some(v) if !v.is_string() && v != json!(false) && v != json!(0) => num(&v),
        _ => "No cover letter generated.".into(),
    })
}

pub async fn generate_coffee_chat_suggestions(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx
        .api
        .post(
            "/api/v2/ai/coffee-chat-suggestions",
            Some(&json!({ "receiverId": a.req("receiver_id") })),
        )
        .await?;
    if let Some(f) = failure("Failed to generate suggestions", &res) {
        return Ok(f);
    }
    Ok(match data(res) {
        Some(Value::Array(list)) => {
            let mut out = vec![
                "Coffee Chat Introduction Suggestions:".to_string(),
                String::new(),
            ];
            out.extend(list.iter().enumerate().map(|(i, s)| {
                format!(
                    "{}. {}",
                    i + 1,
                    s.as_str().map(str::to_string).unwrap_or_else(|| num(s))
                )
            }));
            out.join("\n")
        }
        Some(Value::String(s)) if !s.is_empty() => s,
        Some(v) if !v.is_string() => num(&v),
        _ => "No suggestions generated.".into(),
    })
}

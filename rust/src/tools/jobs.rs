use reqwest::multipart::Form;
use serde_json::{Value, json};

use super::{Args, Ctx, J, STATUS_TEXT, ToolResult, items, status_code, status_text};
use crate::api::{clip, data, q, seg};
use crate::fmt::{char_len, date, lines, num, num_or, take};

pub async fn save_job(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let status = a.s("status").unwrap_or("saved");
    let job_url = a.s("job_url").map(str::to_string).unwrap_or_else(|| {
        format!(
            "https://jobjourney.me/manual/{}",
            chrono::Utc::now().timestamp_millis()
        )
    });
    let mut form = Form::new()
        .text("Name", a.req("title").to_string())
        .text("CompanyName", a.req("company").to_string());
    if let Some(v) = a.s("location") {
        form = form.text("Location", v.to_string());
    }
    form = form.text("JobUrl", job_url);
    if let Some(v) = a.s("description") {
        form = form.text("Description", v.to_string());
    }
    if let Some(v) = a.s("required_skills") {
        form = form.text("RequiredSkills", v.to_string());
    }
    form = form
        .text("Status", status_code(status).unwrap_or(1).to_string())
        .text("IsStarred", a.b("is_starred").unwrap_or(false).to_string());

    // The v2 route is POST /api/v2/jobs; /api/v2/jobs/manually-save doesn't exist (405).
    let (code, text) = ctx.api.post_form("/api/v2/jobs", form).await?;
    let body: Value = if text.is_empty() {
        json!({})
    } else {
        serde_json::from_str(&text).unwrap_or(json!({}))
    };
    let ok = (200..300).contains(&code);
    if !ok && body.text("message").is_none() {
        let tail = if text.is_empty() {
            String::new()
        } else {
            format!(": {}", clip(&text, 200))
        };
        return Ok(format!("Failed to save job: API error {code}{tail}"));
    }
    if body.get("isSuccess") != Some(&Value::Bool(false)) {
        let id = body
            .get("data")
            .and_then(|d| d.text("id"))
            .map(|id| format!("\nID: {id}"))
            .unwrap_or_default();
        Ok(format!(
            "Job saved successfully!\n\nTitle: {}\nCompany: {}\nStatus: {status}{id}",
            a.req("title"),
            a.req("company")
        ))
    } else {
        Ok(format!(
            "Failed to save job: {}",
            body.text("message").unwrap_or("Unknown error")
        ))
    }
}

pub async fn get_jobs(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut query = format!(
        "page=1&pageSize={}",
        crate::fmt::js_f64(a.n_or("limit", 10.0))
    );
    if let Some(s) = a.s("search") {
        query.push_str(&format!("&searchText={}", q(s)));
    }
    if let Some(s) = a.s("status").and_then(status_code) {
        query.push_str(&format!("&status={s}"));
    }
    if a.b("starred_only") == Some(true) {
        query.push_str("&isStarred=true");
    }
    let page = ctx.api.get(&format!("/api/v2/jobs?{query}")).await?;
    let jobs = items(&page);
    if jobs.is_empty() {
        return Ok("No jobs found matching your criteria.".into());
    }
    let list: Vec<String> = jobs
        .iter()
        .enumerate()
        .map(|(i, job)| {
            let star = if job.truthy("isStarred") { " ⭐" } else { "" };
            let loc = job
                .text("location")
                .map(|l| format!("\n   Location: {l}"))
                .unwrap_or_default();
            format!(
                "{}. {} at {}{star}\n   Status: {}{loc}\n   ID: {}",
                i + 1,
                job.str_of("name").unwrap_or("undefined"),
                job.str_of("companyName").unwrap_or("undefined"),
                status_text(job.get("status").unwrap_or(&Value::Null)),
                job.str_of("id").unwrap_or("undefined"),
            )
        })
        .collect();
    Ok(format!(
        "Found {} job(s):\n\n{}",
        num_or(page.get("totalCount"), "undefined"),
        list.join("\n\n")
    ))
}

pub async fn get_job_details(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let Some(job) = ctx
        .api
        .get_data(&format!("/api/v2/jobs/{}", seg(a.req("job_id"))))
        .await?
    else {
        return Ok("Job not found.".into());
    };
    let notes: Vec<String> = job
        .arr("notes")
        .iter()
        .enumerate()
        .map(|(i, n)| {
            format!(
                "  {}. {} ({})",
                i + 1,
                n.str_of("content").unwrap_or_default(),
                date(n.str_of("createdOnUtc").unwrap_or_default())
            )
        })
        .collect();
    let notes = if notes.is_empty() {
        "  None".to_string()
    } else {
        notes.join("\n")
    };
    let description = job.text("description").map(|d| {
        let more = if char_len(d) > 500 { "..." } else { "" };
        format!("\nDescription:\n{}{more}", take(d, 500))
    });
    Ok(lines(vec![
        Some(format!(
            "{} at {}{}",
            job.str_of("name").unwrap_or_default(),
            job.str_of("companyName").unwrap_or_default(),
            if job.truthy("isStarred") { " ⭐" } else { "" }
        )),
        Some(format!(
            "Status: {}",
            status_text(job.get("status").unwrap_or(&Value::Null))
        )),
        job.text("location").map(|v| format!("Location: {v}")),
        job.text("employmentTypes").map(|v| format!("Type: {v}")),
        job.text("workArrangement")
            .map(|v| format!("Arrangement: {v}")),
        job.text("jobUrl").map(|v| format!("URL: {v}")),
        description,
        job.text("requiredSkills")
            .map(|v| format!("\nRequired Skills: {v}")),
        Some(format!("\nNotes:\n{notes}")),
        Some(format!(
            "\nSaved: {}",
            date(job.str_of("createdOnUtc").unwrap_or_default())
        )),
        job.text("statusUpdatedOnUtc")
            .map(|v| format!("Last updated: {}", date(v))),
        Some(format!("ID: {}", job.str_of("id").unwrap_or_default())),
    ]))
}

pub async fn update_job_status(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let Some(code) = status_code(a.req("status")) else {
        return Ok(format!(
            "Invalid status: {}. Valid options: saved, applied, initial_interview, final_interview, offered, rejected, expired",
            a.req("status")
        ));
    };
    ctx.api
        .put(
            &format!("/api/v2/jobs/{}/status/{code}", seg(a.req("job_id"))),
            None,
        )
        .await?;
    Ok(format!(
        "Job status updated to: {}",
        STATUS_TEXT[code as usize]
    ))
}

pub async fn delete_job(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .delete(&format!("/api/v2/jobs/{}", seg(a.req("job_id"))))
        .await?;
    Ok("Job deleted successfully.".into())
}

pub async fn star_job(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let starred = a.b("is_starred").unwrap_or(false);
    ctx.api
        .put(
            &format!("/api/v2/jobs/{}/star", seg(a.req("job_id"))),
            Some(&json!({ "isStarred": starred })),
        )
        .await?;
    Ok(format!(
        "Job {} successfully.",
        if starred { "starred ⭐" } else { "unstarred" }
    ))
}

pub async fn add_job_note(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx
        .api
        .post(
            &format!("/api/v2/jobs/{}/notes", seg(a.req("job_id"))),
            Some(&json!({ "content": a.req("content") })),
        )
        .await?;
    let id = data(res).and_then(|d| d.text("id").map(str::to_string));
    Ok(format!(
        "Note added to job successfully.{}",
        id.map(|id| format!("\nNote ID: {id}")).unwrap_or_default()
    ))
}

pub async fn update_job_note(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .put(
            &format!(
                "/api/v2/jobs/{}/notes/{}",
                seg(a.req("job_id")),
                seg(a.req("note_id"))
            ),
            Some(&json!({ "content": a.req("content") })),
        )
        .await?;
    Ok("Note updated successfully.".into())
}

pub async fn delete_job_note(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .delete(&format!(
            "/api/v2/jobs/{}/notes/{}",
            seg(a.req("job_id")),
            seg(a.req("note_id"))
        ))
        .await?;
    Ok("Note deleted successfully.".into())
}

/// The evaluation block shared by `get_job_evaluation` and `evaluate_job_fit`.
pub fn evaluation_lines(title: String, eval: &Value, marks: [&str; 3]) -> String {
    let list = |key: &str, mark: &str| -> Vec<String> {
        eval.arr(key)
            .iter()
            .map(|s| {
                format!(
                    "  {mark} {}",
                    s.as_str().map(str::to_string).unwrap_or_else(|| num(s))
                )
            })
            .collect()
    };
    let section = |label: &str, key: &str, mark: &str| {
        let l = list(key, mark);
        (!l.is_empty()).then(|| format!("\n{label}:\n{}", l.join("\n")))
    };
    lines(vec![
        Some(title),
        Some(format!(
            "Score: {}/100",
            num_or(eval.get("overallScore"), "N/A")
        )),
        eval.text("summary").map(|s| format!("Summary: {s}")),
        section("Strengths", "strengths", marks[0]),
        section("Weaknesses", "weaknesses", marks[1]),
        section("Recommendations", "recommendations", marks[2]),
    ])
}

pub async fn get_job_evaluation(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    match ctx
        .api
        .get_data(&format!(
            "/api/v2/jobs/{}/cv-evaluation",
            seg(a.req("job_id"))
        ))
        .await?
    {
        Some(eval) => Ok(evaluation_lines(
            "Job Fit Evaluation".into(),
            &eval,
            ["-", "-", "-"],
        )),
        None => Ok("No evaluation found for this job.".into()),
    }
}

pub async fn get_job_cover_letter(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    match ctx
        .api
        .get_data(&format!(
            "/api/v2/jobs/{}/cover-letter",
            seg(a.req("job_id"))
        ))
        .await?
    {
        Some(Value::String(s)) if !s.is_empty() => Ok(s),
        Some(other) if !other.is_string() => Ok(num(&other)),
        _ => Ok("No cover letter found for this job.".into()),
    }
}

pub async fn bulk_update_jobs(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let (endpoint, done) = match a.req("action") {
        "delete" => ("/api/v2/jobs/bulk/delete", "deleted"),
        "reject" => ("/api/v2/jobs/bulk/reject", "marked as rejected"),
        "proceed" => ("/api/v2/jobs/bulk/proceed", "advanced to next stage"),
        _ => return Ok("Invalid action. Use: delete, reject, or proceed.".into()),
    };
    let ids = a.v("job_ids").cloned().unwrap_or(json!([]));
    let count = ids.as_array().map_or(0, Vec::len);
    ctx.api
        .post(endpoint, Some(&json!({ "jobIds": ids })))
        .await?;
    Ok(format!("{count} job(s) {done} successfully."))
}

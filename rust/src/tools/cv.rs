use serde_json::{Map, Value, json};

use super::{Args, Ctx, J, ToolResult};
use crate::api::{data, error_code};

fn body(a: &Args<'_>, with_name: bool) -> Value {
    let mut body = Map::new();
    for (key, arg) in [
        ("template", "template"),
        ("jobTitle", "job_title"),
        ("jobDescription", "job_description"),
    ] {
        if let Some(v) = a.s(arg) {
            body.insert(key.into(), json!(v));
        }
    }
    if with_name && let Some(v) = a.s("name") {
        body.insert("name".into(), json!(v));
    }
    Value::Object(body)
}

pub async fn generate_cv(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx
        .api
        .post("/api/v2/cv/generate", Some(&body(a, false)))
        .await?;
    if let Some(code) = error_code(&res) {
        return Ok(format!(
            "CV generation failed: {}",
            res.text("message").unwrap_or(code)
        ));
    }
    Ok(match data(res) {
        Some(Value::String(s)) => format!("CV generated successfully.\n\n{s}"),
        _ => "CV generated successfully. Check your documents for the result.".into(),
    })
}

pub async fn generate_and_store_cv(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx
        .api
        .post("/api/v2/cv/generate-and-store", Some(&body(a, true)))
        .await?;
    if let Some(code) = error_code(&res) {
        return Ok(format!(
            "CV generation failed: {}",
            res.text("message").unwrap_or(code)
        ));
    }
    let doc = data(res).unwrap_or(Value::Null);
    Ok(format!(
        "CV generated and saved successfully.{}{}",
        doc.text("id")
            .map(|v| format!("\nDocument ID: {v}"))
            .unwrap_or_default(),
        doc.text("name")
            .map(|v| format!("\nName: {v}"))
            .unwrap_or_default()
    ))
}

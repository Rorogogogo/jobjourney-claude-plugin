//! Local discovery, schedules and job-site logins. They run in the desktop service (see
//! `desktop.rs`); only the update check runs here.

use std::time::Duration;

use serde_json::{Map, Value};

use super::{Ctx, ToolError, ToolResult};

pub const FORWARDED: &[&str] = &[
    "setup_local_scraping",
    "discover_jobs",
    "schedule_jobs",
    "list_schedules",
    "toggle_schedule",
    "delete_schedule",
    "delete_all_schedules",
    "get_latest_discovery_report",
    "login_jobsite",
    "check_login_status",
];

pub async fn forward(name: &str, args: &Map<String, Value>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.desktop
        .call(name, args, &ctx.progress, &ctx.ct)
        .await
        .map_err(ToolError)
}

pub const PACKAGE: &str = "jobjourney-claude-plugin";

pub async fn check_for_updates() -> ToolResult {
    let current = crate::VERSION;
    let (latest, error) = match latest_version().await {
        Ok(v) => (v, String::new()),
        Err(e) => (String::new(), e),
    };
    let update = !latest.is_empty() && latest != current && error.is_empty();
    let lines = [
        "# Plugin Update Status".to_string(),
        format!("- Current version: {current}"),
        format!(
            "- Latest version: {}",
            if latest.is_empty() {
                "unavailable"
            } else {
                &latest
            }
        ),
        format!(
            "- Update available: {}",
            if !error.is_empty() {
                "unknown"
            } else if update {
                "yes"
            } else {
                "no"
            }
        ),
        if error.is_empty() {
            String::new()
        } else {
            format!("- Check status: {error}")
        },
        if update {
            format!("- Update command: npx -y {PACKAGE}@latest install")
        } else {
            String::new()
        },
    ];
    Ok(lines
        .into_iter()
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

async fn latest_version() -> Result<String, String> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let res = http
        .get(format!("https://registry.npmjs.org/{PACKAGE}/latest"))
        .send()
        .await
        .map_err(|e| e.without_url().to_string())?;
    if !res.status().is_success() {
        return Err(format!("Registry responded with {}", res.status().as_u16()));
    }
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(body
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string())
}

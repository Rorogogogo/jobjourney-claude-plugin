use super::{Ctx, ToolResult};
use crate::fmt::{lines, num_or};

pub async fn get_dashboard_stats(ctx: &Ctx<'_>) -> ToolResult {
    let Some(stats) = ctx.api.get_data("/api/v2/dashboard/statistics").await? else {
        return Ok("Could not retrieve dashboard statistics.".into());
    };
    let n = |v: &serde_json::Value, k: &str| num_or(v.get(k), "undefined");
    let js = stats.get("jobStatistics").filter(|v| v.is_object());
    let sm = stats.get("scrapingMetrics").filter(|v| v.is_object());
    let ds = stats.get("documentStatistics").filter(|v| v.is_object());
    let pm = stats.get("portfolioMetrics").filter(|v| v.is_object());
    Ok(lines(vec![
        Some("Job Search Dashboard".into()),
        Some("═══════════════════════".into()),
        Some("Jobs Overview:".into()),
        js.map(|js| {
            format!(
                "  Total: {} | Applied: {} | Initial Interview: {} | Final Interview: {}",
                n(js, "total"),
                n(js, "applied"),
                n(js, "initialInterview"),
                n(js, "finalInterview")
            )
        }),
        js.map(|js| {
            format!(
                "  Offers: {} | Rejected: {} | Starred: {}",
                n(js, "offer"),
                n(js, "rejected"),
                n(js, "starred")
            )
        }),
        sm.map(|sm| format!("Scraping: {} jobs scraped", n(sm, "totalJobsScraped"))),
        ds.map(|ds| {
            format!(
                "Documents: {} CVs, {} cover letters",
                n(ds, "totalCvs"),
                n(ds, "totalCoverLetters")
            )
        }),
        pm.map(|pm| format!("Portfolio: {} visits", n(pm, "visitCount"))),
    ]))
}

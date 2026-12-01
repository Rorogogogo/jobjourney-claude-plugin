use serde_json::Value;

use super::{Args, Ctx, ToolResult};
use crate::api::seg;
use crate::fmt::num_or;

pub async fn get_portfolio_visits(ctx: &Ctx<'_>) -> ToolResult {
    let Some(v) = ctx.api.get_data("/api/v2/profile/portfolio/visits").await? else {
        return Ok("Could not retrieve portfolio visit data.".into());
    };
    Ok([
        "Portfolio Visits".to_string(),
        format!("Total: {}", num_or(v.get("totalVisits"), "0")),
        format!("This month: {}", num_or(v.get("visitsThisMonth"), "0")),
        format!("This week: {}", num_or(v.get("visitsThisWeek"), "0")),
    ]
    .join("\n"))
}

pub async fn get_portfolio_analytics(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let data = ctx
        .api
        .get_data(&format!(
            "/api/v2/report-tracking/analytics/{}",
            seg(a.req("report_slug"))
        ))
        .await?;
    Ok(match data {
        None | Some(Value::Bool(false)) => "Could not retrieve portfolio analytics.".into(),
        Some(Value::String(s)) if s.is_empty() => "Could not retrieve portfolio analytics.".into(),
        Some(Value::String(s)) => s,
        Some(v) => serde_json::to_string_pretty(&v).unwrap_or_default(),
    })
}

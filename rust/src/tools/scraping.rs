use super::{Ctx, J, ToolResult, items};
use crate::fmt::{date, num, num_or};

pub async fn get_scraping_stats(ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx.api.get("/api/v2/scraping-statistics").await?;
    let list = items(&res);
    if list.is_empty() {
        return Ok("No scraping statistics found.".into());
    }
    let text: Vec<String> = list
        .iter()
        .enumerate()
        .map(|(i, s)| {
            format!(
                "{}. {} in {} ({})\n   Found: {} | Scraped: {} | {}",
                i + 1,
                s.text("jobTitle").unwrap_or("Unknown"),
                s.text("location").unwrap_or("Unknown"),
                s.text("platforms").unwrap_or("N/A"),
                num_or(s.get("jobsFound"), "undefined"),
                num_or(s.get("totalScrapedCount"), "undefined"),
                date(s.str_of("createdOnUtc").unwrap_or_default()),
            )
        })
        .collect();
    let total = if res.truthy("totalCount") {
        num(&res["totalCount"])
    } else {
        list.len().to_string()
    };
    Ok(format!(
        "Scraping Statistics ({total} entries):\n\n{}",
        text.join("\n\n")
    ))
}

pub async fn get_scraping_stats_aggregated(ctx: &Ctx<'_>) -> ToolResult {
    let Some(d) = ctx
        .api
        .get_data("/api/v2/scraping-statistics/aggregated")
        .await?
    else {
        return Ok("Could not retrieve aggregated scraping statistics.".into());
    };
    Ok(format!(
        "Aggregated Scraping Stats:\n  Total jobs found: {}\n  Total scraped: {}",
        num_or(d.get("jobsFound"), "0"),
        num_or(d.get("totalScrapedCount"), "0")
    ))
}

use serde_json::Value;

use super::{Args, Ctx, J, ToolResult, items};
use crate::api::{data, seg};
use crate::fmt::{date, num};

pub async fn get_subscription_status(ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx.api.get("/api/v2/subscriptions/status").await?;
    Ok(format!(
        "Subscription Status: {}",
        res.text("message").unwrap_or("Unknown")
    ))
}

pub async fn get_subscription_plans(ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx.api.get("/api/v2/subscriptions/plans").await?;
    let plans = items(&res);
    if plans.is_empty() {
        return Ok("No subscription plans available.".into());
    }
    let list: Vec<String> = plans
        .iter()
        .enumerate()
        .map(|(i, plan)| {
            let price = if plan.truthy("price") {
                format!(
                    "${}/{}",
                    num(&plan["price"]),
                    plan.text("interval").unwrap_or("month")
                )
            } else {
                "Free".into()
            };
            let features: Vec<String> = plan
                .arr("features")
                .iter()
                .map(|f| {
                    format!(
                        "    - {}",
                        f.as_str().map(str::to_string).unwrap_or_else(|| num(f))
                    )
                })
                .collect();
            format!(
                "{}. {} - {price}{}{}",
                i + 1,
                plan.str_of("name").unwrap_or("undefined"),
                plan.text("description")
                    .map(|d| format!("\n   {d}"))
                    .unwrap_or_default(),
                if features.is_empty() {
                    String::new()
                } else {
                    format!("\n{}", features.join("\n"))
                },
            )
        })
        .collect();
    Ok(format!("Available Plans:\n\n{}", list.join("\n\n")))
}

pub async fn check_feature_access(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let feature = a.req("feature_name");
    let res = ctx
        .api
        .get(&format!("/api/v2/subscriptions/features/{}", seg(feature)))
        .await?;
    let has = res.get("data").is_some_and(|d| d.truthy("hasAccess"));
    Ok(if has {
        format!("You have access to \"{feature}\".")
    } else {
        format!(
            "You do not have access to \"{feature}\".{}",
            res.text("message")
                .map(|m| format!(" Reason: {m}"))
                .unwrap_or_default()
        )
    })
}

pub async fn get_payment_history(ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx.api.get("/api/v2/subscriptions/payments").await?;
    let history = data(res)
        .map(|d| d.arr("subscriptionHistory").to_vec())
        .unwrap_or_default();
    if history.is_empty() {
        return Ok("No payment history found.".into());
    }
    let list: Vec<String> = history
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let amount = p
                .get("amount")
                .and_then(Value::as_f64)
                .map(|a| format!("${a:.2}"))
                .unwrap_or_else(|| "$NaN".into());
            let when = p
                .text("transactionDateOnUtc")
                .map(date)
                .unwrap_or_else(|| "Unknown date".into());
            format!(
                "{}. {amount} - {}\n   {when}{}",
                i + 1,
                p.text("status").unwrap_or("unknown"),
                p.text("description")
                    .map(|d| format!("\n   {d}"))
                    .unwrap_or_default()
            )
        })
        .collect();
    Ok(format!("Payment History:\n\n{}", list.join("\n\n")))
}

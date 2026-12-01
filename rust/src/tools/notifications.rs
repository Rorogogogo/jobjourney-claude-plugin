use super::{Args, Ctx, J, ToolResult, items};
use crate::api::{data, seg};
use crate::fmt::{datetime, js_f64, num, num_or};

pub async fn get_notifications(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let limit = js_f64(a.n_or("limit", 10.0));
    let res = ctx
        .api
        .get(&format!("/api/v2/notifications?page=1&pageSize={limit}"))
        .await?;
    let list = items(&res);
    if list.is_empty() {
        return Ok("No notifications.".into());
    }
    let text: Vec<String> = list
        .iter()
        .enumerate()
        .map(|(i, n)| {
            format!(
                "{} {}. {}\n   {}\n   ID: {}",
                if n.truthy("isRead") { "  " } else { "[!]" },
                i + 1,
                n.str_of("message").unwrap_or("undefined"),
                datetime(n.str_of("createdOnUtc").unwrap_or_default()),
                n.str_of("id").unwrap_or("undefined"),
            )
        })
        .collect();
    let unread = res
        .get("unreadCount")
        .filter(|v| !v.is_null())
        .map(|u| format!(" ({} unread)", num(u)))
        .unwrap_or_default();
    Ok(format!("Notifications{unread}:\n\n{}", text.join("\n\n")))
}

pub async fn mark_notifications_read(ctx: &Ctx<'_>) -> ToolResult {
    ctx.api.put("/api/v2/notifications/read-all", None).await?;
    Ok("All notifications marked as read.".into())
}

pub async fn get_unread_notification_count(ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx.api.get("/api/v2/notifications/count").await?;
    Ok(format!(
        "Unread notifications: {}",
        num_or(data(res).as_ref(), "0")
    ))
}

pub async fn mark_notification_read(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .put(
            &format!(
                "/api/v2/notifications/{}/read",
                seg(a.req("notification_id"))
            ),
            None,
        )
        .await?;
    Ok("Notification marked as read.".into())
}

pub async fn delete_notification(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .delete(&format!(
            "/api/v2/notifications/{}",
            seg(a.req("notification_id"))
        ))
        .await?;
    Ok("Notification deleted.".into())
}

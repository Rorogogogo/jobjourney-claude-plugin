use serde_json::{Map, Value, json};

use super::{Args, Ctx, J, ToolResult, items};
use crate::api::{data, error_code, seg};
use crate::fmt::{char_len, datetime, js_f64, num, take};

pub async fn get_community_comments(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let page = js_f64(a.n_or("page", 1.0));
    let limit = js_f64(a.n_or("limit", 10.0));
    let res = ctx
        .api
        .get(&format!("/api/v2/comments?page={page}&pageSize={limit}"))
        .await?;
    let comments = items(&res);
    if comments.is_empty() {
        return Ok("No community comments found.".into());
    }
    let list: Vec<String> = comments
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let replies = if c.truthy("replyCount") {
                format!(" ({} replies)", num(&c["replyCount"]))
            } else {
                String::new()
            };
            let content = c.str_of("content").unwrap_or_default();
            format!(
                "{}. {}{replies}\n   {}{}\n   {}\n   ID: {}",
                i + 1,
                c.text("authorDisplayName").unwrap_or("Anonymous"),
                take(content, 150),
                if char_len(content) > 150 { "..." } else { "" },
                datetime(c.str_of("createdOnUtc").unwrap_or_default()),
                c.str_of("id").unwrap_or("undefined"),
            )
        })
        .collect();
    let total = if res.truthy("totalCount") {
        num(&res["totalCount"])
    } else {
        comments.len().to_string()
    };
    Ok(format!(
        "Community Comments ({total} total):\n\n{}",
        list.join("\n\n")
    ))
}

pub async fn get_comment_thread(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let Some(thread) = ctx
        .api
        .get_data(&format!(
            "/api/v2/comments/{}/thread",
            seg(a.req("comment_id"))
        ))
        .await?
    else {
        return Ok("Comment thread not found.".into());
    };
    let replies: Vec<String> = thread
        .arr("replies")
        .iter()
        .enumerate()
        .map(|(i, r)| {
            format!(
                "  {}. {}: {}\n     {}",
                i + 1,
                r.text("authorDisplayName").unwrap_or("Anonymous"),
                r.str_of("content").unwrap_or_default(),
                datetime(r.str_of("createdOnUtc").unwrap_or_default())
            )
        })
        .collect();
    let replies = if replies.is_empty() {
        "  No replies".to_string()
    } else {
        replies.join("\n\n")
    };
    Ok([
        format!(
            "{}: {}",
            thread.text("authorDisplayName").unwrap_or("Anonymous"),
            thread.str_of("content").unwrap_or_default()
        ),
        format!(
            "Posted: {}",
            datetime(thread.str_of("createdOnUtc").unwrap_or_default())
        ),
        format!("\nReplies:\n{replies}"),
    ]
    .join("\n"))
}

pub async fn create_comment(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut body = Map::new();
    body.insert("content".into(), json!(a.req("content")));
    if let Some(p) = a.s("parent_id") {
        body.insert("parentId".into(), json!(p));
    }
    let res = ctx
        .api
        .post("/api/v2/comments", Some(&Value::Object(body)))
        .await?;
    if let Some(code) = error_code(&res) {
        return Ok(format!(
            "Failed to post comment: {}",
            res.text("message").unwrap_or(code)
        ));
    }
    let id = data(res).and_then(|d| d.text("id").map(str::to_string));
    Ok(format!(
        "Comment posted successfully.{}",
        id.map(|id| format!("\nComment ID: {id}"))
            .unwrap_or_default()
    ))
}

pub async fn update_comment(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .put(
            &format!("/api/v2/comments/{}", seg(a.req("comment_id"))),
            Some(&json!({ "content": a.req("content") })),
        )
        .await?;
    Ok("Comment updated successfully.".into())
}

pub async fn delete_comment(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .delete(&format!("/api/v2/comments/{}", seg(a.req("comment_id"))))
        .await?;
    Ok("Comment deleted successfully.".into())
}

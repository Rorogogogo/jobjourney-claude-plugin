use serde_json::{Map, Value, json};

use super::{Args, Ctx, J, ToolResult, data_list, items};
use crate::api::{data, error_code, q, seg};
use crate::fmt::{datetime, js_f64, lines, num, num_or, take};

pub async fn find_coffee_contacts(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut query = format!("page=1&pageSize={}", js_f64(a.n_or("limit", 10.0)));
    if let Some(s) = a.s("search") {
        query.push_str(&format!("&searchText={}", q(s)));
    }
    if let Some(s) = a.s("industry") {
        query.push_str(&format!("&industry={}", q(s)));
    }
    for topic in a.strings("help_topics").unwrap_or_default() {
        query.push_str(&format!("&helpTopics={}", q(topic)));
    }
    let page = ctx
        .api
        .get(&format!("/api/v2/coffee-chats/profiles?{query}"))
        .await?;
    let profiles = items(&page);
    if profiles.is_empty() {
        return Ok("No coffee chat contacts found matching your criteria.".into());
    }
    let list: Vec<String> = profiles
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let topics: Vec<&str> = p.arr("helpTopics").iter().filter_map(Value::as_str).collect();
            let topics = topics.join(", ");
            let years = if p.truthy("yearsExperience") { num(&p["yearsExperience"]) } else { "?".into() };
            format!(
                "{}. {}\n   {}\n   Industry: {} | Experience: {years} years\n   Can help with: {}\n   User ID: {}",
                i + 1,
                p.str_of("displayName").unwrap_or("undefined"),
                p.text("headline").unwrap_or("Professional"),
                p.text("industry").unwrap_or("N/A"),
                if topics.is_empty() { "General".to_string() } else { topics },
                p.str_of("userId").unwrap_or("undefined"),
            )
        })
        .collect();
    let total = if page.truthy("totalCount") {
        num(&page["totalCount"])
    } else {
        profiles.len().to_string()
    };
    Ok(format!(
        "Found {total} contact(s):\n\n{}",
        list.join("\n\n")
    ))
}

pub async fn send_coffee_chat_request(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx
        .api
        .post(
            "/api/v2/coffee-chats/requests",
            Some(&json!({ "receiverId": a.req("receiver_id"), "message": a.req("message") })),
        )
        .await?;
    Ok(match error_code(&res) {
        Some(code) => format!(
            "Failed to send request: {}",
            res.text("message").unwrap_or(code)
        ),
        None => {
            "Coffee chat request sent successfully! They'll be notified and can accept or decline."
                .into()
        }
    })
}

pub async fn get_coffee_chat_requests(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let direction = a.s("direction").unwrap_or("sent");
    let res = ctx
        .api
        .get(&format!("/api/v2/coffee-chats/requests/{}", seg(direction)))
        .await?;
    let requests = data_list(&res);
    if requests.is_empty() {
        return Ok(format!("No {direction} coffee chat requests found."));
    }
    let list: Vec<String> = requests
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let person = if direction == "sent" {
                r.text("receiverDisplayName")
            } else {
                r.text("senderDisplayName")
            };
            let scheduled = r
                .text("scheduledDateUtc")
                .map(|s| format!("\n   Scheduled: {}", datetime(s)))
                .unwrap_or_default();
            format!(
                "{}. {} - {}\n   Message: {}...{scheduled}\n   ID: {}",
                i + 1,
                person.unwrap_or("Unknown"),
                r.get("status")
                    .map(num)
                    .unwrap_or_else(|| "undefined".into()),
                take(r.str_of("message").unwrap_or_default(), 80),
                r.str_of("id").unwrap_or("undefined"),
            )
        })
        .collect();
    Ok(format!(
        "{} requests:\n\n{}",
        if direction == "sent" {
            "Sent"
        } else {
            "Received"
        },
        list.join("\n\n")
    ))
}

pub async fn get_my_coffee_profile(ctx: &Ctx<'_>) -> ToolResult {
    // A missing profile is an error answer; the TypeScript server turned any failure into this hint.
    let res = match ctx.api.get("/api/v2/coffee-chats/my-profile").await {
        Ok(res) => res,
        Err(_) => {
            return Ok(
                "No coffee chat profile found. Use update_coffee_profile to create one.".into(),
            );
        }
    };
    if error_code(&res).is_some() {
        return Ok("No coffee chat profile found. Use update_coffee_profile to create one.".into());
    }
    let Some(p) = data(res) else {
        return Ok("No coffee chat profile found.".into());
    };
    let topics: Vec<&str> = p
        .arr("helpTopics")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    Ok(lines(vec![
        Some("Coffee Chat Profile".into()),
        Some(format!("Name: {}", p.text("displayName").unwrap_or("N/A"))),
        p.text("headline").map(|v| format!("Headline: {v}")),
        p.text("bio").map(|v| format!("Bio: {v}")),
        p.text("industry").map(|v| format!("Industry: {v}")),
        (!topics.is_empty()).then(|| format!("Help Topics: {}", topics.join(", "))),
        p.truthy("yearsExperience")
            .then(|| format!("Experience: {} years", num(&p["yearsExperience"]))),
        Some(format!(
            "Available: {}",
            if p.get("isAvailable") == Some(&Value::Bool(false)) {
                "No"
            } else {
                "Yes"
            }
        )),
    ]))
}

pub async fn update_coffee_profile(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut body = Map::new();
    for (key, arg) in [
        ("headline", "headline"),
        ("bio", "bio"),
        ("industry", "industry"),
    ] {
        if let Some(v) = a.s(arg) {
            body.insert(key.into(), json!(v));
        }
    }
    if let Some(v) = a.v("help_topics") {
        body.insert("helpTopics".into(), v.clone());
    }
    if let Some(v) = a.v("years_experience") {
        body.insert("yearsExperience".into(), v.clone());
    }
    if let Some(v) = a.v("is_available") {
        body.insert("isAvailable".into(), v.clone());
    }
    let res = ctx
        .api
        .post(
            "/api/v2/coffee-chats/my-profile",
            Some(&Value::Object(body)),
        )
        .await?;
    Ok(match error_code(&res) {
        Some(code) => format!(
            "Failed to update coffee profile: {}",
            res.text("message").unwrap_or(code)
        ),
        None => "Coffee chat profile updated successfully.".into(),
    })
}

pub async fn delete_coffee_profile(ctx: &Ctx<'_>) -> ToolResult {
    ctx.api.delete("/api/v2/coffee-chats/my-profile").await?;
    Ok("Coffee chat profile deleted successfully.".into())
}

pub async fn respond_coffee_chat(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let action = a.req("action");
    ctx.api
        .put(
            &format!("/api/v2/coffee-chats/requests/{}", seg(a.req("request_id"))),
            Some(&json!({ "action": action })),
        )
        .await?;
    Ok(format!(
        "Coffee chat request {} successfully.",
        if action == "accept" {
            "accepted"
        } else {
            "declined"
        }
    ))
}

pub async fn get_coffee_chat_messages(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let res = ctx
        .api
        .get(&format!(
            "/api/v2/coffee-chats/requests/{}/messages",
            seg(a.req("request_id"))
        ))
        .await?;
    let messages = data_list(&res);
    if messages.is_empty() {
        return Ok("No messages in this conversation yet.".into());
    }
    let list: Vec<String> = messages
        .iter()
        .map(|m| {
            format!(
                "[{}] {}: {}",
                datetime(m.str_of("createdOnUtc").unwrap_or_default()),
                m.text("senderDisplayName").unwrap_or("Unknown"),
                m.str_of("content").unwrap_or_default()
            )
        })
        .collect();
    Ok(format!("Chat messages:\n\n{}", list.join("\n")))
}

pub async fn send_coffee_chat_message(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .post(
            &format!(
                "/api/v2/coffee-chats/requests/{}/messages",
                seg(a.req("request_id"))
            ),
            Some(&json!({ "content": a.req("content") })),
        )
        .await?;
    Ok("Message sent successfully.".into())
}

pub async fn get_coffee_chat_stats(ctx: &Ctx<'_>) -> ToolResult {
    let Some(s) = ctx.api.get_data("/api/v2/coffee-chats/stats").await? else {
        return Ok("Could not retrieve coffee chat statistics.".into());
    };
    Ok([
        "Coffee Chat Statistics".to_string(),
        format!("Sent: {}", num_or(s.get("totalSent"), "0")),
        format!("Received: {}", num_or(s.get("totalReceived"), "0")),
        format!("Accepted: {}", num_or(s.get("accepted"), "0")),
        format!("Declined: {}", num_or(s.get("declined"), "0")),
        format!("Pending: {}", num_or(s.get("pending"), "0")),
    ]
    .join("\n"))
}

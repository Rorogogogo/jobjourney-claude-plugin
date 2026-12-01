use serde_json::{Map, Value, json};

use super::{Args, Ctx, J, ToolResult};
use crate::api::seg;
use crate::fmt::{lines, take};

fn listed(items: Vec<String>, empty: &str) -> String {
    if items.is_empty() {
        empty.to_string()
    } else {
        items.join("\n")
    }
}

pub async fn get_profile(ctx: &Ctx<'_>) -> ToolResult {
    let p = ctx.api.get_data("/api/v2/profile").await?;
    let Some(p) = p.filter(|p| p.text("firstName").is_some() || p.text("email").is_some()) else {
        return Ok("Could not retrieve profile.".into());
    };
    let skills: Vec<&str> = p
        .arr("skills")
        .iter()
        .filter_map(|s| s.str_of("name"))
        .collect();
    let skills = if skills.is_empty() {
        "None listed".to_string()
    } else {
        skills.join(", ")
    };
    let employment = p
        .arr("employmentHistory")
        .iter()
        .map(|e| {
            let span = e
                .text("startDate")
                .map(|s| {
                    format!(
                        " ({s}{})",
                        e.text("endDate")
                            .map(|end| format!(" - {end}"))
                            .unwrap_or(" - Present".into())
                    )
                })
                .unwrap_or_default();
            format!(
                "  - {} at {}{span}",
                e.str_of("title").unwrap_or("undefined"),
                e.str_of("companyName").unwrap_or("undefined")
            )
        })
        .collect();
    let education = p
        .arr("education")
        .iter()
        .map(|e| {
            format!(
                "  - {}{} - {}",
                e.str_of("degree").unwrap_or("undefined"),
                e.text("fieldOfStudy")
                    .map(|f| format!(" in {f}"))
                    .unwrap_or_default(),
                e.str_of("institution").unwrap_or("undefined")
            )
        })
        .collect();
    let projects = p
        .arr("projects")
        .iter()
        .map(|pr| {
            format!(
                "  - {}{}",
                pr.str_of("name").unwrap_or("undefined"),
                pr.text("description")
                    .map(|d| format!(": {}", take(d, 80)))
                    .unwrap_or_default()
            )
        })
        .collect();
    let name = format!(
        "{} {}",
        p.str_of("firstName").unwrap_or_default(),
        p.str_of("lastName").unwrap_or_default()
    );
    Ok(lines(vec![
        Some(name.trim().to_string()),
        p.text("title").map(str::to_string),
        p.text("email").map(|v| format!("Email: {v}")),
        p.text("location").map(|v| format!("Location: {v}")),
        p.text("bio").map(|v| format!("\nBio: {v}")),
        Some(format!("\nSkills: {skills}")),
        Some(format!(
            "\nExperience:\n{}",
            listed(employment, "  None listed")
        )),
        Some(format!(
            "\nEducation:\n{}",
            listed(education, "  None listed")
        )),
        Some(format!(
            "\nProjects:\n{}",
            listed(projects, "  None listed")
        )),
    ]))
}

const BASIC: [(&str, &str); 5] = [
    ("firstName", "first_name"),
    ("lastName", "last_name"),
    ("headline", "headline"),
    ("bio", "bio"),
    ("location", "location"),
];

fn basic_fields(a: &Args<'_>, body: &mut Map<String, Value>) {
    for (key, arg) in BASIC {
        if let Some(v) = a.s(arg) {
            body.insert(key.into(), json!(v));
        }
    }
}

pub async fn update_profile_basic(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut body = Map::new();
    basic_fields(a, &mut body);
    ctx.api
        .put("/api/v2/profile/basic", Some(&Value::Object(body)))
        .await?;
    Ok("Basic profile information updated successfully.".into())
}

/// PUT `/api/v2/profile/<route>` with `{ <key>: args.<key> }`.
pub async fn put_section(
    a: &Args<'_>,
    ctx: &Ctx<'_>,
    route: &str,
    key: &str,
    done: &str,
) -> ToolResult {
    let mut body = Map::new();
    if let Some(v) = a.v(key) {
        body.insert(key.into(), v.clone());
    }
    ctx.api
        .put(
            &format!("/api/v2/profile/{route}"),
            Some(&Value::Object(body)),
        )
        .await?;
    Ok(done.into())
}

pub async fn update_full_profile(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let mut body = Map::new();
    basic_fields(a, &mut body);
    for key in [
        "skills",
        "employments",
        "educations",
        "projects",
        "references",
    ] {
        if let Some(v) = a.v(key) {
            body.insert(key.into(), v.clone());
        }
    }
    ctx.api
        .put("/api/v2/profile/full", Some(&Value::Object(body)))
        .await?;
    Ok("Full profile updated successfully.".into())
}

pub async fn get_public_portfolio(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let id = a.req("identifier");
    let Some(p) = ctx
        .api
        .get_data(&format!("/api/v2/portfolios/{}", seg(id)))
        .await?
    else {
        return Ok("Portfolio not found.".into());
    };
    let skills: Vec<&str> = p
        .arr("skills")
        .iter()
        .filter_map(|s| s.str_of("name"))
        .collect();
    let skills = if skills.is_empty() {
        "None listed".to_string()
    } else {
        skills.join(", ")
    };
    let employment = p
        .arr("employments")
        .iter()
        .map(|e| {
            format!(
                "  - {} at {}",
                e.str_of("title").unwrap_or("undefined"),
                e.str_of("companyName").unwrap_or("undefined")
            )
        })
        .collect();
    let education = p
        .arr("educations")
        .iter()
        .map(|e| {
            format!(
                "  - {} - {}",
                e.str_of("degree").unwrap_or("undefined"),
                e.str_of("institution").unwrap_or("undefined")
            )
        })
        .collect();
    let projects = p
        .arr("projects")
        .iter()
        .map(|pr| {
            format!(
                "  - {}{}{}",
                pr.str_of("name").unwrap_or("undefined"),
                pr.text("description")
                    .map(|d| format!(": {}", take(d, 80)))
                    .unwrap_or_default(),
                pr.text("url")
                    .map(|u| format!(" ({u})"))
                    .unwrap_or_default()
            )
        })
        .collect();
    Ok(lines(vec![
        Some(format!(
            "Portfolio: {}",
            p.text("displayName").unwrap_or(id)
        )),
        p.text("headline").map(str::to_string),
        p.text("bio").map(|b| format!("\n{b}")),
        Some(format!("\nSkills: {skills}")),
        Some(format!(
            "\nExperience:\n{}",
            listed(employment, "  None listed")
        )),
        Some(format!(
            "\nEducation:\n{}",
            listed(education, "  None listed")
        )),
        Some(format!(
            "\nProjects:\n{}",
            listed(projects, "  None listed")
        )),
    ]))
}

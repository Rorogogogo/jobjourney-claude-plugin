use serde_json::json;

use super::{Args, Ctx, J, ToolError, ToolResult, items};
use crate::api::{data, error_code, seg};
use crate::fmt::{date, lines};

pub async fn get_documents(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let kind = a.s("type").unwrap_or("all");
    let mut out: Vec<String> = Vec::new();
    if kind == "all" || kind == "cvs" {
        let page = ctx.api.get("/api/v2/documents/cvs").await?;
        let cvs = items(&page);
        if cvs.is_empty() {
            out.push("CVs: None".into());
        } else {
            out.push("CVs:".into());
            for (i, cv) in cvs.iter().enumerate() {
                out.push(format!(
                    "  {}. {}{} ({})\n     ID: {}\n     File: {}",
                    i + 1,
                    cv.str_of("name").unwrap_or_default(),
                    if cv.truthy("isPrimary") {
                        " [PRIMARY]"
                    } else {
                        ""
                    },
                    date(cv.str_of("createdOnUtc").unwrap_or_default()),
                    cv.str_of("id").unwrap_or_default(),
                    cv.str_of("fileUrl").unwrap_or("n/a"),
                ));
            }
        }
    }
    if kind == "all" || kind == "cover-letters" {
        let page = ctx.api.get("/api/v2/documents/cover-letters").await?;
        let letters = items(&page);
        if letters.is_empty() {
            out.push("\nCover Letters: None".into());
        } else {
            out.push("\nCover Letters:".into());
            for (i, cl) in letters.iter().enumerate() {
                out.push(format!(
                    "  {}. {} ({})\n     ID: {}",
                    i + 1,
                    cl.str_of("name").unwrap_or_default(),
                    date(cl.str_of("createdOnUtc").unwrap_or_default()),
                    cl.str_of("id").unwrap_or_default(),
                ));
            }
        }
    }
    Ok(out.join("\n"))
}

pub async fn get_document(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let Some(doc) = ctx
        .api
        .get_data(&format!("/api/v2/documents/{}", seg(a.req("document_id"))))
        .await?
    else {
        return Ok("Document not found.".into());
    };
    Ok(lines(vec![
        Some(format!(
            "Document: {}",
            doc.str_of("name").unwrap_or_default()
        )),
        doc.text("type").map(|v| format!("Type: {v}")),
        Some(format!(
            "Created: {}",
            date(doc.str_of("createdOnUtc").unwrap_or_default())
        )),
        doc.text("updatedOnUtc")
            .map(|v| format!("Updated: {}", date(v))),
        doc.text("content").map(|v| format!("\nContent:\n{v}")),
        Some(format!("ID: {}", doc.str_of("id").unwrap_or_default())),
    ]))
}

pub async fn delete_document(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .delete(&format!("/api/v2/documents/{}", seg(a.req("document_id"))))
        .await?;
    Ok("Document deleted successfully.".into())
}

pub async fn rename_document(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    ctx.api
        .put(
            &format!("/api/v2/documents/{}/name", seg(a.req("document_id"))),
            Some(&json!({ "name": a.req("name") })),
        )
        .await?;
    Ok(format!(
        "Document renamed to \"{}\" successfully.",
        a.req("name")
    ))
}

pub async fn set_default_cv(a: &Args<'_>, ctx: &Ctx<'_>) -> ToolResult {
    let id = a.req("document_id");
    let res = ctx
        .api
        .put(&format!("/api/v2/documents/{}/primary", seg(id)), None)
        .await?;
    if error_code(&res).is_some() {
        return Err(ToolError(
            res.text("message")
                .unwrap_or("Failed to set primary CV")
                .to_string(),
        ));
    }
    let name = data(res)
        .and_then(|d| d.text("name").map(str::to_string))
        .unwrap_or_else(|| id.to_string());
    Ok(
        serde_json::to_string(&json!({ "success": true, "documentName": name }))
            .unwrap_or_default(),
    )
}

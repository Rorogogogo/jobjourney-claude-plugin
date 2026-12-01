//! Tool handlers. Each returns the text the TypeScript server returned for the same call.

use serde_json::{Map, Value};

use crate::api::{Api, ApiError};
use crate::desktop::Desktop;
use crate::progress::Progress;

mod ai;
mod analytics;
pub mod applications;
mod coffee_chat;
mod comments;
mod cv;
mod dashboard;
mod documents;
mod jobs;
mod local;
mod notifications;
mod profile;
mod scraping;
mod subscription;

pub const STATUS_TEXT: [&str; 7] = [
    "Expired",
    "Saved",
    "Applied",
    "Initial Interview",
    "Final Interview",
    "Offered",
    "Rejected",
];

pub fn status_code(name: &str) -> Option<u8> {
    Some(match name {
        "expired" => 0,
        "saved" => 1,
        "applied" => 2,
        "initial_interview" => 3,
        "final_interview" => 4,
        "offered" => 5,
        "rejected" => 6,
        _ => return None,
    })
}

/// `STATUS_TEXT[parseInt(status)] || status`.
pub fn status_text(status: &Value) -> String {
    let n = match status {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    };
    n.filter(|n| n.fract() == 0.0 && (0.0..7.0).contains(n))
        .map(|n| STATUS_TEXT[n as usize].to_string())
        .unwrap_or_else(|| crate::fmt::num(status))
}

pub struct Ctx<'a> {
    pub api: &'a Api,
    pub desktop: &'a Desktop,
    pub progress: Progress,
    pub ct: tokio_util::sync::CancellationToken,
}

/// A tool's failure. The server reports it as `Tool '<name>' execution failed: <message>`.
#[derive(Debug)]
pub struct ToolError(pub String);

impl From<ApiError> for ToolError {
    fn from(e: ApiError) -> Self {
        ToolError(e.0)
    }
}

impl From<String> for ToolError {
    fn from(e: String) -> Self {
        ToolError(e)
    }
}

impl From<&str> for ToolError {
    fn from(e: &str) -> Self {
        ToolError(e.to_string())
    }
}

pub type ToolResult = Result<String, ToolError>;

/// Validated arguments, read the way the TypeScript handlers read them.
pub struct Args<'a>(pub &'a Map<String, Value>);

impl<'a> Args<'a> {
    /// A string argument that is present and not empty (`if (args.x)`).
    pub fn s(&self, name: &str) -> Option<&'a str> {
        self.0
            .get(name)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    }

    /// A required string argument (the schema already checked it).
    pub fn req(&self, name: &str) -> &'a str {
        self.0.get(name).and_then(Value::as_str).unwrap_or_default()
    }

    pub fn n(&self, name: &str) -> Option<f64> {
        self.0.get(name).and_then(Value::as_f64)
    }

    /// A number argument that is present and not zero (`args.x || fallback`).
    pub fn n_or(&self, name: &str, fallback: f64) -> f64 {
        self.n(name).filter(|n| *n != 0.0).unwrap_or(fallback)
    }

    pub fn b(&self, name: &str) -> Option<bool> {
        self.0.get(name).and_then(Value::as_bool)
    }

    pub fn v(&self, name: &str) -> Option<&'a Value> {
        self.0.get(name).filter(|v| !v.is_null())
    }

    pub fn strings(&self, name: &str) -> Option<Vec<&'a str>> {
        self.0
            .get(name)
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
    }
}

/// Runs the tool `name`. `None` when no such tool exists.
pub async fn call(name: &str, args: &Map<String, Value>, ctx: &Ctx<'_>) -> Option<ToolResult> {
    let a = Args(args);
    let result = match name {
        // Jobs
        "save_job" => jobs::save_job(&a, ctx).await,
        "get_jobs" => jobs::get_jobs(&a, ctx).await,
        "get_job_details" => jobs::get_job_details(&a, ctx).await,
        "update_job_status" => jobs::update_job_status(&a, ctx).await,
        "delete_job" => jobs::delete_job(&a, ctx).await,
        "star_job" => jobs::star_job(&a, ctx).await,
        "add_job_note" => jobs::add_job_note(&a, ctx).await,
        "update_job_note" => jobs::update_job_note(&a, ctx).await,
        "delete_job_note" => jobs::delete_job_note(&a, ctx).await,
        "get_job_evaluation" => jobs::get_job_evaluation(&a, ctx).await,
        "get_job_cover_letter" => jobs::get_job_cover_letter(&a, ctx).await,
        "bulk_update_jobs" => jobs::bulk_update_jobs(&a, ctx).await,
        // Dashboard
        "get_dashboard_stats" => dashboard::get_dashboard_stats(ctx).await,
        // AI and CV
        "evaluate_job_fit" => ai::evaluate_job_fit(&a, ctx).await,
        "generate_cover_letter" => ai::generate_cover_letter(&a, ctx).await,
        "generate_coffee_chat_suggestions" => ai::generate_coffee_chat_suggestions(&a, ctx).await,
        "generate_cv" => cv::generate_cv(&a, ctx).await,
        "generate_and_store_cv" => cv::generate_and_store_cv(&a, ctx).await,
        // Profile
        "get_profile" => profile::get_profile(ctx).await,
        "update_profile_basic" => profile::update_profile_basic(&a, ctx).await,
        "update_profile_skills" => {
            profile::put_section(&a, ctx, "skills", "skills", "Skills updated successfully.").await
        }
        "update_profile_employment" => {
            profile::put_section(
                &a,
                ctx,
                "employment",
                "employments",
                "Employment history updated successfully.",
            )
            .await
        }
        "update_profile_education" => {
            profile::put_section(
                &a,
                ctx,
                "education",
                "educations",
                "Education history updated successfully.",
            )
            .await
        }
        "update_profile_projects" => {
            profile::put_section(
                &a,
                ctx,
                "projects",
                "projects",
                "Projects updated successfully.",
            )
            .await
        }
        "update_profile_references" => {
            profile::put_section(
                &a,
                ctx,
                "references",
                "references",
                "References updated successfully.",
            )
            .await
        }
        "update_full_profile" => profile::update_full_profile(&a, ctx).await,
        "get_public_portfolio" => profile::get_public_portfolio(&a, ctx).await,
        // Documents
        "get_documents" => documents::get_documents(&a, ctx).await,
        "get_document" => documents::get_document(&a, ctx).await,
        "delete_document" => documents::delete_document(&a, ctx).await,
        "rename_document" => documents::rename_document(&a, ctx).await,
        "set_default_cv" => documents::set_default_cv(&a, ctx).await,
        // Coffee chat
        "find_coffee_contacts" => coffee_chat::find_coffee_contacts(&a, ctx).await,
        "send_coffee_chat_request" => coffee_chat::send_coffee_chat_request(&a, ctx).await,
        "get_coffee_chat_requests" => coffee_chat::get_coffee_chat_requests(&a, ctx).await,
        "get_my_coffee_profile" => coffee_chat::get_my_coffee_profile(ctx).await,
        "update_coffee_profile" => coffee_chat::update_coffee_profile(&a, ctx).await,
        "delete_coffee_profile" => coffee_chat::delete_coffee_profile(ctx).await,
        "respond_coffee_chat" => coffee_chat::respond_coffee_chat(&a, ctx).await,
        "get_coffee_chat_messages" => coffee_chat::get_coffee_chat_messages(&a, ctx).await,
        "send_coffee_chat_message" => coffee_chat::send_coffee_chat_message(&a, ctx).await,
        "get_coffee_chat_stats" => coffee_chat::get_coffee_chat_stats(ctx).await,
        // Community
        "get_community_comments" => comments::get_community_comments(&a, ctx).await,
        "get_comment_thread" => comments::get_comment_thread(&a, ctx).await,
        "create_comment" => comments::create_comment(&a, ctx).await,
        "update_comment" => comments::update_comment(&a, ctx).await,
        "delete_comment" => comments::delete_comment(&a, ctx).await,
        // Notifications
        "get_notifications" => notifications::get_notifications(&a, ctx).await,
        "mark_notifications_read" => notifications::mark_notifications_read(ctx).await,
        "get_unread_notification_count" => notifications::get_unread_notification_count(ctx).await,
        "mark_notification_read" => notifications::mark_notification_read(&a, ctx).await,
        "delete_notification" => notifications::delete_notification(&a, ctx).await,
        // Subscription
        "get_subscription_status" => subscription::get_subscription_status(ctx).await,
        "get_subscription_plans" => subscription::get_subscription_plans(ctx).await,
        "check_feature_access" => subscription::check_feature_access(&a, ctx).await,
        "get_payment_history" => subscription::get_payment_history(ctx).await,
        // Scraping statistics and analytics
        "get_scraping_stats" => scraping::get_scraping_stats(ctx).await,
        "get_scraping_stats_aggregated" => scraping::get_scraping_stats_aggregated(ctx).await,
        "get_portfolio_visits" => analytics::get_portfolio_visits(ctx).await,
        "get_portfolio_analytics" => analytics::get_portfolio_analytics(&a, ctx).await,
        // Applications
        "list_application_candidates" => applications::list_application_candidates(&a, ctx).await,
        "get_application_context" => applications::get_application_context(&a, ctx).await,
        "record_application_outcome" => applications::record_application_outcome(&a, ctx).await,
        // Local discovery and lifecycle
        "check_for_updates" => local::check_for_updates().await,
        name if local::FORWARDED.contains(&name) => local::forward(name, args, ctx).await,
        _ => return None,
    };
    Some(result)
}

/// Field access on API JSON.
pub trait J {
    fn str_of(&self, key: &str) -> Option<&str>;
    fn text(&self, key: &str) -> Option<&str>;
    fn arr(&self, key: &str) -> &[Value];
    fn truthy(&self, key: &str) -> bool;
}

impl J for Value {
    fn str_of(&self, key: &str) -> Option<&str> {
        self.get(key).and_then(Value::as_str)
    }

    /// A string field that is present and not empty (JavaScript truthiness).
    fn text(&self, key: &str) -> Option<&str> {
        self.str_of(key).filter(|s| !s.is_empty())
    }

    fn arr(&self, key: &str) -> &[Value] {
        self.get(key)
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[])
    }

    fn truthy(&self, key: &str) -> bool {
        match self.get(key) {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
            Some(Value::String(s)) => !s.is_empty(),
            Some(_) => true,
        }
    }
}

/// `data.items || []` of a page.
pub fn items(page: &Value) -> &[Value] {
    page.arr("items")
}

/// `data.data || []` when `data` is a list.
pub fn data_list(envelope: &Value) -> &[Value] {
    envelope.arr("data")
}

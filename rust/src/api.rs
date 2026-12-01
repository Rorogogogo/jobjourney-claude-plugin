//! The JobJourney API, as the tools call it: `/api/v2` routes, signed in with the user's API key.

use std::time::Duration;

use reqwest::{Method, header};
use serde_json::Value;

/// The local API's port; the hosted API is `https://server.jobjourney.me`.
pub const DEFAULT_API_URL: &str = "http://localhost:5015";

/// A failed call, worded for the person reading the tool result.
#[derive(Debug, Clone, PartialEq)]
pub struct ApiError(pub String);

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ApiError {}

#[derive(Clone)]
pub struct Api {
    http: reqwest::Client,
    base: String,
    api_key: Option<String>,
}

impl Api {
    pub fn new(base: impl Into<String>, api_key: Option<String>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            // AI routes (cover letters, CVs) can take a while.
            .timeout(Duration::from_secs(180))
            .user_agent(format!("jobjourney-mcp/{}", crate::VERSION))
            .build()
            .expect("HTTP client");
        let base = base.into().trim_end_matches('/').to_string();
        Self {
            http,
            base,
            api_key: api_key.filter(|k| !k.trim().is_empty()),
        }
    }

    pub fn from_env() -> Self {
        let base = std::env::var("JOBJOURNEY_API_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_API_URL.to_string());
        Self::new(base, std::env::var("JOBJOURNEY_API_KEY").ok())
    }

    pub fn base_url(&self) -> &str {
        &self.base
    }

    pub fn api_key(&self) -> Option<&str> {
        self.api_key.as_deref()
    }

    fn request(&self, method: Method, endpoint: &str) -> reqwest::RequestBuilder {
        let mut req = self
            .http
            .request(method, format!("{}{}", self.base, endpoint));
        if let Some(key) = &self.api_key {
            req = req.header("X-API-Key", key);
        }
        req
    }

    pub async fn get(&self, endpoint: &str) -> Result<Value, ApiError> {
        self.send(
            self.request(Method::GET, endpoint)
                .header(header::CONTENT_TYPE, "application/json"),
        )
        .await
    }

    pub async fn delete(&self, endpoint: &str) -> Result<Value, ApiError> {
        self.send(
            self.request(Method::DELETE, endpoint)
                .header(header::CONTENT_TYPE, "application/json"),
        )
        .await
    }

    pub async fn post(&self, endpoint: &str, body: Option<&Value>) -> Result<Value, ApiError> {
        self.send(with_body(self.request(Method::POST, endpoint), body))
            .await
    }

    pub async fn put(&self, endpoint: &str, body: Option<&Value>) -> Result<Value, ApiError> {
        self.send(with_body(self.request(Method::PUT, endpoint), body))
            .await
    }

    /// A multipart form POST. Answers the status and the raw body: callers word their own failure.
    pub async fn post_form(
        &self,
        endpoint: &str,
        form: reqwest::multipart::Form,
    ) -> Result<(u16, String), ApiError> {
        let response = self
            .request(Method::POST, endpoint)
            .multipart(form)
            .send()
            .await
            .map_err(transport_error)?;
        let status = response.status().as_u16();
        let text = response.text().await.map_err(transport_error)?;
        Ok((status, text))
    }

    /// The payload of an answer: every `/api/v2` response carries it under `data`.
    pub async fn get_data(&self, endpoint: &str) -> Result<Option<Value>, ApiError> {
        Ok(data(self.get(endpoint).await?))
    }

    async fn send(&self, req: reqwest::RequestBuilder) -> Result<Value, ApiError> {
        let response = req.send().await.map_err(transport_error)?;
        let status = response.status();
        let text = response.text().await.map_err(transport_error)?;
        if !status.is_success() {
            return Err(ApiError(describe_failure(status.as_u16(), &text)));
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text).map_err(|_| {
            ApiError(format!(
                "API answered {status} with a body that is not JSON: {}",
                clip(&text, 200)
            ))
        })
    }
}

fn with_body(req: reqwest::RequestBuilder, body: Option<&Value>) -> reqwest::RequestBuilder {
    let req = req.header(header::CONTENT_TYPE, "application/json");
    match body {
        Some(body) => req.body(body.to_string()),
        None => req,
    }
}

fn transport_error(error: reqwest::Error) -> ApiError {
    if error.is_timeout() {
        return ApiError("The JobJourney API did not answer in time.".into());
    }
    if error.is_connect() {
        return ApiError(format!(
            "Could not reach the JobJourney API ({}). Check JOBJOURNEY_API_URL and your connection.",
            error
                .url()
                .map(|u| u.origin().ascii_serialization())
                .unwrap_or_default()
        ));
    }
    ApiError(format!(
        "Request to the JobJourney API failed: {}",
        error.without_url()
    ))
}

/// A failed call's message: the API's own (`{ errorCode, message }`) when it sent one.
pub fn describe_failure(status: u16, body: &str) -> String {
    if let Ok(Value::Object(envelope)) = serde_json::from_str::<Value>(body)
        && let Some(message) = envelope
            .get("message")
            .and_then(Value::as_str)
            .filter(|m| !m.is_empty())
    {
        return match envelope
            .get("errorCode")
            .and_then(Value::as_str)
            .filter(|c| !c.is_empty())
        {
            Some(code) => format!("{message} ({code})"),
            None => message.to_string(),
        };
    }
    format!("API error {status}: {body}")
}

/// `data` of an envelope, `None` when absent or null.
pub fn data(envelope: Value) -> Option<Value> {
    match envelope {
        Value::Object(mut map) => map.remove("data").filter(|v| !v.is_null()),
        _ => None,
    }
}

/// The envelope's `errorCode`, when set.
pub fn error_code(envelope: &Value) -> Option<&str> {
    envelope
        .get("errorCode")
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty())
}

pub fn clip(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

/// A query value from user input, encoded as `URLSearchParams` does (space as `+`).
pub fn q(value: &str) -> String {
    urlencoding::encode(value).replace("%20", "+")
}

/// A path segment from user input.
pub fn seg(value: &str) -> String {
    urlencoding::encode(value).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_uses_the_envelope_message() {
        assert_eq!(
            describe_failure(
                404,
                r#"{"errorCode":"NOT_FOUND","message":"Job not found"}"#
            ),
            "Job not found (NOT_FOUND)"
        );
        assert_eq!(describe_failure(400, r#"{"message":"Bad"}"#), "Bad");
        assert_eq!(describe_failure(502, "gateway"), "API error 502: gateway");
    }

    #[test]
    fn data_ignores_null() {
        assert_eq!(data(serde_json::json!({"data": null})), None);
        assert_eq!(
            data(serde_json::json!({"data": 3})),
            Some(serde_json::json!(3))
        );
    }
}

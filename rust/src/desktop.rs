//! The desktop service: the one local process that owns discovery, the browser helper, schedules
//! and the local SQLite database. Every session's MCP server forwards those tools to it over
//! loopback HTTP, so no session process loads a browser or a database.
//!
//! The service writes `~/.jobjourney/desktop.json` (port, token, pid, version; readable by the
//! user only) once it listens. When no live service answers, the first session starts one.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio_util::sync::CancellationToken;

use crate::progress::Progress;

#[derive(Debug, Deserialize, Clone)]
pub struct Endpoint {
    pub port: u16,
    pub token: String,
}

/// How to start the service: written by `npx jobjourney-claude-plugin install`.
#[derive(Debug, Deserialize, Default)]
struct Install {
    node: Option<String>,
    #[serde(rename = "desktopEntry")]
    desktop_entry: Option<String>,
}

pub struct Desktop {
    data_dir: PathBuf,
    http: reqwest::Client,
    env: Vec<(String, String)>,
}

pub fn data_dir() -> PathBuf {
    let home = std::env::var_os("JOBJOURNEY_HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .or_else(home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".jobjourney")
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let var = "USERPROFILE";
    #[cfg(not(windows))]
    let var = "HOME";
    std::env::var_os(var)
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
}

impl Desktop {
    pub fn new(data_dir: PathBuf, env: Vec<(String, String)>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(2))
            .no_proxy()
            .build()
            .expect("HTTP client");
        Self {
            data_dir,
            http,
            env,
        }
    }

    fn read_endpoint(&self) -> Option<Endpoint> {
        let raw = std::fs::read_to_string(self.data_dir.join("desktop.json")).ok()?;
        serde_json::from_str(&raw).ok()
    }

    async fn healthy(&self, ep: &Endpoint) -> bool {
        let url = format!("http://127.0.0.1:{}/v1/health", ep.port);
        match self
            .http
            .get(url)
            .bearer_auth(&ep.token)
            .timeout(Duration::from_secs(2))
            .send()
            .await
        {
            Ok(r) => r.status().is_success(),
            Err(_) => false,
        }
    }

    /// A live service, started if needed.
    pub async fn endpoint(&self) -> Result<Endpoint, String> {
        if let Some(ep) = self.read_endpoint()
            && self.healthy(&ep).await
        {
            return Ok(ep);
        }
        self.start()?;
        // Node plus the service's own start-up: give it a moment.
        for _ in 0..60 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if let Some(ep) = self.read_endpoint()
                && self.healthy(&ep).await
            {
                return Ok(ep);
            }
        }
        Err("The JobJourney desktop service did not start. Run `npx -y jobjourney-claude-plugin install` again, \
             or start it with `npx -y jobjourney-claude-plugin desktop` to see why."
            .into())
    }

    fn start(&self) -> Result<(), String> {
        let install: Install = std::fs::read_to_string(self.data_dir.join("install.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        let entry = std::env::var("JOBJOURNEY_DESKTOP_ENTRY")
            .ok()
            .filter(|e| !e.is_empty())
            .or(install.desktop_entry);
        let Some(entry) = entry.filter(|e| Path::new(e).exists()) else {
            return Err(
                "Local discovery needs the JobJourney desktop service, which is not installed. \
                        Run `npx -y jobjourney-claude-plugin install`."
                    .into(),
            );
        };
        // The Node that ran the installer, unless it has gone (a Node upgrade): then the one on PATH.
        let node = std::env::var("JOBJOURNEY_NODE")
            .ok()
            .filter(|n| !n.is_empty())
            .or(install.node.filter(|n| Path::new(n).exists()))
            .unwrap_or_else(|| "node".into());

        let mut cmd = std::process::Command::new(&node);
        cmd.arg(&entry)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        for (k, v) in &self.env {
            cmd.env(k, v);
        }
        detach(&mut cmd);
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start the desktop service with {node}: {e}"))?;
        // Reap it if it exits while this session lives; it normally outlives the session.
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }

    /// Runs `tool` in the desktop service, relaying its progress. Cancelling drops the request.
    pub async fn call(
        &self,
        tool: &str,
        args: &Map<String, Value>,
        progress: &Progress,
        ct: &CancellationToken,
    ) -> Result<String, String> {
        let ep = self.endpoint().await?;
        let url = format!("http://127.0.0.1:{}/v1/tools/{tool}", ep.port);
        let env = |k: &str| {
            self.env
                .iter()
                .find(|(name, _)| name == k)
                .map(|(_, v)| v.as_str())
        };
        let mut body = json!({ "arguments": args });
        // The service sends scrape results to this session's account.
        if let (Some(url), Some(key)) = (env("JOBJOURNEY_API_URL"), env("JOBJOURNEY_API_KEY")) {
            body["credentials"] = json!({ "apiUrl": url, "apiKey": key });
        }
        let send = self
            .http
            .post(url)
            .bearer_auth(&ep.token)
            .json(&body)
            .send();
        let mut response = tokio::select! {
            r = send => r.map_err(|e| format!("The desktop service did not answer: {}", e.without_url()))?,
            _ = ct.cancelled() => return Err("Cancelled.".into()),
        };
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(format!(
                "The desktop service refused the call ({status}): {}",
                crate::api::clip(&body, 300)
            ));
        }

        let mut buf: Vec<u8> = Vec::new();
        loop {
            let chunk = tokio::select! {
                c = response.chunk() => c.map_err(|e| format!("Lost the desktop service: {}", e.without_url()))?,
                _ = ct.cancelled() => return Err("Cancelled.".into()),
            };
            let Some(chunk) = chunk else { break };
            buf.extend_from_slice(&chunk);
            while let Some(i) = buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = buf.drain(..=i).collect();
                if let Some(done) = handle_line(&line, progress).await {
                    return done;
                }
            }
        }
        if !buf.is_empty()
            && let Some(done) = handle_line(&buf, progress).await
        {
            return done;
        }
        Err("The desktop service closed the call without a result.".into())
    }
}

/// One NDJSON event. `Some` ends the call.
async fn handle_line(line: &[u8], progress: &Progress) -> Option<Result<String, String>> {
    let event: Value = serde_json::from_slice(line).ok()?;
    match event.get("type").and_then(Value::as_str) {
        Some("progress") => {
            progress
                .report(
                    event.get("progress").and_then(Value::as_f64).unwrap_or(0.0),
                    event.get("total").and_then(Value::as_f64),
                    event
                        .get("message")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                )
                .await;
            None
        }
        Some("result") => Some(Ok(event
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string())),
        Some("error") => Some(Err(event
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("The desktop service failed.")
            .to_string())),
        _ => None,
    }
}

#[cfg(unix)]
fn detach(cmd: &mut std::process::Command) {
    use std::os::unix::process::CommandExt;
    // Its own process group: closing the host's terminal or session does not stop it.
    cmd.process_group(0);
}

#[cfg(windows)]
fn detach(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
}

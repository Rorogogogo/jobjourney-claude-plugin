//! `jobjourney-mcp`: the JobJourney MCP server as one small native process per host session.
//! API tools run here; local discovery, schedules and logins run in the shared desktop service.

mod api;
mod desktop;
mod fmt;
mod progress;
mod schema;
mod server;
mod tools;

use rmcp::ServiceExt;

/// The npm package's version: release builds set `JOBJOURNEY_VERSION` from package.json.
pub const VERSION: &str = match option_env!("JOBJOURNEY_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

const USAGE: &str = "jobjourney-mcp: the JobJourney MCP server (stdio).

Usage: jobjourney-mcp [--version | --list-tools]

Environment:
  JOBJOURNEY_API_KEY   your JobJourney API key (required for account tools)
  JOBJOURNEY_API_URL   API base URL (default http://localhost:5015; hosted: https://server.jobjourney.me)
";

fn main() -> std::process::ExitCode {
    let arg = std::env::args().nth(1);
    match arg.as_deref() {
        Some("--version" | "-V") => {
            println!("jobjourney-mcp {VERSION}");
            return std::process::ExitCode::SUCCESS;
        }
        Some("--list-tools") => {
            for t in schema::definitions() {
                println!("{}", t["name"].as_str().unwrap_or_default());
            }
            return std::process::ExitCode::SUCCESS;
        }
        Some("--help" | "-h") => {
            print!("{USAGE}");
            return std::process::ExitCode::SUCCESS;
        }
        Some(other) => {
            eprint!("Unknown argument: {other}\n\n{USAGE}");
            return std::process::ExitCode::from(2);
        }
        None => {}
    }

    let _ = rustls::crypto::ring::default_provider().install_default();
    // One thread: a session server waits on stdin and the network, and threads cost memory.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime");
    match runtime.block_on(serve()) {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("jobjourney-mcp: {e}");
            std::process::ExitCode::FAILURE
        }
    }
}

async fn serve() -> Result<(), Box<dyn std::error::Error>> {
    let api = api::Api::from_env();
    // The desktop service sends scrape results to the same account.
    let mut env = vec![("JOBJOURNEY_API_URL".to_string(), api.base_url().to_string())];
    if let Some(key) = api.api_key() {
        env.push(("JOBJOURNEY_API_KEY".to_string(), key.to_string()));
    }
    let desktop = desktop::Desktop::new(desktop::data_dir(), env);
    let service = server::Server::new(api, desktop)
        .serve(rmcp::transport::stdio())
        .await?;
    // Returns when the host closes stdin.
    service.waiting().await?;
    Ok(())
}

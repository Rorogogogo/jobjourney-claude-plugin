//! The MCP server: tools from `tools.json`, handled by `tools::call`.

use std::sync::Arc;

use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData as McpError, RoleServer, ServerHandler};
use serde_json::{Map, Value};

use crate::api::Api;
use crate::desktop::Desktop;
use crate::progress::Progress;
use crate::schema;
use crate::tools::{self, Ctx};

pub const NAME: &str = "jobjourney-claude-plugin";

pub struct Server {
    api: Api,
    desktop: Desktop,
    tools: Vec<Tool>,
}

impl Server {
    pub fn new(api: Api, desktop: Desktop) -> Self {
        let tools = schema::definitions()
            .iter()
            .map(|t| {
                let schema = t["inputSchema"].as_object().cloned().unwrap_or_default();
                let mut tool = Tool::new(
                    t["name"].as_str().unwrap_or_default().to_string(),
                    t["description"].as_str().unwrap_or_default().to_string(),
                    Arc::new(schema),
                );
                tool.title = t.get("title").and_then(Value::as_str).map(str::to_string);
                tool
            })
            .collect();
        Self {
            api,
            desktop,
            tools,
        }
    }

    /// Runs a call; also used by tests without a client connection.
    pub async fn run(
        &self,
        name: &str,
        arguments: Option<Map<String, Value>>,
        progress: Progress,
        ct: tokio_util::sync::CancellationToken,
    ) -> Result<CallToolResult, McpError> {
        let Some(def) = schema::find(name) else {
            return Err(McpError::invalid_params(
                format!("Unknown tool: {name}"),
                None,
            ));
        };
        let mut args = arguments.unwrap_or_default();
        if let Err(problem) = schema::validate(&def["inputSchema"], &mut args) {
            return Err(McpError::invalid_params(
                format!(
                    "Tool '{name}' parameter validation failed: {problem}. Please check the parameter types and values according to the tool's schema."
                ),
                None,
            ));
        }
        if self.api.api_key().is_none() && !tools_without_key(name) {
            return Ok(CallToolResult::error(vec![ContentBlock::text(
                "JOBJOURNEY_API_KEY is not set. Create an API key in JobJourney (Settings > API keys) and add it to this MCP server's environment.",
            )]));
        }
        let ctx = Ctx {
            api: &self.api,
            desktop: &self.desktop,
            progress,
            ct,
        };
        match tools::call(name, &args, &ctx).await {
            Some(Ok(text)) => Ok(CallToolResult::success(vec![ContentBlock::text(text)])),
            Some(Err(e)) => Ok(CallToolResult::error(vec![ContentBlock::text(format!(
                "Tool '{name}' execution failed: {}",
                e.0
            ))])),
            None => Err(McpError::invalid_params(
                format!("Unknown tool: {name}"),
                None,
            )),
        }
    }
}

/// Local tools that work without a JobJourney account.
fn tools_without_key(name: &str) -> bool {
    matches!(
        name,
        "check_for_updates"
            | "list_schedules"
            | "toggle_schedule"
            | "delete_schedule"
            | "delete_all_schedules"
            | "get_latest_discovery_report"
            | "login_jobsite"
            | "check_login_status"
            | "setup_local_scraping"
    )
}

impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(NAME, crate::VERSION))
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        Ok(ListToolsResult::with_all_items(self.tools.clone()))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.iter().find(|t| t.name == name).cloned()
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let progress = Progress::new(context.peer.clone(), context.meta.get_progress_token());
        let result = self
            .run(
                &request.name,
                request.arguments,
                progress,
                context.ct.clone(),
            )
            .await?;
        Ok(CallToolResponse::Complete(result))
    }
}

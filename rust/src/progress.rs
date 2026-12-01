//! Progress notifications for a running tool call (`notifications/progress`).

use rmcp::RoleServer;
use rmcp::model::{ProgressNotificationParam, ProgressToken};
use rmcp::service::Peer;

#[derive(Clone, Default)]
pub struct Progress {
    target: Option<(Peer<RoleServer>, ProgressToken)>,
}

impl Progress {
    pub fn new(peer: Peer<RoleServer>, token: Option<ProgressToken>) -> Self {
        Self {
            target: token.map(|t| (peer, t)),
        }
    }

    /// Sends a progress update when the client asked for them; otherwise does nothing.
    pub async fn report(&self, progress: f64, total: Option<f64>, message: Option<String>) {
        if let Some((peer, token)) = &self.target {
            let mut param = ProgressNotificationParam::new(token.clone(), progress);
            param.total = total;
            param.message = message;
            let _ = peer.notify_progress(param).await;
        }
    }
}

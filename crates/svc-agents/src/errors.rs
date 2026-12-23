use service_kit::trpc::TrpcError;

use crate::errors_table::CODES;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentError {
    pub code: &'static str,
    pub user_key: String,
    pub message: String,
}

impl AgentError {
    pub fn new(
        code: &str,
        user_key: impl Into<String>,
        message: impl Into<String>,
    ) -> Option<AgentError> {
        let code = CODES.iter().find(|(c, _)| *c == code)?.0;
        Some(AgentError {
            code,
            user_key: user_key.into(),
            message: message.into(),
        })
    }

    pub fn declared(
        code: &'static str,
        user_key: impl Into<String>,
        message: impl Into<String>,
    ) -> AgentError {
        AgentError {
            code,
            user_key: user_key.into(),
            message: message.into(),
        }
    }

    pub fn trpc_code(&self) -> &'static str {
        match self.code {
            "agents.refused" | "agents.spend_limit" | "agents.spend_limit_unset" => "FORBIDDEN",
            "agents.session_not_found"
            | "agents.agent_not_found"
            | "agents.spend_reservation_not_found" => "NOT_FOUND",
            "agents.provider_unavailable" => "SERVICE_UNAVAILABLE",
            _ => "BAD_REQUEST",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    Agent(AgentError),
    Trpc(TrpcError),
    Other(String),
}

pub fn to_trpc(r: Refusal) -> TrpcError {
    match r {
        Refusal::Trpc(e) => e,
        Refusal::Agent(e) => TrpcError::caused(e.trpc_code(), e.user_key, e.code),
        Refusal::Other(_) => {
            TrpcError::plain("INTERNAL_SERVER_ERROR", "agents.error.engine_unavailable")
        }
    }
}

pub mod changes;
pub mod desk;
pub mod providers;
pub mod readiness;
pub mod routing;

use std::sync::{Arc, RwLock};

use sha2::{Digest, Sha256};

use service_kit::json::Json;
use service_kit::time::Instant;

use crate::errors::AgentError;
use changes::{RouteOverride, with_overrides};
use providers::{
    ChatMessage, CompletionRequest, CompletionResult, Failure, Provider, UNPROBED, is_usable,
    supports,
};
use routing::{Engine, Route, RoutingTable, resolve_route, route_is_metered};

#[derive(Debug, Clone, PartialEq, Default)]
pub struct TaskRequest {
    pub system: Option<String>,
    pub messages: Vec<ChatMessage>,
    pub max_output_tokens: Option<i64>,
    pub temperature: Option<f64>,
    pub stop_sequences: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GatewayCompletion {
    pub route: Route,
    pub result: CompletionResult,
}

pub struct Gateway {
    providers: Vec<Arc<dyn Provider>>,
    base: RoutingTable,
    overrides: RwLock<Vec<RouteOverride>>,
}

pub const CODES: [&str; 4] = [
    "agents.route_not_found",
    "agents.capability_unavailable",
    "agents.provider_unavailable",
    "agents.provider_failed",
];

fn engine_unavailable(code: &'static str, message: String) -> AgentError {
    AgentError::declared(code, "agents.error.engine_unavailable", message)
}

impl Gateway {
    pub fn new(providers: Vec<Arc<dyn Provider>>, base: RoutingTable) -> Gateway {
        Gateway {
            providers,
            base,
            overrides: RwLock::new(Vec::new()),
        }
    }

    pub fn base(&self) -> &RoutingTable {
        &self.base
    }

    pub fn providers(&self) -> &[Arc<dyn Provider>] {
        &self.providers
    }

    pub fn set_overrides(&self, overrides: Vec<RouteOverride>) {
        *self
            .overrides
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = overrides;
    }

    pub fn routing_table(&self, now: Instant) -> RoutingTable {
        let overrides = self
            .overrides
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        with_overrides(&self.base, &overrides, now)
    }

    pub fn registered(&self, provider_id: &str) -> Option<&Arc<dyn Provider>> {
        self.providers.iter().find(|p| p.id() == provider_id)
    }

    pub fn route_engine(&self, route: &Route, metering_enabled: Option<bool>) -> (Engine, bool) {
        let engine = self
            .registered(&route.provider_id)
            .map_or(Engine::Unknown, |p| p.engine());
        (
            engine,
            route_is_metered(metering_enabled, route.price.as_ref()),
        )
    }

    pub fn provider_for(
        &self,
        route: &Route,
        now: Instant,
    ) -> Result<&Arc<dyn Provider>, AgentError> {
        let Some(provider) = self.registered(&route.provider_id) else {
            return Err(AgentError::declared(
                "agents.route_not_found",
                "agents.error.route_not_found",
                format!(
                    "Route \"{}\" names provider \"{}\", which is not registered",
                    route.task, route.provider_id
                ),
            ));
        };
        if !supports(provider.as_ref(), route.capability) {
            return Err(AgentError::declared(
                "agents.capability_unavailable",
                "agents.error.capability_unavailable",
                format!(
                    "Provider \"{}\" does not support capability \"{}\" required by task \"{}\"",
                    provider.id(),
                    route.capability.name(),
                    route.task
                ),
            ));
        }
        if !is_usable(provider.as_ref(), now) {
            let health = provider.health(now);
            if !health.healthy && health.reason.as_deref() != Some(UNPROBED) {
                return Err(engine_unavailable(
                    "agents.provider_unavailable",
                    format!(
                        "Provider \"{}\" is not currently usable: {}",
                        provider.id(),
                        health.reason.as_deref().unwrap_or("unhealthy or stale")
                    ),
                ));
            }
        }
        Ok(provider)
    }

    pub fn complete(
        &self,
        task: &str,
        request: &TaskRequest,
        now: Instant,
    ) -> Result<GatewayCompletion, AgentError> {
        self.complete_checked(task, request, now)
            .map_err(|e| e.error)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GatewayError {
    pub error: AgentError,
    pub refusal_established: bool,
}

fn failure_establishes_refusal(failure: &Failure) -> bool {
    match failure {
        Failure::Provider(e) => matches!(e.status, Some(400..=499 | 503)),
        Failure::Unexpected => false,
    }
}

impl Gateway {
    pub fn complete_checked(
        &self,
        task: &str,
        request: &TaskRequest,
        now: Instant,
    ) -> Result<GatewayCompletion, GatewayError> {
        let table = self.routing_table(now);
        let route = resolve_route(&table, task)
            .map_err(|error| GatewayError {
                error,
                refusal_established: true,
            })?
            .clone();
        let provider = self
            .provider_for(&route, now)
            .map_err(|error| GatewayError {
                error,
                refusal_established: true,
            })?;
        let completion = build_request(&route, request);
        let result = provider.complete(&completion).map_err(|f| {
            let refusal_established = failure_establishes_refusal(&f);
            GatewayError {
                error: rethrow(provider.id(), f),
                refusal_established,
            }
        })?;
        Ok(GatewayCompletion { route, result })
    }
}

fn rethrow(provider_id: &str, failure: Failure) -> AgentError {
    match failure {
        Failure::Provider(e) => engine_unavailable(
            if e.retryable {
                "agents.provider_unavailable"
            } else {
                "agents.provider_failed"
            },
            format!("Provider \"{provider_id}\" failed: {}", e.message),
        ),
        Failure::Unexpected => engine_unavailable(
            "agents.provider_failed",
            format!("Provider \"{provider_id}\" failed unexpectedly"),
        ),
    }
}

pub fn build_request(route: &Route, request: &TaskRequest) -> CompletionRequest {
    CompletionRequest {
        model: route.model.clone(),
        system: request.system.clone().filter(|s| !s.is_empty()),
        messages: request.messages.clone(),
        max_output_tokens: request
            .max_output_tokens
            .map_or(route.max_output_tokens, |m| m.min(route.max_output_tokens)),
        temperature: request.temperature,
        stop_sequences: request.stop_sequences.clone(),
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn digest_of(request: &CompletionRequest) -> String {
    let canonical = Json::obj([
        ("model", Json::str(request.model.clone())),
        (
            "system",
            request.system.clone().map_or(Json::Null, Json::String),
        ),
        (
            "messages",
            Json::Array(
                request
                    .messages
                    .iter()
                    .map(|m| {
                        Json::Array(vec![Json::str(m.role.name()), Json::str(m.content.clone())])
                    })
                    .collect(),
            ),
        ),
        ("maxOutputTokens", Json::int(request.max_output_tokens)),
    ]);
    hex(&Sha256::digest(canonical.compact().as_bytes()))
}

pub fn digest_of_text(text: &str) -> String {
    hex(&Sha256::digest(text.as_bytes()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use super::*;
    use crate::errors_table;

    #[test]
    fn every_code_the_gateway_answers_is_declared_in_errors_ts() {
        for code in CODES {
            assert!(
                errors_table::CODES.iter().any(|(c, _)| *c == code),
                "{code}"
            );
        }
    }
}

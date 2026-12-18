pub mod calls;
pub mod inputs;

use std::collections::BTreeMap;

use service_kit::access::{self, Jurisdiction};
use service_kit::edge::{self, EdgeKey, MIN_SECRET_LENGTH, Principal};
use service_kit::json::Json;
use service_kit::s2s::Mode;
use service_kit::s2s_verify::{self, BodyBind, Incoming, ServiceVerifier};
use service_kit::schema::Value;
use service_kit::server::{Door, Request, RequestIds, Response};
use service_kit::time::Instant;
use service_kit::trpc::{self, TrpcError};

use crate::advisors::Advisors;
use crate::db::Store;
use crate::factories::Factories;
use crate::gateway::desk::GatewaySlice;
use crate::gateway::readiness::{self, ReadyInput};
use crate::metering::Metering;
use crate::ops::Ops;
use crate::own::Own;
use crate::runtime::Runtime;
use crate::team::Team;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Query,
    Mutation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Scoped {
    pub scope: &'static str,
    pub person: bool,
    pub module: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Public,
    Settle,
    Service(&'static [&'static str]),
    Scope(Scoped),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pre {
    None,
    PersonOnly(&'static str),
    PersonMfa,
    CoachRun,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Post {
    pub key: bool,
    pub sub_account: bool,
    pub lacks_identity_write: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Slice {
    Door,
    Gateway,
    Runtime,
    Metering,
    Background,
    Navigator,
    Factories,
    Advisors,
    Ops,
    Team,
    OwnBuilder,
    OwnRuns,
    OwnControls,
    OwnSharing,
    Webhooks,
}

impl Slice {
    pub fn name(self) -> &'static str {
        match self {
            Slice::Door => "door",
            Slice::Gateway => "gateway",
            Slice::Runtime => "runtime",
            Slice::Metering => "metering",
            Slice::Background => "background",
            Slice::Navigator => "navigator",
            Slice::Factories => "factories",
            Slice::Advisors => "advisors",
            Slice::Ops => "ops",
            Slice::Team => "team",
            Slice::OwnBuilder => "own-builder",
            Slice::OwnRuns => "own-runs",
            Slice::OwnControls => "own-controls",
            Slice::OwnSharing => "own-sharing",
            Slice::Webhooks => "webhooks",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Call {
    pub path: &'static str,
    pub kind: Kind,
    pub access: Access,
    pub pre: Pre,
    pub post: Post,
    pub slice: Slice,
    pub has_input: bool,
}

pub fn call(path: &str) -> Option<&'static Call> {
    calls::CALLS.iter().find(|c| c.path == path)
}

pub fn callers() -> Vec<(&'static str, &'static str, &'static str)> {
    let mut out: Vec<_> = calls::CALLS
        .iter()
        .map(|c| {
            let kind = match c.kind {
                Kind::Query => "query",
                Kind::Mutation => "mutation",
            };
            let caller = match c.access {
                Access::Public | Access::Settle => "public",
                Access::Service(_) => "service",
                Access::Scope(_) => "scope",
            };
            (c.path, kind, caller)
        })
        .collect();
    out.sort_unstable();
    out
}

pub struct Ctx<'a> {
    pub call: &'static Call,
    pub input: Value,
    pub principal: Option<&'a Principal>,
    pub now: Instant,
    pub forwarded: Vec<(String, String)>,
}

pub fn not_ported(slice: Slice) -> TrpcError {
    TrpcError::plain(
        "INTERNAL_SERVER_ERROR",
        format!(
            "svc-agents in Rust: the {} slice is not ported",
            slice.name()
        ),
    )
}

pub struct ServiceAuth {
    pub secret: Option<String>,
    pub keys: Option<(ServiceVerifier, Mode)>,
}

impl ServiceAuth {
    pub fn unwired() -> ServiceAuth {
        ServiceAuth {
            secret: None,
            keys: None,
        }
    }

    pub(crate) fn service(&self, req: &Request<'_>, now: i64) -> Option<String> {
        let incoming = Incoming {
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: Some(req.body.as_bytes()),
        };
        match &self.keys {
            Some((v, mode)) => {
                s2s_verify::verify_request(
                    &incoming,
                    Some(v),
                    self.secret.as_deref(),
                    *mode,
                    BodyBind::Require,
                    now,
                )
                .service
            }
            None => self
                .secret
                .as_deref()
                .and_then(|s| s2s_verify::verify_legacy(&incoming, s, BodyBind::Require, now).ok()),
        }
    }
}

pub struct DoorConfig {
    pub edge_secret: String,
    pub services: ServiceAuth,
    pub env: BTreeMap<String, String>,
    pub now: fn() -> Instant,
    pub store: Store,
    pub gateway: GatewaySlice,
    pub ready: ReadyInput,
    pub metering: Metering,
    pub runtime: Runtime,
    pub ops: Ops,
    pub background: crate::background::Settings,
    pub advisors: Advisors,
    pub own: Own,
    pub team: Team,
}

pub struct AgentsDoor {
    secret: Option<String>,
    services: ServiceAuth,
    jurisdiction: Jurisdiction,
    dev: bool,
    prod_posture: bool,
    now: fn() -> Instant,
    requests: RequestIds,
    edge_key: Option<EdgeKey>,
    store: Store,
    gateway: GatewaySlice,
    ready: ReadyInput,
    metering: Metering,
    runtime: Runtime,
    factories: Factories,
    ops: Ops,
    background: crate::background::Settings,
    advisors: Advisors,
    own: Own,
    team: Team,
    webhooks: Option<crate::webhooks::RunWebhooks>,
    schedule_pass: crate::own::schedule_pass::SchedulePass,
    test_age_open: bool,
}

pub fn system_now() -> Instant {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    Instant(ms)
}

const SESSION_REQUIRED: &str = "A signed-in user session is required";

fn forbidden(message: &str) -> TrpcError {
    TrpcError::plain("FORBIDDEN", message)
}

fn delegated(p: &Principal) -> bool {
    p.kid.is_some() || p.sub_account.is_some()
}

impl AgentsDoor {
    pub fn new(config: DoorConfig) -> Result<AgentsDoor, String> {
        Self::new_with_edge_key(config, None)
    }

    /// Build the door with an optional Ed25519 public key so it can boot without `EDGE_PRINCIPAL_SECRET`.
    /// In production posture, once `edge_key` is set, any legacy HMAC secret is dropped.
    pub fn new_with_edge_key(
        config: DoorConfig,
        edge_key: Option<EdgeKey>,
    ) -> Result<AgentsDoor, String> {
        let has_secret = !config.edge_secret.is_empty();
        if (has_secret && config.edge_secret.chars().count() < MIN_SECRET_LENGTH)
            || (!has_secret && edge_key.is_none())
        {
            return Err(format!(
                "svc-agents: EDGE_PRINCIPAL_SECRET must be at least {MIN_SECRET_LENGTH} characters to mount /trpc. \
                 Without it the principal header is caller-controlled and every scope check is decorative (§9)."
            ));
        }
        let prod_posture = service_kit::posture::is_production_posture(&config.env);
        let secret = if has_secret && !(edge_key.is_some() && prod_posture) {
            Some(config.edge_secret)
        } else {
            None
        };
        Ok(AgentsDoor {
            secret,
            services: config.services,
            jurisdiction: Jurisdiction::from_env(&config.env)?,
            dev: config.env.get("NODE_ENV").map(String::as_str) != Some("production"),
            prod_posture,
            now: config.now,
            requests: RequestIds::new(),
            edge_key,
            store: config.store,
            gateway: config.gateway,
            ready: config.ready,
            metering: config.metering,
            runtime: config.runtime,
            factories: Factories::unwired(),
            ops: config.ops,
            background: config.background,
            advisors: config.advisors,
            own: config.own,
            team: config.team,
            webhooks: None,
            schedule_pass: crate::own::schedule_pass::SchedulePass::off(),
            test_age_open: false,
        })
    }

    pub fn with_edge_key(mut self, key: EdgeKey) -> AgentsDoor {
        if self.prod_posture {
            self.secret = None;
        }
        self.edge_key = Some(key);
        self
    }

    pub fn with_webhooks(mut self, webhooks: crate::webhooks::RunWebhooks) -> AgentsDoor {
        self.webhooks = Some(webhooks);
        self
    }

    pub fn with_schedule_pass(
        mut self,
        pass: crate::own::schedule_pass::SchedulePass,
    ) -> AgentsDoor {
        self.schedule_pass = pass;
        self
    }

    pub fn with_test_age(mut self, open: bool) -> AgentsDoor {
        self.test_age_open = open;
        self
    }

    pub fn schedule_pass(&self) -> &crate::own::schedule_pass::SchedulePass {
        &self.schedule_pass
    }

    pub fn webhooks(&self) -> Option<&crate::webhooks::RunWebhooks> {
        self.webhooks.as_ref()
    }

    pub fn with_factories(mut self, factories: Factories) -> AgentsDoor {
        self.factories = factories;
        self
    }

    pub fn metering(&self) -> &Metering {
        &self.metering
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn gateway(&self) -> &GatewaySlice {
        &self.gateway
    }

    pub fn ops(&self) -> &Ops {
        &self.ops
    }

    pub fn runtime(&self) -> &Runtime {
        &self.runtime
    }

    pub fn background(&self) -> crate::background::Settings {
        self.background
    }

    pub fn own(&self) -> &Own {
        &self.own
    }

    fn handle_call(&self, ctx: &Ctx<'_>) -> Result<Option<Json>, TrpcError> {
        match ctx.call.slice {
            Slice::Door => Ok(Some(Json::obj([
                ("ok", Json::Bool(true)),
                ("service", Json::str("svc-agents")),
            ]))),
            Slice::Gateway => self.gateway.handle(&self.store, ctx),
            Slice::Metering => crate::metering::slice::handle(ctx, &self.store, &self.metering),
            Slice::Runtime => crate::runtime::slice::handle(
                ctx,
                &self.store,
                &self.gateway,
                &self.metering,
                &self.runtime,
            ),
            Slice::Factories => crate::factories::handle(
                ctx,
                &self.store,
                &self.gateway,
                &self.metering,
                &self.runtime,
                &self.factories,
            ),
            Slice::Ops => crate::ops::handle(ctx, &self.store, &self.metering, &self.ops),
            Slice::Navigator => crate::navigator::slice::handle(
                ctx,
                &self.store,
                &self.gateway,
                &self.metering,
                &self.runtime,
            ),
            Slice::Background => crate::background::slice::handle(
                ctx,
                &self.store,
                &self.gateway,
                &self.metering,
                &self.runtime,
                self.background,
            ),
            Slice::Advisors => crate::advisors::slice::handle(
                ctx,
                &crate::advisors::slice::Deps {
                    store: &self.store,
                    gateway: &self.gateway,
                    m: &self.metering,
                    rt: &self.runtime,
                    advisors: &self.advisors,
                    jurisdiction: &self.jurisdiction,
                },
            ),
            Slice::OwnBuilder => crate::own::slice::handle(
                ctx,
                &crate::own::slice::Deps {
                    store: &self.store,
                    gateway: &self.gateway,
                    m: &self.metering,
                    rt: &self.runtime,
                    own: &self.own,
                },
            ),
            Slice::OwnRuns => crate::own::runs::handle(
                ctx,
                &crate::own::slice::Deps {
                    store: &self.store,
                    gateway: &self.gateway,
                    m: &self.metering,
                    rt: &self.runtime,
                    own: &self.own,
                },
            ),
            Slice::OwnControls => crate::own::controls::slice::handle(
                ctx,
                &crate::own::controls::slice::Deps {
                    store: &self.store,
                    gateway: &self.gateway,
                    m: &self.metering,
                    rt: &self.runtime,
                    own: &self.own,
                },
            ),
            Slice::OwnSharing => crate::own::sharing_slice::handle(
                ctx,
                &crate::own::sharing_slice::Deps {
                    store: &self.store,
                    rt: &self.runtime,
                    own: &self.own,
                },
            ),
            Slice::Team => crate::team::slice::handle(
                ctx,
                &crate::team::slice::Deps {
                    store: &self.store,
                    gateway: &self.gateway,
                    m: &self.metering,
                    rt: &self.runtime,
                    team: &self.team,
                },
            ),
            Slice::Webhooks => {
                crate::webhooks::slice::handle(ctx, &self.store, self.webhooks.as_ref())
            }
        }
    }

    pub fn end(&self) {
        self.store.end();
    }

    pub fn handle(&self, req: &Request<'_>) -> Response {
        let id = self.requests.next();
        self.handle_as(req, &id)
    }

    pub fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        let caller = || self.services.service(req, (self.now)().0.div_euclid(1000));
        if let Some(res) = crate::own::schedule_pass::answer(self, req, caller) {
            return res;
        }
        if let Some(res) = crate::own::test_age::answer(self, req, self.test_age_open, caller) {
            return res;
        }
        let Some((path, query)) = trpc::route(req.url) else {
            return trpc::route_not_found(req);
        };
        match self.answer(req, &path, query) {
            Ok(data) => trpc::ok(data),
            Err(e) => trpc::render(&e, &path, request_id, "svc-agents", self.dev),
        }
    }

    fn admit(
        &self,
        call: &Call,
        principal: Option<&Principal>,
        service: Option<&str>,
        region: &str,
    ) -> Result<(), TrpcError> {
        let unauthenticated_service = || {
            TrpcError::plain(
                "UNAUTHORIZED",
                "This procedure is callable only by another INTAFACED service with valid service credentials (§2)",
            )
        };
        match call.access {
            Access::Public => Ok(()),
            Access::Settle => match service {
                None => Err(unauthenticated_service()),
                Some("svc-agents") => Ok(()),
                Some(_) => Err(forbidden("usage settle is callable only as svc-agents")),
            },
            Access::Service(listed) => match service {
                None => Err(unauthenticated_service()),
                Some(s) if listed.contains(&s) => Ok(()),
                Some(_) => Err(TrpcError::caused(
                    "FORBIDDEN",
                    "This service is not allowed to call this procedure",
                    "s2s.caller_forbidden",
                )),
            },
            Access::Scope(g) => {
                let Some(p) = principal else {
                    return Err(TrpcError::unauthenticated());
                };
                if g.person && service.is_some() {
                    return Err(forbidden(SESSION_REQUIRED));
                }
                if let Pre::PersonOnly(code) = call.pre
                    && delegated(p)
                {
                    return Err(forbidden(code));
                }
                access::require_scope(p, g.scope).map_err(TrpcError::guard)?;
                if matches!(call.pre, Pre::PersonMfa) {
                    if delegated(p) {
                        return Err(forbidden(SESSION_REQUIRED));
                    }
                    access::require_mfa(p).map_err(TrpcError::guard)?;
                }
                if g.module {
                    self.jurisdiction
                        .check_open(region)
                        .map_err(TrpcError::guard)?;
                }
                Ok(())
            }
        }
    }

    fn answer(
        &self,
        req: &Request<'_>,
        path: &str,
        query: &str,
    ) -> Result<Option<Json>, TrpcError> {
        if trpc::query_param(query, "batch").is_some() {
            return Err(TrpcError::plain(
                "BAD_REQUEST",
                "Batching is not served by svc-agents in Rust",
            ));
        }
        let Some(call) = call(path) else {
            return Err(trpc::no_procedure(path));
        };
        trpc::check_method(req.method, call.kind == Kind::Query, path)?;

        let now = (self.now)();
        let region = trpc::header(req, "x-intafaced-region").unwrap_or_else(|| "XX".to_owned());
        let raw_principal = trpc::header(req, "x-intafaced-principal");
        let principal_signature = trpc::header(req, "x-intafaced-principal-sig");
        let principal = edge::verify_with_opt(
            raw_principal.as_deref(),
            principal_signature.as_deref(),
            self.secret.as_deref(),
            self.edge_key.as_ref(),
            now,
            &region,
        );
        let forwarded = match (&principal, raw_principal, principal_signature) {
            (Some(_), Some(raw), Some(sig)) if !raw.is_empty() && !sig.is_empty() => vec![
                ("x-intafaced-principal".to_owned(), raw),
                ("x-intafaced-principal-sig".to_owned(), sig),
                ("x-intafaced-region".to_owned(), region.clone()),
            ],
            _ => Vec::new(),
        };
        let service = self.services.service(req, now.0.div_euclid(1000));
        self.admit(call, principal.as_ref(), service.as_deref(), &region)?;

        if let (Some(p), pre) = (principal.as_ref(), call.pre) {
            match pre {
                Pre::None | Pre::PersonMfa => {}
                Pre::PersonOnly(code) => {
                    if delegated(p) {
                        return Err(forbidden(code));
                    }
                }
                Pre::CoachRun => {
                    if !access::has_scope(&p.scopes, "agents:execute") {
                        return Err(forbidden("agents.execute_scope_unset"));
                    }
                    access::require_scope(p, "agents:execute").map_err(|r| TrpcError {
                        code: "FORBIDDEN",
                        ..TrpcError::guard(r)
                    })?;
                    if delegated(p) {
                        return Err(forbidden("agents.execute_person_only"));
                    }
                }
            }
        }

        let raw = trpc::read_input(req, query)?;
        let input = match inputs::parse(path, raw.as_ref()) {
            Ok(Ok(v)) => v,
            Ok(Err(refused)) => return Err(TrpcError::plain("BAD_REQUEST", refused.message())),
            Err(broken) => return Err(TrpcError::plain("INTERNAL_SERVER_ERROR", broken)),
        };

        if let Some(p) = principal.as_ref() {
            let post = call.post;
            if (post.key && p.kid.is_some())
                || (post.sub_account && p.sub_account.is_some())
                || (post.lacks_identity_write && !access::has_scope(&p.scopes, "identity:write"))
            {
                return Err(forbidden(SESSION_REQUIRED));
            }
        }

        self.handle_call(&Ctx {
            call,
            input,
            principal: principal.as_ref(),
            now,
            forwarded,
        })
    }
}

impl Door for AgentsDoor {
    fn next_request_id(&self) -> String {
        self.requests.next()
    }

    fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        AgentsDoor::handle_as(self, req, request_id)
    }

    fn status(&self, req: &Request<'_>) -> Option<Response> {
        let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
        (path == "/ready").then(|| Response {
            status: 200,
            body: readiness::readiness(&self.gateway.gateway, &self.ready, (self.now)()).compact(),
        })
    }
}

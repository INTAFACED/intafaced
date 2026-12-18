pub mod calls;
pub mod errors_table;
pub mod inputs;

use std::collections::BTreeMap;

use service_kit::access::{self, Jurisdiction};
use service_kit::edge::{self, EdgeKey, MIN_SECRET_LENGTH, Principal};
use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::server::{Door, Request, RequestIds, Response};
use service_kit::time::Instant;
use service_kit::trpc::{self, TrpcError};

use crate::access::{ApprovalIds, approval_precheck};
use crate::db::Store;
use crate::errors::Refusal;
use crate::ports::Ports;
use crate::settings::Settings;
use crate::slices;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Query,
    Mutation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Public,
    Scope(&'static str),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Slice {
    Door,
    Curriculum,
    Lobbies,
    Authoring,
    Learner,
    Assessment,
    Certs,
    Community,
    Programme,
}

impl Slice {
    pub const ALL: [Slice; 9] = [
        Slice::Door,
        Slice::Curriculum,
        Slice::Lobbies,
        Slice::Authoring,
        Slice::Learner,
        Slice::Assessment,
        Slice::Certs,
        Slice::Community,
        Slice::Programme,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Slice::Door => "door",
            Slice::Curriculum => "curriculum",
            Slice::Lobbies => "lobbies",
            Slice::Authoring => "authoring",
            Slice::Learner => "learner",
            Slice::Assessment => "assessment",
            Slice::Certs => "certs",
            Slice::Community => "community",
            Slice::Programme => "programme",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Send {
    UserCopy,
    Message,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Call {
    pub path: &'static str,
    pub kind: Kind,
    pub access: Access,
    pub guarded: bool,
    pub approval: bool,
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
                Access::Public => "public",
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
    pub approval: Option<ApprovalIds>,
    pub now: Instant,
    pub store: &'a Store,
    pub ports: &'a Ports,
    pub settings: &'a Settings,
    pub client_address: &'a str,
    pub certs: &'a crate::certs::State,
    pub quiz_client_address: Option<String>,
}

impl Ctx<'_> {
    pub fn service(&self) -> Result<&service_kit::pg::Pool, Refusal> {
        self.store.pool()
    }

    pub fn user_id(&self) -> &str {
        self.principal.map_or("", |p| p.user_id.as_str())
    }
}

pub struct DoorConfig {
    pub edge_secret: String,
    pub env: BTreeMap<String, String>,
    pub store: Store,
    pub ports: Ports,
    pub settings: Settings,
    pub now: fn() -> Instant,
}

pub struct AcademyDoor {
    secret: Option<String>,
    jurisdiction: Jurisdiction,
    dev: bool,
    prod_posture: bool,
    store: Store,
    ports: Ports,
    settings: Settings,
    now: fn() -> Instant,
    requests: RequestIds,
    edge_key: Option<EdgeKey>,
    certs: crate::certs::State,
    quiz_proxies: Vec<String>,
}

pub fn system_now() -> Instant {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    Instant(ms)
}

impl AcademyDoor {
    pub fn new(config: DoorConfig) -> Result<AcademyDoor, String> {
        Self::new_with_edge_key(config, None)
    }

    /// Build the door with an optional Ed25519 public key so it can boot without `EDGE_PRINCIPAL_SECRET`.
    /// In production posture, once `edge_key` is set, any legacy HMAC secret is dropped.
    pub fn new_with_edge_key(
        config: DoorConfig,
        edge_key: Option<EdgeKey>,
    ) -> Result<AcademyDoor, String> {
        let has_secret = !config.edge_secret.is_empty();
        if (has_secret && config.edge_secret.chars().count() < MIN_SECRET_LENGTH)
            || (!has_secret && edge_key.is_none())
        {
            return Err(format!(
                "svc-academy: EDGE_PRINCIPAL_SECRET must be at least {MIN_SECRET_LENGTH} characters to mount /trpc. \
                 Without it the principal header is caller-controlled and every scope check is decorative (§9)."
            ));
        }
        let quiz_proxies = crate::assessment::quizzes::proxy_rules(
            crate::assessment::setting_str(&config.settings, "ACADEMY_TRUSTED_PROXY_CIDRS"),
        )?;
        let prod_posture = service_kit::posture::is_production_posture(&config.env);
        let secret = if has_secret && !(edge_key.is_some() && prod_posture) {
            Some(config.edge_secret)
        } else {
            None
        };
        Ok(AcademyDoor {
            quiz_proxies,
            secret,
            jurisdiction: Jurisdiction::from_env(&config.env)?,
            dev: config.env.get("NODE_ENV").map(String::as_str) != Some("production"),
            prod_posture,
            store: config.store,
            ports: config.ports,
            settings: config.settings,
            now: config.now,
            requests: RequestIds::new(),
            edge_key,
            certs: crate::certs::State::new(config.now),
        })
    }

    pub fn with_edge_key(mut self, key: EdgeKey) -> AcademyDoor {
        if self.prod_posture {
            self.secret = None;
        }
        self.edge_key = Some(key);
        self
    }

    pub fn ready(&self) -> Json {
        self.ports.ready()
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn ports(&self) -> &Ports {
        &self.ports
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    pub fn end(&self) {
        self.store.end();
    }

    pub fn reconcile_course_purchases(
        &self,
        on_error: &mut dyn FnMut(&str, &Refusal),
    ) -> Result<usize, Refusal> {
        crate::learner::purchases::CoursePurchases {
            pool: &self.store,
            deps: crate::learner::purchases::Deps::of(&self.ports),
        }
        .reconcile(100, on_error)
    }

    pub fn handle(&self, req: &Request<'_>) -> Response {
        let id = self.requests.next();
        self.handle_as(req, &id)
    }

    pub fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        self.handle_from(req, request_id, "")
    }

    pub fn sweep_certs(&self) -> Result<i64, Refusal> {
        crate::certs::sweep(&self.store, &self.ports, &self.settings.0, self.now)
    }

    pub fn handle_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Response {
        if let Some(res) = crate::curriculum::internal::route(&self.ports.services, req) {
            return res;
        }
        let Some((path, query)) = trpc::route(req.url) else {
            return trpc::route_not_found(req);
        };
        match self.answer(req, &path, query, peer) {
            Ok(data) => trpc::ok(data),
            Err(e) => trpc::render(&e, &path, request_id, "svc-academy", self.dev),
        }
    }

    fn answer(
        &self,
        req: &Request<'_>,
        path: &str,
        query: &str,
        peer: &str,
    ) -> Result<Option<Json>, TrpcError> {
        if trpc::query_param(query, "batch").is_some() {
            return Err(TrpcError::plain(
                "BAD_REQUEST",
                "Batching is not served by svc-academy in Rust",
            ));
        }
        let Some(call) = call(path) else {
            return Err(trpc::no_procedure(path));
        };
        trpc::check_method(req.method, call.kind == Kind::Query, path)?;

        let now = (self.now)();
        let region = trpc::header(req, "x-intafaced-region").unwrap_or_else(|| "XX".to_owned());
        let principal = edge::verify_with_opt(
            trpc::header(req, "x-intafaced-principal").as_deref(),
            trpc::header(req, "x-intafaced-principal-sig").as_deref(),
            self.secret.as_deref(),
            self.edge_key.as_ref(),
            now,
            &region,
        );
        if let Access::Scope(scope) = call.access {
            let Some(p) = &principal else {
                return Err(TrpcError::unauthenticated());
            };
            access::require_scope(p, scope).map_err(TrpcError::guard)?;
            self.jurisdiction
                .check_open(&region)
                .map_err(TrpcError::guard)?;
        }

        let raw = trpc::read_input(req, query)?;
        let input = match inputs::parse(path, raw.as_ref()) {
            Ok(Ok(v)) => v,
            Ok(Err(refused)) => return Err(TrpcError::plain("BAD_REQUEST", refused.message())),
            Err(broken) => return Err(TrpcError::plain("INTERNAL_SERVER_ERROR", broken)),
        };

        let refuse = |r: Refusal| {
            if call.guarded {
                r.guarded()
            } else {
                r.unguarded()
            }
        };
        let approval = if call.approval {
            Some(approval_precheck(principal.as_ref(), &input).map_err(refuse)?)
        } else {
            None
        };
        let ctx = Ctx {
            call,
            input,
            principal: principal.as_ref(),
            approval,
            now,
            store: &self.store,
            ports: &self.ports,
            settings: &self.settings,
            client_address: peer,
            certs: &self.certs,
            quiz_client_address: crate::assessment::quizzes::resolve_address(
                &self.quiz_proxies,
                trpc::header(req, service_kit::server::SOCKET_PEER).as_deref(),
                trpc::header(req, "x-intafaced-client-ip").as_deref(),
            ),
        };
        slices::handle(&ctx).map_err(refuse)
    }
}

impl Door for AcademyDoor {
    fn next_request_id(&self) -> String {
        self.requests.next()
    }

    fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        AcademyDoor::handle_as(self, req, request_id)
    }

    fn handle_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Response {
        AcademyDoor::handle_from(self, req, request_id, peer)
    }
}

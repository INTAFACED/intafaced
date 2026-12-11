//! svc-matching's served doors, as `index.ts` mounts them on its Fastify app: `/metrics` (`registerMetrics`),
//! `/health` (`registerHealth`), `/ready`, and every door of `registerRoutes` (`router.ts`). The door decides, in the
//! TypeScript's order:
//!
//! 1. the route (Fastify's 404 for any other, and its 414 for a path parameter over 100 characters);
//! 2. the body (`retainRawBody`'s JSON parser, keeping the exact bytes the signature binds);
//! 3. who is calling: a service's signature (`verifyServiceRequest`: its key, or the shared secret while the mode
//!    allows it) and the door's caller list (`requireTradingService`, `requireBasketChildService`); or, on the founder
//!    doors, the edge-signed principal and its scope (`founderPrincipal`);
//! 4. the door's input checks before it reaches the engine: its body schema (`door-inputs.ts`, `schemas.json`), the
//!    lifecycle proof's binding to the route and the order, the post-only rule, a list's published window, the
//!    position read's account, and the founder doors' idempotency key and market.
//!
//! Past those the call is its slice's module's (`book`, `liquidity`, `venue`, `spreads`, `rulebook`, `operator`), and
//! the serve slice's own `/health` and `/ready`. Nothing here reads or moves a book.

pub mod book;
pub mod liquidity;
pub mod operator;
pub mod rulebook;
pub mod spreads;
pub mod venue;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError, TryLockError};

use service_kit::edge::{self, EdgeKey};
use service_kit::json::{self, Json};
use service_kit::metrics::Metrics;
use service_kit::s2s::Mode;
use service_kit::s2s_verify::{self, BodyBind, Incoming, ServiceVerifier};
use service_kit::schema::{Outcome as Parsed, Schema, Value};
use service_kit::server::{Door, Request, RequestIds, Response};
use service_kit::time::Instant;

use crate::approval::Approvals;
use crate::engine::MatchingEngine;
use crate::errors;
use crate::refines::MatchingRefines;
use crate::status::{self, OperationLatency};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Slice {
    Book,
    Serve,
    Triggers,
    Liquidity,
    Venue,
    Spreads,
    Rulebook,
    Operator,
}

impl Slice {
    pub fn name(self) -> &'static str {
        match self {
            Slice::Book => "book",
            Slice::Serve => "serve",
            Slice::Triggers => "triggers",
            Slice::Liquidity => "liquidity",
            Slice::Venue => "venue",
            Slice::Spreads => "spreads",
            Slice::Rulebook => "rulebook",
            Slice::Operator => "operator",
        }
    }
}

pub const TRADE_ONLY: &[&str] = &["svc-trade"];
pub const BASKET_CHILD_CALLERS: &[&str] = &["svc-trade", "svc-execution"];
pub const VENUE_CALLERS: &[&str] = &["svc-trade", "svc-edge"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Read,
    Write,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Guard {
    Open,
    Service(&'static [&'static str]),
    /// An edge-signed founder principal with this scope.
    Founder(Scope),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProofRule {
    pub param: &'static str,
    pub action: Option<&'static str>,
    pub what: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Input {
    None,
    Body(&'static str, Option<ProofRule>),
    BodyOrEmpty(&'static str),
    Founder { needs_market: bool },
    Limit(&'static str),
    Account,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Route {
    pub method: &'static str,
    pub path: &'static str,
    pub guard: Guard,
    pub input: Input,
    pub slice: Slice,
}

const L2: &str = "matching.l2_limit_unset";
const L3: &str = "matching.l3_depth_limit_unset";
const RESTING: &str = "matching.resting_orders_limit_unset";
const CASES: &str = "matching.surveillance_cases_limit_unset";

const fn route(
    method: &'static str,
    path: &'static str,
    guard: Guard,
    input: Input,
    slice: Slice,
) -> Route {
    Route {
        method,
        path,
        guard,
        input,
        slice,
    }
}

const fn open(path: &'static str, input: Input, slice: Slice) -> Route {
    route("GET", path, Guard::Open, input, slice)
}

const fn trade(path: &'static str, input: Input, slice: Slice) -> Route {
    route("POST", path, Guard::Service(TRADE_ONLY), input, slice)
}

const fn venue(path: &'static str) -> Route {
    route(
        "POST",
        path,
        Guard::Service(VENUE_CALLERS),
        KILL,
        Slice::Venue,
    )
}

const KILL: Input = Input::Body("venueKill", None);
const fn proof(param: &'static str, action: &'static str, what: &'static str) -> Option<ProofRule> {
    Some(ProofRule {
        param,
        action: Some(action),
        what,
    })
}

use Slice::{Book, Liquidity, Operator, Rulebook, Serve, Spreads, Triggers, Venue};

pub const ROUTES: [Route; 46] = [
    open("/metrics", Input::None, Serve),
    open("/health", Input::None, Serve),
    open("/ready", Input::None, Serve),
    route(
        "POST",
        "/markets/:marketId/orders",
        Guard::Service(BASKET_CHILD_CALLERS),
        Input::Body(
            "submit",
            Some(ProofRule {
                param: "marketId",
                action: None,
                what: "for this order",
            }),
        ),
        Book,
    ),
    trade(
        "/markets/:marketId/positions/close",
        Input::Body(
            "closePosition",
            proof("marketId", "PLACE", "for this order"),
        ),
        Book,
    ),
    route(
        "GET",
        "/markets/:marketId/positions/:accountId",
        Guard::Service(TRADE_ONLY),
        Input::Account,
        Book,
    ),
    route(
        "PATCH",
        "/markets/:marketId/orders/:orderId",
        Guard::Service(TRADE_ONLY),
        Input::Body("amend", proof("marketId", "AMEND", "for this order")),
        Book,
    ),
    route(
        "POST",
        "/markets/:marketId/mark",
        Guard::Service(BASKET_CHILD_CALLERS),
        Input::Body("mark", None),
        Triggers,
    ),
    route(
        "DELETE",
        "/markets/:marketId/orders/:orderId",
        Guard::Service(BASKET_CHILD_CALLERS),
        Input::None,
        Book,
    ),
    trade(
        "/markets/:marketId/orders/mass-cancel",
        Input::Body("massCancel", None),
        Book,
    ),
    trade(
        "/markets/:marketId/mass-quote",
        Input::Body(
            "massQuote",
            proof("marketId", "PLACE", "for this quote set"),
        ),
        Liquidity,
    ),
    venue("/markets/:marketId/halt"),
    venue("/markets/:marketId/resume"),
    venue("/halt-all"),
    venue("/resume-all"),
    route(
        "POST",
        "/session/dead",
        Guard::Service(BASKET_CHILD_CALLERS),
        Input::Body("sessionDead", None),
        Venue,
    ),
    venue("/markets/:marketId/reduce-only"),
    venue("/markets/:marketId/reduce-only/resume"),
    venue("/markets/:marketId/post-only"),
    venue("/markets/:marketId/post-only/resume"),
    venue("/markets/:marketId/prelaunch"),
    venue("/markets/:marketId/open"),
    venue("/markets/:marketId/expire"),
    venue("/markets/:marketId/delist"),
    open("/markets/:marketId/depth/l3", Input::Limit(L3), Book),
    open("/markets/:marketId/depth/sbe", Input::Limit(L2), Book),
    open("/markets/:marketId/depth", Input::Limit(L2), Book),
    route(
        "GET",
        "/markets/:marketId/orders",
        Guard::Service(TRADE_ONLY),
        Input::Limit(RESTING),
        Book,
    ),
    trade("/reconcile", Input::Body("reconcile", None), Book),
    open("/markets", Input::None, Book),
    open("/spreads", Input::None, Spreads),
    open("/spreads/:spreadId/book", Input::Limit(L2), Spreads),
    trade(
        "/spreads/:spreadId/list",
        Input::Body("spreadList", None),
        Spreads,
    ),
    trade(
        "/spreads/:spreadId/orders",
        Input::Body(
            "spreadOrder",
            proof("spreadId", "PLACE", "for a spread order"),
        ),
        Spreads,
    ),
    open("/rulebook", Input::None, Rulebook),
    open("/rulebook/versions", Input::None, Rulebook),
    route(
        "GET",
        "/surveillance/cases",
        Guard::Service(VENUE_CALLERS),
        Input::Limit(CASES),
        Venue,
    ),
    trade("/surveillance/adjudicate", Input::None, Venue),
    trade("/surveillance/fine", Input::None, Venue),
    route(
        "GET",
        "/operator/in-flight",
        Guard::Founder(Scope::Read),
        Input::None,
        Operator,
    ),
    route(
        "POST",
        "/operator/rulebook/check",
        Guard::Founder(Scope::Write),
        Input::BodyOrEmpty("rulebookDraft"),
        Rulebook,
    ),
    route(
        "POST",
        "/operator/rulebook/publish",
        Guard::Founder(Scope::Write),
        Input::BodyOrEmpty("rulebookPublish"),
        Rulebook,
    ),
    route(
        "POST",
        "/operator/halt",
        Guard::Founder(Scope::Write),
        Input::Founder { needs_market: true },
        Operator,
    ),
    route(
        "POST",
        "/operator/resume",
        Guard::Founder(Scope::Write),
        Input::Founder { needs_market: true },
        Operator,
    ),
    route(
        "POST",
        "/operator/halt-all",
        Guard::Founder(Scope::Write),
        Input::Founder {
            needs_market: false,
        },
        Operator,
    ),
    route(
        "POST",
        "/operator/resume-all",
        Guard::Founder(Scope::Write),
        Input::Founder {
            needs_market: false,
        },
        Operator,
    ),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Answer(Response),
    Owed(Slice),
}

pub struct Keys {
    pub verifier: ServiceVerifier,
    pub mode: Mode,
}

pub struct DoorConfig {
    pub internal_secret: String,
    /// `index.ts` passes `require` whatever `INTERNAL_SERVICE_BODY_BIND` says: order writes are money instructions.
    pub body_bind: BodyBind,
    pub keys: Option<Keys>,
    pub edge_secret: Option<String>,
    pub edge_key: Option<EdgeKey>,
    pub clock: fn() -> i64,
    /// svc-identity's two-person approvals (`IDENTITY_URL`; unwired without it).
    pub approvals: Box<dyn Approvals>,
    pub operator_ids: Vec<String>,
}

pub const HEALTH_LOCK_WAIT: std::time::Duration = std::time::Duration::from_secs(1);

pub struct MatchingDoor {
    cfg: DoorConfig,
    engine: Mutex<MatchingEngine>,
    venue_halted: Arc<AtomicBool>,
    service: String,
    latency: Mutex<OperationLatency>,
    metrics: Metrics,
    ids: RequestIds,
    founder_keys: operator::FounderKeys,
}

struct Inputs {
    schema: Schema,
    roots: Vec<(String, usize)>,
}

static INPUTS: LazyLock<Result<Inputs, String>> = LazyLock::new(|| {
    let doc =
        json::parse(include_str!("schemas.json")).map_err(|e| format!("schemas.json: {e:?}"))?;
    let schema = Schema::from_json(&doc)?;
    let roots = match doc.get("inputs") {
        Some(Json::Object(o)) => o
            .iter()
            .map(|(k, v)| match v {
                Json::Number(n) => format!("{n}")
                    .parse::<usize>()
                    .map(|i| (k.clone(), i))
                    .map_err(|e| e.to_string()),
                _ => Err(format!("schemas.json: input {k} names no part")),
            })
            .collect::<Result<Vec<_>, _>>()?,
        _ => return Err("schemas.json: no inputs".to_owned()),
    };
    Ok(Inputs { schema, roots })
});

pub fn parse(name: &str, value: Value) -> Result<Parsed, String> {
    let inputs = INPUTS.as_ref().map_err(Clone::clone)?;
    let root = inputs
        .roots
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, r)| *r)
        .ok_or_else(|| format!("no recorded input for {name}"))?;
    inputs
        .schema
        .parse(root, value, &MatchingRefines)
        .map_err(|t| t.0)
}

const MAX_PARAM_LENGTH: usize = 100;

#[derive(Debug, Clone, PartialEq)]
enum Body {
    Absent,
    Parsed(Json),
}

impl Body {
    fn value(&self) -> Value {
        match self {
            Body::Absent => Value::Undefined,
            Body::Parsed(j) => Value::from_json(j),
        }
    }

    fn or_empty(&self) -> Value {
        match self {
            Body::Absent | Body::Parsed(Json::Null) => Value::Object(Vec::new()),
            Body::Parsed(j) => Value::from_json(j),
        }
    }
}

fn fastify_error(status: u16, code: &str, error: &str, message: &str) -> Response {
    let body = Json::Object(vec![
        ("statusCode".to_owned(), Json::int(i64::from(status))),
        ("code".to_owned(), Json::str(code)),
        ("error".to_owned(), Json::str(error)),
        ("message".to_owned(), Json::str(message)),
    ]);
    Response {
        status,
        body: body.compact(),
    }
}

fn poisoned(v: &Json) -> bool {
    match v {
        Json::Object(fields) => fields.iter().any(|(k, child)| {
            k == "__proto__"
                || (k == "constructor" && matches!(child, Json::Object(c) if c.iter().any(|(ck, _)| ck == "prototype")))
                || poisoned(child)
        }),
        Json::Array(items) => items.iter().any(poisoned),
        _ => false,
    }
}

fn read_body(req: &Request<'_>) -> Result<(Body, Vec<u8>), Response> {
    let Some(content_type) = service_kit::trpc::header(req, "content-type") else {
        if req.body.is_empty() || req.method == "GET" || req.method == "HEAD" {
            return Ok((Body::Absent, Vec::new()));
        }
        return Err(fastify_error(
            415,
            "FST_ERR_CTP_INVALID_MEDIA_TYPE",
            "Unsupported Media Type",
            "Unsupported Media Type",
        ));
    };
    if req.method == "GET" || req.method == "HEAD" {
        return Ok((Body::Absent, Vec::new()));
    }
    let media = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match media.as_str() {
        "application/json" => {
            if req.body.is_empty() {
                return Err(fastify_error(
                    400,
                    "FST_ERR_CTP_EMPTY_JSON_BODY",
                    "Bad Request",
                    "Body cannot be empty when content-type is set to 'application/json'",
                ));
            }
            match json::parse(req.body) {
                Ok(v) if !poisoned(&v) => Ok((Body::Parsed(v), req.body.as_bytes().to_vec())),
                _ => Err(fastify_error(
                    400,
                    "FST_ERR_CTP_INVALID_JSON_BODY",
                    "Bad Request",
                    "Body is not valid JSON but content-type is set to 'application/json'",
                )),
            }
        }
        _ => Err(fastify_error(
            415,
            "FST_ERR_CTP_INVALID_MEDIA_TYPE",
            "Unsupported Media Type",
            "Unsupported Media Type",
        )),
    }
}

fn statics(r: &Route) -> usize {
    r.path.split('/').filter(|p| !p.starts_with(':')).count()
}

type Param = (&'static str, String, String);

fn find(method: &str, path: &str) -> Option<(&'static Route, Vec<Param>)> {
    let segments: Vec<&str> = path.split('/').collect();
    let mut found: Option<(&'static Route, Vec<Param>)> = None;
    for r in ROUTES
        .iter()
        .filter(|r| r.method == method || (method == "HEAD" && r.method == "GET"))
    {
        let pattern: Vec<&str> = r.path.split('/').collect();
        if pattern.len() != segments.len() {
            continue;
        }
        let mut params = Vec::new();
        let matched = pattern.iter().zip(&segments).all(|(p, s)| {
            if let Some(name) = p.strip_prefix(':') {
                if s.is_empty() {
                    return false;
                }
                params.push((
                    name,
                    (*s).to_owned(),
                    service_kit::trpc::percent_decode(s, false),
                ));
                true
            } else {
                p == s
            }
        });
        if matched && found.as_ref().is_none_or(|(f, _)| statics(r) > statics(f)) {
            found = Some((r, params));
        }
    }
    found
}

fn query(url: &str) -> Vec<(String, Json)> {
    let Some((_, q)) = url.split_once('?') else {
        return Vec::new();
    };
    let mut out: Vec<(String, Json)> = Vec::new();
    for pair in q.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let (k, v) = (
            service_kit::trpc::percent_decode(k, true),
            service_kit::trpc::percent_decode(v, true),
        );
        match out.iter_mut().find(|(key, _)| *key == k) {
            Some((_, Json::Array(list))) => list.push(Json::String(v)),
            Some((_, slot)) => *slot = Json::Array(vec![slot.clone(), Json::String(v)]),
            None => out.push((k, Json::String(v))),
        }
    }
    out
}

pub fn published_limit(raw: &str) -> Option<u32> {
    let t = service_kit::schema::js_trim(raw);
    if t.is_empty() || !t.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let digits = t.trim_start_matches('0');
    if digits.len() > 3 {
        return None;
    }
    let n: u32 = if digits.is_empty() {
        0
    } else {
        digits.parse().ok()?
    };
    (1..=500).contains(&n).then_some(n)
}

fn idempotency_key_ok(v: &Value) -> bool {
    match v {
        Value::String(s) => {
            let n = service_kit::s2s::js_length(service_kit::schema::js_trim(s));
            (8..=200).contains(&n)
        }
        _ => false,
    }
}

fn answer(r: Response) -> Outcome {
    Outcome::Answer(r)
}

impl MatchingDoor {
    pub fn new(cfg: DoorConfig, engine: MatchingEngine) -> Result<MatchingDoor, String> {
        INPUTS.as_ref().map_err(Clone::clone)?;
        let started = (cfg.clock)();
        Ok(MatchingDoor {
            cfg,
            venue_halted: engine.venue_halt_flag(),
            engine: Mutex::new(engine),
            service: "svc-matching".to_owned(),
            latency: Mutex::new(OperationLatency::new(started)),
            metrics: Metrics::default(),
            ids: RequestIds::new(),
            founder_keys: operator::FounderKeys::default(),
        })
    }

    #[must_use]
    pub fn with_service_name(mut self, service: &str) -> MatchingDoor {
        service.clone_into(&mut self.service);
        self
    }

    pub fn metrics(&self) -> &Metrics {
        &self.metrics
    }

    pub fn decide(&self, req: &Request<'_>) -> Outcome {
        let started = std::time::Instant::now();
        let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
        let Some((route, params)) = find(req.method, path) else {
            return answer(errors::route_not_found(req.method, req.url));
        };
        if params
            .iter()
            .any(|(_, raw, _)| raw.len() > MAX_PARAM_LENGTH)
        {
            return answer(errors::param_too_long(req.url));
        }
        let outcome = self.routed(req, route, &params);
        if let Some(op) = status::operation_of(req.method, Some(route.path)) {
            let code = match &outcome {
                Outcome::Answer(r) => r.status,
                Outcome::Owed(_) => 503,
            };
            let engine = self.engine();
            let market = params
                .iter()
                .find(|(n, _, _)| *n == "marketId")
                .map(|(_, _, v)| v.as_str())
                .filter(|m| engine.markets().iter().any(|k| k == m));
            self.latency
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .observe(op, started.elapsed(), code, market);
        }
        outcome
    }

    fn routed(&self, req: &Request<'_>, route: &Route, params: &[Param]) -> Outcome {
        let (body, raw) = match read_body(req) {
            Ok(b) => b,
            Err(refused) => return answer(refused),
        };
        let checked = match route.guard {
            Guard::Open => Ok(String::new()),
            Guard::Service(allowed) => self.service(req, allowed, &raw).map(|()| String::new()),
            Guard::Founder(scope) => self.founder(req, scope),
        };
        let user_id = match checked {
            Ok(user_id) => user_id,
            Err(refused) => return answer(refused),
        };
        let parsed = match input(req, route, &body, params) {
            Ok(parsed) => parsed,
            Err(refused) => return answer(refused),
        };
        if route.slice == Slice::Rulebook {
            let publisher = rulebook::Publisher {
                user_id: &user_id,
                approvals: self.cfg.approvals.as_ref(),
                operator_ids: &self.cfg.operator_ids,
            };
            let mut engine = self.engine.lock().unwrap_or_else(PoisonError::into_inner);
            return rulebook::serve(route, &parsed, &publisher, &mut engine);
        }
        if route.slice == Slice::Serve {
            return answer(self.serve(route.path));
        }
        let param = |name: &str| {
            params
                .iter()
                .find(|(n, _, _)| *n == name)
                .map_or_else(String::new, |(_, _, v)| v.clone())
        };
        let mut engine = self.engine.lock().unwrap_or_else(PoisonError::into_inner);
        match route.slice {
            Slice::Liquidity => liquidity::serve(route, &param, &parsed, &mut engine),
            Slice::Spreads => {
                let approvals = spreads::Approvals {
                    consumer: self.cfg.approvals.as_ref(),
                    operator_ids: &self.cfg.operator_ids,
                };
                spreads::serve(route, req, &param, &parsed, &mut engine, &approvals)
            }
            Slice::Venue => venue::serve(&self.cfg, route, req, &param, &parsed, &mut engine),
            Slice::Operator => operator::serve(
                &self.cfg,
                &self.founder_keys,
                route,
                &user_id,
                &parsed,
                &mut engine,
            ),
            _ => book::serve(route, req, &param, &parsed, &mut engine),
        }
    }

    fn serve(&self, path: &str) -> Response {
        match path {
            "/ready" => status::ready(&self.engine()),
            "/metrics" => Response {
                status: 200,
                body: self.metrics.render(),
            },
            _ => {
                let Some(engine) = self.engine_within(HEALTH_LOCK_WAIT) else {
                    return Response {
                        status: 200,
                        body: status::busy_health_body(
                            &self.service,
                            self.venue_halted.load(Ordering::SeqCst),
                        )
                        .compact(),
                    };
                };
                let latency = self.latency.lock().unwrap_or_else(PoisonError::into_inner);
                Response {
                    status: 200,
                    body: status::health_body(
                        &self.service,
                        &engine,
                        Some(&latency),
                        (self.cfg.clock)(),
                    )
                    .compact(),
                }
            }
        }
    }

    pub fn engine(&self) -> MutexGuard<'_, MatchingEngine> {
        self.engine.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn engine_within(&self, wait: std::time::Duration) -> Option<MutexGuard<'_, MatchingEngine>> {
        let deadline = std::time::Instant::now() + wait;
        loop {
            match self.engine.try_lock() {
                Ok(engine) => return Some(engine),
                Err(TryLockError::Poisoned(p)) => return Some(p.into_inner()),
                Err(TryLockError::WouldBlock) if std::time::Instant::now() >= deadline => {
                    return None;
                }
                Err(TryLockError::WouldBlock) => {
                    std::thread::sleep(std::time::Duration::from_millis(1))
                }
            }
        }
    }

    fn service(&self, req: &Request<'_>, allowed: &[&str], raw: &[u8]) -> Result<(), Response> {
        let incoming = Incoming {
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: Some(raw),
        };
        let keys = self.cfg.keys.as_ref();
        let auth = s2s_verify::verify_request(
            &incoming,
            keys.map(|k| &k.verifier),
            Some(&self.cfg.internal_secret),
            keys.map_or(Mode::Dual, |k| k.mode),
            self.cfg.body_bind,
            (self.cfg.clock)().div_euclid(1000),
        );
        match auth.service {
            Some(service) if allowed.contains(&service.as_str()) => Ok(()),
            Some(_) => Err(errors::forbidden()),
            None => Err(errors::unauthenticated(
                auth.rejected.unwrap_or("unauthenticated"),
            )),
        }
    }

    /// `founderPrincipal(req, scope)`: the edge principal, believed, with the door's scope; its user id.
    fn founder(&self, req: &Request<'_>, scope: Scope) -> Result<String, Response> {
        if self.cfg.edge_secret.is_none() && self.cfg.edge_key.is_none() {
            return Err(errors::operator_auth_unconfigured());
        }
        let header = |name: &str| service_kit::trpc::header(req, name);
        let region = header("x-intafaced-region").unwrap_or_else(|| "XX".to_owned());
        let principal = edge::verify_reason(
            header("x-intafaced-principal").as_deref(),
            header("x-intafaced-principal-sig").as_deref(),
            self.cfg.edge_secret.as_deref(),
            self.cfg.edge_key.as_ref(),
            Instant((self.cfg.clock)()),
            &region,
        )
        .map_err(|r| errors::principal_refused(r.word()))?;
        let refused = |r: service_kit::access::Refused| errors::auth_error(&r.code, &r.message);
        match scope {
            Scope::Read => {
                service_kit::access::require_scope(&principal, "admin:read").map_err(refused)?;
            }
            Scope::Write => {
                service_kit::access::require_scope(&principal, "admin:write").map_err(refused)?;
                service_kit::access::require_mfa(&principal).map_err(refused)?;
            }
        }
        Ok(principal.user_id)
    }
}

fn input(
    req: &Request<'_>,
    route: &Route,
    body: &Body,
    params: &[Param],
) -> Result<Value, Response> {
    let param = |name: &str| {
        params
            .iter()
            .find(|(n, _, _)| *n == name)
            .map_or("", |(_, _, v)| v.as_str())
    };
    match route.input {
        Input::None => Ok(Value::Undefined),
        Input::Account => {
            let n = service_kit::s2s::js_length(param("accountId"));
            if (1..=128).contains(&n) {
                Ok(Value::Undefined)
            } else {
                Err(errors::bad_request(vec![
                    "accountId: must be 1 to 128 characters".to_owned(),
                ]))
            }
        }
        Input::Limit(code) => {
            let q = query(req.url);
            match q.iter().find(|(k, _)| k == "limit").map(|(_, v)| v) {
                None => Err(errors::coded(400, code)),
                Some(Json::String(raw)) => published_limit(raw)
                    .map(|_| Value::Undefined)
                    .ok_or_else(|| errors::coded(400, code)),
                Some(_) => Err(errors::thrown("raw.trim is not a function")),
            }
        }
        Input::Body(name, rule) => {
            let parsed = checked(name, body.value())?;
            if name == "submit" {
                post_only(&parsed)?;
            }
            if let Some(rule) = rule {
                bound(&parsed, rule, param(rule.param))?;
            }
            Ok(parsed)
        }
        Input::BodyOrEmpty(name) => checked(name, body.or_empty()),
        Input::Founder { needs_market } => {
            let parsed = checked("founder", body.or_empty())?;
            if !idempotency_key_ok(parsed.get("idempotencyKey")) {
                return Err(errors::plain(
                    400,
                    "matching.idempotency_key_invalid",
                    "idempotencyKey must be 8 to 200 characters",
                ));
            }
            let market = parsed.get("marketId").as_str().unwrap_or("");
            if needs_market && market.is_empty() {
                return Err(errors::plain(
                    400,
                    "matching.market_required",
                    "marketId is required for this door",
                ));
            }
            Ok(parsed)
        }
    }
}

fn checked(name: &str, value: Value) -> Result<Value, Response> {
    match parse(name, value) {
        Ok(Parsed::Ok(v)) => Ok(v),
        Ok(Parsed::Issues(issues)) => Err(errors::bad_request(
            issues.iter().map(errors::issue_line).collect(),
        )),
        Err(thrown) => Err(errors::thrown(&thrown)),
    }
}

fn post_only(parsed: &Value) -> Result<(), Response> {
    let tif = parsed.get("tif").as_str().unwrap_or("");
    if matches!(parsed.get("postOnly"), Value::Bool(true)) && (tif == "IOC" || tif == "FOK") {
        return Err(errors::bad_request(vec![
            "postOnly cannot rest an immediate time-in-force; the engine does not invent a price"
                .to_owned(),
        ]));
    }
    Ok(())
}

fn bound(parsed: &Value, rule: ProofRule, route_value: &str) -> Result<(), Response> {
    let proof = parsed.get("lifecycleProof");
    let expected = rule.action.unwrap_or_else(|| {
        let po = parsed.get("tif").as_str() == Some("PO")
            || matches!(parsed.get("postOnly"), Value::Bool(true));
        if po { "PLACE_POST_ONLY" } else { "PLACE" }
    });
    let mut issues = Vec::new();
    if proof.get("snapshot").get("marketId").as_str() != Some(route_value) {
        issues.push(format!(
            "lifecycleProof.snapshot.marketId: must match the route {}",
            rule.param
        ));
    }
    if proof.get("action").as_str() != Some(expected) {
        issues.push(format!(
            "lifecycleProof.action: must be {expected} {}",
            rule.what
        ));
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(errors::bad_request(issues))
    }
}

impl Door for MatchingDoor {
    fn next_request_id(&self) -> String {
        self.ids.next()
    }

    fn handle_as(&self, req: &Request<'_>, _request_id: &str) -> Response {
        match self.decide(req) {
            Outcome::Answer(r) => r,
            Outcome::Owed(slice) => not_ported(slice),
        }
    }

    fn status(&self, req: &Request<'_>) -> Option<Response> {
        Some(self.handle_as(req, ""))
    }

    fn metrics(&self) -> Option<&Metrics> {
        Some(&self.metrics)
    }
}

pub fn not_ported(slice: Slice) -> Response {
    let body = Json::Object(vec![
        (
            "message".to_owned(),
            Json::str(format!(
                "svc-matching does not serve this call (slice {})",
                slice.name()
            )),
        ),
        ("code".to_owned(), Json::str("matching.not_ported")),
    ]);
    Response {
        status: 503,
        body: body.compact(),
    }
}

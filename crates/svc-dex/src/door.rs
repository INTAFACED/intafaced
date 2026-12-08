//! svc-dex's tRPC door (`router.ts`, served as `index.ts` mounts it): each call found by its path, its method checked,
//! the jurisdiction matrix run for every call but `health` (a sanctioned region is a legal constraint, not a custody
//! one), then its input read and checked, then the call. The edge principal is believed only when its signature checks
//! out; a forged or unsigned one is no principal. Errors carry no stack (`packages/contracts/src/trpc.ts`).

use std::sync::Arc;

use service_kit::access::Jurisdiction;
use service_kit::edge::{self, EdgeKey};
use service_kit::json::Json;
use service_kit::money::parse_amount;
use service_kit::server::{Door, Request, RequestIds, Response};
use service_kit::time::Instant;
use service_kit::trpc::{self, TrpcError};
use service_kit::zod;

use crate::auth::Sessions;
use crate::error::{Refusal, internal};
use crate::honesty;
use crate::inputs;
use crate::order::{limit, trigger};
use crate::quote::hide_list::{self, Reader};
use crate::quote::service::{Failure, source_quote};
use crate::quote::venue::Venue;
use crate::route::{self, VenueQuote};

/// The venues for one caller's screened region (`DexRouterDeps.venues`); `Err` is a refusal thrown while building them.
pub type Venues = Box<dyn Fn(&str) -> Result<Vec<Box<dyn Venue>>, Refusal> + Send + Sync>;

/// Everything the door answers from (`DexRouterDeps`).
pub struct Deps {
    pub venues: Venues,
    pub max_age_ms: Option<i64>,
    pub depth: Option<i64>,
    pub hide_list: Option<Box<dyn Reader>>,
    pub now: fn() -> Instant,
    pub honesty: honesty::Door,
    pub trigger: Arc<trigger::Deps>,
    pub sessions: Sessions,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Caller {
    Public,
    Jurisdiction,
}

/// Each call: its path, whether it is a query, and who may call it.
const CALLS: &[(&str, bool, Caller)] = &[
    ("health", true, Caller::Public),
    ("quote", true, Caller::Jurisdiction),
    ("routePreview", true, Caller::Jurisdiction),
    ("limitOrder", false, Caller::Jurisdiction),
    ("order.validate", false, Caller::Jurisdiction),
    ("order.createTrigger", false, Caller::Jurisdiction),
    ("order.get", true, Caller::Jurisdiction),
    ("order.attempts", true, Caller::Jurisdiction),
    ("auth.challenge", false, Caller::Jurisdiction),
    ("auth.verify", false, Caller::Jurisdiction),
    ("auth.refresh", false, Caller::Jurisdiction),
    ("auth.logout", false, Caller::Jurisdiction),
    ("auth.logoutAll", false, Caller::Jurisdiction),
    ("orders.count", false, Caller::Jurisdiction),
];

/// `procedureCallers(router)`: each call's path, kind and caller, sorted by path.
pub fn callers() -> Json {
    let mut rows: Vec<&(&str, bool, Caller)> = CALLS.iter().collect();
    rows.sort_by_key(|(p, _, _)| *p);
    Json::Array(
        rows.into_iter()
            .map(|(path, is_query, caller)| {
                Json::obj([
                    ("path", Json::str(*path)),
                    (
                        "type",
                        Json::str(if *is_query { "query" } else { "mutation" }),
                    ),
                    (
                        "caller",
                        Json::str(if *caller == Caller::Public {
                            "public"
                        } else {
                            "jurisdiction"
                        }),
                    ),
                ])
            })
            .collect(),
    )
}

/// The door.
pub struct DexDoor {
    secret: String,
    edge_key: Option<EdgeKey>,
    jurisdiction: Jurisdiction,
    deps: Deps,
    requests: RequestIds,
}

fn bad_input(issues: &[zod::Issue]) -> TrpcError {
    TrpcError::plain("BAD_REQUEST", zod::message(issues))
}

fn checked<T>(v: Result<T, Vec<zod::Issue>>) -> Result<T, TrpcError> {
    v.map_err(|i| bad_input(&i))
}

fn refused(r: Refusal) -> TrpcError {
    r.into_trpc()
}

/// `toTrpcError` and the hide list's and internal book's mappings in `router.ts`.
fn quote_failure(f: Failure) -> TrpcError {
    match f {
        Failure::Thrown(m) => internal(m),
        Failure::Refused { code, message } => {
            let status = match code {
                "dex.quote.no_liquidity" => "NOT_FOUND",
                "dex.quote.depth_unset" | "dex.quote.max_age_unset" => "PRECONDITION_FAILED",
                _ => "SERVICE_UNAVAILABLE",
            };
            Refusal::new(status, code, message).into_trpc()
        }
    }
}

fn hide_refused(r: hide_list::Refused) -> TrpcError {
    let status = match r.code {
        hide_list::MARKET_HIDDEN | hide_list::POOL_HIDDEN => "NOT_FOUND",
        hide_list::HIDE_LIST_UNSET => "PRECONDITION_FAILED",
        _ => "SERVICE_UNAVAILABLE",
    };
    Refusal::new(status, r.code, r.message).into_trpc()
}

impl DexDoor {
    pub fn new(secret: String, jurisdiction: Jurisdiction, deps: Deps) -> DexDoor {
        DexDoor {
            secret,
            edge_key: None,
            jurisdiction,
            deps,
            requests: RequestIds::new(),
        }
    }

    /// Also believes principals the edge signed with its key (`EDGE_PRINCIPAL_PUBLIC_KEY`).
    pub fn with_edge_key(mut self, key: EdgeKey) -> DexDoor {
        self.edge_key = Some(key);
        self
    }

    pub fn deps(&self) -> &Deps {
        &self.deps
    }

    /// Answers one request under the id the server already gave it.
    pub fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        let Some((path, query)) = trpc::route(req.url) else {
            return trpc::route_not_found(req);
        };
        match self.answer(req, &path, query) {
            Ok(data) => trpc::ok(data),
            Err(e) => trpc::render(&e, &path, request_id, crate::SERVICE, false),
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
                "Batching is not served by svc-dex in Rust",
            ));
        }
        let Some(&(_, is_query, caller)) = CALLS.iter().find(|(p, _, _)| *p == path) else {
            return Err(trpc::no_procedure(path));
        };
        trpc::check_method(req.method, is_query, path)?;
        let now = (self.deps.now)();
        let region = trpc::header(req, "x-intafaced-region").unwrap_or_else(|| "XX".to_owned());
        let principal = edge::verify_with(
            trpc::header(req, "x-intafaced-principal").as_deref(),
            trpc::header(req, "x-intafaced-principal-sig").as_deref(),
            &self.secret,
            self.edge_key.as_ref(),
            now,
            &region,
        );
        if caller == Caller::Jurisdiction {
            self.jurisdiction
                .check_open(&region)
                .map_err(TrpcError::guard)?;
        }
        if path == "health" {
            return Ok(Some(honesty::health(self.deps.honesty)));
        }
        // The input is read only now, after the guard, as tRPC reads it lazily.
        let raw = trpc::read_input(req, query)?;
        let input = raw.as_ref();
        let user = principal.as_ref().map(|p| p.user_id.as_str());
        let d = &self.deps;
        let t = d.trigger.as_ref();
        let data = match path {
            "quote" => self.quote(checked(inputs::quote(input))?, &region)?,
            "routePreview" => preview(checked(inputs::route_preview(input))?)?,
            "limitOrder" => {
                return Err(
                    limit::place(user, &checked(inputs::limit_order(input))?, now).into_trpc(),
                );
            }
            "order.validate" => {
                trigger::validate(t, user, &checked(inputs::trigger_order(input))?, now)
                    .map_err(refused)?
            }
            "order.createTrigger" => {
                trigger::create(t, user, &checked(inputs::trigger_order(input))?, now)
                    .map_err(refused)?
            }
            "order.get" => {
                trigger::get(t, user, &checked(inputs::order_hash(input))?).map_err(refused)?
            }
            "order.attempts" => {
                trigger::attempts(t, user, &checked(inputs::order_hash(input))?).map_err(refused)?
            }
            "auth.challenge" => {
                let (address, chain) = checked(inputs::auth_challenge(input))?;
                d.sessions
                    .challenge(&address, chain, now)
                    .map_err(refused)?
            }
            "auth.verify" => {
                let (challenge, signature) = checked(inputs::auth_verify(input))?;
                d.sessions
                    .verify(&challenge, &signature, now)
                    .map_err(refused)?
            }
            "auth.refresh" => d
                .sessions
                .refresh(&checked(inputs::token(input, "refreshToken"))?, now)
                .map_err(refused)?,
            "auth.logout" => d
                .sessions
                .logout(&checked(inputs::token(input, "accessToken"))?, now)
                .map_err(refused)?,
            "auth.logoutAll" => d
                .sessions
                .logout_all(&checked(inputs::token(input, "accessToken"))?, now)
                .map_err(refused)?,
            "orders.count" => {
                let wallet = checked(inputs::wallet(input))?;
                let count = t
                    .book
                    .lock()
                    .map_err(|_| internal("the order book lock is poisoned"))?
                    .count_by_maker(&wallet);
                Json::obj([
                    ("wallet", Json::str(wallet)),
                    ("count", Json::int(i64::try_from(count).unwrap_or(i64::MAX))),
                ])
            }
            _ => return Err(trpc::no_procedure(path)),
        };
        Ok(Some(data))
    }

    /// `quote`: the hide list after the owner settings and before any venue is read, then a live quote.
    fn quote(&self, q: inputs::Quote, region: &str) -> Result<Json, TrpcError> {
        let d = &self.deps;
        let hidden = if d.max_age_ms.is_some() && d.depth.is_some() {
            Some(
                hide_list::assert_market_listed(d.hide_list.as_deref(), &q.symbol)
                    .map_err(hide_refused)?,
            )
        } else {
            None
        };
        let built = (d.venues)(region).map_err(refused)?;
        let had = built.len();
        let venues = match &hidden {
            Some(list) => hide_list::without_hidden_pools(built, list),
            None => built,
        };
        if had > 0 && venues.is_empty() {
            return Err(hide_refused(hide_list::Refused {
                code: hide_list::POOL_HIDDEN,
                message:
                    "every pool that quotes this market is hidden by INTAFACED; no quote is given"
                        .to_owned(),
            }));
        }
        let qty = parse_amount(&q.qty).map_err(internal)?;
        source_quote(
            &venues,
            d.max_age_ms,
            d.depth,
            &d.now,
            &q.symbol,
            &q.side,
            qty,
        )
        .map_err(quote_failure)
    }
}

/// `routePreview`: the routing arithmetic over the caller's own quotes. Never a price.
fn preview(p: inputs::Preview) -> Result<Json, TrpcError> {
    let quotes = p
        .quotes
        .iter()
        .map(|q| {
            Ok(VenueQuote {
                venue: q.venue.clone(),
                kind: if q.kind == "pool" { "pool" } else { "book" },
                fillable_qty: parse_amount(&q.fillable_qty)?,
                quote_amount: parse_amount(&q.quote_amount)?,
                fee_bps: q.fee_bps,
                settlement_cost: parse_amount(&q.settlement_cost)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()
        .map_err(internal)?;
    let qty = parse_amount(&p.qty).map_err(internal)?;
    let r = route::route(&p.side, qty, &quotes).map_err(internal)?;
    Ok(route::present(&r, "preview", false))
}

/// The kit's server serves the door; `/health` and `/ready` answer the door's honesty.
impl Door for DexDoor {
    fn next_request_id(&self) -> String {
        self.requests.next()
    }

    fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response {
        DexDoor::handle_as(self, req, request_id)
    }

    fn status(&self, req: &Request<'_>) -> Option<Response> {
        let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
        let body = match path {
            "/health" => honesty::health(self.deps.honesty),
            "/ready" => honesty::ready(self.deps.honesty),
            _ => return None,
        };
        Some(Response {
            status: 200,
            body: body.compact(),
        })
    }
}

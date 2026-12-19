use std::sync::Arc;

use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use super::Gateway;
use super::changes::{self, ChangeInput, ChangeStore, DeskError, RouteOverride};
use super::routing::{Price, Route};
use crate::db::{Store, StoreError, with_client};
use crate::door::Ctx;

pub struct GatewaySlice {
    pub gateway: Arc<Gateway>,
    pub fee_asset_id: String,
    pub metering_enabled: Option<bool>,
    pub window_minutes: i64,
}

fn desk_error(e: DeskError) -> TrpcError {
    match e {
        DeskError::Refused(code) => TrpcError::caused(changes::status_of(code), code, code),
        DeskError::Store(e) => store_error(e),
    }
}

fn store_error(e: StoreError) -> TrpcError {
    TrpcError {
        code: "INTERNAL_SERVER_ERROR",
        message: e.message,
        intafaced_code: None,
        cause: e.code,
        preview: None,
        spend: None,
    }
}

fn rate_json(price: Option<&Price>) -> (Json, Json) {
    match price {
        Some(p) => (
            Json::str(service_kit::money::format_amount(p.input_per_million)),
            Json::str(service_kit::money::format_amount(p.output_per_million)),
        ),
        None => (Json::Null, Json::Null),
    }
}

impl GatewaySlice {
    pub fn unwired(fee_asset_id: &str) -> GatewaySlice {
        GatewaySlice {
            gateway: Arc::new(Gateway::new(
                Vec::new(),
                super::routing::RoutingTable::default(),
            )),
            fee_asset_id: fee_asset_id.to_owned(),
            metering_enabled: None,
            window_minutes: 15,
        }
    }

    pub fn refresh(&self, store: &Store) -> Result<Vec<RouteOverride>, StoreError> {
        let overrides = with_client(store.pool()?, changes::read_overrides)?;
        self.gateway.set_overrides(overrides.clone());
        Ok(overrides)
    }

    fn engine(&self, route: &Route) -> (Json, Json) {
        let (engine, metered) = self.gateway.route_engine(route, self.metering_enabled);
        (Json::str(engine.name()), Json::Bool(metered))
    }

    pub fn handle(&self, store: &Store, ctx: &Ctx<'_>) -> Result<Option<Json>, TrpcError> {
        let user = ctx.principal.map_or("", |p| p.user_id.as_str());
        match ctx.call.path {
            "routes.list" => Ok(Some(self.list(ctx.now))),
            "routes.desk" => self.desk(store, ctx.now).map(Some).map_err(desk_error),
            "routes.propose" => {
                let input = &ctx.input;
                let rate = |k: &str| input.get(k).as_str().map(str::to_owned);
                let change = ChangeInput {
                    task: input.get("task").as_str().unwrap_or("").to_owned(),
                    max_output_tokens: whole(input.get("maxOutputTokens")),
                    input_per_million: rate("inputPerMillion"),
                    output_per_million: rate("outputPerMillion"),
                };
                let request_id = input.get("requestId").as_str().unwrap_or("");
                self.store(store, ctx.now)
                    .and_then(|s| s.propose(user, &change, request_id))
                    .map(|v| Some(v.json()))
                    .map_err(desk_error)
            }
            "routes.withdraw" => {
                let id = ctx.input.get("changeId").as_str().unwrap_or("");
                self.store(store, ctx.now)
                    .and_then(|s| s.withdraw(user, id))
                    .map(|v| Some(v.json()))
                    .map_err(desk_error)
            }
            "routes.confirm" => {
                let id = ctx.input.get("changeId").as_str().unwrap_or("");
                let view = self
                    .store(store, ctx.now)
                    .and_then(|s| s.confirm(user, id))
                    .map_err(desk_error)?;
                self.refresh(store).map_err(store_error)?;
                Ok(Some(view.json()))
            }
            other => Err(TrpcError::plain(
                "INTERNAL_SERVER_ERROR",
                format!("svc-agents in Rust: {other} is not a gateway call"),
            )),
        }
    }

    fn store<'a>(&'a self, store: &'a Store, now: Instant) -> Result<ChangeStore<'a>, DeskError> {
        let pool = store
            .pool()
            .map_err(|_| DeskError::Refused("agents.capability_unavailable"))?;
        Ok(ChangeStore {
            pool,
            base: self.gateway.base(),
            window_minutes: self.window_minutes,
            now,
        })
    }

    pub fn list(&self, now: Instant) -> Json {
        let table = self.gateway.routing_table(now);
        Json::Array(
            table
                .routes
                .iter()
                .map(|route| {
                    let (i, o) = rate_json(route.price.as_ref());
                    let (engine, metered) = self.engine(route);
                    Json::obj([
                        ("task", Json::str(route.task.clone())),
                        ("maxOutputTokens", Json::int(route.max_output_tokens)),
                        ("capability", Json::str(route.capability.name())),
                        ("inputPerMillion", i),
                        ("outputPerMillion", o),
                        ("assetId", Json::str(self.fee_asset_id.clone())),
                        ("engine", engine),
                        ("metered", metered),
                    ])
                })
                .collect(),
        )
    }

    fn desk(&self, store: &Store, now: Instant) -> Result<Json, DeskError> {
        let pool = self.store(store, now)?.pool;
        let overrides = self.refresh(store)?;
        let desk = with_client(pool, changes::read_desk)?;
        let table = self.gateway.routing_table(now);
        let routes = table
            .routes
            .iter()
            .map(|route| {
                let next = overrides
                    .iter()
                    .find(|o| o.task == route.task && o.price_from.0 > now.0);
                let (i, o) = rate_json(route.price.as_ref());
                let (engine, metered) = self.engine(route);
                let next_rate = next.map_or(Json::Null, |n| {
                    let (ni, no) = rate_json(n.price.as_ref());
                    Json::obj([
                        ("inputPerMillion", ni),
                        ("outputPerMillion", no),
                        ("from", Json::str(n.price_from.iso())),
                    ])
                });
                let of = |list: &[changes::ChangeView]| {
                    list.iter()
                        .find(|c| c.task == route.task)
                        .map_or(Json::Null, changes::ChangeView::json)
                };
                Json::obj([
                    ("task", Json::str(route.task.clone())),
                    ("capability", Json::str(route.capability.name())),
                    ("providerId", Json::str(route.provider_id.clone())),
                    ("model", Json::str(route.model.clone())),
                    ("providerSource", Json::str("configuration")),
                    ("maxOutputTokens", Json::int(route.max_output_tokens)),
                    ("inputPerMillion", i),
                    ("outputPerMillion", o),
                    ("nextRate", next_rate),
                    ("assetId", Json::str(self.fee_asset_id.clone())),
                    ("engine", engine),
                    ("metered", metered),
                    ("pending", of(&desk.pending)),
                    ("lastChange", of(&desk.applied)),
                ])
            })
            .collect();
        Ok(Json::obj([
            ("routes", Json::Array(routes)),
            (
                "audit",
                Json::Array(desk.audit.iter().map(changes::AuditView::json).collect()),
            ),
        ]))
    }
}

fn whole(v: &Value) -> i64 {
    match v.as_number() {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "zod's int check passed: a whole number; one past i64 saturates and is refused as out of range"
        )]
        Some(n) => n as i64,
        None => 0,
    }
}

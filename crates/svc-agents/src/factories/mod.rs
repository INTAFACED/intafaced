pub mod copy_intel;
pub mod js;
pub mod merchant;
pub mod scanner;
pub mod support;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::pg::Pool;
use service_kit::time::{Instant, js_date};
use service_kit::trpc::TrpcError;

use crate::db::Store;
use crate::door::Ctx;
use crate::gateway::desk::GatewaySlice;
use crate::metering::Metering;
use crate::metering::settle;
use crate::runtime::{self, Rt, RunError, Runtime, to_trpc};

#[derive(Default)]
pub struct Factories {
    pub spot_tickers: Option<Box<dyn scanner::SpotTickers>>,
    pub support_desk: Option<Box<dyn support::Desk>>,
    pub copy_leaders: Option<Box<dyn copy_intel::LeaderFixtures>>,
    pub copy_leader_plane: copy_intel::LivePlane,
    pub pay_metrics: Option<Box<dyn merchant::PayMetrics>>,
}

impl Factories {
    pub fn unwired() -> Factories {
        Factories::default()
    }
}

pub struct Cx<'a> {
    pub ctx: &'a Ctx<'a>,
    pub store: &'a Store,
    pub gateway: &'a GatewaySlice,
    pub m: &'a Metering,
    pub rt: &'a Runtime,
    pub ports: &'a Factories,
}

impl<'a> Cx<'a> {
    pub fn x(&self) -> Result<Rt<'a>, RunError> {
        let pool: &'a Pool = self.store.pool()?;
        Ok(Rt {
            rt: self.rt,
            pool,
            gateway: &self.gateway.gateway,
            m: self.m,
            now: self.ctx.now,
        })
    }

    pub fn fee_asset_id(&self) -> &str {
        &self.gateway.fee_asset_id
    }

    pub fn user(&self) -> &str {
        self.ctx.principal.map_or("", |p| p.user_id.as_str())
    }

    pub fn tier(&self) -> &str {
        self.ctx.principal.map_or("", |p| p.tier.as_str())
    }

    pub fn now_of(&self, key: &str) -> Instant {
        self.ctx
            .input
            .get(key)
            .as_str()
            .and_then(js_date)
            .unwrap_or(self.ctx.now)
    }
}

pub fn handle(
    ctx: &Ctx<'_>,
    store: &Store,
    gateway: &GatewaySlice,
    m: &Metering,
    rt: &Runtime,
    ports: &Factories,
) -> Result<Option<Json>, TrpcError> {
    let cx = Cx {
        ctx,
        store,
        gateway,
        m,
        rt,
        ports,
    };
    let path = ctx.call.path;
    let answer = if let Some(call) = path.strip_prefix("scanner.") {
        scanner::handle(&cx, call)
    } else if let Some(call) = path.strip_prefix("support.") {
        support::handle(&cx, call)
    } else if let Some(call) = path.strip_prefix("copyIntel.") {
        copy_intel::handle(&cx, call)
    } else if let Some(call) = path.strip_prefix("merchant.") {
        merchant::handle(&cx, call)
    } else {
        Err(RunError::Trpc(crate::door::not_ported(ctx.call.slice)))
    };
    answer.map(Some).map_err(to_trpc)
}

pub fn unmetered(asset_id: &str) -> Json {
    Json::obj([
        ("sessionId", Json::Null),
        ("billedAmount", Json::str("0")),
        ("assetId", Json::str(asset_id)),
        ("sessionClosed", Json::Bool(false)),
        ("settlements", Json::Array(Vec::new())),
    ])
}

fn metering_output(
    session_id: &str,
    asset_id: &str,
    results: &[crate::metering::meter::Settlement],
    session_closed: bool,
) -> Json {
    let total: Amount = results.iter().map(|r| r.amount).sum();
    Json::obj([
        ("sessionId", Json::str(session_id)),
        ("billedAmount", Json::str(format_amount(total))),
        ("assetId", Json::str(asset_id)),
        ("sessionClosed", Json::Bool(session_closed)),
        (
            "settlements",
            Json::Array(
                results
                    .iter()
                    .map(|r| {
                        Json::obj([
                            ("windowId", Json::str(r.window_id.clone())),
                            ("amount", Json::str(format_amount(r.amount))),
                            ("chargeKey", Json::str(r.charge_key.clone())),
                            ("settled", Json::Bool(r.settled)),
                        ])
                    })
                    .collect(),
            ),
        ),
    ])
}

pub fn settle_and_close(x: &Rt<'_>, session_id: &str, asset_id: &str) -> Result<Json, RunError> {
    let results = settle::settle_session(x.m, x.pool, session_id, x.now)?;
    let closed = runtime::close_session(x, session_id).is_ok_and(|s| s.status == "closed");
    Ok(metering_output(session_id, asset_id, &results, closed))
}

pub fn metered_run(
    x: &Rt<'_>,
    user_id: &str,
    agent_id: &str,
    asset_id: &str,
    run: impl FnOnce(&str) -> Result<Json, RunError>,
) -> Result<Json, RunError> {
    let session = runtime::open_session(x, user_id, agent_id)?;
    match run(&session.id) {
        Ok(answer) => {
            let metering = settle_and_close(x, &session.id, asset_id)?;
            Ok(with_field(answer, "metering", metering))
        }
        Err(e) => {
            let _ = settle_and_close(x, &session.id, asset_id);
            Err(e)
        }
    }
}

pub fn with_field(answer: Json, key: &str, value: Json) -> Json {
    match answer {
        Json::Object(mut fields) => {
            fields.push((key.to_owned(), value));
            Json::Object(fields)
        }
        other => other,
    }
}

pub fn strings<S: AsRef<str>>(items: &[S]) -> Json {
    Json::Array(items.iter().map(|s| Json::str(s.as_ref())).collect())
}

pub fn is_refused(e: &RunError) -> bool {
    matches!(e, RunError::Refused { .. })
}

pub fn json_str(v: &Json) -> Option<&str> {
    match v {
        Json::String(s) => Some(s),
        _ => None,
    }
}

pub fn json_num(v: &Json) -> Option<f64> {
    match v {
        Json::Number(n) => Some(*n),
        _ => None,
    }
}

use std::collections::BTreeMap;

use service_kit::json::{self, Json};
use service_kit::money::{js_trim, parse_amount};
use service_kit::s2s_verify::BodyBind;

use crate::db::Store;
use crate::door::{BankDoor, DoorConfig, ServiceAuth, system_now};
use crate::earn;
use crate::earn::service::NewPool;
use crate::errors::Refusal;
use crate::spaces::space::with;

pub fn allowed(env: &BTreeMap<String, String>) -> Result<(), String> {
    let app = env.get("APP_ENV").map(String::as_str);
    let node_prod = env
        .get("NODE_ENV")
        .is_some_and(|n| js_trim(n).to_lowercase() == "production");
    if matches!(app, Some("dev" | "test")) && !node_prod {
        return Ok(());
    }
    Err(format!(
        "svc-bank test-seed runs only on a TEST stack: APP_ENV must be exactly dev or test and NODE_ENV not production (got APP_ENV {}, NODE_ENV {})",
        app.unwrap_or("unset"),
        env.get("NODE_ENV").map_or("unset", String::as_str)
    ))
}

fn text(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    }
}

fn int(v: &Json, key: &str) -> Option<i64> {
    match v.get(key) {
        Some(Json::Number(n)) => service_kit::json::whole(*n),
        _ => None,
    }
}

fn num(v: &Json, key: &str) -> Option<f64> {
    match v.get(key) {
        Some(Json::Number(n)) => Some(*n),
        _ => None,
    }
}

fn refused(r: Refusal) -> Json {
    let (code, message) = match r {
        Refusal::Bank(e) => (e.row.code.to_owned(), e.message),
        Refusal::Trpc(e) => (String::new(), e.message),
        Refusal::Other(m) => (String::new(), m),
    };
    Json::obj([(
        "refused",
        Json::obj([("code", Json::str(code)), ("message", Json::str(message))]),
    )])
}

pub fn run(
    store: Store,
    env: BTreeMap<String, String>,
    op: &str,
    input: &str,
) -> Result<Json, Json> {
    let input = if js_trim(input).is_empty() {
        Json::Null
    } else {
        json::parse(input)
            .map_err(|e| refused(Refusal::Other(format!("input is not JSON: {e:?}"))))?
    };
    let settings = earn::Settings {
        native_asset_id: env
            .get("TOKEN_ASSET_ID")
            .cloned()
            .unwrap_or_else(|| "IFC".to_owned()),
        interest_accrual: false,
    };
    let door = BankDoor::new(DoorConfig {
        edge_secret: "svc-bank test-seed: this door never serves a request".to_owned(),
        services: ServiceAuth {
            secret: None,
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: system_now,
        store,
    })
    .map_err(|e| refused(Refusal::Other(e)))?
    .with_earn(settings);
    let pool_json = |p: &earn::Pool| {
        Json::obj([
            ("id", Json::str(p.id.clone())),
            ("name", Json::str(p.name.clone())),
            ("status", Json::str(p.status.clone())),
            ("assetId", Json::str(p.asset_id.clone())),
        ])
    };
    let out = match op {
        "list-pools" => with(door.store(), |c| {
            earn::service::list_pools(c, None, num(&input, "limit"))
        })
        .map(|pools| Json::Array(pools.iter().map(pool_json).collect())),
        "create-pool" => parse_amount(&text(&input, "minDeposit"))
            .map_err(Refusal::Other)
            .and_then(|min_deposit| {
                let pool = NewPool {
                    id: text(&input, "poolId"),
                    asset_id: text(&input, "assetId"),
                    kind: text(&input, "kind"),
                    name: text(&input, "name"),
                    apr_bps: int(&input, "aprBps").unwrap_or_default(),
                    term_days: int(&input, "termDays"),
                    min_deposit,
                    unbonding_days: None,
                };
                door.earn_deps(door.now(), |d| earn::service::create_pool(d, &pool))
            })
            .map(|p| pool_json(&p)),
        other => Err(Refusal::Other(format!(
            "unknown test-seed operation {other:?}: list-pools or create-pool"
        ))),
    };
    out.map_err(refused)
}

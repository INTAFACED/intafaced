//! The svc-dex process (`index.ts`): reads its environment, opens the order book and the session store beside it,
//! starts the keeper when its interval is published, and serves `/health`, `/ready` and `/trpc` until SIGTERM or
//! SIGINT. Only the shadow bench routes a request here (project-state#4572).

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use svc_dex::access::Jurisdiction;
use svc_dex::auth::{self, Sessions, store::FileStore};
use svc_dex::door::{Deps, DexDoor};
use svc_dex::edge::EdgeKey;
use svc_dex::env;
use svc_dex::http::{Fetch, UreqFetch};
use svc_dex::json::Json;
use svc_dex::order::book::Book;
use svc_dex::order::settings::Settings;
use svc_dex::order::{keeper, trigger};
use svc_dex::quote::hide_list::{HttpReader, Reader};
use svc_dex::quote::set::venues_for;
use svc_dex::server::{self, App};
use svc_dex::telemetry::{Logger, Telemetry};

fn process_env() -> BTreeMap<String, String> {
    std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .collect()
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let env = env::load(&process_env()).map_err(|e| e.message)?;
    let log = Logger::stdout(&env.log_level);
    let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
    let telemetry = Telemetry::start(
        env.otel_enabled,
        &env.service_name,
        &env.otel_endpoint,
        &env.app_env,
        fetch.clone(),
        log.clone(),
    );
    let result = serve(&env, &fetch, &log, &telemetry);
    telemetry.shutdown();
    result
}

fn serve(
    env: &env::DexEnv,
    fetch: &Arc<dyn Fetch>,
    log: &Logger,
    telemetry: &Telemetry,
) -> Result<(), String> {
    let clob = env::clob_costs(env)?;
    let amm_venue_wired = env
        .external_venues
        .iter()
        .any(|v| v.kind == svc_dex::quote::venue::Kind::Amm);
    let external_venue_wired = !env.external_venues.is_empty();
    let honesty = svc_dex::honesty::Door {
        internal_book_enabled: env.internal_book_enabled,
        amm_venue_wired,
        external_venue_wired,
        internal_book_priced: None,
    };

    // The directory holds orders, attempts and the session store, not a balance. Blank: a stable temp path.
    let dir = env.order_store_dir.as_ref().map_or_else(
        || std::env::temp_dir().join("intafaced-svc-dex-orders"),
        PathBuf::from,
    );
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let settings = Settings {
        min_size: env.order_min_size,
        restricted_tokens: env.order_restricted_tokens.clone(),
        warn_tokens: env.order_warn_tokens.clone(),
        slippage_bps: env.order_slippage_bps,
        oracle_max_age_ms: env.order_oracle_max_age_ms,
        order_domain: env.order_domain.clone(),
    };
    let trigger = Arc::new(trigger::Deps {
        settings,
        price: Box::new(trigger::Unwired),
        fill: Box::new(trigger::Unwired),
        book: Mutex::new(Book::open(&dir)?),
    });
    let setting = auth::check_setting(
        auth::Setting {
            secret: env.auth_secret.clone(),
            access_ttl_s: env.auth_access_ttl_s,
            refresh_ttl_s: env.auth_refresh_ttl_s,
            cap: env.order_cap_schedule.clone(),
        },
        env.raw.get("APP_ENV").map(String::as_str),
    )?;
    let sessions = Sessions::new(
        setting,
        Box::new(FileStore::open(&dir, svc_dex::quote::venue::now_ms)?),
    );

    let hide_list: Option<Box<dyn Reader>> = match (&env.ops_url, env.quote_max_age_ms) {
        (Some(base), Some(ms)) => Some(Box::new(HttpReader {
            fetch: fetch.clone(),
            base_url: base.clone(),
            timeout_ms: ms,
        })),
        _ => None,
    };
    let venue_env = env.clone();
    let venue_fetch = fetch.clone();
    let deps = Deps {
        venues: Box::new(move |region| venues_for(&venue_env, clob, &venue_fetch, region)),
        max_age_ms: env.quote_max_age_ms,
        depth: env.dex_quote_depth,
        hide_list,
        now: svc_dex::now,
        honesty,
        trigger: Arc::clone(&trigger),
        sessions,
    };

    // Blank interval starts no loop. The ports never broadcast.
    let keeper_log = log.clone();
    let stop_keeper = keeper::start(
        Arc::clone(&trigger),
        env.order_keeper_interval_ms,
        move |e| {
            keeper_log.error(
                vec![("err", Json::str(e.message.clone()))],
                "trigger keeper tick failed",
            );
        },
    );

    let jurisdiction = Jurisdiction::from_env(&env.raw)?;
    let mut door = DexDoor::new(env.edge_secret.clone(), jurisdiction, deps);
    if let Some(key) = &env.edge_public_key {
        door = door.with_edge_key(EdgeKey::from_env(
            &env.service_name,
            key,
            env.edge_max_lifetime_seconds,
            env.edge_clock_skew_seconds,
        )?);
    }
    let app = App {
        wire: door,
        service_name: env.service_name.clone(),
        ready_body: String::new(),
    };
    let port = u16::try_from(env.http_port).map_err(|_| {
        format!(
            "options.port should be >= 0 and < 65536. Received {}.",
            env.http_port
        )
    })?;
    let server =
        tiny_http::Server::http((env.http_host.as_str(), port)).map_err(|e| e.to_string())?;
    log.info(
        vec![
            ("port", Json::int(i64::from(port))),
            ("internalBookEnabled", Json::Bool(env.internal_book_enabled)),
            ("ammVenueWired", Json::Bool(amm_venue_wired)),
            ("externalVenueWired", Json::Bool(external_venue_wired)),
        ],
        "svc-dex ready",
    );
    let stop = Arc::new(AtomicBool::new(false));
    for signal in [signal_hook::consts::SIGTERM, signal_hook::consts::SIGINT] {
        signal_hook::flag::register(signal, stop.clone()).map_err(|e| e.to_string())?;
    }
    server::serve(&server, &app, log, telemetry, &stop);
    stop_keeper.store(true, Ordering::Relaxed);
    // The order file is the TypeScript's own format again once the journal is folded in.
    let closed = trigger
        .book
        .lock()
        .map_err(|_| "the order book lock is poisoned".to_owned())
        .and_then(|mut b| b.close());
    if let Err(e) = closed {
        log.error(
            vec![("err", Json::str(e))],
            "the order journal could not be folded in",
        );
    }
    log.info(Vec::new(), "svc-dex stopped");
    Ok(())
}

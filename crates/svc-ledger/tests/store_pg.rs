#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use postgres::Client;

use service_kit::json::{self, Json};
use service_kit::s2s::system_seconds;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::App;
use service_kit::tokens::TokenConfig;
use support::TestDb;
use svc_ledger::boot::{
    self, CUSTODY_LAYER_OPEN_BALANCES, STARTUP_FREEZE_ACTOR, STARTUP_FREEZE_REASON,
};
use svc_ledger::db::{self, Store};
use svc_ledger::door::{DoorConfig, LedgerDoor};
use svc_ledger::freeze::{self, FreezeRelay, MemoryBus};
use svc_ledger::migrate::FILES;

fn relay(bus: &MemoryBus) -> FreezeRelay<'_> {
    FreezeRelay {
        bus,
        producer: "svc-ledger".to_owned(),
        now_ms: svc_ledger::clock::system_ms,
    }
}

fn halt<'a>(reason: &'a str, actor: &'a str) -> freeze::Command<'a> {
    freeze::Command::Freeze { reason, actor }
}

const USER: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

#[test]
fn malformed_freeze_intents_are_refused_and_a_published_switch_is_kept() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let mut c = db.client();
    let insert = |c: &mut Client, key: &str, payload: &str| {
        c.execute(
            "INSERT INTO ledger.ledger_freeze_outbox(idempotency_key, payload) VALUES ($1, $2::text::jsonb)",
            &[&key, &payload],
        )
    };
    let code = |r: Result<u64, postgres::Error>| r.unwrap_err().code().map(|c| c.code().to_owned());
    assert_eq!(
        code(insert(&mut c, "ledger.freeze:bad", "{}")).as_deref(),
        Some("23514")
    );
    assert_eq!(
        code(insert(
            &mut c,
            "ledger.freeze:bad-thaw",
            r#"{"frozen":false,"actor":"ops","changedAt":"2026-11-21T00:00:00.000Z","reason":"wrong"}"#
        ))
        .as_deref(),
        Some("23514")
    );
    c.execute(
        "INSERT INTO ledger.ledger_freeze_outbox(idempotency_key, payload, published_at) VALUES ('ledger.freeze:recorded', $1::text::jsonb, now())",
        &[&r#"{"frozen":false,"actor":"ops","changedAt":"2026-11-21T00:00:00.000Z","reason":null}"#],
    )
    .unwrap();
    assert_eq!(
        db.count("SELECT count(*) FROM ledger.ledger_freeze_outbox"),
        1
    );
}

#[test]
fn the_binary_makes_the_whole_database_once_then_skips_it() {
    let Some(db) = TestDb::new() else { return };
    let [(start, _)] = FILES;
    let (code, out) = db.binary();
    assert_eq!(code, 0, "{out}");
    assert_eq!(out, format!("↑ {start}\n✓ migrations up to date\n"));
    let (code, again) = db.binary();
    assert_eq!(code, 0, "{again}");
    assert_eq!(
        again,
        format!("· {start} (already applied)\n✓ migrations up to date\n")
    );
    assert_eq!(db.names(), [start]);
}

#[test]
fn every_pooled_connection_carries_the_ledgers_session_settings() {
    let Some(db) = TestDb::new() else { return };
    let store = db.store();
    let shown = db::with_client(store.pool().unwrap(), |c| {
        let show = |c: &mut Client, k: &str| -> String {
            c.query_one(&format!("SHOW {k}"), &[]).unwrap().get(0)
        };
        Ok([
            show(c, "search_path"),
            show(c, "statement_timeout"),
            show(c, "idle_in_transaction_session_timeout"),
            show(c, "application_name"),
        ])
    })
    .unwrap();
    assert_eq!(shown, ["ledger,public", "15s", "1min", "svc-ledger"]);
    store.end();
}

#[test]
fn the_boot_checks_read_the_book() {
    let Some(db) = TestDb::new() else { return };
    let store = db.store();
    assert!(boot::chain_tip(&store).is_err(), "no schema, no start");
    db.migrated_in_place();
    assert_eq!(boot::chain_tip(&store).unwrap(), "0");
    db.client()
        .execute("DELETE FROM ledger.chain_tip", &[])
        .ok();
    if db.count("SELECT count(*) FROM ledger.chain_tip") == 0 {
        assert_eq!(
            boot::chain_tip(&store).unwrap_err().message,
            boot::CHAIN_TIP_MISSING
        );
    }

    assert!(boot::assert_custody_layer_bootable(&store, false).is_ok());
    let mut c = db.client();
    for (owner_type, owner) in [
        ("user", USER),
        ("module", "pay:clearing:merchant-1"),
        ("module", "fees"),
    ] {
        c.execute(
            "INSERT INTO ledger.accounts(owner_type, owner_id, asset_id, kind, purpose, balance) VALUES ($1::text::ledger.owner_type, $2, 'USDT', 'available', '', 5)",
            &[&owner_type, &owner],
        )
        .unwrap();
    }
    let refused = boot::assert_custody_layer_bootable(&store, false).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some(CUSTODY_LAYER_OPEN_BALANCES));
    assert!(
        refused
            .message
            .starts_with("LEDGER_CUSTODY_LAYER is off, but 2 customer account(s)"),
        "{}",
        refused.message
    );
    assert!(boot::assert_custody_layer_bootable(&Store::Down("unread".to_owned()), true).is_ok());
    store.end();
}

#[test]
fn the_startup_policy_can_freeze_and_never_thaws() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    let bus = MemoryBus::default();
    let relay = relay(&bus);
    assert!(
        !boot::apply_startup_policy(&store, true, &relay)
            .unwrap()
            .frozen
    );
    assert_eq!(
        db.count("SELECT count(*) FROM ledger.ledger_freeze_outbox"),
        0
    );

    let state = boot::apply_startup_policy(&store, false, &relay).unwrap();
    assert!(state.frozen);
    assert_eq!(state.reason.as_deref(), Some(STARTUP_FREEZE_REASON));
    assert_eq!(state.actor.as_deref(), Some(STARTUP_FREEZE_ACTOR));
    let (key, payload): (String, String) = {
        let r = db
            .client()
            .query_one(
                "SELECT idempotency_key, payload::text FROM ledger.ledger_freeze_outbox WHERE published_at IS NOT NULL",
                &[],
            )
            .unwrap();
        (r.get(0), r.get(1))
    };
    assert!(key.starts_with("ledger.freeze:seq:"), "{key}");
    let p = json::parse(&payload).unwrap();
    assert_eq!(p.get("frozen"), Some(&Json::Bool(true)));
    assert_eq!(p.get("reason"), Some(&Json::str(STARTUP_FREEZE_REASON)));
    assert_eq!(p.get("actor"), Some(&Json::str(STARTUP_FREEZE_ACTOR)));
    assert_eq!(
        p.get("changedAt"),
        Some(&Json::str(state.changed_at.clone()))
    );
    assert_eq!(state.changed_at.len(), "2026-11-21T00:00:00.000Z".len());
    let sent = bus.emitted(freeze::SUBJECT);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].get("idempotencyKey"), Some(&Json::str(key)));
    let sent_payload = sent[0].get("payload").unwrap();
    for key in ["frozen", "reason", "actor", "changedAt"] {
        assert_eq!(sent_payload.get(key), p.get(key), "{key}");
    }

    assert_eq!(
        boot::apply_startup_policy(&store, false, &relay).unwrap(),
        state
    );
    assert_eq!(
        boot::apply_startup_policy(&store, true, &relay).unwrap(),
        state
    );
    assert_eq!(
        db.count("SELECT count(*) FROM ledger.ledger_freeze_outbox"),
        1
    );

    let refused = freeze::write(&store, halt("operator halt", "op-1")).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("ledger.freeze_attributed"));
    assert_eq!(
        freeze::write(&store, halt(STARTUP_FREEZE_REASON, STARTUP_FREEZE_ACTOR)).unwrap(),
        (state, false)
    );
    assert_eq!(bus.emitted(freeze::SUBJECT).len(), 1);
    store.end();
}

#[test]
fn a_book_frozen_by_an_operator_boots_frozen_by_that_operator() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    freeze::write(&store, halt("operator halt", "op-1")).unwrap();
    let bus = MemoryBus::default();
    let state = boot::apply_startup_policy(&store, false, &relay(&bus)).unwrap();
    assert_eq!(state.actor.as_deref(), Some("op-1"));
    assert_eq!(
        db.count("SELECT count(*) FROM ledger.ledger_freeze_outbox"),
        1
    );
    store.end();
}

fn served(db: &TestDb) -> App<LedgerDoor> {
    App {
        wire: LedgerDoor::new(DoorConfig {
            internal_secret: "placeholder-store-test-secret".to_owned(),
            body_bind: BodyBind::Require,
            keys: None,
            tokens: TokenConfig {
                secret: "placeholder-store-test-token-secret".to_owned(),
                issuer: "intafaced".to_owned(),
                audience: "intafaced.api".to_owned(),
                key_id: None,
                verify_only: Vec::new(),
            },
            clock: system_seconds,
            store: db.store(),
            service_name: "svc-ledger".to_owned(),
            bus: std::sync::Arc::new(svc_ledger::freeze::MemoryBus::default()),
            approvals: Box::new(svc_ledger::approval::Unwired),
            clock_skew_bound_ms: None,
            now_ms: svc_ledger::clock::system_ms,
            log: service_kit::telemetry::Logger::new("info", Box::new(std::io::sink())),
            custody: svc_ledger::reconcile::CustodyLayer::On,
            reconcile_statement_timeout_ms: svc_ledger::reconcile::DEFAULT_STATEMENT_TIMEOUT_MS,
            indexer_url: None,
            fetch: std::sync::Arc::new(service_kit::http::UreqFetch::new()),
            posting: support::idle_posting(),
            reconciliation_sources: std::sync::Arc::new(svc_ledger::controls::sources::Unset),
        })
        .unwrap(),
        service_name: "svc-ledger".to_owned(),
        ready_body: String::new(),
    }
}

fn get(app: &App<LedgerDoor>, path: &str) -> (u16, String) {
    let a = app.route("GET", path, &[], "", "req-1");
    (a.status, a.body)
}

#[test]
fn health_and_ready_say_what_the_database_says() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let app = served(&db);
    assert_eq!(get(&app, "/ready"), (200, r#"{"ready":true}"#.to_owned()));
    assert_eq!(
        get(&app, "/health"),
        (
            200,
            r#"{"ok":true,"service":"svc-ledger","postingEnabled":true,"frozenReason":null,"frozenBy":null,"frozenCause":null,"lastVerifiedAt":null,"lastVerifiedSeq":null}"#
                .to_owned()
        )
    );

    db.client()
        .batch_execute(
            "INSERT INTO ledger.reconcile_runs(started_at, finished_at, outcome, through_seq) VALUES ('2026-11-20T10:00:00Z', '2026-11-20T10:00:01.234567Z', 'ok', 0)",
        )
        .unwrap();
    boot::apply_startup_policy(app.wire.store(), false, &relay(&MemoryBus::default())).unwrap();
    assert_eq!(
        get(&app, "/ready"),
        (
            503,
            format!(r#"{{"ready":false,"reason":"{STARTUP_FREEZE_REASON}"}}"#)
        )
    );
    let (status, body) = get(&app, "/health");
    assert_eq!(status, 200);
    assert_eq!(
        body,
        format!(
            r#"{{"ok":true,"service":"svc-ledger","postingEnabled":false,"frozenReason":"{STARTUP_FREEZE_REASON}","frozenBy":"{STARTUP_FREEZE_ACTOR}","frozenCause":"startup_setting","lastVerifiedAt":"2026-11-20T10:00:01.234Z","lastVerifiedSeq":"0"}}"#
        )
    );

    db.client()
        .batch_execute("ALTER TABLE ledger.posting_freeze DISABLE TRIGGER USER; DELETE FROM ledger.posting_freeze")
        .unwrap();
    let missing = format!(
        r#"{{"statusCode":500,"code":"ledger.uninitialised","error":"Internal Server Error","message":"{}"}}"#,
        svc_ledger::status::FREEZE_MISSING
    );
    assert_eq!(get(&app, "/ready"), (500, missing.clone()));
    assert_eq!(get(&app, "/health"), (500, missing));
    app.wire.end();
}

#[test]
fn metrics_gauges_follow_the_latest_ok_run_and_a_failed_read_leaves_them_out() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let app = served(&db);
    let scrape = |app: &App<LedgerDoor>| {
        let a = app.route("GET", "/metrics", &[], "", "req-1");
        assert_eq!(a.status, 200);
        assert_eq!(
            a.content_type,
            service_kit::metrics::PROMETHEUS_CONTENT_TYPE
        );
        a.body
    };
    let never = scrape(&app);
    assert!(
        never.contains("# TYPE ledger_reconcile_last_verified_seq gauge\n"),
        "{never}"
    );
    assert!(never.contains("ledger_reconcile_last_verified_seq{service=\"svc-ledger\"} 0\n"));
    assert!(
        never.contains(
            "ledger_reconcile_last_verified_timestamp_seconds{service=\"svc-ledger\"} 0\n"
        )
    );

    let mut c = db.client();
    c.batch_execute(
        "INSERT INTO ledger.reconcile_runs (started_at, finished_at, outcome, through_seq)
         VALUES (now(), '2023-11-14T22:13:20.999Z', 'ok', 1),
                (now(), '2023-11-14T22:13:21.5Z', 'incomplete', NULL)",
    )
    .unwrap();
    let proved = scrape(&app);
    assert!(
        proved.contains("ledger_reconcile_last_verified_seq{service=\"svc-ledger\"} 1\n"),
        "{proved}"
    );
    assert!(proved.contains(
        "ledger_reconcile_last_verified_timestamp_seconds{service=\"svc-ledger\"} 1700000000\n"
    ));

    c.batch_execute("ALTER TABLE ledger.reconcile_runs RENAME TO reconcile_runs_hidden")
        .unwrap();
    let unread = scrape(&app);
    assert!(
        !unread.contains("ledger_reconcile_last_verified"),
        "{unread}"
    );
    assert!(unread.contains("# TYPE intafaced_http_requests_total counter\n"));
    app.wire.end();
}

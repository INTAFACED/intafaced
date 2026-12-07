//! Durable usage, charge receipt, request/place claims, guarded migrations, and monotonic audit ordering (#4549)
//! against a real Postgres (`TEST_DATABASE_URL_AGENTS` or `TEST_DATABASE_URL`).
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Barrier, Condvar, Mutex};
use std::time::Duration;

use service_kit::json::Json;
use service_kit::migrate::Migrations;
use service_kit::money::Amount;
use service_kit::time::Instant;
use svc_agents::audit;
use svc_agents::boot::{BootAgent, register_agents};
use svc_agents::db;
use svc_agents::door::system_now;
use svc_agents::gateway::Gateway;
use svc_agents::gateway::providers::{
    ChatMessage, CompletionRequest, CompletionResult, EmbedRequest, EmbedResult, Failure, Health,
    MockOptions, MockProvider, Provider, ProviderError, Role,
};
use svc_agents::gateway::routing::{Capability, Engine, Price, Route, RoutingTable};
use svc_agents::metering::Metering;
use svc_agents::metering::meter::{self, UsageInput};
use svc_agents::metering::pricing::ModelPrice;
use svc_agents::migrate::{DEFAULT_URL, FILES};
use svc_agents::runtime::guardrails::{parse_guardrail, serialise_guardrail};
use svc_agents::runtime::{self, Rt, RunError, Runtime, ThinkInput, holds, runs};

use crate::support;
use support::TestDb;

const USER_A: &str = "11111111-1111-4111-8111-111111111111";

fn test_table() -> RoutingTable {
    RoutingTable {
        routes: vec![Route {
            task: "plan".to_owned(),
            capability: Capability::Complete,
            provider_id: "primary".to_owned(),
            model: "reasoning-lg".to_owned(),
            max_output_tokens: 256,
            price: Some(Price {
                input_per_million: Amount::whole(1),
                output_per_million: Amount::whole(1),
            }),
        }],
        fallback_task: None,
    }
}

fn probe_guardrail() -> Json {
    service_kit::json::parse(
        r#"{"agentId":"probe","version":1,"capacityMode":"confirm_each",
            "tools":[{"name":"trade.order","module":"trade","mode":"write","maxCallsPerSession":5,"requiresApproval":true}],
            "limits":{"maxActionsPerSession":50,"maxOutputTokensPerCall":256,"maxSpendPerSession":null,
                      "allowedModules":["trade"],"allowedTasks":["plan"]}}"#,
    )
    .unwrap()
}

fn register_probe(store: &svc_agents::db::Store) {
    let g = parse_guardrail(&probe_guardrail()).unwrap();
    register_agents(
        store,
        &[BootAgent {
            agent_id: g.agent_id.clone(),
            version: i32::try_from(g.version).unwrap(),
            guardrail: serialise_guardrail(&g),
            enabled: true,
        }],
    )
    .unwrap();
}

/// A real populated pre-upgrade database upgrades forward cleanly, refuses `--down` while unresolved/unknown claims
/// exist (preserving all rows and keys), and roundtrips cleanly once resolved.
#[test]
fn populated_old_public_upgrade_preserves_data_and_guards_down_and_roundtrips() {
    let Some(db) = TestDb::new() else { return };

    // 1. Apply only the pre-4549 migrations (everything before 20261203050926_durable_claims_receipt_audit).
    let old_files: Vec<(&'static str, &'static str)> = FILES
        .iter()
        .copied()
        .filter(|(name, _)| !name.starts_with("20261203050926_"))
        .collect();
    let old_static: &'static [(&'static str, &'static str)] =
        Box::leak(old_files.into_boxed_slice());
    let old_set = Migrations {
        schema: "agents",
        files: old_static,
        default_url: DEFAULT_URL,
    };
    let mut out = Vec::new();
    old_set.run(&db.url, false, &mut out).unwrap();

    // 2. Populate realistic old-public rows: session, audit row, settled window, open window, think claim,
    //    one resolved place intent, one unresolved place intent, and one admitted run.
    let mut c = db.client();
    let session_id = "22222222-2222-4222-8222-222222222222";
    let action_id = "33333333-3333-4333-8333-333333333333";
    let m = {
        let mut m = Metering::unwired("IFC", 60);
        m.enabled = true;
        m
    };
    let upgrade_at = Instant(1_793_494_800_000);
    let open_window = meter::window_for(&m, upgrade_at).unwrap();
    c.batch_execute(&format!(
        "INSERT INTO agents.agent_sessions (id, user_id, agent_id, guardrail, guardrail_version)
         VALUES ('{session_id}', '{USER_A}', 'probe', '{{\"limits\":{{}},\"tools\":[]}}'::jsonb, 1);
         INSERT INTO agents.agent_actions
           (id, session_id, user_id, agent_id, sequence, kind, status, tool, user_message_key, hash)
         VALUES
           ('{action_id}', '{session_id}', '{USER_A}', 'probe', 0, 'tool_call', 'executed', 'trade.order',
            'agents.action.executed', 'legacy-hash-0');
         INSERT INTO agents.usage_windows
           (session_id, window_id, sealed_at, charged_amount, charged_asset, charge_key, charge_tx_id, paid_by)
         VALUES
           ('{session_id}', '2026-11-01#0000', now(), 2.5, 'IFC', 'agent.usage:legacy:1', 'tx-legacy-1', 'ledger');
         INSERT INTO agents.usage_windows (session_id, window_id)
         VALUES ('{session_id}', '{open_window}');
         INSERT INTO agents.think_claims (session_id, request_id)
         VALUES ('{session_id}', 'legacy-think-1');
         INSERT INTO agents.agent_place_intents (session_id, idempotency_key, tool, action_id, result_json)
         VALUES
           ('{session_id}', 'legacy-resolved', 'trade.order', '{action_id}', '\"ok\"'),
           ('{session_id}', 'legacy-unresolved', 'trade.order', NULL, NULL);
         INSERT INTO agents.agent_runs (run_key, user_id, session_id, request_id, agent_id, task, state)
         VALUES ('agents:run:{session_id}:legacy-run', '{USER_A}', '{session_id}', 'legacy-run', 'probe', 'plan', 'admitted');"
    ))
    .unwrap();

    // 3. Upgrade forward to the current migration set.
    let mut up_out = Vec::new();
    svc_agents::migrate::run(&db.url, false, &mut up_out).unwrap();
    let up_text = String::from_utf8(up_out).unwrap();
    assert!(
        up_text.contains("↑ 20261203050926_durable_claims_receipt_audit.sql"),
        "{up_text}"
    );

    // Existing rows are preserved and backfilled accurately.
    let states: Vec<(String, String)> = c
        .query(
            "SELECT idempotency_key, outcome_state FROM agents.agent_place_intents ORDER BY idempotency_key",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    assert_eq!(
        states,
        vec![
            ("legacy-resolved".to_owned(), "executed".to_owned()),
            ("legacy-unresolved".to_owned(), "unknown".to_owned()),
        ]
    );

    // 4. Guarded down refuses while the unresolved place claim exists, preserving every row.
    let mut down_out = Vec::new();
    let down_err = svc_agents::migrate::run(&db.url, true, &mut down_out).unwrap_err();
    assert!(
        down_err.contains("unresolved place claims exist"),
        "expected guarded down refusal, got: {down_err}"
    );
    assert_eq!(
        db.count("SELECT count(*) FROM agents.agent_place_intents WHERE idempotency_key = 'legacy-unresolved'"),
        1,
        "unresolved place claim must be preserved when down is refused"
    );

    // 5. Direct reversal of 0003_place_claim.down.sql also refuses and preserves unresolved place claims.
    let down_0003 = svc_agents::migrate::MIGRATIONS
        .file("0003_place_claim.down.sql")
        .unwrap();
    let err_0003 = c.batch_execute(down_0003).unwrap_err();
    assert!(
        err_0003
            .as_db_error()
            .is_some_and(|e| e.code().code() == "23001"),
        "expected restrict_violation from 0003_place_claim.down.sql, got {err_0003:?}"
    );
    assert_eq!(
        db.count("SELECT count(*) FROM agents.agent_place_intents WHERE idempotency_key = 'legacy-unresolved'"),
        1
    );

    // 6. Paused usage insert vs seal on the upgraded old-public book rejects post-seal usage.
    let mut seal_conn = db.client();
    let mut tx = seal_conn.transaction().unwrap();
    tx.query(
        "SELECT sealed_at FROM agents.usage_windows
          WHERE session_id = $1::text::uuid AND window_id = $2::text FOR UPDATE",
        &[&session_id, &open_window],
    )
    .unwrap();
    let store = db.store();
    let pool = store.pool().unwrap();
    std::thread::scope(|sc| {
        let late = sc.spawn(|| {
            db::transaction(pool, postgres::IsolationLevel::ReadCommitted, |utx| {
                Ok(meter::record(
                    &m,
                    utx,
                    &UsageInput {
                        session_id,
                        request_id: "late-after-upgrade",
                        task: "plan",
                        provider_id: "primary",
                        model: "reasoning-lg",
                        input_tokens: 100,
                        output_tokens: 50,
                        price: ModelPrice {
                            input_per_million: Amount::whole(1),
                            output_per_million: Amount::whole(1),
                        },
                        at: upgrade_at,
                    },
                ))
            })
        });
        let mut probe = db.client();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline {
            let waiting: i64 = probe
                .query_one(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
                    &[],
                )
                .unwrap()
                .get(0);
            if waiting > 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        tx.execute(
            "UPDATE agents.usage_windows SET sealed_at = now(), charged_amount = 0, charge_key = 'agent.usage:legacy:2', charge_tx_id = 'none'
              WHERE session_id = $1::text::uuid AND window_id = $2::text",
            &[&session_id, &open_window],
        )
        .unwrap();
        tx.commit().unwrap();
        let res = late.join().unwrap().unwrap();
        assert!(
            matches!(res, Err(meter::MeterError::Agent(ref a)) if a.code == "agents.window_sealed"),
            "expected window_sealed, got {res:?}"
        );
    });
    store.end();

    // 7. Mark an unknown think claim and verify guarded down refuses for unknown think claims too.
    c.execute(
        "UPDATE agents.agent_place_intents SET outcome_state = 'executed', action_id = $1::text::uuid, result_json = '\"resolved\"'
          WHERE idempotency_key = 'legacy-unresolved'",
        &[&action_id],
    )
    .unwrap();
    c.execute(
        "UPDATE agents.think_claims SET outcome_state = 'unknown' WHERE request_id = 'legacy-think-1'",
        &[],
    )
    .unwrap();
    let down_think_err = svc_agents::migrate::run(&db.url, true, &mut Vec::new()).unwrap_err();
    assert!(
        down_think_err.contains("unknown think claims exist"),
        "expected guarded down refusal for unknown think claim, got: {down_think_err}"
    );
    assert_eq!(
        db.count("SELECT count(*) FROM agents.think_claims WHERE request_id = 'legacy-think-1' AND outcome_state = 'unknown'"),
        1
    );

    // 8. Once no unknown/unresolved claims remain, full down and up roundtrip succeeds cleanly.
    c.execute(
        "UPDATE agents.think_claims SET outcome_state = 'completed' WHERE request_id = 'legacy-think-1'",
        &[],
    )
    .unwrap();
    let mut clean_down = Vec::new();
    svc_agents::migrate::run(&db.url, true, &mut clean_down).unwrap();
    assert_eq!(db.count("SELECT count(*) FROM agents.__migrations"), 0);
    let mut roundtrip_up = Vec::new();
    svc_agents::migrate::run(&db.url, false, &mut roundtrip_up).unwrap();
    assert_eq!(db.count("SELECT count(*) FROM agents.__migrations"), 47);
}

/// Once a usage window seals and records its charge receipt, neither its seal fields nor `charge_tx_id` (nor payment
/// receipt fields) can be altered.
#[test]
fn charge_receipt_fields_and_tx_id_cannot_change_once_recorded() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let mut c = db.client();
    let session_id = "44444444-4444-4444-8444-444444444444";
    c.batch_execute(&format!(
        "INSERT INTO agents.agent_sessions (id, user_id, agent_id, guardrail, guardrail_version)
         VALUES ('{session_id}', '{USER_A}', 'probe', '{{\"limits\":{{}},\"tools\":[]}}'::jsonb, 1);
         INSERT INTO agents.usage_windows
           (session_id, window_id, sealed_at, charged_amount, charged_asset, charge_key, charge_tx_id, paid_by, payment_ref, payment_label)
         VALUES
           ('{session_id}', '2026-12-03T05', now(), 3.75, 'IFC', 'agent.usage:imm:1', 'tx-orig-1', 'partner', 'pay-1', 'Partner Card');"
    ))
    .unwrap();

    for mutation in [
        "UPDATE agents.usage_windows SET charge_key = 'agent.usage:imm:2'",
        "UPDATE agents.usage_windows SET charged_amount = 9.99",
        "UPDATE agents.usage_windows SET charged_asset = 'USD'",
        "UPDATE agents.usage_windows SET charge_tx_id = 'tx-mutated'",
        "UPDATE agents.usage_windows SET charge_tx_id = NULL",
        "UPDATE agents.usage_windows SET paid_by = 'ledger'",
        "UPDATE agents.usage_windows SET payment_ref = 'pay-2'",
        "UPDATE agents.usage_windows SET payment_label = 'Other'",
    ] {
        let err = c
            .execute(
                &format!(
                    "{mutation} WHERE session_id = '{session_id}' AND window_id = '2026-12-03T05'"
                ),
                &[],
            )
            .unwrap_err();
        assert_eq!(
            err.as_db_error().map(|d| d.code().code()),
            Some("23001"),
            "mutation `{mutation}` should fail with restrict_violation, got {err:?}"
        );
    }

    let row = c
        .query_one(
            "SELECT charge_key, charged_amount::text, charged_asset, charge_tx_id, paid_by, payment_ref, payment_label
               FROM agents.usage_windows WHERE session_id = $1::text::uuid AND window_id = '2026-12-03T05'",
            &[&session_id],
        )
        .unwrap();
    assert_eq!(row.get::<_, String>(0), "agent.usage:imm:1");
    assert_eq!(row.get::<_, String>(2), "IFC");
    assert_eq!(row.get::<_, String>(3), "tx-orig-1");
    assert_eq!(row.get::<_, String>(4), "partner");
    assert_eq!(row.get::<_, String>(5), "pay-1");
    assert_eq!(row.get::<_, String>(6), "Partner Card");
}

/// Provider whose first call fails with a lost ACK (transport error, `status: None`), proving the durable `unknown`
/// claim stays and blocks duplicate execution even when balance changes or stale-hold cleanup runs.
struct LostAckProvider {
    calls: AtomicUsize,
}

impl Provider for LostAckProvider {
    fn id(&self) -> &str {
        "primary"
    }
    fn capabilities(&self) -> &[Capability] {
        &[Capability::Complete]
    }
    fn engine(&self) -> Engine {
        Engine::Sandbox
    }
    fn health(&self, now: Instant) -> Health {
        Health {
            healthy: true,
            latency_ms: 1,
            last_update: now,
            reason: None,
        }
    }
    fn complete(&self, _request: &CompletionRequest) -> Result<CompletionResult, Failure> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Err(Failure::Provider(ProviderError {
            message: "Upstream call timed out".to_owned(),
            provider_id: "primary".to_owned(),
            retryable: true,
            status: None,
        }))
    }
    fn embed(&self, _request: &EmbedRequest) -> Option<Result<EmbedResult, Failure>> {
        None
    }
}

#[test]
fn lost_ack_on_think_keeps_unknown_claim_blocks_retry_and_survives_stale_hold_cleanup() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let store = db.store();
    register_probe(&store);
    let pool = store.pool().unwrap();
    let provider = Arc::new(LostAckProvider {
        calls: AtomicUsize::new(0),
    });
    let gateway = Gateway::new(vec![provider.clone() as Arc<dyn Provider>], test_table());
    let mut m = Metering::unwired("IFC", 60);
    m.enabled = true;
    let mut rt = Runtime::unwired();
    rt.spend = false;
    let x = Rt {
        rt: &rt,
        pool,
        gateway: &gateway,
        m: &m,
        now: system_now(),
    };
    let session = runtime::open_session(&x, USER_A, "probe").unwrap();
    let msgs = vec![ChatMessage {
        role: Role::User,
        content: "execute analysis".to_owned(),
    }];
    let first = runtime::think(
        &x,
        &ThinkInput {
            session_id: &session.id,
            request_id: "req-lost-ack",
            task: "plan",
            system: None,
            messages: &msgs,
            max_output_tokens: Some(64),
            team_run: false,
        },
    );
    assert!(
        matches!(&first, Err(RunError::Agent(d)) if d.error.code == "agents.provider_unavailable"),
        "{first:?}"
    );
    assert_eq!(provider.calls.load(Ordering::SeqCst), 1);

    // Durable unknown claim stays in think_claims with the canonical request digest.
    let (state, digest): (String, Option<String>) = db
        .client()
        .query_one(
            "SELECT outcome_state, request_digest FROM agents.think_claims
              WHERE session_id = $1::text::uuid AND request_id = 'req-lost-ack'",
            &[&session.id],
        )
        .map(|r| (r.get(0), r.get(1)))
        .unwrap();
    assert_eq!(state, "unknown");
    assert_eq!(
        digest.as_deref(),
        Some(runtime::think_request_digest("plan", None, &msgs, Some(64)).as_str())
    );

    // Even if a stale hold is released for the same key, the unknown claim is preserved.
    db.client()
        .execute(
            "INSERT INTO agents.spend_reservations (user_id, reservation_key, session_id, asset_id, amount, status, created_at)
             VALUES ($1::text, 'req-lost-ack', $2::text::uuid, 'IFC', 1, 'held', '2020-01-01T00:00:00Z')",
            &[&USER_A, &session.id],
        )
        .unwrap();
    assert_eq!(
        holds::release_stale_holds(pool, Some("60"), system_now()).unwrap(),
        1
    );
    assert_eq!(
        db.count("SELECT count(*) FROM agents.think_claims WHERE request_id = 'req-lost-ack' AND outcome_state = 'unknown'"),
        1,
        "release_stale_holds must never delete an unknown think claim"
    );

    // Retry refuses agents.request_id_replay and never calls the provider a second time.
    let retry = runtime::think(
        &x,
        &ThinkInput {
            session_id: &session.id,
            request_id: "req-lost-ack",
            task: "plan",
            system: None,
            messages: &msgs,
            max_output_tokens: Some(64),
            team_run: false,
        },
    );
    assert!(
        matches!(&retry, Err(RunError::Agent(d)) if d.error.code == "agents.request_id_replay"),
        "{retry:?}"
    );
    assert_eq!(provider.calls.load(Ordering::SeqCst), 1);
    store.end();
}

/// Provider that holds the first in-flight call at a gate so two concurrent `think` calls with the same request id
/// race directly.
struct GatedProvider {
    inner: Arc<MockProvider>,
    gate: Arc<(Mutex<(bool, bool)>, Condvar)>,
}

impl Provider for GatedProvider {
    fn id(&self) -> &str {
        self.inner.id()
    }
    fn capabilities(&self) -> &[Capability] {
        self.inner.capabilities()
    }
    fn engine(&self) -> Engine {
        self.inner.engine()
    }
    fn health(&self, now: Instant) -> Health {
        self.inner.health(now)
    }
    fn complete(&self, request: &CompletionRequest) -> Result<CompletionResult, Failure> {
        {
            let (lock, cv) = &*self.gate;
            let mut st = lock.lock().unwrap();
            st.0 = true;
            cv.notify_all();
            let _ = cv
                .wait_timeout_while(st, Duration::from_secs(10), |s| !s.1)
                .unwrap();
        }
        self.inner.complete(request)
    }
    fn embed(&self, request: &EmbedRequest) -> Option<Result<EmbedResult, Failure>> {
        self.inner.embed(request)
    }
}

#[test]
fn same_request_concurrent_think_race_calls_provider_once() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let store = db.store();
    register_probe(&store);
    let pool = store.pool().unwrap();
    let mock = Arc::new(MockProvider::new(
        MockOptions {
            id: Some("primary".to_owned()),
            ..MockOptions::default()
        },
        system_now,
    ));
    let gate = Arc::new((Mutex::new((false, false)), Condvar::new()));
    let gated = Arc::new(GatedProvider {
        inner: mock.clone(),
        gate: gate.clone(),
    });
    let gateway = Gateway::new(vec![gated as Arc<dyn Provider>], test_table());
    let mut m = Metering::unwired("IFC", 60);
    m.enabled = true;
    let mut rt = Runtime::unwired();
    rt.spend = false;
    let x = Rt {
        rt: &rt,
        pool,
        gateway: &gateway,
        m: &m,
        now: system_now(),
    };
    let session = runtime::open_session(&x, USER_A, "probe").unwrap();
    let msgs = vec![ChatMessage {
        role: Role::User,
        content: "race prompt".to_owned(),
    }];

    std::thread::scope(|sc| {
        let first = sc.spawn(|| {
            runtime::think(
                &x,
                &ThinkInput {
                    session_id: &session.id,
                    request_id: "req-race-1",
                    task: "plan",
                    system: None,
                    messages: &msgs,
                    max_output_tokens: Some(64),
                    team_run: false,
                },
            )
        });
        {
            let (lock, cv) = &*gate;
            let st = lock.lock().unwrap();
            let (st, _) = cv
                .wait_timeout_while(st, Duration::from_secs(10), |s| !s.0)
                .unwrap();
            assert!(st.0, "first call never entered provider");
        }
        let second = runtime::think(
            &x,
            &ThinkInput {
                session_id: &session.id,
                request_id: "req-race-1",
                task: "plan",
                system: None,
                messages: &msgs,
                max_output_tokens: Some(64),
                team_run: false,
            },
        );
        assert!(
            matches!(&second, Err(RunError::Agent(d)) if d.error.code == "agents.request_id_replay"),
            "{second:?}"
        );
        {
            let (lock, cv) = &*gate;
            lock.lock().unwrap().1 = true;
            cv.notify_all();
        }
        let ok = first.join().unwrap().unwrap();
        assert!(ok.metered);
    });
    assert_eq!(mock.call_count(), 1);
    assert_eq!(
        db.count("SELECT count(*) FROM agents.usage_records WHERE request_id = 'req-race-1'"),
        1
    );
    store.end();
}

/// Retrying a recorded run with the same `request_id` and same `task` but a different message payload refuses
/// `agents.request_id_replay` without reaching the provider.
#[test]
fn run_recorded_refuses_exact_payload_conflict_even_when_task_matches() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let store = db.store();
    register_probe(&store);
    let pool = store.pool().unwrap();
    let mock = Arc::new(MockProvider::new(
        MockOptions {
            id: Some("primary".to_owned()),
            fail_first: 1,
            ..MockOptions::default()
        },
        system_now,
    ));
    let gateway = Gateway::new(vec![mock.clone() as Arc<dyn Provider>], test_table());
    let mut m = Metering::unwired("IFC", 60);
    m.enabled = true;
    let mut rt = Runtime::unwired();
    rt.spend = false;
    let x = Rt {
        rt: &rt,
        pool,
        gateway: &gateway,
        m: &m,
        now: system_now(),
    };
    let session = runtime::open_session(&x, USER_A, "probe").unwrap();
    let msgs_a = vec![ChatMessage {
        role: Role::User,
        content: "payload alpha".to_owned(),
    }];
    let msgs_b = vec![ChatMessage {
        role: Role::User,
        content: "payload beta".to_owned(),
    }];
    let digest_a = runtime::think_request_digest("plan", None, &msgs_a, Some(64));
    let digest_b = runtime::think_request_digest("plan", None, &msgs_b, Some(64));
    assert_ne!(digest_a, digest_b);

    // First attempt fails with a definite 503 rejection from MockProvider(fail_first=1).
    let first = runs::run_recorded(
        pool,
        &runs::RunInput {
            user_id: USER_A,
            session_id: &session.id,
            agent_id: "probe",
            request_id: "req-payload-conflict",
            task: "plan",
            asset_id: "IFC",
            request_digest: Some(&digest_a),
            provenance_of: None,
        },
        system_now(),
        || {
            runtime::think(
                &x,
                &ThinkInput {
                    session_id: &session.id,
                    request_id: "req-payload-conflict",
                    task: "plan",
                    system: None,
                    messages: &msgs_a,
                    max_output_tokens: Some(64),
                    team_run: false,
                },
            )
        },
    );
    assert!(first.is_err());
    assert_eq!(mock.call_count(), 1);

    // Retry with same request_id & same task, DIFFERENT payload: must refuse before calling provider.
    let conflict = runs::run_recorded(
        pool,
        &runs::RunInput {
            user_id: USER_A,
            session_id: &session.id,
            agent_id: "probe",
            request_id: "req-payload-conflict",
            task: "plan",
            asset_id: "IFC",
            request_digest: Some(&digest_b),
            provenance_of: None,
        },
        system_now(),
        || {
            runtime::think(
                &x,
                &ThinkInput {
                    session_id: &session.id,
                    request_id: "req-payload-conflict",
                    task: "plan",
                    system: None,
                    messages: &msgs_b,
                    max_output_tokens: Some(64),
                    team_run: false,
                },
            )
        },
    );
    assert_eq!(
        conflict.unwrap_err().code(),
        Some("agents.request_id_replay")
    );
    assert_eq!(mock.call_count(), 1);

    // Retry with the exact same payload succeeds once.
    let (ok, run) = runs::run_recorded(
        pool,
        &runs::RunInput {
            user_id: USER_A,
            session_id: &session.id,
            agent_id: "probe",
            request_id: "req-payload-conflict",
            task: "plan",
            asset_id: "IFC",
            request_digest: Some(&digest_a),
            provenance_of: None,
        },
        system_now(),
        || {
            runtime::think(
                &x,
                &ThinkInput {
                    session_id: &session.id,
                    request_id: "req-payload-conflict",
                    task: "plan",
                    system: None,
                    messages: &msgs_a,
                    max_output_tokens: Some(64),
                    team_run: false,
                },
            )
        },
    )
    .unwrap();
    assert!(ok.metered);
    assert_eq!(run.state, "completed");
    assert_eq!(mock.call_count(), 2);
    store.end();
}

/// Concurrent audit appends with skewed/out-of-order caller timestamps produce a dense sequence, monotonically
/// non-decreasing `occurred_at`, a valid hash chain, and deterministic user-log ordering.
#[test]
fn concurrent_audit_appends_keep_monotonic_sequence_and_time() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let store = db.store();
    register_probe(&store);
    let pool = store.pool().unwrap();
    let gateway = Gateway::new(vec![], test_table());
    let mut m = Metering::unwired("IFC", 60);
    m.enabled = true;
    let rt = Runtime::unwired();
    let base_ts: i64 = 1_796_256_000_000;
    let x = Rt {
        rt: &rt,
        pool,
        gateway: &gateway,
        m: &m,
        now: Instant(base_ts),
    };
    let session = runtime::open_session(&x, USER_A, "probe").unwrap();

    // Skewed caller timestamps: later threads may carry earlier timestamps than the committed tip.
    let offsets = [500_i64, -200, 300, 100, -50, 700, 0, 250];
    let barrier = Arc::new(Barrier::new(offsets.len()));
    std::thread::scope(|sc| {
        for (i, offset) in offsets.iter().copied().enumerate() {
            let b = barrier.clone();
            let sid = session.id.clone();
            sc.spawn(move || {
                b.wait();
                db::transaction_retrying(pool, postgres::IsolationLevel::ReadCommitted, 5, |tx| {
                    audit::append(
                        tx,
                        &audit::Entry {
                            session_id: &sid,
                            user_id: USER_A,
                            agent_id: "probe",
                            kind: "tool_call",
                            status: "executed",
                            tool: Some("trade.quote"),
                            user_message_key: "agents.action.executed",
                            user_message_params: vec![audit::num(
                                "worker",
                                i64::try_from(i).unwrap(),
                            )],
                            ..audit::Entry::default()
                        },
                        Instant(base_ts + offset),
                    )
                })
                .unwrap()
            });
        }
    });

    let log = audit::for_session(pool, &session.id, 100).unwrap();
    assert_eq!(log.len(), offsets.len() + 1);
    for (idx, action) in log.iter().enumerate() {
        assert_eq!(action.sequence, i64::try_from(idx).unwrap());
        if idx > 0 {
            assert!(
                action.occurred_at.0 >= log[idx - 1].occurred_at.0,
                "occurred_at moved backwards at sequence {}: {} < {}",
                action.sequence,
                action.occurred_at.0,
                log[idx - 1].occurred_at.0
            );
        }
    }
    assert_eq!(
        audit::verify_chain(pool, &session.id).unwrap(),
        audit::Chain::Ok
    );

    // User log is deterministic newest-first (descending occurred_at, then descending sequence).
    let user_log = audit::for_user(pool, USER_A, 100, None).unwrap();
    assert_eq!(user_log.len(), log.len());
    for pair in user_log.windows(2) {
        let a = &pair[0];
        let b = &pair[1];
        assert!(
            (a.occurred_at.0, a.sequence) > (b.occurred_at.0, b.sequence),
            "user log out of deterministic order: ({}, {}) before ({}, {})",
            a.occurred_at.0,
            a.sequence,
            b.occurred_at.0,
            b.sequence
        );
    }
    store.end();
}

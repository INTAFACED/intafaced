#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::sync::{Arc, Mutex, mpsc};

use service_kit::json::{self, Json};
use service_kit::pg::Pool;
use support::TestDb;
use svc_agents::boot::{BootAgent, register_agents};
use svc_agents::db::Store;
use svc_agents::door::system_now;
use svc_agents::gateway::Gateway;
use svc_agents::gateway::routing::RoutingTable;
use svc_agents::metering::Metering;
use svc_agents::metering::ports::Bus;
use svc_agents::runtime::guardrails::{parse_guardrail, serialise_guardrail};
use svc_agents::runtime::{self, ActInput, ActResult, Rt, RunError, Runtime, SessionRecord};

const USER_A: &str = "11111111-1111-4111-8111-111111111111";

const QUOTE: &str = r#"{"name":"trade.quote","module":"trade","mode":"read"}"#;
const ORDER: &str = r#"{"name":"trade.order","module":"trade","mode":"write","maxCallsPerSession":1,"requiresApproval":true}"#;
const PLACE: &str = r#"{"name":"trade.place","module":"trade","mode":"write","maxCallsPerSession":1,"requiresApproval":true}"#;
const WITHDRAW: &str =
    r#"{"name":"bank.withdraw","module":"bank","mode":"write","requiresApproval":true}"#;

fn guardrail(
    agent_id: &str,
    version: i64,
    mode: Option<&str>,
    tools: &[&str],
    modules: &str,
) -> Json {
    let mode = mode.map_or_else(String::new, |m| format!(r#""capacityMode":"{m}","#));
    json::parse(&format!(
        r#"{{"agentId":"{agent_id}","version":{version},{mode}"tools":[{}],
            "limits":{{"maxActionsPerSession":20,"maxOutputTokensPerCall":256,"maxSpendPerSession":null,
                       "allowedModules":{modules},"allowedTasks":["plan","quick","orphan"]}}}}"#,
        tools.join(",")
    ))
    .unwrap()
}

fn probe() -> Json {
    guardrail(
        "probe",
        1,
        Some("confirm_each"),
        &[QUOTE, ORDER],
        r#"["trade"]"#,
    )
}

#[derive(Default, Clone)]
struct FakeBus(Arc<Mutex<Vec<(String, Json)>>>);

impl FakeBus {}

impl Bus for FakeBus {
    fn publish(&self, subject: &str, _msg_id: &str, envelope: &Json) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .push((subject.to_owned(), envelope.clone()));
        Ok(())
    }
}

struct World {
    db: TestDb,
    store: Store,
    gateway: Gateway,
    m: Metering,
    rt: Runtime,
}

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        let mut sink = Vec::new();
        svc_agents::migrate::run(&db.url, &mut sink).unwrap();
        let bus = FakeBus::default();
        let w = World {
            store: db.store(),
            db,
            gateway: Gateway::new(vec![], RoutingTable::default()),
            m: {
                let mut m = Metering::unwired("IFC", 60);
                m.bus = Box::new(bus);
                m
            },
            rt: Runtime::unwired(),
        };
        w.register(&probe());
        Some(w)
    }

    fn pool(&self) -> &Pool {
        self.store.pool().unwrap()
    }

    fn register(&self, raw: &Json) {
        let g = parse_guardrail(raw).unwrap();
        register_agents(
            &self.store,
            &[BootAgent {
                agent_id: g.agent_id.clone(),
                version: i32::try_from(g.version).unwrap(),
                guardrail: serialise_guardrail(&g),
                enabled: true,
            }],
        )
        .unwrap();
    }

    fn x(&self) -> Rt<'_> {
        Rt {
            rt: &self.rt,
            pool: self.pool(),
            gateway: &self.gateway,
            m: &self.m,
            now: system_now(),
        }
    }

    fn open_as(&self, agent: &str) -> SessionRecord {
        runtime::open_session(&self.x(), USER_A, agent).unwrap()
    }

    fn open(&self) -> SessionRecord {
        self.open_as("probe")
    }

    fn act(
        &self,
        session: &str,
        tool: &str,
        approved: bool,
        key: Option<&str>,
        execute: impl FnOnce() -> Result<Json, RunError>,
    ) -> Result<ActResult, RunError> {
        self.act_with_digest(session, tool, approved, key, None, execute)
    }

    fn act_with_digest(
        &self,
        session: &str,
        tool: &str,
        approved: bool,
        key: Option<&str>,
        request_digest: Option<&str>,
        execute: impl FnOnce() -> Result<Json, RunError>,
    ) -> Result<ActResult, RunError> {
        runtime::act(
            &self.x(),
            &ActInput {
                session_id: session,
                tool,
                approved: approved.then_some(true),
                idempotency_key: key,
                request_digest,
            },
            execute,
        )
    }
}

macro_rules! world_or_skip {
    () => {
        match World::new() {
            Some(w) => w,
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

fn refusal(r: Result<ActResult, RunError>) -> String {
    match r {
        Err(RunError::Refused { refusal, .. }) => refusal.code,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn ok(v: &str) -> Result<Json, RunError> {
    Ok(Json::str(v))
}

#[test]
fn holds_a_tool_that_needs_approval_then_runs_it_once_the_user_confirms() {
    let w = world_or_skip!();
    let session = w.open();
    assert_eq!(
        refusal(w.act(&session.id, "trade.order", false, None, || ok("placed"))),
        "agents.approval_required"
    );
    let approved = w
        .act(&session.id, "trade.order", true, Some("place-1"), || {
            ok("placed")
        })
        .unwrap();
    assert_eq!(approved.result, Json::str("placed"));
    let mut second = 0;
    let replay = w
        .act(&session.id, "trade.order", true, Some("place-1"), || {
            second += 1;
            ok("placed again")
        })
        .unwrap();
    assert!(replay.replayed);
    assert_eq!(replay.result, Json::str("placed"));
    assert_eq!(second, 0);
    assert_eq!(
        refusal(
            w.act(&session.id, "trade.order", true, Some("place-2"), || ok(
                "placed again"
            ))
        ),
        "agents.tool_call_limit"
    );
}

#[test]
fn overlapping_places_with_the_same_key_execute_once_and_a_later_retry_returns_that_result() {
    let w = world_or_skip!();
    let session = w.open();
    let (ready_tx, ready_rx) = mpsc::channel();
    let (hold_tx, hold_rx) = mpsc::channel::<()>();
    let mut entered_second = 0;
    let winner = std::thread::scope(|sc| {
        let first = sc.spawn(|| {
            w.act(
                &session.id,
                "trade.order",
                true,
                Some("overlap-place"),
                move || {
                    ready_tx.send(()).unwrap();
                    hold_rx.recv().unwrap();
                    ok("first-place")
                },
            )
        });
        ready_rx
            .recv_timeout(std::time::Duration::from_secs(30))
            .unwrap();
        let second = w.act(
            &session.id,
            "trade.order",
            true,
            Some("overlap-place"),
            || {
                entered_second += 1;
                ok("second-place")
            },
        );
        assert_eq!(refusal(second), "agents.place_key_conflict");
        hold_tx.send(()).unwrap();
        first.join().unwrap().unwrap()
    });
    assert_eq!(entered_second, 0);
    assert_eq!(winner.result, Json::str("first-place"));
    assert!(!winner.replayed);
    let mut third = 0;
    let replay = w
        .act(
            &session.id,
            "trade.order",
            true,
            Some("overlap-place"),
            || {
                third += 1;
                ok("placed again")
            },
        )
        .unwrap();
    assert!(replay.replayed);
    assert_eq!(replay.result, Json::str("first-place"));
    assert_eq!(third, 0);
}

#[test]
fn a_different_place_tool_the_guardrail_would_allow_still_does_not_place() {
    let w = world_or_skip!();
    w.register(&guardrail(
        "both-place",
        1,
        Some("confirm_each"),
        &[ORDER, PLACE],
        r#"["trade"]"#,
    ));
    let session = w.open_as("both-place");
    w.act(&session.id, "trade.order", true, Some("shared-key"), || {
        ok("order-result")
    })
    .unwrap();
    let mut unapproved = false;
    let r = w.act(
        &session.id,
        "trade.place",
        false,
        Some("shared-key"),
        || {
            unapproved = true;
            ok("place-result")
        },
    );
    assert_eq!(refusal(r), "agents.approval_required");
    assert!(!unapproved);
    let mut ran = false;
    let r = w.act(&session.id, "trade.place", true, Some("shared-key"), || {
        ran = true;
        ok("place-result")
    });
    assert_eq!(refusal(r), "agents.place_key_conflict");
    assert!(!ran);
}

#[test]
fn a_definite_refusal_releases_the_place_claim_while_an_unknown_error_preserves_it() {
    let w = world_or_skip!();
    let session = w.open();
    let mut definite_calls = 0;
    let failed = w.act(
        &session.id,
        "trade.order",
        true,
        Some("retry-definite"),
        || {
            definite_calls += 1;
            Err(RunError::DefiniteRefusal(
                "venue rejected before acceptance".to_owned(),
            ))
        },
    );
    assert!(
        matches!(&failed, Err(RunError::DefiniteRefusal(m)) if m == "venue rejected before acceptance"),
        "{failed:?}"
    );
    let placed = w
        .act(
            &session.id,
            "trade.order",
            true,
            Some("retry-definite"),
            || {
                definite_calls += 1;
                ok("placed-after-definite-refusal")
            },
        )
        .unwrap();
    assert_eq!(placed.result, Json::str("placed-after-definite-refusal"));
    assert!(!placed.replayed);
    assert_eq!(definite_calls, 2);
    let mut again = 0;
    let replay = w
        .act(
            &session.id,
            "trade.order",
            true,
            Some("retry-definite"),
            || {
                again += 1;
                ok("placed twice")
            },
        )
        .unwrap();
    assert!(replay.replayed);
    assert_eq!(replay.result, Json::str("placed-after-definite-refusal"));
    assert_eq!(again, 0);

    let session_unknown = w.open();
    let mut unknown_calls = 0;
    let lost = w.act(
        &session_unknown.id,
        "trade.order",
        true,
        Some("lost-ack-place"),
        || {
            unknown_calls += 1;
            Err(RunError::Other("connection reset after send".to_owned()))
        },
    );
    assert!(
        matches!(&lost, Err(RunError::Other(m)) if m == "connection reset after send"),
        "{lost:?}"
    );
    let state: String =
        w.db.client()
            .query_one(
                "SELECT outcome_state FROM agents.agent_place_intents
              WHERE session_id = $1::text::uuid AND idempotency_key = 'lost-ack-place'",
                &[&session_unknown.id],
            )
            .unwrap()
            .get(0);
    assert_eq!(state, "unknown");
    let retry = w.act(
        &session_unknown.id,
        "trade.order",
        true,
        Some("lost-ack-place"),
        || {
            unknown_calls += 1;
            ok("must never execute twice")
        },
    );
    assert_eq!(refusal(retry), "agents.place_key_conflict");
    assert_eq!(unknown_calls, 1);
}

#[test]
fn reusing_a_place_key_with_a_different_request_payload_refuses_place_key_conflict() {
    let w = world_or_skip!();
    let session = w.open();
    let d1 = runtime::place_request_digest(
        "trade.order",
        &Json::obj([("qty", Json::str("1")), ("side", Json::str("buy"))]),
    );
    let d1_reordered = runtime::place_request_digest(
        "trade.order",
        &Json::obj([("side", Json::str("buy")), ("qty", Json::str("1"))]),
    );
    assert_eq!(d1, d1_reordered);
    let d2 = runtime::place_request_digest(
        "trade.order",
        &Json::obj([("qty", Json::str("2")), ("side", Json::str("buy"))]),
    );
    assert_ne!(d1, d2);

    let first = w
        .act_with_digest(
            &session.id,
            "trade.order",
            true,
            Some("k-payload"),
            Some(&d1),
            || ok("order-1"),
        )
        .unwrap();
    assert!(!first.replayed);
    let mut replay_calls = 0;
    let replay = w
        .act_with_digest(
            &session.id,
            "trade.order",
            true,
            Some("k-payload"),
            Some(&d1_reordered),
            || {
                replay_calls += 1;
                ok("must-not-run")
            },
        )
        .unwrap();
    assert!(replay.replayed);
    assert_eq!(replay.result, Json::str("order-1"));
    assert_eq!(replay_calls, 0);

    let mut conflict_calls = 0;
    let conflict = w.act_with_digest(
        &session.id,
        "trade.order",
        true,
        Some("k-payload"),
        Some(&d2),
        || {
            conflict_calls += 1;
            ok("must-not-run")
        },
    );
    assert_eq!(refusal(conflict), "agents.place_key_conflict");
    assert_eq!(conflict_calls, 0);
}

#[test]
fn research_only_never_reaches_place_even_when_the_tool_is_granted_and_approved() {
    let w = world_or_skip!();
    w.register(&guardrail(
        "research",
        1,
        Some("research_only"),
        &[QUOTE, ORDER],
        r#"["trade"]"#,
    ));
    let session = w.open_as("research");
    let mut ran = false;
    let r = w.act(
        &session.id,
        "trade.order",
        true,
        Some("chat-repeat"),
        || {
            ran = true;
            ok("placed")
        },
    );
    assert_eq!(refusal(r), "agents.mode_forbids_write");
    assert!(!ran);
}

#[test]
fn an_unknown_capacity_mode_refuses_live_writes_rather_than_defaulting_to_live() {
    let w = world_or_skip!();
    w.register(&guardrail(
        "no-mode",
        1,
        None,
        &[QUOTE, ORDER],
        r#"["trade"]"#,
    ));
    let session = w.open_as("no-mode");
    let mut ran = false;
    let r = w.act(&session.id, "trade.order", true, Some("k"), || {
        ran = true;
        ok("placed")
    });
    assert_eq!(refusal(r), "agents.mode_unknown");
    assert!(!ran);
}

#[test]
fn refuses_bank_withdraw_without_a_separate_withdraw_scope_even_when_granted() {
    let w = world_or_skip!();
    w.register(&guardrail(
        "cashier",
        1,
        Some("confirm_each"),
        &[QUOTE, ORDER, WITHDRAW],
        r#"["trade","bank"]"#,
    ));
    let session = w.open_as("cashier");
    let mut ran = false;
    let r = w.act(&session.id, "bank.withdraw", true, None, || {
        ran = true;
        ok("sent")
    });
    assert_eq!(refusal(r), "agents.withdraw_scope_required");
    assert!(!ran);
}

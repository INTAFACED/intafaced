//! Copy-Intel's metered stats run (`copyIntel.runSession`) on the real runtime against a real Postgres
//! (`TEST_DATABASE_URL_AGENTS` or `TEST_DATABASE_URL`, a server whose admin database name ends in `_test`), each test in
//! its own throwaway database migrated by the crate's own runner, the factories' guardrails upserted as the boot does.
//! Without a URL it skips; with `REQUIRE_POSTGRES=1` it fails.
//!
//! The cases of `services/svc-agents/src/copy-intel/session-run.test.ts` and `run-session-route.test.ts`, each test
//! naming its source. The TypeScript runs them on a fake runtime; here they run on `svc_agents::runtime` (sessions,
//! `act` under the guardrail bound at open, the action log, the meter's settle and the close), so "no session opened"
//! is read from `agents.agent_sessions` and "the tools called" from `agents.agent_actions`. The TypeScript's injected
//! settlements are a real window here: a trigger gives each Copy-Intel session one usage record costing 1.25, which
//! the meter settles through a ledger double; its injected close failure is a trigger refusing the close. The owner's
//! live plane is handed in as the TypeScript's `process.env` holds it in each case. Past the TypeScript's cases, the
//! open plane's own paths run end to end: the ok board, the guardrail refusing reads and writes, and the build's
//! refusals inside a session.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s::CallSigner;
use service_kit::server::Request;
use service_kit::time::Instant;
use support::TestDb;
use svc_agents::audit::{self, Action};
use svc_agents::boot::{BootAgent, boot_agents, register_agents};
use svc_agents::db::Store;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth, system_now};
use svc_agents::factories::Factories;
use svc_agents::factories::copy_intel::{
    LeaderFixtures, LeaderFixturesHttp, LivePlane, RunInput, run_session,
};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::gateway::routing::parse_routing_table;
use svc_agents::metering::ports::{
    Bus, Collected, HeldBy, Ledger, LedgerError, PaymentUnavailable, Recipe, UsagePayment,
};
use svc_agents::metering::{Metering, settle};
use svc_agents::runtime::guardrails::{parse_guardrail, serialise_guardrail};
use svc_agents::runtime::{Rt, RunError, Runtime};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const FEE: &str = "IFC";
/// `NOW`.
const NOW: Instant = Instant(1_786_104_000_000);

/// `fixture(leaderId, overrides)`.
fn fixture(leader: &str, over: &str) -> Json {
    let base = format!(
        r#"{{"leaderId":"{leader}","realisedPnl":"12.5","closedTrades":10,"winningTrades":6,
            "windowStart":"2026-08-01T00:00:00.000Z","windowEnd":"2026-08-07T00:00:00.000Z","source":"platform-fills"}}"#
    );
    let mut row = json::parse(&base).unwrap();
    if !over.is_empty() {
        let Json::Object(extra) = json::parse(over).unwrap() else {
            panic!("an object")
        };
        let Json::Object(fields) = &mut row else {
            unreachable!()
        };
        for (k, v) in extra {
            match fields.iter_mut().find(|(f, _)| *f == k) {
                Some(slot) => slot.1 = v,
                None => fields.push((k, v)),
            }
        }
    }
    row
}

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_owned()).collect()
}

/// `process.env` as each case sets it: closed, or open on `leader-a` (and any others named).
fn closed() -> LivePlane {
    LivePlane::default()
}
fn open(list: &[&str]) -> LivePlane {
    LivePlane {
        open: true,
        ids: ids(list),
    }
}

/// `{ sample: async () => rows }`, or a port that throws.
struct Rows(Result<Vec<Json>, String>);
impl LeaderFixtures for Rows {
    fn sample(&self) -> Result<Vec<Json>, String> {
        self.0.clone()
    }
}

/// A ledger that books each key once and keeps what it booked (`chargedAmounts`).
#[derive(Default, Clone)]
struct Book(Arc<Mutex<Vec<Recipe>>>);
impl Ledger for Book {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        let mut b = self.0.lock().unwrap();
        let key = recipe.idempotency_key();
        if let Some(i) = b.iter().position(|r| r.idempotency_key() == key) {
            return Ok(format!("tx-{}", i + 1));
        }
        b.push(recipe.clone());
        Ok(format!("tx-{}", b.len()))
    }
}

#[derive(Default, Clone)]
struct Events(Arc<Mutex<Vec<String>>>);
impl Bus for Events {
    fn publish(&self, subject: &str, _msg_id: &str, _envelope: &Json) -> Result<(), String> {
        self.0.lock().unwrap().push(subject.to_owned());
        Ok(())
    }
}

struct World {
    db: TestDb,
    store: Store,
    book: Book,
    gateway: Gateway,
    m: Metering,
    rt: Runtime,
}

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        let mut sink = Vec::new();
        svc_agents::migrate::run(&db.url, false, &mut sink).unwrap();
        let store = db.store();
        register_agents(&store, &boot_agents().unwrap()).unwrap();
        let book = Book::default();
        let mut m = Metering::unwired(FEE, 60);
        m.enabled = true;
        m.ledger = Box::new(book.clone());
        m.bus = Box::new(Events::default());
        Some(World {
            db,
            store,
            book,
            gateway: Gateway::new(Vec::new(), parse_routing_table(
                r#"{"routes":[{"task":"copy_intel.stats","providerId":"primary","model":"fast-sm","maxOutputTokens":64,"price":{"inputPerMillion":"1","outputPerMillion":"0"}}]}"#,
            )
            .unwrap()),
            m,
            rt: Runtime::unwired(),
        })
    }

    fn x(&self) -> Rt<'_> {
        Rt {
            rt: &self.rt,
            pool: self.store.pool().unwrap(),
            gateway: &self.gateway,
            m: &self.m,
            now: system_now(),
        }
    }

    /// The run as the router hands it in, counting whether the runtime was asked for (`openCalls`).
    fn run(
        &self,
        input: &RunInput<'_>,
        port: Option<&dyn LeaderFixtures>,
        live: &LivePlane,
        opened: &Cell<u32>,
    ) -> Result<Json, RunError> {
        run_session(
            || {
                opened.set(opened.get() + 1);
                Ok(self.x())
            },
            USER,
            FEE,
            input,
            port,
            live,
        )
    }

    fn sessions(&self) -> i64 {
        self.db
            .count("SELECT count(*)::bigint FROM agents.agent_sessions")
    }

    fn actions(&self) -> i64 {
        self.db
            .count("SELECT count(*)::bigint FROM agents.agent_actions")
    }

    fn log(&self, session: &str) -> Vec<Action> {
        audit::for_session(self.store.pool().unwrap(), session, 500).unwrap()
    }

    /// The copy-intel guardrail with its action budget changed, upserted as `registerAgent` does.
    fn register_copy_intel(&self, edit: impl FnOnce(&mut Json)) {
        let mut spec = boot_agents()
            .unwrap()
            .into_iter()
            .find(|a| a.agent_id == "copy-intel")
            .unwrap()
            .guardrail;
        edit(&mut spec);
        let g = parse_guardrail(&spec).unwrap();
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

    /// `fake.settlements = [1.25]`: each Copy-Intel session opens with one usage record that costs 1.25.
    fn charge_each_session(&self) {
        self.db
            .client()
            .batch_execute(
                "CREATE FUNCTION agents.test_copy_intel_usage() RETURNS trigger LANGUAGE plpgsql AS $$
                 BEGIN
                   IF NEW.agent_id = 'copy-intel' THEN
                     INSERT INTO agents.usage_windows (session_id, window_id) VALUES (NEW.id, 'w1');
                     INSERT INTO agents.usage_records (session_id, window_id, request_id, task, provider_id, model,
                       input_tokens, output_tokens, input_price_per_million, output_price_per_million)
                     VALUES (NEW.id, 'w1', 'r1', 'copy_intel.stats', 'primary', 'fast-sm', 1250000, 0, 1, 0);
                   END IF;
                   RETURN NEW;
                 END $$;
                 CREATE TRIGGER test_copy_intel_usage AFTER INSERT ON agents.agent_sessions
                   FOR EACH ROW EXECUTE FUNCTION agents.test_copy_intel_usage();",
            )
            .unwrap();
    }

    /// `fake.closeThrows = new Error('close failed after charge')`.
    fn close_throws(&self) {
        self.db
            .client()
            .batch_execute(
                "CREATE FUNCTION agents.test_close_throws() RETURNS trigger LANGUAGE plpgsql AS $$
                 BEGIN RAISE EXCEPTION 'close failed after charge'; END $$;
                 CREATE TRIGGER test_close_throws BEFORE UPDATE ON agents.agent_sessions
                   FOR EACH ROW WHEN (NEW.status = 'closed') EXECUTE FUNCTION agents.test_close_throws();",
            )
            .unwrap();
    }
}

fn input<'a>(plane: &'a str, fixtures: Vec<Json>, allowlist: Option<&'a [String]>) -> RunInput<'a> {
    RunInput {
        plane,
        fixtures,
        allowlist,
        now: NOW,
        rank_by: None,
    }
}

fn s(v: &Json, k: &str) -> Json {
    v.get(k).cloned().unwrap_or(Json::Null)
}

fn unmetered() -> Json {
    json::parse(r#"{"sessionId":null,"billedAmount":"0","assetId":"IFC","sessionClosed":false,"settlements":[]}"#)
        .unwrap()
}

fn tools_of(log: &[Action]) -> Vec<(String, String)> {
    log.iter()
        .filter(|a| a.kind == "tool_call")
        .map(|a| (a.tool.clone().unwrap_or_default(), a.status.clone()))
        .collect()
}

fn pair(tool: &str, status: &str) -> (String, String) {
    (tool.to_owned(), status.to_owned())
}

// ── session-run.test.ts ─────────────────────────────────────────────────────

/// "refuses live leader plane before opening a session — no invent stats"
#[test]
fn refuses_the_live_plane_before_opening_a_session() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let list = ids(&["leader-a", "leader-b"]);
    let out = w
        .run(
            &input(
                "live",
                vec![
                    fixture("leader-a", ""),
                    fixture("leader-b", r#"{"realisedPnl":"3.0","winningTrades":2}"#),
                ],
                Some(&list),
            ),
            None,
            &closed(),
            &opened,
        )
        .unwrap();
    assert_eq!(s(&out, "status"), Json::str("refuse"));
    assert_eq!(s(&out, "reason"), Json::str("no_live_leaders"));
    assert_eq!(
        s(&out, "userMessageKey"),
        Json::str("agents.copy_intel.unavailable")
    );
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
    assert_eq!(w.actions(), 0);
    assert_eq!(s(&out, "metering"), unmetered());
}

/// "bills zero when live plane is refused — no invent fee share charge" and "does not settle invented windows while
/// the live plane is closed"
#[test]
fn bills_and_settles_nothing_while_the_live_plane_is_closed() {
    let Some(w) = World::new() else { return };
    w.charge_each_session();
    let opened = Cell::new(0);
    let out = w
        .run(
            &input("live", vec![fixture("leader-a", "")], None),
            None,
            &closed(),
            &opened,
        )
        .unwrap();
    assert_eq!(s(&out, "status"), Json::str("refuse"));
    assert_eq!(s(&out, "reason"), Json::str("no_live_leaders"));
    assert_eq!(s(&out, "metering"), unmetered());
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
    assert!(w.book.0.lock().unwrap().is_empty());
}

/// "refuses a dark copy plane before opening a metered session"
#[test]
fn refuses_a_dark_plane_before_opening_a_session() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![fixture("leader-a", "")]));
    let list = ids(&["leader-a"]);
    let out = w
        .run(
            &input("dark", vec![fixture("leader-a", "")], Some(&list)),
            Some(&port),
            &open(&["leader-a"]),
            &opened,
        )
        .unwrap();
    assert_eq!(
        out,
        json::parse(
            r#"{"status":"refuse","reason":"copy_plane_dark","userMessageKey":"agents.copy_intel.unavailable",
                "fixturesRefusedByGuardrail":0,"writesRefusedByGuardrail":0,
                "metering":{"sessionId":null,"billedAmount":"0","assetId":"IFC","sessionClosed":false,"settlements":[]}}"#
        )
        .unwrap()
    );
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
}

/// "D26-P1-A5: refuses returns-ranked board before opening a session"
#[test]
fn refuses_a_returns_ranked_board_before_opening_a_session() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let mut run = input("live", vec![fixture("leader-a", "")], None);
    run.rank_by = Some("realisedPnl");
    let err = w.run(&run, None, &closed(), &opened).unwrap_err();
    let RunError::Agent(d) = err else {
        panic!("an AgentError: {err:?}")
    };
    assert_eq!(d.error.code, "agents.refused");
    assert_eq!(d.error.user_key, "agents.copy_intel.unavailable");
    assert_eq!(
        Json::Object(d.params),
        json::parse(r#"{"reason":"returns_ranked_board_forbidden","rankBy":"realisedPnl"}"#)
            .unwrap()
    );
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
    // A sort that ranks nothing is no refusal.
    run.rank_by = Some("leaderId");
    assert!(w.run(&run, None, &closed(), &opened).is_ok());
}

/// "refuses live plane when port is unset and no fixtures are supplied"
#[test]
fn refuses_the_live_plane_with_no_port_and_no_fixtures() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let out = w
        .run(&input("live", Vec::new(), None), None, &closed(), &opened)
        .unwrap();
    assert_eq!(s(&out, "reason"), Json::str("no_live_leaders"));
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
}

/// "does not open a session to discover a missing live allowlist — even with a write budget", "does not call tools
/// when live leaders are not allowlisted" and "never reaches trade.order or fee-share invent paths while live plane
/// is closed": the live rows are there, the plane is open, but the caller's allowlist is missing or not sealed.
#[test]
fn does_not_open_a_session_or_call_a_tool_without_a_sealed_allowlist() {
    let Some(w) = World::new() else { return };
    w.register_copy_intel(|g| {
        let Json::Object(f) = g else { unreachable!() };
        let limits = &mut f.iter_mut().find(|(k, _)| k == "limits").unwrap().1;
        let Json::Object(l) = limits else {
            unreachable!()
        };
        l.iter_mut()
            .find(|(k, _)| k == "maxActionsPerSession")
            .unwrap()
            .1 = Json::int(2);
    });
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![
        fixture("solo", ""),
        fixture("a", ""),
        fixture("b", ""),
    ]));
    let fake = ids(&["solo", "fake"]);
    for (live, list) in [
        (closed(), None),
        (closed(), Some(fake.as_slice())),
        (open(&["solo"]), None),
        (open(&["solo"]), Some(fake.as_slice())),
        (open(&[]), Some(&fake[..1])),
    ] {
        let out = w
            .run(
                &input("live", vec![fixture("solo", "")], list),
                Some(&port),
                &live,
                &opened,
            )
            .unwrap();
        assert_eq!(
            s(&out, "reason"),
            Json::str("no_live_leaders"),
            "{live:?} {list:?}"
        );
        assert_eq!(s(&out, "fixturesRefusedByGuardrail"), Json::int(0));
        assert_eq!(s(&out, "writesRefusedByGuardrail"), Json::int(0));
    }
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
    assert_eq!(w.actions(), 0);
    assert!(w.book.0.lock().unwrap().is_empty());
}

/// "does not settle again when close throws after the charge": the window is charged once, the known original
/// result and confirmed settlement are preserved with `sessionClosed: false`, and nothing settles or closes it a
/// second time (issue #4550).
#[test]
fn does_not_settle_again_when_close_throws_after_the_charge() {
    let Some(w) = World::new() else { return };
    w.charge_each_session();
    w.close_throws();
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![fixture("leader-a", "")]));
    let list = ids(&["leader-a"]);
    let out = w
        .run(
            &input("live", vec![fixture("leader-a", "")], Some(&list)),
            Some(&port),
            &open(&["leader-a"]),
            &opened,
        )
        .unwrap();
    assert_eq!(s(&out, "status"), Json::str("ok"));
    let metering = s(&out, "metering");
    assert_eq!(s(&metering, "billedAmount"), Json::str("1.25"));
    assert_eq!(s(&metering, "sessionClosed"), Json::Bool(false));
    assert_eq!(opened.get(), 1);
    let booked = w.book.0.lock().unwrap().clone();
    assert_eq!(booked.len(), 1, "charged once");
    let charged: String =
        w.db.client()
            .query_one(
                "SELECT charged_amount::text FROM agents.usage_windows WHERE sealed_at IS NOT NULL",
                &[],
            )
            .unwrap()
            .get(0);
    assert_eq!(charged, "1.250000000000000000");
    let status: String =
        w.db.client()
            .query_one("SELECT status::text FROM agents.agent_sessions", &[])
            .unwrap()
            .get(0);
    assert_eq!(status, "open", "the close failed and was not retried");
}

// ── run-session-route.test.ts (the run as the router shapes it) ──────────────

/// "refuses a dark copy plane without touching the runtime, and says it billed nothing", "is empty when no fixtures
/// were supplied" and "refuses live plane with fixtures until leaders are allowlisted — no invent board"
#[test]
fn the_route_refuses_without_touching_the_runtime() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let list = ids(&["leader-a"]);
    for (plane, fixtures, allowlist, reason) in [
        (
            "dark",
            vec![fixture("leader-a", "")],
            None,
            "copy_plane_dark",
        ),
        ("live", Vec::new(), None, "no_live_leaders"),
        (
            "live",
            vec![fixture("leader-a", "")],
            Some(list.as_slice()),
            "no_live_leaders",
        ),
    ] {
        let out = w
            .run(&input(plane, fixtures, allowlist), None, &closed(), &opened)
            .unwrap();
        assert_eq!(s(&out, "status"), Json::str("refuse"));
        assert_eq!(s(&out, "reason"), Json::str(reason));
        assert_eq!(s(&out, "metering"), unmetered());
    }
    assert_eq!(opened.get(), 0);
    assert_eq!(w.sessions(), 0);
}

// ── The open plane, end to end ───────────────────────────────────────────────

/// The sealed plane open and the caller inside it: each live row read through `trade.copy.leaders.read`, each stat
/// written through `trade.copy.stats.write`, a directory in `leaderId` order, settled and closed.
#[test]
fn an_open_plane_reads_writes_and_settles_the_board() {
    let Some(w) = World::new() else { return };
    w.charge_each_session();
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![
        fixture("leader-b", r#"{"realisedPnl":"3.0","winningTrades":2}"#),
        fixture("leader-a", ""),
        fixture("leader-x", ""),
        fixture("leader-c", r#"{"realisedPnl":null}"#),
    ]));
    let list = ids(&["leader-a", "leader-b", "leader-c"]);
    let out = w
        .run(
            &input("live", vec![fixture("ignored", "")], Some(&list)),
            Some(&port),
            &open(&["leader-a", "leader-b", "leader-c"]),
            &opened,
        )
        .unwrap();
    let session = match s(&s(&out, "metering"), "sessionId") {
        Json::String(id) => id,
        other => panic!("a session: {other:?}"),
    };
    let stat = |id: &str, pnl: &str, rate: &str| {
        format!(
            r#"{{"leaderId":"{id}","realisedPnl":"{pnl}","closedTrades":10,"winRate":"{rate}",
                "windowStart":"2026-08-01T00:00:00.000Z","windowEnd":"2026-08-07T00:00:00.000Z"}}"#
        )
    };
    let audit = |n: u8, id: &str, pnl: &str, rate: &str| {
        format!(
            r#"{{"id":"ci-{n}","writtenAt":"2026-08-07T12:00:00.000Z","source":"platform-fills","leaderId":"{id}",
                "stat":{},"provenance":{{"fixture":true,"source":"platform-fills",
                "windowStart":"2026-08-01T00:00:00.000Z","windowEnd":"2026-08-07T00:00:00.000Z"}}}}"#,
            stat(id, pnl, rate)
        )
    };
    let charge_key = match out.get("metering").and_then(|m| m.get("settlements")) {
        Some(Json::Array(a)) => a[0].get("chargeKey").cloned().unwrap(),
        other => panic!("settlements: {other:?}"),
    };
    let want = format!(
        r#"{{"status":"ok","stats":[{},{}],"audit":[{},{}],"skippedIncomplete":2,"fixturesAccepted":4,
            "fixturesRefusedByGuardrail":0,"writesRefusedByGuardrail":0,
            "presentation":{{"kind":"directory","rankedByReturns":false,"sortKey":"leaderId"}},
            "metering":{{"sessionId":"{session}","billedAmount":"1.25","assetId":"IFC","sessionClosed":true,
              "settlements":[{{"windowId":"w1","amount":"1.25","chargeKey":{},"settled":true}}]}}}}"#,
        stat("leader-a", "12.5", "0.6000"),
        stat("leader-b", "3.0", "0.2000"),
        audit(2, "leader-a", "12.5", "0.6000"),
        audit(1, "leader-b", "3.0", "0.2000"),
        charge_key.compact(),
    );
    assert_eq!(out, json::parse(&want).unwrap());
    assert_eq!(opened.get(), 1);
    let log = w.log(&session);
    assert_eq!(
        tools_of(&log),
        [
            pair("trade.copy.leaders.read", "executed"),
            pair("trade.copy.leaders.read", "executed"),
            pair("trade.copy.leaders.read", "executed"),
            pair("trade.copy.leaders.read", "executed"),
            pair("trade.copy.stats.write", "executed"),
            pair("trade.copy.stats.write", "executed"),
        ]
    );
    assert!(
        log.iter()
            .all(|a| a.agent_id == "copy-intel" && a.user_id == USER)
    );
    assert!(!log.iter().any(|a| {
        a.tool
            .as_deref()
            .is_some_and(|t| t == "trade.order" || t == "ledger.post" || t.contains("fee"))
    }));
    assert_eq!(w.book.0.lock().unwrap().len(), 1);
}

/// The guardrail's action budget: two reads pass, the third read and every write past the budget are refused, and the
/// answer holds only the stats that were written.
#[test]
fn the_guardrail_refuses_reads_and_writes_past_the_budget() {
    let Some(w) = World::new() else { return };
    w.register_copy_intel(|g| {
        let Json::Object(f) = g else { unreachable!() };
        let limits = &mut f.iter_mut().find(|(k, _)| k == "limits").unwrap().1;
        let Json::Object(l) = limits else {
            unreachable!()
        };
        l.iter_mut()
            .find(|(k, _)| k == "maxActionsPerSession")
            .unwrap()
            .1 = Json::int(3);
    });
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![
        fixture("a", ""),
        fixture("b", ""),
        fixture("c", ""),
    ]));
    let list = ids(&["a", "b", "c"]);
    let live = open(&["a", "b", "c"]);
    let out = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&port),
            &live,
            &opened,
        )
        .unwrap();
    // Three reads exhaust the budget of three: both writes refused.
    assert_eq!(s(&out, "status"), Json::str("refuse"));
    assert_eq!(s(&out, "reason"), Json::str("writes_refused"));
    assert_eq!(s(&out, "fixturesRefusedByGuardrail"), Json::int(0));
    assert_eq!(s(&out, "writesRefusedByGuardrail"), Json::int(3));
    assert_eq!(s(&s(&out, "metering"), "sessionClosed"), Json::Bool(true));

    let two = Rows(Ok(vec![fixture("b", ""), fixture("a", "")]));
    let out = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&two),
            &live,
            &opened,
        )
        .unwrap();
    // Two reads, one write; the second write is refused and its leader left out.
    assert_eq!(s(&out, "status"), Json::str("ok"));
    assert_eq!(s(&out, "fixturesAccepted"), Json::int(2));
    assert_eq!(s(&out, "writesRefusedByGuardrail"), Json::int(1));
    let leaders = |k: &str| match out.get(k) {
        Some(Json::Array(rows)) => rows.iter().map(|r| s(r, "leaderId")).collect::<Vec<_>>(),
        _ => panic!("{k}"),
    };
    assert_eq!(leaders("stats"), [Json::str("b")]);
    assert_eq!(leaders("audit"), [Json::str("b")]);

    let four = Rows(Ok(vec![
        fixture("a", ""),
        fixture("b", ""),
        fixture("c", ""),
        fixture("a", ""),
    ]));
    let out = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&four),
            &live,
            &opened,
        )
        .unwrap();
    // The fourth read is past the budget; every write is too.
    assert_eq!(s(&out, "reason"), Json::str("writes_refused"));
    assert_eq!(s(&out, "fixturesRefusedByGuardrail"), Json::int(1));
    assert_eq!(s(&out, "writesRefusedByGuardrail"), Json::int(3));
    let session = match s(&s(&out, "metering"), "sessionId") {
        Json::String(id) => id,
        other => panic!("{other:?}"),
    };
    let statuses: Vec<String> = tools_of(&w.log(&session))
        .into_iter()
        .map(|(_, st)| st)
        .collect();
    assert_eq!(
        statuses,
        [
            "executed", "executed", "executed", "refused", "refused", "refused", "refused"
        ]
    );
}

/// A guardrail that does not declare the read: every row is refused, the run says so and still settles and closes.
#[test]
fn every_read_refused_is_no_live_leaders_settled_and_closed() {
    let Some(w) = World::new() else { return };
    w.register_copy_intel(|g| {
        let Json::Object(f) = g else { unreachable!() };
        let Json::Array(tools) = &mut f.iter_mut().find(|(k, _)| k == "tools").unwrap().1 else {
            unreachable!()
        };
        tools.retain(|t| t.get("name") != Some(&Json::str("trade.copy.leaders.read")));
    });
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![fixture("a", ""), fixture("b", "")]));
    let list = ids(&["a"]);
    let out = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&port),
            &open(&["a"]),
            &opened,
        )
        .unwrap();
    assert_eq!(s(&out, "reason"), Json::str("no_live_leaders"));
    assert_eq!(s(&out, "fixturesRefusedByGuardrail"), Json::int(2));
    assert_eq!(s(&out, "writesRefusedByGuardrail"), Json::int(0));
    let metering = s(&out, "metering");
    assert!(matches!(metering.get("sessionId"), Some(Json::String(_))));
    assert_eq!(s(&metering, "billedAmount"), Json::str("0"));
    assert_eq!(s(&metering, "sessionClosed"), Json::Bool(true));
}

/// The build's own refusals inside the session: a bad window, nothing complete, nothing allowlisted; each settled and
/// closed with its metering. A port that throws or answers nothing refuses before any session.
#[test]
fn the_builds_refusals_inside_the_session_are_metered() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let list = ids(&["a"]);
    let live = open(&["a"]);
    for (rows, want) in [
        (
            vec![fixture("a", r#"{"windowEnd":"2026-07-01T00:00:00.000Z"}"#)],
            r#"{"status":"unavailable","userMessageKey":"agents.copy_intel.unavailable","reason":"invalid_window"}"#,
        ),
        (
            vec![fixture("a", r#"{"closedTrades":2,"winningTrades":3}"#)],
            r#"{"status":"unavailable","userMessageKey":"agents.copy_intel.unavailable","reason":"no_data"}"#,
        ),
        (
            vec![fixture("z", "")],
            r#"{"status":"empty","userMessageKey":"agents.copy_intel.empty"}"#,
        ),
    ] {
        let port = Rows(Ok(rows));
        let mut out = w
            .run(
                &input("live", Vec::new(), Some(&list)),
                Some(&port),
                &live,
                &opened,
            )
            .unwrap();
        let Json::Object(fields) = &mut out else {
            panic!()
        };
        let (k, metering) = fields.pop().unwrap();
        assert_eq!(k, "metering");
        assert_eq!(s(&metering, "sessionClosed"), Json::Bool(true));
        assert_eq!(out, json::parse(want).unwrap());
    }
    assert_eq!(opened.get(), 3);
    assert_eq!(
        w.db.count("SELECT count(*)::bigint FROM agents.agent_sessions WHERE status = 'closed'"),
        3
    );
    let before = w.sessions();
    let failed_port = Rows(Err("trade down".to_owned()));
    let refused = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&failed_port),
            &live,
            &opened,
        )
        .unwrap();
    assert_eq!(s(&refused, "status"), Json::str("refuse"));
    assert_eq!(s(&refused, "reason"), Json::str("no_live_leaders"));
    assert_eq!(s(&refused, "metering"), unmetered());

    let empty_port = Rows(Ok(Vec::new()));
    let empty_out = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&empty_port),
            &live,
            &opened,
        )
        .unwrap();
    assert_eq!(s(&empty_out, "status"), Json::str("empty"));
    assert_eq!(
        s(&empty_out, "userMessageKey"),
        Json::str("agents.copy_intel.empty")
    );
    assert_eq!(s(&empty_out, "metering"), unmetered());
    assert_eq!(w.sessions(), before);
}

/// A live row of other types (svc-trade's answer is not checked, as in the TypeScript): a number for a window passes
/// the build as `Date.parse(String(n))` and fails the output check after the session settled and closed.
#[test]
fn a_live_row_of_other_types_fails_the_output_check_after_settling() {
    let Some(w) = World::new() else { return };
    let opened = Cell::new(0);
    let list = ids(&["a"]);
    let port = Rows(Ok(vec![fixture("a", r#"{"windowStart":2026}"#)]));
    let err = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&port),
            &open(&["a"]),
            &opened,
        )
        .unwrap_err();
    assert!(
        format!("{err:?}").contains("Output validation failed"),
        "{err:?}"
    );
    assert_eq!(
        w.db.count("SELECT count(*)::bigint FROM agents.agent_sessions WHERE status = 'closed'"),
        1
    );
}

// ── Issue #4550: truthful copy reads, close-failure & lost-ACK settlement recovery, guardrail refusal code ──

struct ScriptedFetch(Result<HttpResponse, FetchError>);
impl Fetch for ScriptedFetch {
    fn fetch(&self, _req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        self.0.clone()
    }
}

fn http_port(reply: Result<HttpResponse, FetchError>) -> LeaderFixturesHttp {
    LeaderFixturesHttp::new(
        "http://trade.test",
        CallSigner::new(
            "svc-agents",
            "svc-trade",
            "placeholder-agents-copy-intel-internal-secret",
            None,
        ),
        Arc::new(ScriptedFetch(reply)),
    )
}

fn mounted_door(w: &World, port: Option<Box<dyn LeaderFixtures>>, live: LivePlane) -> AgentsDoor {
    let secret = "an-agents-copy-intel-door-test-secret-long-enough";
    let env: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        ("NODE_ENV", "test"),
        ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
        ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let mut m = Metering::unwired(FEE, 60);
    m.enabled = true;
    m.ledger = Box::new(w.book.clone());
    m.bus = Box::new(Events::default());
    let mut gateway = GatewaySlice::unwired(FEE);
    gateway.gateway = Arc::new(Gateway::new(
        Vec::new(),
        parse_routing_table(
            r#"{"routes":[{"task":"copy_intel.stats","providerId":"primary","model":"fast-sm","maxOutputTokens":64,"price":{"inputPerMillion":"1","outputPerMillion":"0"}}]}"#,
        )
        .unwrap(),
    ));
    AgentsDoor::new(DoorConfig {
        edge_secret: secret.to_owned(),
        services: ServiceAuth::unwired(),
        env,
        now: system_now,
        store: w.db.store(),
        gateway,
        ready: ReadyInput::unwired(),
        metering: m,
        runtime: Runtime::unwired(),
        advisors: svc_agents::advisors::Advisors::unwired(),
        background: svc_agents::background::Settings::default(),
        team: svc_agents::team::Team::unwired(),
        own: svc_agents::own::Own::unwired(),
        ops: svc_agents::ops::Ops::unwired(),
    })
    .unwrap()
    .with_factories(Factories {
        copy_leaders: port,
        copy_leader_plane: live,
        ..Factories::unwired()
    })
}

fn post_copy_intel_run(door: &AgentsDoor, body: &Json) -> (u16, Json) {
    let secret = "an-agents-copy-intel-door-test-secret-long-enough";
    let raw = Json::obj([
        ("sub", Json::str(USER)),
        ("userId", Json::str(USER)),
        ("sid", Json::str("22222222-2222-4222-8222-222222222222")),
        (
            "scopes",
            Json::Array(vec![Json::str("agents:read"), Json::str("agents:execute")]),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(false)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, secret, "DE").unwrap();
    let headers = vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
        ("content-type".to_owned(), "application/json".to_owned()),
    ];
    let payload = body.compact();
    let res = door.handle(&Request {
        method: "POST",
        url: "/trpc/copyIntel.runSession",
        headers: &headers,
        body: &payload,
    });
    (res.status, json::parse(&res.body).unwrap())
}

#[test]
fn actual_http_200_empty_is_unbilled_empty_while_transport_non_200_and_malformed_refuse_unbilled() {
    let Some(w) = World::new() else { return };
    w.charge_each_session();
    let live = open(&["leader-a"]);
    let body =
        json::parse(r#"{"plane":"live","fixtures":[],"leaderAllowlist":["leader-a"]}"#).unwrap();

    // Actual HTTP 200 `{ ok: true, fixtures: [] }` with open allowlisted plane -> unbilled empty before session open.
    let door = mounted_door(
        &w,
        Some(Box::new(http_port(Ok(HttpResponse {
            status: 200,
            body: r#"{"ok":true,"fixtures":[]}"#.to_owned(),
        })))),
        live.clone(),
    );
    let (status, res) = post_copy_intel_run(&door, &body);
    assert_eq!(status, 200, "{}", res.compact());
    let data = res.get("result").and_then(|r| r.get("data")).unwrap();
    assert_eq!(s(data, "status"), Json::str("empty"));
    assert_eq!(
        s(data, "userMessageKey"),
        Json::str("agents.copy_intel.empty")
    );
    assert_eq!(s(data, "metering"), unmetered());

    // Allowlist remains required even when HTTP 200 empty is returned.
    for (plane_cfg, req_body) in [
        (
            closed(),
            r#"{"plane":"live","fixtures":[],"leaderAllowlist":["leader-a"]}"#,
        ),
        (live.clone(), r#"{"plane":"live","fixtures":[]}"#),
        (
            live.clone(),
            r#"{"plane":"live","fixtures":[],"leaderAllowlist":["not-allowed"]}"#,
        ),
    ] {
        let door = mounted_door(
            &w,
            Some(Box::new(http_port(Ok(HttpResponse {
                status: 200,
                body: r#"{"ok":true,"fixtures":[]}"#.to_owned(),
            })))),
            plane_cfg,
        );
        let (st, res) = post_copy_intel_run(&door, &json::parse(req_body).unwrap());
        assert_eq!(st, 200);
        let data = res.get("result").and_then(|r| r.get("data")).unwrap();
        assert_eq!(s(data, "status"), Json::str("refuse"), "{req_body}");
        assert_eq!(
            s(data, "reason"),
            Json::str("no_live_leaders"),
            "{req_body}"
        );
        assert_eq!(s(data, "metering"), unmetered(), "{req_body}");
    }

    // Thrown, non-200, and malformed responses are named unbilled refusals (`no_live_leaders`), never empty.
    let failures: Vec<(&str, Result<HttpResponse, FetchError>)> = vec![
        (
            "transport throw",
            Err(FetchError {
                message: "connect ECONNREFUSED".to_owned(),
            }),
        ),
        (
            "http 503",
            Ok(HttpResponse {
                status: 503,
                body: r#"{"ok":false,"reason":"no_live_leaders"}"#.to_owned(),
            }),
        ),
        (
            "http 500",
            Ok(HttpResponse {
                status: 500,
                body: r#"{"ok":true,"fixtures":[]}"#.to_owned(),
            }),
        ),
        (
            "http 201",
            Ok(HttpResponse {
                status: 201,
                body: r#"{"ok":true,"fixtures":[]}"#.to_owned(),
            }),
        ),
        (
            "http 200 ok false",
            Ok(HttpResponse {
                status: 200,
                body: r#"{"ok":false,"reason":"no_live_leaders"}"#.to_owned(),
            }),
        ),
        (
            "http 200 invalid json",
            Ok(HttpResponse {
                status: 200,
                body: r#"{"ok":true,"#.to_owned(),
            }),
        ),
        (
            "http 200 malformed fixtures",
            Ok(HttpResponse {
                status: 200,
                body: r#"{"ok":true,"fixtures":"not-an-array"}"#.to_owned(),
            }),
        ),
    ];
    for (label, reply) in failures {
        let door = mounted_door(&w, Some(Box::new(http_port(reply))), live.clone());
        let (st, res) = post_copy_intel_run(&door, &body);
        assert_eq!(st, 200, "{label}");
        let data = res.get("result").and_then(|r| r.get("data")).unwrap();
        assert_eq!(s(data, "status"), Json::str("refuse"), "{label}");
        assert_eq!(s(data, "reason"), Json::str("no_live_leaders"), "{label}");
        assert_eq!(s(data, "metering"), unmetered(), "{label}");
    }

    // Dark plane with HTTP 200 empty still refuses `copy_plane_dark` unbilled.
    let door = mounted_door(
        &w,
        Some(Box::new(http_port(Ok(HttpResponse {
            status: 200,
            body: r#"{"ok":true,"fixtures":[]}"#.to_owned(),
        })))),
        live,
    );
    let (st, res) = post_copy_intel_run(
        &door,
        &json::parse(r#"{"plane":"dark","fixtures":[],"leaderAllowlist":["leader-a"]}"#).unwrap(),
    );
    assert_eq!(st, 200);
    let data = res.get("result").and_then(|r| r.get("data")).unwrap();
    assert_eq!(s(data, "status"), Json::str("refuse"));
    assert_eq!(s(data, "reason"), Json::str("copy_plane_dark"));
    assert_eq!(s(data, "metering"), unmetered());

    assert_eq!(
        w.sessions(),
        0,
        "no session opened on any pre-session outcome"
    );
    assert!(w.book.0.lock().unwrap().is_empty(), "nothing billed");
}

#[test]
fn confirmed_settle_followed_by_close_failure_preserves_original_result_without_settling_again() {
    let Some(w) = World::new() else { return };
    w.charge_each_session();
    // One-shot close failure: fails only once using a non-transactional sequence so the attempt count survives
    // transaction rollback and a hidden retry would succeed and close the session.
    w.db.client()
        .batch_execute(
            "CREATE SEQUENCE agents.test_close_attempts;
             CREATE FUNCTION agents.test_close_fails_once() RETURNS trigger LANGUAGE plpgsql AS $$
             BEGIN
               IF nextval('agents.test_close_attempts') = 1 THEN
                 RAISE EXCEPTION 'close failed once after charge';
               END IF;
               RETURN NEW;
             END $$;
             CREATE TRIGGER test_close_fails_once BEFORE UPDATE ON agents.agent_sessions
               FOR EACH ROW WHEN (NEW.status = 'closed') EXECUTE FUNCTION agents.test_close_fails_once();",
        )
        .unwrap();
    let opened = Cell::new(0);
    let port = Rows(Ok(vec![fixture("leader-a", "")]));
    let list = ids(&["leader-a"]);
    let out = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&port),
            &open(&["leader-a"]),
            &opened,
        )
        .unwrap();
    assert_eq!(s(&out, "status"), Json::str("ok"));
    let metering = s(&out, "metering");
    let session = match s(&metering, "sessionId") {
        Json::String(id) => id,
        other => panic!("sessionId: {other:?}"),
    };
    assert_eq!(s(&metering, "billedAmount"), Json::str("1.25"));
    assert_eq!(s(&metering, "sessionClosed"), Json::Bool(false));
    let Json::Array(settlements) = s(&metering, "settlements") else {
        panic!("settlements")
    };
    assert_eq!(settlements.len(), 1);
    assert_eq!(s(&settlements[0], "windowId"), Json::str("w1"));
    assert_eq!(s(&settlements[0], "amount"), Json::str("1.25"));
    assert_eq!(s(&settlements[0], "settled"), Json::Bool(true));

    assert_eq!(w.book.0.lock().unwrap().len(), 1, "charged once");
    assert_eq!(
        w.db.count("SELECT last_value FROM agents.test_close_attempts"),
        1,
        "close was not retried"
    );
    let status: String =
        w.db.client()
            .query_one("SELECT status::text FROM agents.agent_sessions", &[])
            .unwrap()
            .get(0);
    assert_eq!(status, "open", "session stays open after close failure");

    // Re-settling the already-settled window returns the original immutable receipt without posting again.
    let retry = settle::settle_window(&w.m, w.store.pool().unwrap(), &session, "w1", NOW).unwrap();
    assert!(!retry.settled);
    assert_eq!(retry.amount, parse_amount("1.25").unwrap());
    assert_eq!(retry.charge_tx_id.as_deref(), Some("tx-1"));
    assert_eq!(w.book.0.lock().unwrap().len(), 1);
}

#[derive(Clone)]
struct LostAckLedger {
    book: Book,
    drop_next_ack: Arc<AtomicBool>,
    calls: Arc<AtomicUsize>,
}

impl Ledger for LostAckLedger {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let tx = self.book.post_recipe(recipe)?;
        if self.drop_next_ack.swap(false, Ordering::SeqCst) {
            return Err(LedgerError {
                code: None,
                message: "connection reset after post".to_owned(),
            });
        }
        Ok(tx)
    }
}

#[test]
fn ambiguous_settlement_lost_ack_preserves_unknown_outcome_and_recovers_original_receipt() {
    let Some(mut w) = World::new() else { return };
    w.charge_each_session();
    let ledger = LostAckLedger {
        book: w.book.clone(),
        drop_next_ack: Arc::new(AtomicBool::new(true)),
        calls: Arc::new(AtomicUsize::new(0)),
    };
    w.m.ledger = Box::new(ledger.clone());

    let opened = Cell::new(0);
    let port = Rows(Ok(vec![fixture("leader-a", "")]));
    let list = ids(&["leader-a"]);
    let err = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&port),
            &open(&["leader-a"]),
            &opened,
        )
        .unwrap_err();
    assert!(
        format!("{err:?}").contains("connection reset after post"),
        "{err:?}"
    );
    // Unknown outcome preserved: no blind retry inside metered_run, window stays sealed & unpaid, session stays open.
    assert_eq!(ledger.calls.load(Ordering::SeqCst), 1);
    assert_eq!(w.book.0.lock().unwrap().len(), 1);
    let row = w
        .db
        .client()
        .query_one(
            "SELECT session_id::text, charge_key, charge_tx_id, charged_amount::text, charged_asset
               FROM agents.usage_windows WHERE window_id = 'w1'",
            &[],
        )
        .unwrap();
    let session: String = row.get(0);
    let key: String = row.get(1);
    let tx_before: Option<String> = row.get(2);
    let charged: String = row.get(3);
    let asset: String = row.get(4);
    assert_eq!(tx_before, None, "lost ACK must not mark window paid");
    assert_eq!(charged, "1.250000000000000000");
    assert_eq!(asset, FEE);
    let status: String =
        w.db.client()
            .query_one("SELECT status::text FROM agents.agent_sessions", &[])
            .unwrap()
            .get(0);
    assert_eq!(status, "open");

    // Even if the configured fee asset changes before recovery, retry uses the original durable key and asset
    // and recovers the original immutable receipt `tx-1`.
    w.m.fee_asset_id = "USDC".to_owned();
    let recovered = settle::settle_session(&w.m, w.store.pool().unwrap(), &session, NOW).unwrap();
    assert_eq!(recovered.len(), 1);
    assert!(recovered[0].settled);
    assert_eq!(recovered[0].charge_key, key);
    assert_eq!(recovered[0].asset_id, FEE);
    assert_eq!(recovered[0].amount, parse_amount("1.25").unwrap());
    assert_eq!(recovered[0].charge_tx_id.as_deref(), Some("tx-1"));
    assert_eq!(w.book.0.lock().unwrap().len(), 1, "booked once in ledger");

    // A further retry retains the original immutable receipt without touching the ledger again.
    let calls_before = ledger.calls.load(Ordering::SeqCst);
    let replay = settle::settle_window(&w.m, w.store.pool().unwrap(), &session, "w1", NOW).unwrap();
    assert!(!replay.settled);
    assert_eq!(replay.charge_tx_id.as_deref(), Some("tx-1"));
    assert_eq!(replay.asset_id, FEE);
    assert_eq!(replay.charge_key, key);
    assert_eq!(ledger.calls.load(Ordering::SeqCst), calls_before);
}

#[derive(Clone)]
struct PartnerLostAck {
    lose_once: Arc<AtomicBool>,
    payments: Arc<Mutex<BTreeMap<String, (String, Amount)>>>,
}

impl UsagePayment for PartnerLostAck {
    fn read(&self, _: &str, _: &str, _: Option<&str>) -> Result<HeldBy, PaymentUnavailable> {
        Ok(HeldBy::Partner)
    }
    fn collect(
        &self,
        _: &str,
        _: &str,
        amount: Amount,
        charge_key: &str,
        _: Option<&str>,
    ) -> Result<Collected, PaymentUnavailable> {
        let mut p = self.payments.lock().unwrap();
        let id = if let Some((existing, _)) = p.get(charge_key) {
            existing.clone()
        } else {
            let next = format!("partner-pay-{}", p.len() + 1);
            p.insert(charge_key.to_owned(), (next.clone(), amount));
            next
        };
        if self.lose_once.swap(false, Ordering::SeqCst) {
            return Ok(Collected::Refused("reply_lost".to_owned()));
        }
        Ok(Collected::Paid {
            payment_id: id,
            partner_id: "test".to_owned(),
            label: "TEST partner bank".to_owned(),
        })
    }
}

#[test]
fn partner_lost_ack_during_copy_intel_run_recovers_original_payment_and_receipt() {
    let Some(mut w) = World::new() else { return };
    w.charge_each_session();
    let partner = PartnerLostAck {
        lose_once: Arc::new(AtomicBool::new(true)),
        payments: Arc::new(Mutex::new(BTreeMap::new())),
    };
    w.m.payment = Box::new(partner.clone());

    let opened = Cell::new(0);
    let port = Rows(Ok(vec![fixture("leader-a", "")]));
    let list = ids(&["leader-a"]);
    let err = w
        .run(
            &input("live", Vec::new(), Some(&list)),
            Some(&port),
            &open(&["leader-a"]),
            &opened,
        )
        .unwrap_err();
    assert_eq!(err.code(), Some("agents.window_unpaid"));
    assert_eq!(partner.payments.lock().unwrap().len(), 1);

    let session: String =
        w.db.client()
            .query_one("SELECT id::text FROM agents.agent_sessions", &[])
            .unwrap()
            .get(0);
    let recovered = settle::settle_session(&w.m, w.store.pool().unwrap(), &session, NOW).unwrap();
    assert_eq!(recovered.len(), 1);
    assert!(recovered[0].settled);
    assert_eq!(
        partner.payments.lock().unwrap().len(),
        1,
        "one partner debit"
    );
    let tx_id = recovered[0].charge_tx_id.clone().unwrap();
    let replay = settle::settle_window(&w.m, w.store.pool().unwrap(), &session, "w1", NOW).unwrap();
    assert!(!replay.settled);
    assert_eq!(replay.charge_tx_id.as_deref(), Some(tx_id.as_str()));
}

#[test]
fn guardrail_refusal_code_survives_public_http_output() {
    let Some(w) = World::new() else { return };
    let live = open(&["leader-a"]);
    let body =
        json::parse(r#"{"plane":"live","fixtures":[],"leaderAllowlist":["leader-a"]}"#).unwrap();

    // 1. Guardrail missing `trade.copy.leaders.read` -> `refusalCode: "agents.tool_not_declared"` survives public output.
    w.register_copy_intel(|g| {
        let Json::Object(f) = g else { unreachable!() };
        let Json::Array(tools) = &mut f.iter_mut().find(|(k, _)| k == "tools").unwrap().1 else {
            unreachable!()
        };
        tools.retain(|t| t.get("name") != Some(&Json::str("trade.copy.leaders.read")));
    });
    let door = mounted_door(
        &w,
        Some(Box::new(Rows(Ok(vec![fixture("leader-a", "")])))),
        live.clone(),
    );
    let (st, res) = post_copy_intel_run(&door, &body);
    assert_eq!(st, 200, "{}", res.compact());
    let data = res.get("result").and_then(|r| r.get("data")).unwrap();
    assert_eq!(s(data, "status"), Json::str("refuse"));
    assert_eq!(s(data, "reason"), Json::str("no_live_leaders"));
    assert_eq!(s(data, "fixturesRefusedByGuardrail"), Json::int(1));
    assert_eq!(
        s(data, "refusalCode"),
        Json::str("agents.tool_not_declared"),
        "guardrail refusal code must survive public output: {}",
        data.compact()
    );

    // 2. Guardrail action budget exhausted before writes -> `refusalCode: "agents.action_limit"` survives public output.
    w.register_copy_intel(|g| {
        let Json::Object(f) = g else { unreachable!() };
        let limits = &mut f.iter_mut().find(|(k, _)| k == "limits").unwrap().1;
        let Json::Object(l) = limits else {
            unreachable!()
        };
        l.iter_mut()
            .find(|(k, _)| k == "maxActionsPerSession")
            .unwrap()
            .1 = Json::int(1);
    });
    let door = mounted_door(
        &w,
        Some(Box::new(Rows(Ok(vec![fixture("leader-a", "")])))),
        live,
    );
    let (st, res) = post_copy_intel_run(&door, &body);
    assert_eq!(st, 200, "{}", res.compact());
    let data = res.get("result").and_then(|r| r.get("data")).unwrap();
    assert_eq!(s(data, "status"), Json::str("refuse"));
    assert_eq!(s(data, "reason"), Json::str("writes_refused"));
    assert_eq!(s(data, "writesRefusedByGuardrail"), Json::int(1));
    assert_eq!(
        s(data, "refusalCode"),
        Json::str("agents.action_limit"),
        "guardrail refusal code must survive public output: {}",
        data.compact()
    );
}

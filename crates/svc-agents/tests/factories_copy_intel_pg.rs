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
use std::sync::{Arc, Mutex};

use service_kit::json::{self, Json};
use service_kit::money::parse_amount;
use service_kit::time::Instant;
use support::TestDb;
use svc_agents::boot::{boot_agents, register_agents};
use svc_agents::db::Store;
use svc_agents::door::system_now;
use svc_agents::factories::copy_intel::{LeaderFixtures, LivePlane, RunInput, run_session};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::routing::parse_routing_table;
use svc_agents::metering::ports::{Bus, Ledger, LedgerError, Recipe};
use svc_agents::metering::{Metering, settle};
use svc_agents::runtime::{Rt, RunError, Runtime};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const FEE: &str = "IFC";
const NOW: Instant = Instant(1_786_104_000_000);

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

fn open(list: &[&str]) -> LivePlane {
    LivePlane {
        open: true,
        ids: ids(list),
    }
}

struct Rows(Result<Vec<Json>, String>);
impl LeaderFixtures for Rows {
    fn sample(&self) -> Result<Vec<Json>, String> {
        self.0.clone()
    }
}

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
        svc_agents::migrate::run(&db.url, &mut sink).unwrap();
        let store = db.store();
        register_agents(&store, &boot_agents().unwrap()).unwrap();
        let book = Book::default();
        let mut m = Metering::unwired(FEE, 60);
        m.enabled = true;
        m.ledger = Box::new(book.clone());
        m.payment = Box::new(support::TestPartner(|_: &str, _: &str, _| true));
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

#[test]
fn confirmed_settle_followed_by_close_failure_preserves_original_result_without_settling_again() {
    let Some(w) = World::new() else { return };
    w.charge_each_session();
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

    assert_eq!(
        w.book.0.lock().unwrap().len(),
        2,
        "earned once and collected once"
    );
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

    let retry = settle::settle_window(&w.m, w.store.pool().unwrap(), &session, "w1", NOW).unwrap();
    assert!(!retry.settled);
    assert_eq!(retry.amount, parse_amount("1.25").unwrap());
    assert_eq!(retry.charge_tx_id.as_deref(), Some("tx-2"));
    assert_eq!(w.book.0.lock().unwrap().len(), 2);
}

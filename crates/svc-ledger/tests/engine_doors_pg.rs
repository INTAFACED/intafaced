#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;
use std::sync::{Arc, LazyLock};

use service_kit::json::{self, Json};
use service_kit::s2s::{legacy_headers, system_seconds};
use service_kit::server::Request;
use support::TestDb;
use support::operator::{Shared, call as operator_call, code, door_config, stub, treasury};
use svc_ledger::door::{DoorConfig, LedgerDoor, Outcome};
use svc_ledger::freeze::MemoryBus;
use svc_ledger::posting::Posting;
use svc_ledger::posting::engine::{Conflict, EngineOptions};

static FIXTURE: LazyLock<Json> =
    LazyLock::new(|| json::parse(include_str!("fixtures/engine-posts.json")).unwrap());

const SECRET: &str = "placeholder-operator-test-internal-secret";
const APPROVER: &str = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

fn recorded(group: &str, name: &str) -> String {
    FIXTURE
        .get(group)
        .and_then(|g| g.get(name))
        .unwrap_or_else(|| panic!("no recorded {group} {name}"))
        .compact()
}

struct Doors {
    _db: TestDb,
    door: LedgerDoor,
    caller: &'static str,
}

fn doors(caller: &'static str) -> Option<Doors> {
    let db = TestDb::new_migrated()?;
    let bus = Arc::new(MemoryBus::default());
    let posting = Posting::new(
        bus.clone(),
        "svc-ledger".to_owned(),
        true,
        EngineOptions {
            conflict: Conflict::Refuse,
            clock_skew_bound_ms: None,
            clock_ms: svc_ledger::clock::system_ms,
        },
        false,
        None,
    );
    let door = LedgerDoor::new(DoorConfig {
        posting,
        ..door_config(&db, bus, Box::new(Shared(stub(Some(APPROVER), None))))
    })
    .unwrap();
    Some(Doors {
        _db: db,
        door,
        caller,
    })
}

impl Doors {
    fn send(&self, path: &str, body: &str, signer: Option<&str>) -> (u16, Json) {
        let mut headers = match signer {
            Some(svc) => legacy_headers(svc, SECRET, body, system_seconds()).unwrap(),
            None => Vec::new(),
        };
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        match self.door.decide(&Request {
            method: "POST",
            url: path,
            headers: &headers,
            body,
        }) {
            Outcome::Answer(r) => (r.status, json::parse(&r.body).unwrap()),
            Outcome::Owed(s) => panic!("{path} is still owed by {}", s.name()),
        }
    }

    fn post(&self, name: &str) -> (u16, Json) {
        self.send("/trpc/post", &recorded("posts", name), Some(self.caller))
    }

    fn posted(&self, name: &str) -> Json {
        let (status, body) = self.post(name);
        assert_eq!(status, 200, "{name}: {}", body.compact());
        body
    }

    fn balance(&self, account: &str) -> Json {
        let (status, body) = self.send(
            "/trpc/balance",
            &recorded("accounts", account),
            Some(self.caller),
        );
        assert_eq!(status, 200, "{account}: {}", body.compact());
        body
    }

    fn amount(&self, account: &str) -> String {
        field(&self.balance(account), "amount")
    }
}

fn field(j: &Json, k: &str) -> String {
    match j.get(k) {
        Some(Json::String(s)) => s.clone(),
        other => panic!("{k}: {other:?} in {}", j.compact()),
    }
}

fn fund_spine_holds(d: &Doors) {
    for name in [
        "spine.taker.deposit",
        "spine.maker.deposit",
        "spine.taker.hold",
        "spine.maker.hold",
    ] {
        d.posted(name);
    }
}

#[test]
fn a_freeze_after_the_holds_blocks_the_fill_at_the_door_and_leaves_the_pots_untouched() {
    let Some(d) = doors("svc-trade") else { return };
    fund_spine_holds(&d);
    let (status, body) = operator_call(
        &d.door,
        "POST",
        "/operator/freeze",
        treasury(),
        r#"{"reason":"spine tip re-prove mid-fill halt","approvalId":"appr-1","operationId":"op-1"}"#,
    );
    assert_eq!(status, 200, "{}", body.compact());

    let (status, body) = d.post("spine.fill");
    assert_eq!((status, code(&body)), (412, Some("ledger.frozen")));
    assert_eq!(d.amount("spine.taker.held"), "900");
    assert_eq!(d.amount("spine.maker.held"), "1");
    assert_eq!(d.amount("spine.fees.usdt"), "0");
}

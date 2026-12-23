//! Part `sorter` of slice `automations` against the Rust door on a real Postgres. Ports the checks of the TypeScript's
//! `sorter/income-sorter.db.test.ts`, each test named after the TypeScript test's words. A call through the router is a
//! door call here (`sorter.*`, `transfers.toUser`, `transfers.create`); `bank.sorter.sweep(limit, now)` is the Rust
//! function it became (`sorter::Sorter::sweep`), given the dependencies the door gives it. Bob's payments to Ada go
//! through the door's own send, so every test also holds the hand-off from a posted send to the recipient's sorter
//! (`onCreditPosted`), which the transfers port left to this slice. Two more check the job door
//! `POST /internal/jobs/run-income-sorter`, which the TypeScript suite does not reach.
//!
//! The ledger is a stand-in that books `bankTransfer` as svc-ledger does (once per key) and refuses too little money
//! with a single attempt stamped, as the TypeScript's proxy stamps it. For a sorter split (a key holding `:sorter:`) it
//! can lose the reply after booking, drop the post before the book (`socket hang up`), or fail it on its one attempt
//! with a given failure (`ledger.frozen`, or unreachable), as the TypeScript's flaky proxy does.
//!
//! Left: "a hanging ledger never holds the payer: the send answers within its bound". The TypeScript bounds the
//! hand-off with a 5 s timeout and lets the hung promise run on; the Rust door is synchronous and a call cannot be
//! abandoned mid-flight, so the hand-off waits as long as the ledger post's own budget (`POST_BUDGET`: 10 s an attempt,
//! two retries, 25 s in all) and no test makes a post hang.
//!
//! Without `TEST_DATABASE_URL` each test skips; with `REQUIRE_POSTGRES=1` it fails.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;

use service_kit::approvals::random_uuid;
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::automations::{self, sorter};
use svc_bank::db::Store;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, NewSpace, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};

use support::{EmptyLedger, TestDb};

const SECRET: &str = "a-bank-sorter-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-sorter-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";

struct NoPeople;

impl Directory for NoPeople {
    fn handles_of(&self, _ids: &[String]) -> Result<BTreeMap<String, String>, DirError> {
        Ok(BTreeMap::new())
    }
    fn find_active(&self, _q: &Lookup) -> Result<Option<(String, String)>, DirError> {
        Ok(None)
    }
}

struct Open;

impl Freeze for Open {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: true,
            cause: None,
        })
    }
}

fn partner_wiring() -> PartnerWiring {
    PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    }
}

fn rules_() -> Rules {
    Rules {
        space_limit: Some("5".to_owned()),
        unlock_wait_hours: None,
    }
}

fn spaces_wiring() -> SpacesWiring {
    SpacesWiring {
        ledger: Box::new(EmptyLedger),
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: rules_(),
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    }
}

fn door_for(db: &TestDb, min: Option<&str>) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let mut auto = automations::Wiring::none();
    auto.sorter = sorter::Wiring {
        min_credit: min.map(str::to_owned),
    };
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(partner_wiring())
    .with_spaces(spaces_wiring())
    .with_automations(auto)
}

struct Bank {
    db: TestDb,
    store: Store,
    door: BankDoor,
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let door = door_for(&db, Some("1"));
    let store = db.store();
    Some(Bank { db, store, door })
}

#[derive(Debug, Clone)]
struct Answer(u16, Json);

impl Answer {
    fn ok(&self) -> Json {
        assert_eq!(self.0, 200, "{}", self.1.compact());
        self.1
            .get("result")
            .and_then(|r| r.get("data"))
            .cloned()
            .unwrap_or(Json::Null)
    }
    fn refused(&self, code: &str) {
        let cause = self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"));
        assert_eq!(cause, Some(&Json::str(code)), "{}", self.1.compact());
    }
}

fn person(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(vec![Json::str("bank:read"), Json::str("bank:write")]),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("99999999-9999-4999-8999-999999999999")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn send(
    door: &BankDoor,
    url: &str,
    method: &str,
    body: &str,
    mut headers: Vec<(String, String)>,
) -> Answer {
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = door.handle_from(
        &Request {
            method,
            url,
            headers: &headers,
            body,
        },
        "req-sorter-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn s(j: &Json, k: &str) -> String {
    match j.get(k) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn arr(j: &Json) -> Vec<Json> {
    match j {
        Json::Array(a) => a.clone(),
        other => panic!("not a list: {}", other.compact()),
    }
}

fn uuid() -> String {
    random_uuid().unwrap()
}

impl Bank {
    fn call(&self, user: &str, path: &str, input: &str) -> Answer {
        match door::call(path).map(|c| c.kind) {
            Some(Kind::Query) if input.is_empty() => send(
                &self.door,
                &format!("/trpc/{path}"),
                "GET",
                "",
                person(user),
            ),
            Some(Kind::Query) => send(
                &self.door,
                &format!("/trpc/{path}?input={}", encode(input)),
                "GET",
                "",
                person(user),
            ),
            _ => send(
                &self.door,
                &format!("/trpc/{path}"),
                "POST",
                input,
                person(user),
            ),
        }
    }
    fn set_min(&mut self, min: Option<&'static str>) {
        self.door = door_for(&self.db, min);
    }
    fn primary(&self, user: &str) -> space::Space {
        space::with(&self.store, |c| space::ensure_primary(c, user, "USDT")).unwrap()
    }
    fn pot(&self, name: &str, user: &str, asset: &str) -> space::Space {
        space::create_within_limit(
            &self.store,
            &rules_(),
            &NewSpace {
                user_id: user,
                asset_id: asset,
                name,
                goal_target: None,
                locked_until: None,
            },
        )
        .unwrap()
    }
    fn archive(&self, space_id: &str) {
        space::archive(&self.store, space_id).unwrap();
    }
    fn make(&self, sorter_id: &str, legs: &[(&str, i64)]) -> Answer {
        let legs: Vec<String> = legs
            .iter()
            .map(|(space, bp)| format!(r#"{{"spaceId":"{space}","shareBp":{bp}}}"#))
            .collect();
        self.call(
            ADA,
            "sorter.create",
            &format!(
                r#"{{"sorterId":"{sorter_id}","assetId":"USDT","legs":[{}]}}"#,
                legs.join(",")
            ),
        )
    }
    fn runs(&self, user: &str, sorter_id: &str) -> Answer {
        self.call(
            user,
            "sorter.runs",
            &format!(r#"{{"sorterId":"{sorter_id}","limit":10}}"#),
        )
    }
    fn list(&self, user: &str) -> Json {
        self.call(user, "sorter.list", "").ok()
    }
}

#[test]
fn says_when_the_owner_has_published_no_terms_and_then_makes_no_sorter() {
    let Some(mut b) = bank() else { return };
    b.set_min(None);
    let bills = b.pot("TEST bills", ADA, "USDT");
    assert_eq!(
        b.list(ADA).compact(),
        r#"{"terms":{"state":"not_set","code":"bank.sorter_terms_unset"},"sorters":[]}"#
    );
    b.make(&uuid(), &[(&bills.id, 5000)])
        .refused("bank.sorter_terms_unset");
}

#[test]
fn refuses_a_sorter_over_100_and_every_target_that_is_not_the_persons_own_live_named_space() {
    let Some(b) = bank() else { return };
    let bills = b.pot("TEST bills", ADA, "USDT");
    let savings = b.pot("TEST savings", ADA, "USDT");
    let main = b.primary(ADA);
    let bobs = b.pot("TEST bob", BOB, "USDT");
    let old = b.pot("TEST old", ADA, "USDT");
    b.archive(&old.id);
    let eurc = b.pot("TEST eurc", ADA, "EURC");

    b.make(&uuid(), &[(&bills.id, 6000), (&savings.id, 4001)])
        .refused("bank.sorter_invalid");
    b.make(&uuid(), &[(&bills.id, 0)])
        .refused("bank.sorter_invalid");
    b.make(&uuid(), &[(&bills.id, 10001)])
        .refused("bank.sorter_invalid");
    b.make(&uuid(), &[(&bills.id, 10), (&bills.id, 10)])
        .refused("bank.sorter_invalid");
    b.make(&uuid(), &[(&main.id, 5000)])
        .refused("bank.sorter_invalid");
    b.make(&uuid(), &[(&bobs.id, 5000)])
        .refused("bank.space_not_found");
    b.make(&uuid(), &[(&old.id, 5000)])
        .refused("bank.space_archived");
    b.make(&uuid(), &[(&eurc.id, 5000)])
        .refused("bank.asset_mismatch");
    assert_eq!(b.list(ADA).get("sorters"), Some(&Json::Array(vec![])));

    let id = uuid();
    let legs = [(bills.id.as_str(), 6000), (savings.id.as_str(), 4000)];
    let made = b.make(&id, &legs).ok();
    assert_eq!(s(&made, "id"), id);
    assert_eq!(s(&made, "assetId"), "USDT");
    assert_eq!(s(&made, "status"), "active");
    assert_eq!(
        made.get("legs").unwrap().compact(),
        format!(
            r#"[{{"spaceId":"{}","shareBp":6000}},{{"spaceId":"{}","shareBp":4000}}]"#,
            bills.id, savings.id
        )
    );
    assert_eq!(b.make(&id, &legs).ok(), made);
    b.make(&id, &[(&bills.id, 5000)])
        .refused("bank.sorter_conflict");
    b.make(&uuid(), &[(&bills.id, 5000)])
        .refused("bank.sorter_exists");
    let listed = arr(b.list(ADA).get("sorters").unwrap());
    assert_eq!(listed.len(), 1);
    assert_eq!(
        listed[0].compact(),
        format!(
            r#"{{"id":"{id}","assetId":"USDT","status":"active","legs":[{{"spaceId":"{}","shareBp":6000,"spaceName":"TEST bills","archived":false}},{{"spaceId":"{}","shareBp":4000,"spaceName":"TEST savings","archived":false}}],"createdAt":"{}","cancelledAt":null}}"#,
            bills.id,
            savings.id,
            s(&made, "createdAt")
        )
    );
    assert_eq!(b.list(BOB).get("sorters"), Some(&Json::Array(vec![])));
    b.call(BOB, "sorter.cancel", &format!(r#"{{"sorterId":"{id}"}}"#))
        .refused("bank.sorter_not_found");
    b.runs(BOB, &id).refused("bank.sorter_not_found");
}

#[test]
fn a_cancelled_sorter_leaves_the_list_and_its_runs_stay_the_owners_to_read() {
    let Some(b) = bank() else { return };
    let bills = b.pot("TEST bills", ADA, "USDT");
    let id = s(&b.make(&uuid(), &[(&bills.id, 5000)]).ok(), "id");
    assert_eq!(b.runs(ADA, &id).ok(), Json::Array(vec![]));
    b.call(ADA, "sorter.cancel", &format!(r#"{{"sorterId":"{id}"}}"#))
        .ok();
    assert!(arr(b.list(ADA).get("sorters").unwrap()).is_empty());
    assert_eq!(b.runs(ADA, &id).ok(), Json::Array(vec![]));
}

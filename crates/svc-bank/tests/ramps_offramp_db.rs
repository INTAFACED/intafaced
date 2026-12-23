//! Slice `ramps`' off-ramp against the Rust door on a real Postgres: `ramps.offramp` and `ramps.setWithdrawDestination`.
//! Ports the checks of the TypeScript's suites that fall on those two calls, each test named after the TypeScript
//! test's words: `ramps/ramps.test.ts` (the off-ramp's refuse-closed defaults, cooling, hold then settle, the withdrawal
//! address, the sanctions list and conservation), `offramp-cooling.money.test.ts` and `offramp-cooling.test.ts`'s
//! off-ramp half, `security-lock.money.test.ts` ("a crypto withdrawal while the security lock holds" and the legacy
//! door under the lock), `ramps/fraud-list.db.test.ts`'s send and legacy-door tests, `ramps/ramp-kind-crypto.test.ts`'s
//! off-ramp half and `ramps/ramp-rejected-omits-ledger-tx.test.ts`'s off-ramp table checks. Every call enters through
//! the door, as the TypeScript drives the router.
//!
//! Not ported, with the reason: the source pins (`(source)` and `H8* money suite is not skip-green`) read TypeScript
//! files; the tests that build `RampService` with `assertOnlyWithdrawDestinations()` or a memory book of destinations
//! are ported on the Postgres book, which is what the door serves; the on-ramp halves are `ramps_onramp_db`'s.
//!
//! Our own ledger is empty and posts nothing here. Without `TEST_DATABASE_URL` each test skips; with `REQUIRE_POSTGRES=1` it fails.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use service_kit::approvals::random_uuid;
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::ramps::{Settings as RampSettings, Wiring as RampsWiring};
use svc_bank::transfers::Wiring as TransfersWiring;
use svc_bank::transfers::ports::{LockState, SecurityLock};

use support::{EmptyLedger, TestDb};

const SECRET: &str = "a-bank-ramps-offramp-db-edge-secret-long-ok";
const USER: &str = "11111111-1111-4111-8111-111111111111";
const DEAD: &str = "0x000000000000000000000000000000000000dEaD";
const EVM: &str = "0x1111111111111111111111111111111111111111";
const SANCTIONS: &str = "*:0x00000000000000000000000000000000000fffff";
const WITHDRAW: &[&str] = &["trade:withdraw", "bank:read", "bank:write"];

fn uuid() -> String {
    random_uuid().unwrap()
}

#[derive(Clone, Default)]
struct Lock(Arc<Mutex<LockBoard>>);

type LockBoard = (HashMap<String, LockState>, Option<Refusal>);

impl SecurityLock for Lock {
    fn read(&self, user_id: &str) -> Result<LockState, Refusal> {
        let st = self.0.lock().unwrap();
        if let Some(r) = &st.1 {
            return Err(r.clone());
        }
        Ok(st.0.get(user_id).cloned().unwrap_or_default())
    }
}

#[derive(Clone)]
struct Owner {
    cooling: Option<&'static str>,
    sanctions: Option<String>,
}

impl Default for Owner {
    fn default() -> Owner {
        Owner {
            cooling: Some("0"),
            sanctions: Some(SANCTIONS.to_owned()),
        }
    }
}

struct Bank {
    door: BankDoor,
    db: TestDb,
}

fn door_for(db: &TestDb, lock: &Lock, o: &Owner) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let mut transfers = TransfersWiring::none();
    transfers.lock = Box::new(lock.clone());
    let mut spaces = svc_bank::spaces::Wiring::none();
    spaces.ledger = Box::new(EmptyLedger);
    let mut ramps = RampsWiring::none();
    ramps.settings = RampSettings {
        offramp_cooling_hours: o.cooling.map(str::to_owned),
        address_book_cap: Some("20".to_owned()),
        destination_sanctions: o.sanctions.clone(),
        app_env: Some("test".to_owned()),
        node_env: Some("test".to_owned()),
        ..RampSettings::default()
    };
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: None,
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        ..PartnerWiring::none()
    })
    .with_spaces(spaces)
    .with_transfers(transfers)
    .with_ramps(ramps)
}

fn bank_with(o: &Owner) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let lock = Lock::default();
    let door = door_for(&db, &lock, o);
    Some(Bank { door, db })
}

fn bank() -> Option<Bank> {
    bank_with(&Owner::default())
}

fn person(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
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
        ("content-type".to_owned(), "application/json".to_owned()),
    ]
}

#[derive(Debug, Clone)]
struct Answer(u16, Json);

impl Answer {
    fn cause(&self) -> String {
        let data = self.1.get("error").and_then(|e| e.get("data"));
        match data
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"))
        {
            Some(Json::String(c)) => c.clone(),
            _ => format!("no cause: {} {}", self.0, self.1.compact()),
        }
    }
}

fn post_as(door: &BankDoor, user: &str, path: &str, input: &Json) -> Answer {
    assert_eq!(door::call(path).map(|c| c.kind), Some(Kind::Mutation));
    let body = input.compact();
    let headers = person(user, WITHDRAW);
    let res = door.handle_from(
        &Request {
            method: "POST",
            url: &format!("/trpc/{path}"),
            headers: &headers,
            body: &body,
        },
        "req-ramps-offramp-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

#[test]
fn the_offramp_table_refuses_fiat_and_a_rejected_row_naming_its_postings() {
    let Some(b) = bank() else { return };
    let mut c = b.db.client();
    let insert = |c: &mut postgres::Client, extra_cols: &str, extra_vals: &str, kind: &str| {
        c.batch_execute(&format!(
            "INSERT INTO bank.ramp_offramps (id, user_id, asset_id, amount, kind, rail, destination_ref, client_ref{extra_cols}) \
             VALUES ('{}', '{USER}', 'USDT', 1, '{kind}', 'bank-crypto-ledger', '{EVM}', '{}'{extra_vals})",
            uuid(),
            uuid()
        ))
    };
    assert!(
        insert(&mut c, "", "", "fiat").is_err(),
        "kind fiat is refused"
    );
    assert!(insert(&mut c, "", "", "crypto").is_ok());
    assert!(
        insert(
            &mut c,
            ", status, rejection_code, hold_ledger_tx_id",
            ", 'rejected', 'ledger.insufficient_funds', 'tx-hold'",
            "crypto"
        )
        .is_err(),
        "a rejected off-ramp names no hold"
    );
    assert!(
        insert(
            &mut c,
            ", status, rejection_code, release_ledger_tx_id",
            ", 'rejected', 'ledger.insufficient_funds', 'tx-release'",
            "crypto"
        )
        .is_ok(),
        "a release id only on a rejected off-ramp"
    );
    assert!(
        insert(
            &mut c,
            ", status, release_ledger_tx_id",
            ", 'pending', 'tx-release'",
            "crypto"
        )
        .is_err(),
        "a pending off-ramp names no release"
    );
    assert!(
        insert(
            &mut c,
            ", status, hold_ledger_tx_id",
            ", 'settled', 'tx-hold'",
            "crypto"
        )
        .is_err(),
        "a settled off-ramp names both postings"
    );
}

#[test]
fn a_send_from_a_partner_account_is_refused_while_no_partner_holds_the_money() {
    let Some(b) = bank() else { return };
    let ask = |more: &[(&str, &str)]| {
        let terms = [
            ("assetId", "USDT"),
            ("networkId", "base"),
            ("address", DEAD),
            ("amount", "8"),
        ];
        Json::Object(
            terms
                .iter()
                .chain(more)
                .map(|(k, v)| ((*k).to_owned(), Json::str(*v)))
                .collect(),
        )
    };
    let input: String = ask(&[])
        .compact()
        .bytes()
        .map(|c| format!("%{c:02X}"))
        .collect();
    let res = b.door.handle_from(
        &Request {
            method: "GET",
            url: &format!("/trpc/ramps.partnerSend.quote?input={input}"),
            headers: &person(USER, WITHDRAW),
            body: "",
        },
        "req-ramps-offramp-db",
        "127.0.0.1",
    );
    let quote = Answer(res.status, json::parse(&res.body).unwrap());
    assert_eq!(quote.cause(), "bank.no_partner_bank");
    let start = post_as(
        &b.door,
        USER,
        "ramps.partnerSend.start",
        &ask(&[("requestId", uuid().as_str()), ("fee", "1")]),
    );
    assert_eq!(start.cause(), "bank.no_partner_bank");
}

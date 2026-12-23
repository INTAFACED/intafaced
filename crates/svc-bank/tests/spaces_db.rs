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
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::PartnerTerms;
use svc_bank::cards::{NoRankTier, Settings as CardSettings, Wiring as CardsWiring};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, Lookup, Lookups,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::Rules;
use svc_bank::spaces::{Tables, Wiring};

use support::TestDb;

const SECRET: &str = "a-bank-spaces-db-edge-secret-long-enough-00";
const INTERNAL: &str = "a-bank-spaces-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const OWNER: &str = "61111111-1111-4111-8111-111111111111";
const PARTNER: &str = "62222222-2222-4222-8222-222222222222";
const VIEWER: &str = "63333333-3333-4333-8333-333333333333";
const THIRD: &str = "64444444-4444-4444-8444-444444444444";
const FROZEN: &str = "65555555-5555-4555-8555-555555555555";
const ADA_CO: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB_CO: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

type Line = (String, String, String, String, Amount);

#[derive(Clone, Default)]
struct Book {
    rows: Arc<Mutex<Vec<Line>>>,
    assets: Arc<Mutex<Option<Vec<Json>>>>,
}

impl Book {
    fn add(&self, owner_type: &str, owner: &str, asset: &str, kind: &str, delta: Amount) {
        let mut rows = self.rows.lock().unwrap();
        if let Some(r) = rows
            .iter_mut()
            .find(|r| r.0 == owner_type && r.1 == owner && r.2 == asset && r.3 == kind)
        {
            r.4 += delta;
        } else {
            rows.push((
                owner_type.to_owned(),
                owner.to_owned(),
                asset.to_owned(),
                kind.to_owned(),
                delta,
            ));
        }
    }
    fn fund(&self, user: &str, asset: &str, amount: &str) {
        self.add("user", user, asset, "available", amt(amount));
    }
    fn fill_pot(&self, user: &str, pot: &str, asset: &str, amount: &str) {
        self.add("user", user, asset, "available", -amt(amount));
        self.add("subaccount", pot, asset, "available", amt(amount));
    }
}

impl Ledger for Book {
    fn balance(&self, a: &LedgerAccount) -> Result<Amount, String> {
        Ok(self
            .rows
            .lock()
            .unwrap()
            .iter()
            .filter(|r| {
                r.0 == a.owner_type && r.1 == a.owner_id && r.2 == a.asset_id && r.3 == a.kind
            })
            .map(|r| r.4)
            .sum())
    }
    fn balances(&self, owner_type: &str, owner: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(self
            .rows
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.0 == owner_type && r.1 == owner)
            .map(|r| LedgerBalance {
                asset_id: r.2.clone(),
                kind: r.3.clone(),
                purpose: String::new(),
                amount: r.4,
            })
            .collect())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        self.assets
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "no registry".to_owned())
    }
}

struct People(Vec<(&'static str, &'static str, &'static str, &'static str)>);

impl Directory for People {
    fn handles_of(&self, ids: &[String]) -> Result<BTreeMap<String, String>, DirError> {
        Ok(self
            .0
            .iter()
            .filter(|p| ids.iter().any(|i| i == p.0))
            .map(|p| (p.0.to_owned(), p.1.to_owned()))
            .collect())
    }
    fn find_active(&self, q: &Lookup) -> Result<Option<(String, String)>, DirError> {
        Ok(self
            .0
            .iter()
            .find(|p| {
                p.3 == "active"
                    && match q {
                        Lookup::Handle(h) => p.1.eq_ignore_ascii_case(h),
                        Lookup::Email(e) => p.2.eq_ignore_ascii_case(e),
                    }
            })
            .map(|p| (p.0.to_owned(), p.1.to_owned())))
    }
}

fn people() -> People {
    People(vec![
        (OWNER, "Olga_Owner", "olga@example.com", "active"),
        (PARTNER, "Pia_Partner", "pia@example.com", "active"),
        (VIEWER, "Vic_Viewer", "vic@example.com", "active"),
        (THIRD, "Tom_Third", "tom@example.com", "active"),
        (FROZEN, "Fro_Zen", "fro@example.com", "frozen"),
    ])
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

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Default, Clone)]
struct Owner {
    space_limit: Option<&'static str>,
    unlock_wait: Option<&'static str>,
    invite_minutes: Option<&'static str>,
    people_cap: Option<&'static str>,
    currencies: Option<&'static str>,
}

struct Bank {
    door: BankDoor,
}

fn bank(db: &TestDb, ledger: &Book, o: &Owner) -> Bank {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let s = |v: Option<&str>| v.map(str::to_owned);
    let door = BankDoor::new(DoorConfig {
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
    .with_partner(PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        custody_layer: "off".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_cards(CardsWiring {
        issuer: Issuer::sim(PartnerTerms::nothing_reported()),
        rank: Box::new(NoRankTier),
        holds: Default::default(),
        settings: CardSettings::default(),
    })
    .with_spaces(Wiring {
        ledger: Box::new(ledger.clone()),
        directory: Box::new(people()),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: s(o.space_limit),
            unlock_wait_hours: s(o.unlock_wait),
        },
        terms: Terms {
            invite_minutes: s(o.invite_minutes),
            people_cap: s(o.people_cap),
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables {
            currencies: s(o.currencies),
        },
    });
    Bank { door }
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
    fn code(&self) -> String {
        let cause = self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"));
        match (self.0, cause) {
            (200, _) => "ok".to_owned(),
            (_, Some(Json::String(c))) => c.clone(),
            (status, _) => panic!("no refusal code: {status} {}", self.1.compact()),
        }
    }
    fn trpc(&self) -> String {
        match self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("code"))
        {
            Some(Json::String(c)) => c.clone(),
            _ => "ok".to_owned(),
        }
    }
    fn message(&self) -> String {
        match self.1.get("error").and_then(|e| e.get("message")) {
            Some(Json::String(m)) => m.clone(),
            _ => String::new(),
        }
    }
}

fn send(b: &Bank, path: &str, input: Option<&str>, mut headers: Vec<(String, String)>) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            match input {
                Some(i) => format!("/trpc/{path}?input={}", encode(i)),
                None => format!("/trpc/{path}"),
            },
            String::new(),
        ),
        _ => (
            "POST",
            format!("/trpc/{path}"),
            input.unwrap_or("").to_owned(),
        ),
    };
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = b.door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-spaces-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn call(b: &Bank, user: &str, path: &str, input: &str) -> Answer {
    send(b, path, (!input.is_empty()).then_some(input), person(user))
}

fn as_service(b: &Bank, service: Option<&str>, path: &str, input: &str) -> Answer {
    let headers = match service {
        Some(s) => s2s::legacy_headers(s, INTERNAL, input, system_seconds()).unwrap(),
        None => Vec::new(),
    };
    send(b, path, Some(input), headers)
}

fn text(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(s)) => s.clone(),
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
    service_kit::approvals::random_uuid().unwrap()
}

fn db() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

fn iso(ms: i64) -> String {
    Instant(ms).iso()
}

fn now() -> i64 {
    door::system_now().0
}

fn ms(iso: &str) -> i64 {
    service_kit::time::js_date(iso).unwrap().0
}

fn create(b: &Bank, user: &str, asset: &str, name: &str) -> Answer {
    call(
        b,
        user,
        "spaces.create",
        &format!(r#"{{"assetId":"{asset}","name":"{name}"}}"#),
    )
}

fn created(b: &Bank, user: &str, asset: &str, name: &str) -> String {
    text(&create(b, user, asset, name).ok(), "id")
}

fn list(b: &Bank, user: &str, asset: Option<&str>) -> Vec<Json> {
    let input = match asset {
        Some(a) => format!(r#"{{"assetId":"{a}","limit":50}}"#),
        None => r#"{"limit":50}"#.to_owned(),
    };
    arr(&call(b, user, "spaces.list", &input).ok())
}

fn row(b: &Bank, user: &str, id: &str) -> Json {
    list(b, user, None)
        .into_iter()
        .find(|s| text(s, "id") == id)
        .expect("the space is listed")
}

fn space_id(sp: &str) -> String {
    format!(r#"{{"spaceId":"{sp}"}}"#)
}

fn limit5() -> Owner {
    Owner {
        space_limit: Some("5"),
        unlock_wait: Some("24"),
        ..Owner::default()
    }
}

fn business(db: &TestDb, id: &str, name: &str, owner: &str) {
    let mut c = db.client();
    c.execute(
        "INSERT INTO bank.business_accounts (id, name, asset_id, spend_threshold, owner_user_id) VALUES ($1::text::uuid, $2, 'USDT', 10, $3)",
        &[&id, &name, &owner],
    )
    .unwrap();
    c.execute(
        "INSERT INTO bank.business_members (account_id, user_id, role) VALUES ($1::text::uuid, $2, 'admin')",
        &[&id, &owner],
    )
    .unwrap();
}

fn profiled() -> Owner {
    Owner {
        currencies: Some("USDT,USDC"),
        ..Owner::default()
    }
}

fn with_profile(profile: &str, rest: &str) -> String {
    format!(r#"{{{rest}"profile":"{profile}"}}"#)
}

fn footprint(db: &TestDb) -> (i64, i64, i64, i64) {
    (
        db.count("SELECT count(*) FROM bank.spaces"),
        db.count("SELECT count(*) FROM bank.spaces WHERE removed_at IS NOT NULL"),
        db.count("SELECT count(*) FROM bank.business_accounts"),
        db.count("SELECT count(*) FROM bank.business_members"),
    )
}

#[test]
fn lists_every_named_space_the_customer_owns_archived_ones_too_and_no_primary_and_nobody_elses() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &limit5());
    let cold = created(&b, ADA, "BTC", "TEST cold");
    let old = created(&b, ADA, "ETH", "TEST old");
    assert_eq!(
        call(&b, ADA, "spaces.archive", &space_id(&old))
            .ok()
            .compact(),
        r#"{"archived":true}"#
    );
    created(&b, BOB, "BTC", "TEST not Ada’s");
    let got = as_service(
        &b,
        Some("svc-tax"),
        "spaces.ownedAccounts",
        &format!(r#"{{"userId":"{ADA}"}}"#),
    )
    .ok();
    assert_eq!(
        got.compact(),
        format!(
            r#"{{"spaces":[{{"spaceId":"{cold}","assetId":"BTC","name":"TEST cold","archived":false}},{{"spaceId":"{old}","assetId":"ETH","name":"TEST old","archived":true}}]}}"#
        )
    );
    assert!(!got.compact().to_lowercase().contains("balance"));
}

#[test]
fn answers_an_empty_list_for_a_customer_with_no_named_space() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(
        &db,
        &ledger,
        &Owner {
            currencies: Some("BTC"),
            ..limit5()
        },
    );
    call(&b, BOB, "currencies.add", r#"{"assetId":"BTC"}"#).ok();
    let got = as_service(
        &b,
        Some("svc-tax"),
        "spaces.ownedAccounts",
        &format!(r#"{{"userId":"{BOB}"}}"#),
    )
    .ok();
    assert_eq!(got.compact(), r#"{"spaces":[]}"#);
}

#[test]
fn serves_svc_tax_only_another_service_is_forbidden_and_no_service_is_unauthorized() {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    let input = format!(r#"{{"userId":"{ADA}"}}"#);
    assert_eq!(
        as_service(&b, Some("svc-pay"), "spaces.ownedAccounts", &input).trpc(),
        "FORBIDDEN"
    );
    assert_eq!(
        as_service(&b, None, "spaces.ownedAccounts", &input).trpc(),
        "UNAUTHORIZED"
    );
}

#[test]
fn a_second_space_with_the_same_name_in_the_same_asset_refuses_bank_space_name_taken_409_one_row_stored()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    created(&b, ADA, "USDT", "Holiday");
    let again = create(&b, ADA, "USDT", "Holiday");
    assert_eq!(
        (again.0, again.code().as_str(), again.trpc().as_str()),
        (409, "bank.space_name_taken", "CONFLICT")
    );
    assert_eq!(
        db.count(&format!("SELECT count(*) FROM bank.spaces WHERE user_id = '{ADA}' AND asset_id = 'USDT' AND name = 'Holiday'")),
        1
    );
    let car = created(&b, ADA, "USDT", "Car");
    db.client()
        .execute(
            "UPDATE bank.spaces SET archived_at = now() WHERE id = $1::text::uuid",
            &[&car],
        )
        .unwrap();
    assert_eq!(
        create(&b, ADA, "USDT", "Car").code(),
        "bank.space_name_taken"
    );
    assert_eq!(
        text(&create(&b, ADA, "BTC", "Holiday").ok(), "name"),
        "Holiday"
    );
    assert_eq!(
        text(&create(&b, BOB, "USDT", "Holiday").ok(), "name"),
        "Holiday"
    );
}

fn pot(b: &Bank, locked_until: Option<i64>) -> String {
    let lock = locked_until.map_or(String::new(), |t| format!(r#","lockedUntil":"{}""#, iso(t)));
    text(
        &call(
            b,
            ADA,
            "spaces.create",
            &format!(r#"{{"assetId":"USDT","name":"TEST holiday"{lock}}}"#),
        )
        .ok(),
        "id",
    )
}

fn primary(b: &Bank, user: &str, asset: &str) -> String {
    list(b, user, Some(asset))
        .into_iter()
        .find(|s| text(s, "kind") == "primary")
        .map(|s| text(&s, "id"))
        .expect("a primary")
}

#[test]
fn sets_changes_and_clears_a_goal_and_refuses_a_goal_of_zero_the_primary_space_and_another_owner() {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    let holiday = pot(&b, None);
    let goal = |user: &str, g: &str| {
        call(
            &b,
            user,
            "spaces.setGoal",
            &format!(r#"{{"spaceId":"{holiday}","goalTarget":{g}}}"#),
        )
    };
    assert_eq!(text(&goal(ADA, r#""50""#).ok(), "goalTarget"), "50");
    assert_eq!(text(&goal(ADA, r#""15.5""#).ok(), "goalTarget"), "15.5");
    assert_eq!(text(&row(&b, ADA, &holiday), "goalTarget"), "15.5");
    assert_eq!(text(&goal(ADA, "null").ok(), "goalTarget"), "null");
    assert_eq!(text(&row(&b, ADA, &holiday), "goalTarget"), "null");
    assert_eq!(goal(ADA, r#""0""#).code(), "bank.space_change_invalid");
    let main = primary(&b, ADA, "USDT");
    let on_main = call(
        &b,
        ADA,
        "spaces.setGoal",
        &format!(r#"{{"spaceId":"{main}","goalTarget":"5"}}"#),
    );
    assert_eq!(on_main.code(), "bank.space_change_invalid");
    assert_eq!(goal(BOB, r#""5""#).code(), "bank.space_not_found");
    assert_eq!(text(&row(&b, ADA, &holiday), "goalTarget"), "null");
}

#[test]
fn locks_a_pot_keeps_it_locked_longer_and_refuses_a_shorter_lock_or_a_past_date() {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    let holiday = pot(&b, None);
    let lock = |t: i64| {
        call(
            &b,
            ADA,
            "spaces.setLock",
            &format!(r#"{{"spaceId":"{holiday}","lockedUntil":"{}"}}"#, iso(t)),
        )
    };
    let in10 = now() + 10 * DAY;
    let in20 = now() + 20 * DAY;
    let first = lock(in10).ok();
    assert_eq!(
        (text(&first, "lockedUntil"), text(&first, "unlocksAt")),
        (iso(in10), "null".to_owned())
    );
    assert_eq!(text(&lock(in20).ok(), "lockedUntil"), iso(in20));
    assert_eq!(lock(in10).code(), "bank.space_change_invalid");
    assert_eq!(lock(now() - HOUR).code(), "bank.space_change_invalid");
    assert_eq!(text(&row(&b, ADA, &holiday), "lockedUntil"), iso(in20));
}

#[test]
fn opens_a_locked_pot_early_only_after_the_owners_wait_and_asking_again_keeps_the_first_opening_time()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    let until = now() + 30 * DAY;
    let holiday = pot(&b, Some(until));
    let before = now();
    let asked = call(&b, ADA, "spaces.requestUnlock", &space_id(&holiday)).ok();
    let opens = ms(&text(&asked, "unlocksAt"));
    assert!(opens >= before + 24 * HOUR && opens <= now() + 24 * HOUR);
    assert_eq!(text(&asked, "lockedUntil"), iso(until));
    assert_ne!(text(&asked, "unlockRequestedAt"), "null");
    assert_eq!(
        call(&b, ADA, "spaces.requestUnlock", &space_id(&holiday)).ok(),
        asked
    );
    let listed = row(&b, ADA, &holiday);
    assert_eq!(
        (text(&listed, "unlocksAt"), text(&listed, "lockedUntil")),
        (text(&asked, "unlocksAt"), iso(until))
    );
}

#[test]
fn never_opens_later_than_the_lock_date_and_a_wait_of_0_opens_at_once() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &limit5());
    let soon = now() + 2 * HOUR;
    let holiday = pot(&b, Some(soon));
    assert_eq!(
        text(
            &call(&b, ADA, "spaces.requestUnlock", &space_id(&holiday)).ok(),
            "unlocksAt"
        ),
        iso(soon)
    );
    let other_until = iso(now() + DAY);
    let other = text(
        &call(
            &b,
            ADA,
            "spaces.create",
            &format!(r#"{{"assetId":"USDT","name":"TEST other","lockedUntil":"{other_until}"}}"#),
        )
        .ok(),
        "id",
    );
    let b = bank(
        &db,
        &ledger,
        &Owner {
            unlock_wait: Some("0"),
            ..limit5()
        },
    );
    let opened = call(&b, ADA, "spaces.requestUnlock", &space_id(&other)).ok();
    assert_eq!(
        (text(&opened, "lockedUntil"), text(&opened, "unlocksAt")),
        ("null".to_owned(), "null".to_owned())
    );
}

#[test]
fn refuses_an_early_unlock_with_no_owner_wait_and_writes_nothing_and_refuses_one_on_an_unlocked_pot()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let until = now() + 5 * DAY;
    let holiday = pot(&bank(&db, &ledger, &limit5()), Some(until));
    for blank in [
        None,
        Some(""),
        Some(" "),
        Some("soon"),
        Some("-1"),
        Some("8761"),
    ] {
        let b = bank(
            &db,
            &ledger,
            &Owner {
                unlock_wait: blank,
                ..limit5()
            },
        );
        assert_eq!(
            call(&b, ADA, "spaces.requestUnlock", &space_id(&holiday)).code(),
            "bank.space_unlock_rule_unset"
        );
    }
    let b = bank(&db, &ledger, &limit5());
    let listed = row(&b, ADA, &holiday);
    assert_eq!(
        (
            text(&listed, "lockedUntil"),
            text(&listed, "unlocksAt"),
            text(&listed, "unlockRequestedAt")
        ),
        (iso(until), "null".to_owned(), "null".to_owned())
    );
    let open = created(&b, ADA, "USDT", "TEST open");
    assert_eq!(
        call(&b, ADA, "spaces.requestUnlock", &space_id(&open)).code(),
        "bank.space_not_locked"
    );
    assert_eq!(
        call(&b, BOB, "spaces.requestUnlock", &space_id(&holiday)).code(),
        "bank.space_not_found"
    );
}

#[test]
fn makes_no_lock_while_the_owner_wait_is_blank_so_no_lock_is_made_that_cannot_be_ended_early() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let holiday = pot(&bank(&db, &ledger, &limit5()), None);
    let b = bank(
        &db,
        &ledger,
        &Owner {
            unlock_wait: None,
            ..limit5()
        },
    );
    let until = iso(now() + 100 * 365 * DAY);
    let lock = call(
        &b,
        ADA,
        "spaces.setLock",
        &format!(r#"{{"spaceId":"{holiday}","lockedUntil":"{until}"}}"#),
    );
    assert_eq!(lock.code(), "bank.space_unlock_rule_unset");
    let locked = call(
        &b,
        ADA,
        "spaces.create",
        &format!(r#"{{"assetId":"USDT","name":"TEST locked","lockedUntil":"{until}"}}"#),
    );
    assert_eq!(locked.code(), "bank.space_unlock_rule_unset");
    assert_eq!(text(&row(&b, ADA, &holiday), "lockedUntil"), "null");
    assert!(
        !list(&b, ADA, Some("USDT"))
            .iter()
            .any(|s| text(s, "name") == "TEST locked")
    );
    assert_eq!(
        text(&create(&b, ADA, "USDT", "TEST unlocked").ok(), "name"),
        "TEST unlocked"
    );
}

#[test]
fn withdraws_a_waiting_early_unlock_and_a_new_lock_date_replaces_one() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &limit5());
    let until = now() + 5 * DAY;
    let holiday = pot(&b, Some(until));
    call(&b, ADA, "spaces.requestUnlock", &space_id(&holiday)).ok();
    let cancelled = call(&b, ADA, "spaces.cancelUnlock", &space_id(&holiday)).ok();
    assert_eq!(
        (
            text(&cancelled, "lockedUntil"),
            text(&cancelled, "unlocksAt")
        ),
        (iso(until), "null".to_owned())
    );
    assert_eq!(
        text(
            &call(&b, ADA, "spaces.cancelUnlock", &space_id(&holiday)).ok(),
            "unlocksAt"
        ),
        "null"
    );

    let opened = text(
        &call(
            &b,
            ADA,
            "spaces.create",
            &format!(
                r#"{{"assetId":"USDT","name":"TEST opened","lockedUntil":"{}"}}"#,
                iso(until)
            ),
        )
        .ok(),
        "id",
    );
    let at_once = bank(
        &db,
        &ledger,
        &Owner {
            unlock_wait: Some("0"),
            ..limit5()
        },
    );
    call(&at_once, ADA, "spaces.requestUnlock", &space_id(&opened)).ok();
    let after = call(&b, ADA, "spaces.cancelUnlock", &space_id(&opened)).ok();
    assert_eq!(
        (text(&after, "lockedUntil"), text(&after, "unlocksAt")),
        ("null".to_owned(), "null".to_owned())
    );

    call(&b, ADA, "spaces.requestUnlock", &space_id(&holiday)).ok();
    let later = until + DAY;
    let relocked = call(
        &b,
        ADA,
        "spaces.setLock",
        &format!(
            r#"{{"spaceId":"{holiday}","lockedUntil":"{}"}}"#,
            iso(later)
        ),
    )
    .ok();
    assert_eq!(
        (
            text(&relocked, "lockedUntil"),
            text(&relocked, "unlocksAt"),
            text(&relocked, "unlockRequestedAt")
        ),
        (iso(later), "null".to_owned(), "null".to_owned())
    );
}

#[test]
fn keeps_the_early_unlock_columns_consistent_in_the_table() {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    let holiday = pot(&b, Some(now() + DAY));
    let mut c = db.client();
    for sql in [
        "UPDATE bank.spaces SET unlocks_at = now() WHERE id = $1::text::uuid",
        "UPDATE bank.spaces SET unlock_requested_at = now(), unlocks_at = locked_until + interval '1 hour' WHERE id = $1::text::uuid",
    ] {
        let err = c.execute(sql, &[&holiday]).unwrap_err();
        assert!(
            format!("{err:?}").contains("spaces_early_unlock_ck"),
            "{err:?}"
        );
    }
}

#[test]
fn takes_one_of_the_persons_own_live_pots_moves_the_role_between_pots_and_archiving_ends_it() {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &limit5());
    let bills = created(&b, ADA, "USDT", "Bills TEST");
    let other = created(&b, ADA, "USDT", "Other TEST");
    let theirs = created(&b, BOB, "USDT", "Theirs TEST");
    let account = primary(&b, ADA, "USDT");
    let set = |sp: &str, fallback: bool| {
        call(
            &b,
            ADA,
            "spaces.setBillsPot",
            &format!(r#"{{"spaceId":"{sp}","fallback":{fallback}}}"#),
        )
    };
    let clear = |sp: &str| call(&b, ADA, "spaces.clearBillsPot", &space_id(sp));
    let bills_of = || {
        list(&b, ADA, Some("USDT"))
            .into_iter()
            .filter(|s| text(s, "billsPot") != "null")
            .map(|s| (text(&s, "id"), text(&s, "billsPot")))
            .collect::<Vec<_>>()
    };
    assert_eq!(set(&account, true).code(), "bank.space_change_invalid");
    assert_eq!(set(&theirs, true).code(), "bank.space_not_found");
    assert_eq!(clear(&theirs).code(), "bank.space_not_found");
    assert_eq!(
        set(&bills, false).ok().compact(),
        format!(r#"{{"spaceId":"{bills}","assetId":"USDT","fallback":false}}"#)
    );
    assert_eq!(text(&set(&bills, true).ok(), "fallback"), "true");
    assert_eq!(
        bills_of(),
        vec![(bills.clone(), r#"{"fallback":true}"#.to_owned())]
    );
    set(&other, false).ok();
    assert_eq!(
        bills_of(),
        vec![(other.clone(), r#"{"fallback":false}"#.to_owned())]
    );
    assert_eq!(
        clear(&other).ok().compact(),
        format!(r#"{{"spaceId":"{other}","billsPot":null}}"#)
    );
    assert!(bills_of().is_empty());
    set(&bills, true).ok();
    call(&b, ADA, "spaces.archive", &space_id(&bills)).ok();
    assert_eq!(
        db.count(&format!(
            "SELECT count(*) FROM bank.bills_pots WHERE space_id = '{bills}'::uuid"
        )),
        0
    );
    assert_eq!(set(&bills, true).code(), "bank.space_archived");
}

fn allowed() -> Owner {
    Owner {
        currencies: Some("USDT, USDC,BTC"),
        space_limit: Some("5"),
        unlock_wait: Some("24"),
        ..Owner::default()
    }
}

fn primaries(db: &TestDb, user: &str) -> Vec<(String, bool)> {
    db.client()
        .query(
            "SELECT asset_id, removed_at IS NOT NULL FROM bank.spaces WHERE user_id = $1 AND kind = 'primary' ORDER BY asset_id",
            &[&user],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
}

fn currencies(b: &Bank, user: &str) -> Json {
    call(b, user, "currencies.list", "").ok()
}

fn currency_ids(b: &Bank, user: &str) -> Vec<String> {
    arr(currencies(b, user).get("currencies").unwrap())
        .iter()
        .map(|c| text(c, "assetId"))
        .collect()
}

fn add(b: &Bank, user: &str, asset: &str) -> Answer {
    call(
        b,
        user,
        "currencies.add",
        &format!(r#"{{"assetId":"{asset}"}}"#),
    )
}

#[test]
fn adds_a_currency_from_the_owner_list_once_however_often_it_is_asked() {
    let Some(db) = db() else { return };
    let b = bank(&db, &Book::default(), &allowed());
    let first = add(&b, ADA, "usdc").ok();
    assert_eq!(add(&b, ADA, "USDC").ok(), first);
    assert_eq!(
        (text(&first, "assetId"), text(&first, "balance")),
        ("USDC".to_owned(), "0".to_owned())
    );
    assert_eq!(primaries(&db, ADA), vec![("USDC".to_owned(), false)]);
    assert_eq!(currency_ids(&b, ADA), ["USDC"]);
    assert_eq!(
        currencies(&b, ADA).get("addable").unwrap().compact(),
        r#"["USDT","BTC"]"#
    );
}

#[test]
fn refuses_an_asset_not_on_the_owner_list_and_every_add_while_the_list_is_blank() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    assert_eq!(
        add(&bank(&db, &ledger, &allowed()), ADA, "DOGE").code(),
        "bank.asset_unknown"
    );
    let blank = bank(&db, &ledger, &Owner::default());
    assert_eq!(
        add(&blank, ADA, "USDT").code(),
        "bank.account_currencies_unset"
    );
    assert!(primaries(&db, ADA).is_empty());
    ledger.fund(ADA, "USDT", "5");
    let listed = currencies(&blank, ADA);
    let row = &arr(listed.get("currencies").unwrap())[0];
    assert_eq!(
        (text(row, "assetId"), text(row, "balance")),
        ("USDT".to_owned(), "5".to_owned())
    );
    assert_eq!(
        (text(&listed, "addable"), text(&listed, "addableBlocker")),
        (
            "null".to_owned(),
            "bank.account_currencies_unset".to_owned()
        )
    );
}

#[test]
fn refuses_bank_space_limit_unset_while_the_limit_is_blank_and_makes_no_space() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    for limit in [
        None,
        Some(""),
        Some("0"),
        Some("-1"),
        Some("2.5"),
        Some("ten"),
    ] {
        let b = bank(
            &db,
            &ledger,
            &Owner {
                space_limit: limit,
                ..Owner::default()
            },
        );
        assert_eq!(
            create(&b, ADA, "USDT", "Trip").code(),
            "bank.space_limit_unset"
        );
    }
    assert_eq!(db.count("SELECT count(*) FROM bank.spaces"), 0);
}

#[test]
fn refuses_bank_space_limit_reached_at_the_limit_with_the_number_archived_spaces_do_not_count() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(
        &db,
        &ledger,
        &Owner {
            space_limit: Some("2"),
            ..Owner::default()
        },
    );
    let a = created(&b, ADA, "USDT", "A");
    created(&b, ADA, "BTC", "B");
    let full = create(&b, ADA, "USDT", "C");
    assert_eq!(full.code(), "bank.space_limit_reached");
    assert!(full.message().contains('2'), "{}", full.message());
    call(&b, ADA, "spaces.archive", &space_id(&a)).ok();
    created(&b, ADA, "USDT", "C");
    assert_eq!(
        create(&b, ADA, "USDT", "D").code(),
        "bank.space_limit_reached"
    );
    assert_eq!(text(&create(&b, BOB, "USDT", "A").ok(), "name"), "A");
}

#[test]
fn makes_one_space_when_two_creates_race_for_the_last_place() {
    let Some(db) = db() else { return };
    let b = bank(
        &db,
        &Book::default(),
        &Owner {
            space_limit: Some("1"),
            ..Owner::default()
        },
    );
    let answers: Vec<Answer> = std::thread::scope(|s| {
        let one = s.spawn(|| create(&b, ADA, "USDT", "One"));
        let two = s.spawn(|| create(&b, ADA, "USDT", "Two"));
        vec![one.join().unwrap(), two.join().unwrap()]
    });
    assert_eq!(answers.iter().filter(|a| a.0 == 200).count(), 1);
    assert_eq!(
        answers.iter().find(|a| a.0 != 200).unwrap().code(),
        "bank.space_limit_reached"
    );
    assert_eq!(
        db.count(&format!(
            "SELECT count(*) FROM bank.spaces WHERE user_id = '{ADA}' AND kind = 'named'"
        )),
        1
    );
}

#[test]
fn a_call_with_no_profile_or_personal_is_the_personal_account_as_before() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    ledger.fund(ADA, "USDT", "100");
    business(&db, ADA_CO, "Ada TEST Studio", ADA);
    let b = bank(&db, &ledger, &profiled());
    for input in ["", "{}", r#"{"profile":"personal"}"#] {
        assert_eq!(
            arr(call(&b, ADA, "currencies.list", input)
                .ok()
                .get("currencies")
                .unwrap())
            .len(),
            1
        );
    }
    assert_eq!(
        text(
            &call(
                &b,
                ADA,
                "currencies.add",
                r#"{"assetId":"USDC","profile":"personal"}"#
            )
            .ok(),
            "assetId"
        ),
        "USDC"
    );
}

#[test]
fn a_business_its_owner_holds_shows_no_personal_money_as_company_money() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    ledger.fund(ADA, "USDT", "100");
    business(&db, ADA_CO, "Ada TEST Studio", ADA);
    let b = bank(&db, &ledger, &profiled());
    currencies(&b, ADA);
    let before = footprint(&db);
    for (path, rest) in [
        ("currencies.list", ""),
        ("currencies.add", r#""assetId":"USDC","#),
    ] {
        let a = call(
            &b,
            ADA,
            path,
            &with_profile(&format!("business:{ADA_CO}"), rest),
        );
        assert_eq!(
            (a.trpc(), a.code()),
            (
                "PRECONDITION_FAILED".to_owned(),
                "bank.company_account_unwired".to_owned()
            ),
            "{path}"
        );
    }
    assert_eq!(footprint(&db), before);
}

#[test]
fn a_profile_the_caller_does_not_hold_is_refused_with_one_answer_and_no_side_effect() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    ledger.fund(ADA, "USDT", "100");
    business(&db, ADA_CO, "Ada TEST Studio", ADA);
    business(&db, BOB_CO, "Bob TEST Works", BOB);
    let closed_own = uuid();
    business(&db, &closed_own, "Ada TEST Closed", ADA);
    let mut c = db.client();
    for id in [BOB_CO, closed_own.as_str()] {
        c.execute(
            "UPDATE bank.business_accounts SET status = 'closed' WHERE id = $1::text::uuid",
            &[&id],
        )
        .unwrap();
    }
    let b = bank(&db, &ledger, &profiled());
    currencies(&b, ADA);
    let before = footprint(&db);
    for profile in [
        format!("business:{BOB_CO}"),
        format!("business:{}", uuid()),
        format!("business:{closed_own}"),
    ] {
        for (path, rest) in [
            ("currencies.list", ""),
            ("currencies.add", r#""assetId":"USDC","#),
        ] {
            let a = call(&b, ADA, path, &with_profile(&profile, rest));
            assert_eq!(
                (a.trpc(), a.code()),
                ("FORBIDDEN".to_owned(), "bank.profile_not_held".to_owned()),
                "{path} {profile}"
            );
        }
    }
    assert_eq!(footprint(&db), before);
    assert_eq!(
        arr(
            call(&b, ADA, "currencies.list", r#"{"profile":"personal"}"#)
                .ok()
                .get("currencies")
                .unwrap()
        )
        .len(),
        1
    );
}

fn joint(minutes: Option<&'static str>, cap: Option<&'static str>) -> Owner {
    Owner {
        invite_minutes: minutes,
        people_cap: cap,
        ..limit5()
    }
}

fn shared_pot(b: &Bank, ledger: &Book) -> String {
    ledger.fund(OWNER, "USDT", "10");
    let pot = text(
        &call(
            b,
            OWNER,
            "spaces.create",
            r#"{"assetId":"USDT","name":"Holiday TEST"}"#,
        )
        .ok(),
        "id",
    );
    ledger.fill_pot(OWNER, &pot, "USDT", "10");
    for who in [PARTNER, VIEWER] {
        ledger.fund(who, "USDT", "20");
    }
    pot
}

fn invite(b: &Bank, pot: &str, who: &str, role: &str) -> Answer {
    let by = if who.contains('@') && !who.starts_with('@') {
        "email"
    } else {
        "handle"
    };
    call(
        b,
        OWNER,
        "sharedPots.invite",
        &format!(
            r#"{{"inviteId":"{}","spaceId":"{pot}","{by}":"{who}","role":"{role}"}}"#,
            uuid()
        ),
    )
}

fn invited(b: &Bank, pot: &str, who: &str, role: &str) -> String {
    text(&invite(b, pot, who, role).ok(), "inviteId")
}

fn answer(b: &Bank, user: &str, path: &str, invite: &str) -> Answer {
    call(b, user, path, &format!(r#"{{"inviteId":"{invite}"}}"#))
}

fn shared_list(b: &Bank, user: &str) -> Json {
    call(b, user, "sharedPots.list", r#"{"limit":50}"#).ok()
}

fn refused(a: &Answer, code: &str, trpc: &str) {
    assert_eq!(
        (a.code(), a.trpc()),
        (code.to_owned(), trpc.to_owned()),
        "{}",
        a.1.compact()
    );
}

#[test]
fn a_contributor_and_a_viewer_join_by_handle_and_email_and_each_sees_the_pot_its_balance_and_its_members()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let as_partner = invite(&b, &pot, "@pia_partner", "contributor").ok();
    assert_eq!(
        as_partner.get("invitee").unwrap().compact(),
        format!(r#"{{"userId":"{PARTNER}","handle":"Pia_Partner"}}"#)
    );
    let as_viewer = invite(&b, &pot, "vic@example.com", "viewer").ok();
    assert_eq!(
        ms(&text(&as_viewer, "expiresAt")) - ms(&text(&as_viewer, "createdAt")),
        60 * 60_000
    );

    let mine = shared_list(&b, PARTNER);
    let invites: Vec<_> = arr(mine.get("invites").unwrap())
        .iter()
        .map(|i| {
            (
                text(i.get("pot").unwrap(), "name"),
                text(i.get("owner").unwrap(), "handle"),
                text(i, "role"),
                text(i, "expired"),
            )
        })
        .collect();
    assert_eq!(
        invites,
        vec![(
            "Holiday TEST".to_owned(),
            "Olga_Owner".to_owned(),
            "contributor".to_owned(),
            "false".to_owned()
        )]
    );
    let joined = format!(r#"{{"spaceId":"{pot}","role":"contributor"}}"#);
    assert_eq!(
        answer(
            &b,
            PARTNER,
            "sharedPots.accept",
            &text(&as_partner, "inviteId")
        )
        .ok()
        .compact(),
        joined
    );
    assert_eq!(
        answer(
            &b,
            PARTNER,
            "sharedPots.accept",
            &text(&as_partner, "inviteId")
        )
        .ok()
        .compact(),
        joined
    );
    answer(
        &b,
        VIEWER,
        "sharedPots.accept",
        &text(&as_viewer, "inviteId"),
    )
    .ok();

    let seen = shared_list(&b, VIEWER);
    let shared = arr(seen.get("shared").unwrap());
    assert_eq!(shared.len(), 1);
    let p = shared[0].get("pot").unwrap();
    assert_eq!(
        (
            text(p, "name"),
            text(p, "balance"),
            text(shared[0].get("owner").unwrap(), "handle"),
            text(&shared[0], "role")
        ),
        (
            "Holiday TEST".to_owned(),
            "10".to_owned(),
            "Olga_Owner".to_owned(),
            "viewer".to_owned()
        )
    );
    let members: Vec<_> = arr(shared[0].get("members").unwrap())
        .iter()
        .map(|m| (text(m, "handle"), text(m, "role")))
        .collect();
    assert_eq!(
        members,
        vec![
            ("Pia_Partner".to_owned(), "contributor".to_owned()),
            ("Vic_Viewer".to_owned(), "viewer".to_owned())
        ]
    );
}

#[test]
fn an_invite_past_its_lifetime_refuses_bank_invite_expired_and_nobody_joins() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let made = invited(&b, &pot, "Vic_Viewer", "viewer");
    db.client()
        .execute(
            "UPDATE bank.shared_pot_invites SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1::text::uuid",
            &[&made],
        )
        .unwrap();
    let expired: Vec<_> = arr(shared_list(&b, VIEWER).get("invites").unwrap())
        .iter()
        .map(|i| text(i, "expired"))
        .collect();
    assert_eq!(expired, ["true"]);
    refused(
        &answer(&b, VIEWER, "sharedPots.accept", &made),
        "bank.invite_expired",
        "CONFLICT",
    );
    assert_eq!(
        shared_list(&b, VIEWER).get("shared").unwrap().compact(),
        "[]"
    );
    let again = invited(&b, &pot, "Vic_Viewer", "viewer");
    assert_eq!(
        text(
            &answer(&b, VIEWER, "sharedPots.accept", &again).ok(),
            "role"
        ),
        "viewer"
    );
}

#[test]
fn a_pot_shared_with_the_cap_open_invites_included_refuses_another_invite() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let first = invited(&b, &pot, "Pia_Partner", "contributor");
    invited(&b, &pot, "Vic_Viewer", "viewer");
    refused(
        &invite(&b, &pot, "Tom_Third", "viewer"),
        "bank.shared_pot_full",
        "CONFLICT",
    );
    answer(&b, PARTNER, "sharedPots.accept", &first).ok();
    refused(
        &invite(&b, &pot, "Tom_Third", "viewer"),
        "bank.shared_pot_full",
        "CONFLICT",
    );
    call(&b, PARTNER, "sharedPots.leave", &space_id(&pot)).ok();
    invite(&b, &pot, "Tom_Third", "viewer").ok();
}

#[test]
fn the_same_invite_id_returns_the_same_invite_a_different_invite_under_it_yourself_a_member_a_frozen_or_unknown_person_refuse()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let id = uuid();
    let ask = |user: &str, sp: &str, handle: &str, role: &str, id: &str| {
        call(
            &b,
            user,
            "sharedPots.invite",
            &format!(
                r#"{{"inviteId":"{id}","spaceId":"{sp}","handle":"{handle}","role":"{role}"}}"#
            ),
        )
    };
    let made = ask(OWNER, &pot, "Pia_Partner", "contributor", &id).ok();
    assert_eq!(
        ask(OWNER, &pot, "Pia_Partner", "contributor", &id).ok(),
        made
    );
    refused(
        &ask(OWNER, &pot, "Pia_Partner", "viewer", &id),
        "bank.shared_pot_invalid",
        "BAD_REQUEST",
    );
    refused(
        &ask(OWNER, &pot, "Pia_Partner", "viewer", &uuid()),
        "bank.shared_pot_invalid",
        "BAD_REQUEST",
    );
    refused(
        &ask(OWNER, &pot, "Olga_Owner", "viewer", &uuid()),
        "bank.shared_pot_invalid",
        "BAD_REQUEST",
    );
    for handle in ["Fro_Zen", "nobody_here"] {
        refused(
            &ask(OWNER, &pot, handle, "viewer", &uuid()),
            "bank.invitee_not_found",
            "NOT_FOUND",
        );
    }
    let main = primary(&b, OWNER, "USDT");
    refused(
        &ask(OWNER, &main, "Tom_Third", "viewer", &uuid()),
        "bank.space_change_invalid",
        "BAD_REQUEST",
    );
    refused(
        &ask(PARTNER, &pot, "Tom_Third", "viewer", &uuid()),
        "bank.space_not_found",
        "NOT_FOUND",
    );
    refused(
        &ask(PARTNER, &pot, "nobody_here", "viewer", &uuid()),
        "bank.space_not_found",
        "NOT_FOUND",
    );
    answer(&b, PARTNER, "sharedPots.accept", &id).ok();
    refused(
        &ask(OWNER, &pot, "Pia_Partner", "viewer", &uuid()),
        "bank.shared_pot_invalid",
        "BAD_REQUEST",
    );
}

fn log(b: &Bank, user: &str, pot: &str, extra: &str) -> Answer {
    call(
        b,
        user,
        "sharedPots.activity",
        &format!(r#"{{"spaceId":"{pot}"{extra}}}"#),
    )
}

fn handle_of(e: &Json, key: &str) -> String {
    match e.get(key) {
        Some(Json::Null) | None => "null".to_owned(),
        Some(p) => text(p, "handle"),
    }
}

#[test]
fn the_log_names_who_invited_joined_declined_left_and_was_removed_newest_first_for_the_owner_and_members_only()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("3")));
    let pot = shared_pot(&b, &ledger);
    let a = invited(&b, &pot, "Pia_Partner", "contributor");
    let v = invited(&b, &pot, "Vic_Viewer", "viewer");
    let c = invited(&b, &pot, "Tom_Third", "viewer");
    answer(&b, PARTNER, "sharedPots.accept", &a).ok();
    answer(&b, VIEWER, "sharedPots.accept", &v).ok();
    answer(&b, THIRD, "sharedPots.decline", &c).ok();
    refused(
        &answer(&b, THIRD, "sharedPots.accept", &c),
        "bank.invite_not_found",
        "NOT_FOUND",
    );
    call(&b, VIEWER, "sharedPots.leave", &space_id(&pot)).ok();
    call(
        &b,
        OWNER,
        "sharedPots.remove",
        &format!(r#"{{"spaceId":"{pot}","userId":"{PARTNER}"}}"#),
    )
    .ok();

    let entries = arr(&log(&b, OWNER, &pot, r#","limit":50"#).ok());
    let seen: Vec<_> = entries
        .iter()
        .map(|e| {
            format!(
                "{} {} {} {}",
                text(e, "kind"),
                handle_of(e, "actor"),
                handle_of(e, "subject"),
                text(e, "role")
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            "removed Olga_Owner Pia_Partner contributor",
            "left Vic_Viewer null viewer",
            "declined Tom_Third null viewer",
            "joined Vic_Viewer null viewer",
            "joined Pia_Partner null contributor",
            "invited Olga_Owner Tom_Third viewer",
            "invited Olga_Owner Vic_Viewer viewer",
            "invited Olga_Owner Pia_Partner contributor",
        ]
    );
    let older = arr(&log(
        &b,
        OWNER,
        &pot,
        &format!(r#","limit":2,"before":"{}""#, text(&entries[5], "id")),
    )
    .ok());
    assert_eq!(
        older
            .iter()
            .map(|e| handle_of(e, "subject"))
            .collect::<Vec<_>>(),
        ["Vic_Viewer", "Pia_Partner"]
    );
    refused(
        &log(&b, PARTNER, &pot, r#","limit":50"#),
        "bank.space_not_found",
        "NOT_FOUND",
    );
    assert_eq!(shared_list(&b, OWNER).get("owned").unwrap().compact(), "[]");
}

#[test]
fn blank_owner_values_refuse_bank_joint_unset_and_the_list_says_they_are_not_set_a_blank_page_size_refuses()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(None, None));
    let pot = shared_pot(&b, &ledger);
    refused(
        &invite(&b, &pot, "Pia_Partner", "viewer"),
        "bank.joint_unset",
        "PRECONDITION_FAILED",
    );
    assert_eq!(
        shared_list(&b, OWNER).get("terms").unwrap().compact(),
        r#"{"inviteMinutes":null,"peopleCap":null}"#
    );
    refused(
        &call(&b, OWNER, "sharedPots.list", "{}"),
        "bank.shared_pots_list_limit_unset",
        "BAD_REQUEST",
    );
    refused(
        &log(&b, OWNER, &pot, ""),
        "bank.shared_pots_list_limit_unset",
        "BAD_REQUEST",
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.shared_pot_invites"), 0);
}

#[test]
fn the_owner_cancels_an_open_invite_which_frees_its_place_a_used_invite_opens_nothing_once_its_member_has_gone()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let wrong = invited(&b, &pot, "Tom_Third", "viewer");
    let right = invited(&b, &pot, "Pia_Partner", "contributor");
    refused(
        &invite(&b, &pot, "Vic_Viewer", "viewer"),
        "bank.shared_pot_full",
        "CONFLICT",
    );
    refused(
        &answer(&b, THIRD, "sharedPots.cancelInvite", &wrong),
        "bank.space_not_found",
        "NOT_FOUND",
    );
    assert_eq!(
        answer(&b, OWNER, "sharedPots.cancelInvite", &wrong)
            .ok()
            .compact(),
        r#"{"cancelled":true}"#
    );
    assert_eq!(
        answer(&b, OWNER, "sharedPots.cancelInvite", &wrong)
            .ok()
            .compact(),
        r#"{"cancelled":true}"#
    );
    refused(
        &answer(&b, THIRD, "sharedPots.accept", &wrong),
        "bank.invite_not_found",
        "NOT_FOUND",
    );
    assert_eq!(
        shared_list(&b, THIRD).get("invites").unwrap().compact(),
        "[]"
    );
    invite(&b, &pot, "Vic_Viewer", "viewer").ok();

    answer(&b, PARTNER, "sharedPots.accept", &right).ok();
    refused(
        &answer(&b, OWNER, "sharedPots.cancelInvite", &right),
        "bank.shared_pot_invalid",
        "BAD_REQUEST",
    );
    assert_eq!(
        answer(&b, PARTNER, "sharedPots.accept", &right)
            .ok()
            .compact(),
        format!(r#"{{"spaceId":"{pot}","role":"contributor"}}"#)
    );
    call(&b, PARTNER, "sharedPots.leave", &space_id(&pot)).ok();
    refused(
        &answer(&b, PARTNER, "sharedPots.accept", &right),
        "bank.invite_not_found",
        "NOT_FOUND",
    );
    assert_eq!(
        shared_list(&b, PARTNER).get("shared").unwrap().compact(),
        "[]"
    );
    let seen: Vec<_> = arr(&log(&b, OWNER, &pot, r#","limit":50"#).ok())
        .iter()
        .map(|e| {
            format!(
                "{} {} {}",
                text(e, "kind"),
                handle_of(e, "actor"),
                handle_of(e, "subject")
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            "left Pia_Partner null",
            "joined Pia_Partner null",
            "invited Olga_Owner Vic_Viewer",
            "cancelled Olga_Owner Tom_Third",
            "invited Olga_Owner Pia_Partner",
            "invited Olga_Owner Tom_Third",
        ]
    );
}

fn card(db: &TestDb, user: &str, issuer: &str) -> (String, String) {
    let id = uuid();
    let tail = "4242".to_owned();
    db.client()
        .execute(
            "INSERT INTO bank.cards (id, user_id, asset_id, issuer, simulated, issuer_ref, pan_tail, per_authorization_limit, settlement_asset_id) \
             VALUES ($1::text::uuid, $2, 'USDT', $3, true, $1, $4, 50, 'USDT')",
            &[&id, &user, &issuer, &tail],
        )
        .unwrap();
    (id, tail)
}

#[test]
fn a_holder_freezes_the_card_linked_to_the_pot_and_the_log_names_them_a_viewer_cannot_only_the_owner_links_unlinks_and_unfreezes()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    for (who, handle, role) in [
        (PARTNER, "Pia_Partner", "contributor"),
        (VIEWER, "Vic_Viewer", "viewer"),
    ] {
        let made = invited(&b, &pot, handle, role);
        answer(&b, who, "sharedPots.accept", &made).ok();
    }
    let (card_id, tail) = issued(&b, OWNER);
    let (theirs, _) = issued(&b, PARTNER);
    let link = |user: &str, sp: &str, c: &str| {
        call(
            &b,
            user,
            "sharedPots.linkCard",
            &format!(r#"{{"spaceId":"{sp}","cardId":"{c}"}}"#),
        )
    };
    let freeze = |user: &str| call(&b, user, "sharedPots.freezeCard", &space_id(&pot));

    refused(&freeze(PARTNER), "bank.card_not_found", "BAD_REQUEST");
    refused(
        &link(PARTNER, &pot, &theirs),
        "bank.space_not_found",
        "NOT_FOUND",
    );
    refused(
        &link(OWNER, &pot, &theirs),
        "bank.card_not_found",
        "BAD_REQUEST",
    );
    let linked = link(OWNER, &pot, &card_id).ok();
    assert_eq!(
        linked.compact(),
        format!(r#"{{"cardId":"{card_id}","panTail":"{tail}","status":"active","frozenBy":null}}"#)
    );
    assert_eq!(link(OWNER, &pot, &card_id).ok(), linked);
    let other = created(&b, OWNER, "USDT", "Other TEST");
    refused(
        &link(OWNER, &other, &card_id),
        "bank.shared_pot_invalid",
        "BAD_REQUEST",
    );
    assert_eq!(
        arr(shared_list(&b, PARTNER).get("shared").unwrap())[0]
            .get("card")
            .unwrap(),
        &linked
    );

    refused(&freeze(VIEWER), "bank.space_forbidden", "FORBIDDEN");
    refused(&freeze(THIRD), "bank.space_not_found", "NOT_FOUND");
    std::thread::scope(|s| {
        let one = s.spawn(|| freeze(PARTNER));
        let two = s.spawn(|| freeze(PARTNER));
        one.join().unwrap().ok();
        two.join().unwrap().ok();
    });
    let frozen = freeze(PARTNER).ok();
    assert_eq!(
        frozen.compact(),
        format!(
            r#"{{"cardId":"{card_id}","panTail":"{tail}","status":"frozen","frozenBy":"holder"}}"#
        )
    );
    let mine = arr(&call(&b, OWNER, "cards.list", r#"{"limit":10}"#).ok());
    let row = mine.iter().find(|c| text(c, "id") == card_id).unwrap();
    assert_eq!(text(row, "status"), "frozen");
    assert_eq!(
        db.count(&format!(
            "SELECT count(*) FROM bank.cards WHERE id = '{card_id}' AND frozen_by = 'holder'"
        )),
        1
    );
    let lift = |user: &str, status: &str| {
        call(
            &b,
            user,
            "cards.setStatus",
            &format!(r#"{{"cardId":"{card_id}","status":"{status}"}}"#),
        )
    };
    assert_eq!(lift(PARTNER, "active").trpc(), "FORBIDDEN");
    lift(OWNER, "active").ok();
    assert_eq!(
        call(&b, PARTNER, "sharedPots.unlinkCard", &space_id(&pot)).code(),
        "bank.space_not_found"
    );
    assert_eq!(
        call(&b, OWNER, "sharedPots.unlinkCard", &space_id(&pot))
            .ok()
            .compact(),
        r#"{"unlinked":true}"#
    );
    assert_eq!(
        call(&b, OWNER, "sharedPots.unlinkCard", &space_id(&pot))
            .ok()
            .compact(),
        r#"{"unlinked":true}"#
    );
    refused(&freeze(PARTNER), "bank.card_not_found", "BAD_REQUEST");
    lift(OWNER, "frozen").ok();

    let entries = arr(&log(&b, VIEWER, &pot, r#","limit":50"#).ok());
    let seen: Vec<_> = entries
        .iter()
        .take(4)
        .map(|e| {
            format!(
                "{} {} {}",
                text(e, "kind"),
                handle_of(e, "actor"),
                e.get("card")
                    .map_or("null".to_owned(), |c| text(c, "panTail"))
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            format!("card_unlinked Olga_Owner {tail}"),
            format!("card_unfrozen Olga_Owner {tail}"),
            format!("card_frozen Pia_Partner {tail}"),
            format!("card_linked Olga_Owner {tail}")
        ]
    );
    assert_eq!(entries[4].get("card"), Some(&Json::Null));
}

fn issued(b: &Bank, user: &str) -> (String, String) {
    let id = uuid();
    let made = call(
        b,
        user,
        "cards.issue",
        &format!(r#"{{"cardId":"{id}","assetId":"USDT","perAuthorizationLimit":"50"}}"#),
    )
    .ok();
    (id, text(&made, "panTail"))
}

#[test]
fn closing_a_linked_card_unlinks_it_in_the_log_with_who_closed_it() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let (card_id, _) = issued(&b, OWNER);
    call(
        &b,
        OWNER,
        "sharedPots.linkCard",
        &format!(r#"{{"spaceId":"{}","cardId":"{card_id}"}}"#, pot),
    )
    .ok();
    call(
        &b,
        OWNER,
        "cards.setStatus",
        &format!(r#"{{"cardId":"{card_id}","status":"closed"}}"#),
    )
    .ok();
    assert_eq!(shared_list(&b, OWNER).get("owned").unwrap().compact(), "[]");
    let kinds: Vec<_> = arr(&log(&b, OWNER, &pot, r#","limit":50"#).ok())
        .iter()
        .map(|e| text(e, "kind"))
        .collect();
    assert_eq!(kinds, ["card_unlinked", "card_linked"]);
    refused(
        &call(
            &b,
            OWNER,
            "sharedPots.linkCard",
            &format!(r#"{{"spaceId":"{}","cardId":"{card_id}"}}"#, pot),
        ),
        "bank.card_not_active",
        "BAD_REQUEST",
    );
}

#[test]
fn one_card_is_linked_to_one_pot_even_when_asked_twice_at_once_and_a_card_from_another_programme_is_never_linked()
 {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &joint(Some("60"), Some("2")));
    let pot = shared_pot(&b, &ledger);
    let other = created(&b, OWNER, "USDT", "Other TEST");
    let (card_id, _) = card(&db, OWNER, "card-sim");
    let link = |sp: &str, c: &str| {
        call(
            &b,
            OWNER,
            "sharedPots.linkCard",
            &format!(r#"{{"spaceId":"{sp}","cardId":"{c}"}}"#),
        )
    };
    let both: Vec<Answer> = std::thread::scope(|s| {
        let one = s.spawn(|| link(&pot, &card_id));
        let two = s.spawn(|| link(&other, &card_id));
        vec![one.join().unwrap(), two.join().unwrap()]
    });
    assert_eq!(both.iter().filter(|a| a.0 == 200).count(), 1);
    if let Some(lost) = both.iter().find(|a| a.0 != 200) {
        refused(lost, "bank.shared_pot_invalid", "BAD_REQUEST");
    }
    let (foreign, _) = card(&db, OWNER, "another-programme");
    let third = created(&b, OWNER, "USDT", "Third TEST");
    refused(
        &link(&third, &foreign),
        "bank.card_not_active",
        "BAD_REQUEST",
    );
}

#[test]
fn hands_on_a_network_contract_and_its_links_as_the_registry_publishes_them() {
    let Some(db) = db() else { return };
    let ledger = Book::default();
    let b = bank(&db, &ledger, &Owner::default());
    assert_eq!(
        call(&b, ADA, "assets.list", "").code(),
        "bank.asset_registry_unavailable"
    );
    let row = json::parse(
        r#"{"id":"TESTCOIN","kind":"crypto","precision":6,"networks":[{"networkId":"test-a","label":"TEST A","contract":"0x7e57","links":[{"label":"TEST explorer","url":"https://example.com/a"}]},{"networkId":"test-b","label":"TEST B"}],"defaultNetworkId":"test-a","allowedActions":["deposit","withdraw"],"state":"active","revision":1,"updatedAt":"2026-11-12T00:00:00.000Z"}"#,
    )
    .unwrap();
    *ledger.assets.lock().unwrap() = Some(vec![row]);
    let asset = &arr(call(&b, ADA, "assets.list", "").ok().get("assets").unwrap())[0];
    assert_eq!(
        asset.get("networks").unwrap().compact(),
        r#"[{"networkId":"test-a","label":"TEST A","contract":"0x7e57","links":[{"label":"TEST explorer","url":"https://example.com/a"}]},{"networkId":"test-b","label":"TEST B","contract":null,"links":[]}]"#
    );
}

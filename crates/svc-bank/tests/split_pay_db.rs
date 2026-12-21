//! J-pay-07 against a real database: split a bill into payment requests, payment groups and their expenses, and
//! settling up through the person-to-person send (`transfers.toUser`). Every refusal of the eleven calls is driven
//! through the door, and each money step is checked against the in-memory ledger book: only a member's own send moves
//! money, and the group's balances always add up to zero.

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
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, LedgerTx, Lookup, Lookups,
    PostFailure, TxEntry,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::ports::{
    AccountOf, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, PartyHandles,
    RecipientState, RecipientUnavailable, SecurityLock,
};
use svc_bank::transfers::{Settings, Wiring as TransfersWiring};

use support::TestDb;

const SECRET: &str = "a-bank-split-pay-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-split-pay-db-internal-secret-long-ok";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CY: &str = "33333333-3333-4333-8333-333333333333";
const DAN: &str = "44444444-4444-4444-8444-444444444444";
const NO_HANDLE: &str = "99999999-0000-4000-8000-000000000000";
const RW: &[&str] = &["bank:read", "bank:write"];
const EXPIRES: &str = "2099-12-01T00:00:00.000Z";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

type Acct = (String, String, String, String);

/// The book's balances and its journal of postings by key.
type BookState = (BTreeMap<Acct, Amount>, Vec<(String, LedgerTx)>);

#[derive(Clone, Default)]
struct Book(Arc<Mutex<BookState>>);

fn acct(a: &LedgerAccount) -> Acct {
    (
        a.owner_type.to_owned(),
        a.owner_id.clone(),
        a.asset_id.clone(),
        a.kind.to_owned(),
    )
}

fn acct_of(j: &Json) -> Acct {
    let s = |k: &str| match j.get(k) {
        Some(Json::String(v)) => v.clone(),
        other => panic!("{k}: {other:?}"),
    };
    (s("ownerType"), s("ownerId"), s("assetId"), s("kind"))
}

impl Book {
    fn fund(&self, user: &str, amount: &str) {
        let key = (
            "user".to_owned(),
            user.to_owned(),
            "USDT".to_owned(),
            "available".to_owned(),
        );
        *self.0.lock().unwrap().0.entry(key).or_default() += amt(amount);
    }
    fn available(&self, user: &str) -> String {
        let key = (
            "user".to_owned(),
            user.to_owned(),
            "USDT".to_owned(),
            "available".to_owned(),
        );
        format_amount(
            self.0
                .lock()
                .unwrap()
                .0
                .get(&key)
                .copied()
                .unwrap_or(Amount::ZERO),
        )
    }
    fn postings(&self) -> usize {
        self.0.lock().unwrap().1.len()
    }
}

impl Ledger for Book {
    fn balance(&self, a: &LedgerAccount) -> Result<Amount, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .0
            .get(&acct(a))
            .copied()
            .unwrap_or(Amount::ZERO))
    }
    fn balances(&self, owner_type: &str, owner: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .0
            .iter()
            .filter(|(k, _)| k.0 == owner_type && k.1 == owner)
            .map(|(k, v)| LedgerBalance {
                asset_id: k.2.clone(),
                kind: k.3.clone(),
                purpose: String::new(),
                amount: *v,
            })
            .collect())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Err("no registry".to_owned())
    }
    fn account_id(&self, a: &LedgerAccount) -> Result<String, String> {
        let k = acct(a);
        Ok(format!("{}:{}:{}:{}", k.0, k.1, k.2, k.3))
    }
    fn tx_by_id(&self, tx_id: &str) -> Result<Option<LedgerTx>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .1
            .iter()
            .find(|(_, t)| t.id == tx_id)
            .map(|(_, t)| t.clone()))
    }
    fn tx_by_key(&self, key: &str) -> Result<Option<LedgerTx>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .1
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, t)| t.clone()))
    }
    fn post_recipe(&self, recipe: &str, input: &Json, key: &str) -> Result<LedgerTx, PostFailure> {
        assert_eq!(
            recipe, "bankTransfer",
            "a settle-up posts only the send's own recipe"
        );
        let mut st = self.0.lock().unwrap();
        if let Some((_, t)) = st.1.iter().find(|(k, _)| k == key) {
            return Ok(t.clone());
        }
        let from = acct_of(input.get("from").unwrap());
        let to = acct_of(input.get("to").unwrap());
        let amount = match input.get("amount") {
            Some(Json::String(a)) => amt(a),
            other => panic!("amount: {other:?}"),
        };
        let held = st.0.get(&from).copied().unwrap_or(Amount::ZERO);
        if held < amount {
            return Err(PostFailure::Coded {
                code: "ledger.insufficient_funds".to_owned(),
                message: "Insufficient funds".to_owned(),
                attempts: 1,
            });
        }
        *st.0.entry(from.clone()).or_default() -= amount;
        *st.0.entry(to.clone()).or_default() += amount;
        let id = format!("tx-{}", st.1.len() + 1);
        let entry = |a: &Acct, direction: &str| TxEntry {
            account_id: format!("{}:{}:{}:{}", a.0, a.1, a.2, a.3),
            asset_id: a.2.clone(),
            direction: direction.to_owned(),
            amount,
        };
        let tx = LedgerTx {
            key: String::new(),
            id,
            posted_at: door::system_now(),
            entries: vec![entry(&from, "credit"), entry(&to, "debit")],
        };
        st.1.push((key.to_owned(), tx.clone()));
        Ok(tx)
    }
}

#[derive(Clone, Default)]
struct Identity(Arc<MemoryIdentity>);

impl RecipientState for Identity {
    fn account_of(&self, user_id: &str) -> Result<Option<AccountOf>, RecipientUnavailable> {
        self.0.account_of(user_id)
    }
}
impl SecurityLock for Identity {
    fn read(&self, user_id: &str) -> Result<LockState, Refusal> {
        SecurityLock::read(&*self.0, user_id)
    }
}
impl PartyHandles for Identity {
    fn handle_of(&self, user_id: &str) -> Result<Option<String>, HandleUnavailable> {
        self.0.handle_of(user_id)
    }
}
impl ExtraControls for Identity {
    fn read(&self, user_id: &str) -> Result<Extras, Refusal> {
        ExtraControls::read(&*self.0, user_id)
    }
}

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

struct Bank {
    door: BankDoor,
    db: TestDb,
    ledger: Book,
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let ledger = Book::default();
    let identity = Identity::default();
    for (id, h) in [(ADA, "ada"), (BOB, "bob"), (CY, "cy"), (DAN, "dan")] {
        identity.0.set_handle(id, h);
    }
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = Some(Box::new(identity));
    w.settings = Settings {
        producer: "svc-bank".to_owned(),
        ..Settings::default()
    };
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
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
        custody_layer: "on".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(ledger.clone()),
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("10".to_owned()),
            unlock_wait_hours: Some("24".to_owned()),
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables {
            account_terms: None,
            currencies: None,
            plans: None,
            fees: None,
            dormancy: None,
        },
    })
    .with_transfers(w);
    Some(Bank { door, db, ledger })
}

impl Bank {
    fn sql(&self, q: &str) {
        self.db.client().batch_execute(q).unwrap();
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
    fn terms(&self, people: i64, max: &str) {
        self.sql(&format!(
            "INSERT INTO bank.split_pay_terms (asset_id, max_people, max_amount) VALUES ('USDT', {people}, {max}) \
             ON CONFLICT (asset_id) DO UPDATE SET max_people = EXCLUDED.max_people, max_amount = EXCLUDED.max_amount"
        ));
    }
    fn primary(&self, user: &str) -> String {
        space::with(&self.db.store(), |c| space::ensure_primary(c, user, "USDT"))
            .unwrap()
            .id
    }
    fn send_terms(&self) {
        self.sql(
            "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
             VALUES ('USDT', 1000, 10000, 0) ON CONFLICT DO NOTHING",
        );
    }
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
        ("sid", Json::str("55555555-5555-4555-8555-555555555555")),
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
    fn refused(&self, code: &str) {
        let cause = self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"));
        let message = self.1.get("error").and_then(|e| e.get("message"));
        let named = matches!(cause, Some(Json::String(c)) if c == code)
            || matches!(message, Some(Json::String(m)) if m.contains(code));
        assert!(named, "{code} not in {}", self.1.compact());
    }
}

fn call(b: &Bank, user: &str, path: &str, input: &Json) -> Answer {
    let input = input.compact();
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(&input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input),
    };
    let mut headers = person(user, RW);
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = b.door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-split-pay-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn arr(j: &Json, key: &str) -> Vec<Json> {
    match j.get(key) {
        Some(Json::Array(a)) => a.clone(),
        other => panic!("{key}: {other:?}"),
    }
}

fn obj(fields: &[(&str, Json)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn people(ids: &[&str]) -> Json {
    Json::Array(
        ids.iter()
            .map(|id| obj(&[("userId", Json::str(*id))]))
            .collect(),
    )
}

fn exact(parts: &[(&str, &str)]) -> Json {
    Json::Array(
        parts
            .iter()
            .map(|(id, a)| obj(&[("userId", Json::str(*id)), ("amount", Json::str(*a))]))
            .collect(),
    )
}

fn split_input(key: &str, total: &str, mode: &str, parts: Json) -> Json {
    obj(&[
        ("idempotencyKey", Json::str(key)),
        ("assetId", Json::str("USDT")),
        ("total", Json::str(total)),
        ("mode", Json::str(mode)),
        ("parts", parts),
        ("expiresAt", Json::str(EXPIRES)),
    ])
}

fn with(j: &Json, k: &str, v: Json) -> Json {
    let Json::Object(mut f) = j.clone() else {
        panic!()
    };
    f.retain(|(key, _)| key != k);
    f.push((k.to_owned(), v));
    Json::Object(f)
}

fn split(b: &Bank, user: &str, input: &Json) -> Answer {
    call(b, user, "billSplit.create", input)
}

fn amounts(j: &Json) -> Vec<String> {
    arr(j, "parts").iter().map(|p| s(p, "amount")).collect()
}

// Catches: a split that asks someone twice on a retry, asks the payer for their own part, or whose request keys are
// random (a second request for the same share after a lost reply), and a part that never shows as paid when its
// request is paid through transfers.toUser; only a real store and the send path show the keys and the claim.
#[test]
fn j_pay_07_1_splits_a_bill_into_one_request_per_other_person_and_a_retry_asks_nobody_twice() {
    let Some(b) = bank() else {
        return;
    };
    b.terms(10, "1000");
    b.primary(ADA);
    let input = split_input(
        "dinner-2026-12-20",
        "10.00",
        "even",
        people(&[ADA, BOB, CY]),
    );
    let made = split(&b, ADA, &input).ok();
    assert_eq!(
        amounts(&made),
        ["3.34", "3.33", "3.33"],
        "the remainder goes to the first listed"
    );
    let parts = arr(&made, "parts");
    assert_eq!(s(&parts[0], "own"), "true");
    assert_eq!(
        s(&parts[0], "requestId"),
        "null",
        "the payer's own part asks nobody"
    );
    assert_eq!(s(&parts[1], "requestStatus"), "open");
    assert_eq!(s(&parts[2], "handle"), "cy");
    assert_eq!(s(&made, "outstanding"), "6.66");
    assert_eq!(s(&made, "collected"), "0");
    let id = s(&made, "splitId");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.personal_requests WHERE payee_user_id = '{ADA}' \
             AND idempotency_key IN ('split:{id}:1', 'split:{id}:2')"
        )),
        2,
        "one request each, under the split's business keys"
    );
    assert_eq!(
        b.count("SELECT (sum(amount) * 100)::int8 FROM bank.bill_split_parts"),
        1000,
        "the parts are the bill"
    );

    let again = split(&b, ADA, &input).ok();
    assert_eq!(s(&again, "splitId"), id);
    assert_eq!(
        b.count("SELECT count(*) FROM bank.personal_requests"),
        2,
        "a retry asks nobody twice"
    );
    split(&b, ADA, &with(&input, "total", Json::str("12.00"))).refused("bank.split_conflict");

    // Bob and Cy see the split they are in; Dan does not.
    assert_eq!(
        s(
            &call(
                &b,
                BOB,
                "billSplit.get",
                &obj(&[("splitId", Json::str(&id))])
            )
            .ok(),
            "splitId"
        ),
        id
    );
    call(
        &b,
        DAN,
        "billSplit.get",
        &obj(&[("splitId", Json::str(&id))]),
    )
    .refused("bank.split_not_found");
    call(
        &b,
        DAN,
        "billSplit.get",
        &obj(&[("splitId", Json::str(DAN))]),
    )
    .refused("bank.split_not_found");
    let listed = call(&b, CY, "billSplit.list", &obj(&[("limit", Json::int(10))])).ok();
    assert_eq!(arr(&listed, "splits").len(), 1);
    let none = call(&b, DAN, "billSplit.list", &obj(&[("limit", Json::int(10))])).ok();
    assert!(arr(&none, "splits").is_empty());

    // Bob pays his part the usual way: one send, through transfers.toUser, with the request's id.
    b.send_terms();
    let bob_space = b.primary(BOB);
    b.ledger.fund(BOB, "5");
    let request = s(&parts[1], "requestId");
    let paid = call(
        &b,
        BOB,
        "transfers.toUser",
        &obj(&[
            ("transferId", Json::str("pay-split-bob-1")),
            ("fromSpaceId", Json::str(&bob_space)),
            ("toUserId", Json::str(ADA)),
            ("amount", Json::str("3.33")),
            ("requestId", Json::str(&request)),
        ]),
    );
    paid.ok();
    assert_eq!(b.ledger.available(BOB), "1.67");
    assert_eq!(b.ledger.available(ADA), "3.33");
    let after = call(
        &b,
        ADA,
        "billSplit.get",
        &obj(&[("splitId", Json::str(&id))]),
    )
    .ok();
    assert_eq!(s(&arr(&after, "parts")[1], "requestStatus"), "paid");
    assert_eq!(s(&after, "collected"), "3.33");
    assert_eq!(s(&after, "outstanding"), "3.33");
}

// Catches: a split left half-made after its requests were refused or a crash, that the same call cannot finish (parts
// never asked, or asked twice); only the store's rows show the resume.
#[test]
fn a_split_whose_requests_could_not_be_made_keeps_each_refusal_and_the_same_call_again_makes_them()
{
    let Some(b) = bank() else {
        return;
    };
    b.terms(10, "1000");
    // Ada has no main account in USDT yet, so nobody can be asked to pay her: every request refuses.
    let input = split_input(
        "taxi-2026-12-20",
        "9",
        "exact",
        exact(&[(BOB, "4"), (CY, "5")]),
    );
    let first = split(&b, ADA, &input).ok();
    for p in arr(&first, "parts") {
        assert_eq!(s(&p, "requestId"), "null");
        assert_eq!(s(&p, "refusal"), "bank.recipient_cannot_receive");
    }
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_requests"), 0);
    b.primary(ADA);
    let second = split(&b, ADA, &input).ok();
    assert_eq!(s(&second, "splitId"), s(&first, "splitId"));
    for p in arr(&second, "parts") {
        assert_eq!(s(&p, "refusal"), "null");
        assert_eq!(s(&p, "requestStatus"), "open");
    }
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_requests"), 2);
    assert_eq!(b.count("SELECT count(*) FROM bank.bill_splits"), 1);
}

// Catches: a split made past the owner's limits, with none published, for a person without a handle, or already
// expired, or one that leaves rows or requests behind when refused; those checks read the store and identity.
#[test]
fn every_bad_split_is_refused_by_name_and_writes_nothing() {
    let Some(b) = bank() else {
        return;
    };
    b.primary(ADA);
    let even = |parts: &[&str]| split_input("bad-split-1", "10.00", "even", people(parts));
    split(&b, ADA, &even(&[ADA, BOB])).refused("bank.split_terms_unset");
    b.terms(3, "100");
    split(&b, ADA, &even(&[ADA, BOB, CY, DAN])).refused("bank.split_too_many_people");
    split(
        &b,
        ADA,
        &split_input("bad-split-1", "100.01", "even", people(&[ADA, BOB])),
    )
    .refused("bank.split_over_limit");
    split(&b, ADA, &even(&[ADA, NO_HANDLE])).refused("bank.split_person_unknown");
    split(
        &b,
        ADA,
        &with(
            &even(&[ADA, BOB]),
            "expiresAt",
            Json::str("2001-01-01T00:00:00Z"),
        ),
    )
    .refused("bank.personal_request_expired");
    split(
        &b,
        ADA,
        &with(&even(&[ADA, BOB]), "note", Json::str("a\u{7}b")),
    )
    .refused("bank.personal_note_invalid");
    assert_eq!(b.count("SELECT count(*) FROM bank.bill_splits"), 0);
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_requests"), 0);

    // A split names two people at least, so it always asks someone other than the payer.
    let mine_only = split_input("bad-split-2", "10", "exact", exact(&[(ADA, "10")]));
    assert_eq!(
        split(&b, ADA, &mine_only).0,
        400,
        "two parts at least, at the door"
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.bill_splits"), 0);
}

// Catches: splitting someone else's purchase, one that has not settled, one whose amount differs from the bill, or
// the same purchase twice; the source is only checked against the store's card and send records.
#[test]
fn j_pay_07_3_splits_a_past_purchase_once_and_only_one_of_your_own_that_settled() {
    let Some(b) = bank() else {
        return;
    };
    b.terms(5, "1000");
    let ada_space = b.primary(ADA);
    b.sql(&format!(
        "INSERT INTO bank.personal_transfers (transfer_id, ledger_tx_id, from_user_id, from_space_id, to_user_id, asset_id, amount, status) VALUES \
         ('bought-dinner-1', 'tx-bought-1', '{ADA}', '{ada_space}', '{DAN}', 'USDT', 24, 'posted'), \
         ('bought-dinner-2', NULL, '{ADA}', '{ada_space}', '{DAN}', 'USDT', 24, 'reserved')"
    ));
    let of = |key: &str, kind: &str, id: &str, total: &str| {
        with(
            &split_input(key, total, "even", people(&[ADA, BOB, CY])),
            "source",
            obj(&[("kind", Json::str(kind)), ("id", Json::str(id))]),
        )
    };
    split(
        &b,
        ADA,
        &of("past-split-1", "transfer", "bought-dinner-1", "25"),
    )
    .refused("bank.split_source_mismatch");
    split(
        &b,
        BOB,
        &of("past-split-1", "transfer", "bought-dinner-1", "24"),
    )
    .refused("bank.split_source_not_found");
    split(
        &b,
        ADA,
        &of("past-split-1", "transfer", "bought-dinner-2", "24"),
    )
    .refused("bank.split_source_unsettled");
    split(
        &b,
        ADA,
        &of("past-split-1", "transfer", "no-such-send", "24"),
    )
    .refused("bank.split_source_not_found");
    split(&b, ADA, &of("past-split-1", "card", CY, "24")).refused("bank.split_source_not_found");
    split(&b, ADA, &of("past-split-1", "card", "not-a-guid", "24"))
        .refused("bank.split_source_not_found");
    assert_eq!(b.count("SELECT count(*) FROM bank.bill_splits"), 0);

    let made = split(
        &b,
        ADA,
        &of("past-split-1", "transfer", "bought-dinner-1", "24.00"),
    )
    .ok();
    assert_eq!(amounts(&made), ["8", "8", "8"]);
    assert_eq!(
        s(&made.get("source").unwrap().clone(), "id"),
        "bought-dinner-1"
    );
    split(
        &b,
        ADA,
        &of("past-split-2", "transfer", "bought-dinner-1", "24.00"),
    )
    .refused("bank.split_source_used");
    assert_eq!(b.count("SELECT count(*) FROM bank.bill_splits"), 1);
}

fn group(b: &Bank, user: &str, key: &str, name: &str, members: &[&str]) -> Answer {
    call(
        b,
        user,
        "paymentGroup.create",
        &obj(&[
            ("idempotencyKey", Json::str(key)),
            ("name", Json::str(name)),
            ("assetId", Json::str("USDT")),
            (
                "memberUserIds",
                Json::Array(members.iter().map(|m| Json::str(*m)).collect()),
            ),
        ]),
    )
}

fn expense(
    b: &Bank,
    user: &str,
    gid: &str,
    key: &str,
    paid_by: &str,
    amount: &str,
    parts: Json,
) -> Answer {
    call(
        b,
        user,
        "paymentGroup.expense.add",
        &obj(&[
            ("groupId", Json::str(gid)),
            ("idempotencyKey", Json::str(key)),
            ("paidByUserId", Json::str(paid_by)),
            ("amount", Json::str(amount)),
            ("mode", Json::str("even")),
            ("parts", parts),
        ]),
    )
}

fn balances(b: &Bank, user: &str, gid: &str) -> Json {
    call(
        b,
        user,
        "paymentGroup.balances",
        &obj(&[("groupId", Json::str(gid))]),
    )
    .ok()
}

fn balance_of(j: &Json, user: &str) -> String {
    arr(j, "members")
        .iter()
        .find(|m| s(m, "userId") == user)
        .map(|m| s(m, "balance"))
        .unwrap()
}

fn sum_of_balances(j: &Json) -> Amount {
    arr(j, "members")
        .iter()
        .map(|m| amt(&s(m, "balance")))
        .sum()
}

// Catches: a non-member reading or changing a group (its balances, expenses or members), a group past the owner's cap,
// an expense naming a non-member, and a retried create or expense written twice; membership lives in the store.
#[test]
fn j_pay_07_4_5_a_group_keeps_its_members_and_expenses_and_only_members_see_it() {
    let Some(b) = bank() else {
        return;
    };
    group(&b, ADA, "flat-2026", "Flat", &[BOB]).refused("bank.split_terms_unset");
    b.terms(3, "500");
    group(&b, ADA, "flat-2026", "  ", &[BOB]).refused("bank.pay_group_name_invalid");
    group(&b, ADA, "flat-2026", "Fl\u{7}at", &[BOB]).refused("bank.pay_group_name_invalid");
    group(&b, ADA, "flat-2026", "Flat", &[BOB, CY, DAN]).refused("bank.split_too_many_people");
    group(&b, ADA, "flat-2026", "Flat", &[NO_HANDLE]).refused("bank.split_person_unknown");
    assert_eq!(b.count("SELECT count(*) FROM bank.pay_groups"), 0);

    let g = group(&b, ADA, "flat-2026", "Flat", &[BOB, BOB, ADA]).ok();
    let gid = s(&g, "groupId");
    assert_eq!(
        arr(&g, "members")
            .iter()
            .map(|m| s(m, "handle"))
            .collect::<Vec<_>>(),
        ["ada", "bob"],
        "the creator first; nobody twice"
    );
    assert_eq!(
        s(&group(&b, ADA, "flat-2026", "Flat", &[BOB]).ok(), "groupId"),
        gid
    );
    group(&b, ADA, "flat-2026", "House", &[BOB]).refused("bank.pay_group_conflict");

    let by_id = obj(&[("groupId", Json::str(&gid))]);
    call(&b, CY, "paymentGroup.get", &by_id).refused("bank.pay_group_not_found");
    call(&b, CY, "paymentGroup.balances", &by_id).refused("bank.pay_group_not_found");
    call(&b, CY, "paymentGroup.leave", &by_id).refused("bank.pay_group_not_found");
    call(
        &b,
        CY,
        "paymentGroup.expense.list",
        &obj(&[("groupId", Json::str(&gid)), ("limit", Json::int(5))]),
    )
    .refused("bank.pay_group_not_found");
    expense(&b, CY, &gid, "groceries-1", ADA, "10", people(&[ADA, BOB]))
        .refused("bank.pay_group_not_found");
    call(
        &b,
        CY,
        "paymentGroup.addMembers",
        &obj(&[
            ("groupId", Json::str(&gid)),
            ("userIds", Json::Array(vec![Json::str(CY)])),
        ]),
    )
    .refused("bank.pay_group_not_found");
    assert_eq!(
        s(&call(&b, BOB, "paymentGroup.get", &by_id).ok(), "name"),
        "Flat"
    );
    assert_eq!(
        arr(
            &call(
                &b,
                BOB,
                "paymentGroup.list",
                &obj(&[("limit", Json::int(5))])
            )
            .ok(),
            "groups"
        )
        .len(),
        1
    );

    let add = |who: &[&str]| {
        call(
            &b,
            BOB,
            "paymentGroup.addMembers",
            &obj(&[
                ("groupId", Json::str(&gid)),
                (
                    "userIds",
                    Json::Array(who.iter().map(|w| Json::str(*w)).collect()),
                ),
            ]),
        )
    };
    add(&[NO_HANDLE]).refused("bank.split_person_unknown");
    add(&[CY, DAN]).refused("bank.pay_group_full");
    let three = add(&[CY, ADA]).ok();
    assert_eq!(arr(&three, "members").len(), 3);
    assert_eq!(
        arr(&add(&[CY]).ok(), "members").len(),
        3,
        "adding a member twice changes nothing"
    );

    expense(&b, ADA, &gid, "groceries-1", DAN, "30", people(&[ADA, BOB]))
        .refused("bank.pay_group_not_member");
    expense(&b, ADA, &gid, "groceries-1", ADA, "30", people(&[ADA, DAN]))
        .refused("bank.pay_group_not_member");
    expense(
        &b,
        ADA,
        &gid,
        "groceries-1",
        ADA,
        "500.01",
        people(&[ADA, BOB]),
    )
    .refused("bank.split_over_limit");
    expense(
        &b,
        ADA,
        &gid,
        "groceries-1",
        ADA,
        "0.01",
        people(&[ADA, BOB]),
    )
    .refused("bank.split_part_zero");
    let e = expense(
        &b,
        BOB,
        &gid,
        "groceries-1",
        ADA,
        "30.00",
        people(&[ADA, BOB, CY]),
    )
    .ok();
    assert_eq!(amounts(&e), ["10", "10", "10"]);
    assert_eq!(
        s(
            &expense(
                &b,
                BOB,
                &gid,
                "groceries-1",
                ADA,
                "30.00",
                people(&[ADA, BOB, CY])
            )
            .ok(),
            "expenseId"
        ),
        s(&e, "expenseId")
    );
    expense(
        &b,
        BOB,
        &gid,
        "groceries-1",
        ADA,
        "31.00",
        people(&[ADA, BOB, CY]),
    )
    .refused("bank.pay_group_expense_conflict");
    let listed = call(
        &b,
        CY,
        "paymentGroup.expense.list",
        &obj(&[("groupId", Json::str(&gid)), ("limit", Json::int(5))]),
    )
    .ok();
    assert_eq!(arr(&listed, "expenses").len(), 1);
    assert_eq!(b.count("SELECT count(*) FROM bank.pay_group_expenses"), 1);
    assert_eq!(
        b.ledger.postings(),
        0,
        "keeping a group's books moves no money"
    );
}

// Catches: a settlement counted twice on a retried send, a stranger's send with the group's reference counted, a
// member leaving while owing, or balances that stop adding up to zero after real sends; only the send path and the
// store together show what was counted.
#[test]
fn j_pay_07_6_settling_up_is_a_members_own_send_counted_once_and_the_balances_always_add_up_to_zero()
 {
    let Some(b) = bank() else {
        return;
    };
    b.terms(4, "500");
    b.send_terms();
    let gid = s(
        &group(&b, ADA, "trip-2026", "Trip", &[BOB, CY]).ok(),
        "groupId",
    );
    expense(
        &b,
        ADA,
        &gid,
        "hotel-bill-1",
        ADA,
        "30.00",
        people(&[ADA, BOB, CY]),
    )
    .ok();
    expense(
        &b,
        CY,
        &gid,
        "taxi-ride-1",
        CY,
        "0.10",
        people(&[ADA, BOB, CY]),
    )
    .ok();

    let before = balances(&b, BOB, &gid);
    assert_eq!(balance_of(&before, ADA), "19.96");
    assert_eq!(balance_of(&before, BOB), "-10.03");
    assert_eq!(balance_of(&before, CY), "-9.93");
    assert_eq!(sum_of_balances(&before), Amount::ZERO);
    assert_eq!(s(&before, "settled"), "false");
    let mine = arr(&before, "mine");
    assert_eq!(mine.len(), 1, "Bob owes only Ada");
    assert_eq!(s(&mine[0], "toUserId"), ADA);
    assert_eq!(s(&mine[0], "amount"), "10.03");
    assert_eq!(s(&mine[0], "reference"), format!("group:{gid}"));
    let transfer_id = s(&mine[0], "transferId");
    assert_eq!(transfer_id, format!("gs:{gid}:1:0:1"));

    // A send with the group's reference from someone outside the group counts nothing.
    let dan_space = b.primary(DAN);
    b.primary(ADA);
    b.ledger.fund(DAN, "50");
    call(
        &b,
        DAN,
        "transfers.toUser",
        &obj(&[
            ("transferId", Json::str("dan-not-a-member-1")),
            ("fromSpaceId", Json::str(&dan_space)),
            ("toUserId", Json::str(ADA)),
            ("amount", Json::str("5")),
            ("reference", Json::str(format!("group:{gid}"))),
        ]),
    )
    .ok();
    assert_eq!(balance_of(&balances(&b, ADA, &gid), ADA), "19.96");

    // Bob settles with the plan's own send, through the person-to-person path, twice: the retry moves nothing more.
    let bob_space = b.primary(BOB);
    b.ledger.fund(BOB, "20");
    let settle = obj(&[
        ("transferId", Json::str(&transfer_id)),
        ("fromSpaceId", Json::str(&bob_space)),
        ("toUserId", Json::str(ADA)),
        ("amount", Json::str("10.03")),
        ("reference", Json::str(format!("group:{gid}"))),
    ]);
    call(&b, BOB, "transfers.toUser", &settle).ok();
    call(&b, BOB, "transfers.toUser", &settle).ok();
    assert_eq!(b.ledger.available(BOB), "9.97");
    let after = balances(&b, CY, &gid);
    assert_eq!(balance_of(&after, BOB), "0");
    assert_eq!(balance_of(&after, ADA), "9.93");
    assert_eq!(sum_of_balances(&after), Amount::ZERO);
    let plan = arr(&after, "plan");
    assert_eq!(plan.len(), 1);
    assert_eq!(
        (s(&plan[0], "fromUserId"), s(&plan[0], "amount")),
        (CY.to_owned(), "9.93".to_owned())
    );
    assert!(arr(&balances(&b, BOB, &gid), "mine").is_empty());

    // Cy cannot leave owing; Bob, square, can, and then the group is closed to him.
    let by_id = obj(&[("groupId", Json::str(&gid))]);
    call(&b, CY, "paymentGroup.leave", &by_id).refused("bank.pay_group_balance_open");
    let left = call(&b, BOB, "paymentGroup.leave", &by_id).ok();
    assert!(
        arr(&left, "members")
            .iter()
            .any(|m| s(m, "userId") == BOB && s(m, "left") == "true")
    );
    call(&b, BOB, "paymentGroup.get", &by_id).refused("bank.pay_group_not_found");
    expense(&b, ADA, &gid, "dinner-1", ADA, "10", people(&[ADA, BOB]))
        .refused("bank.pay_group_not_member");

    // Cy settles; the group is square, and everyone's balance is still there to read.
    let cy_space = b.primary(CY);
    b.ledger.fund(CY, "10");
    let cy_send = arr(&balances(&b, CY, &gid), "mine")[0].clone();
    call(
        &b,
        CY,
        "transfers.toUser",
        &obj(&[
            ("transferId", Json::str(s(&cy_send, "transferId"))),
            ("fromSpaceId", Json::str(&cy_space)),
            ("toUserId", Json::str(s(&cy_send, "toUserId"))),
            ("amount", Json::str(s(&cy_send, "amount"))),
            ("reference", Json::str(s(&cy_send, "reference"))),
        ]),
    )
    .ok();
    let square = balances(&b, ADA, &gid);
    assert_eq!(s(&square, "settled"), "true");
    assert!(
        arr(&square, "members")
            .iter()
            .all(|m| s(m, "balance") == "0")
    );
    assert_eq!(
        b.ledger.available(ADA),
        "24.96",
        "Dan's 5, Bob's 10.03 and Cy's 9.93, nothing else"
    );
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    dead_code,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::sync::Arc;

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::db::Store;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, LedgerTx, Lookup, Lookups,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::Wiring as TransfersWiring;
use svc_bank::transfers::ports::{
    AccountOf, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, PartyHandles,
    RecipientState, RecipientUnavailable, SecurityLock,
};

use support::{EmptyLedger, Money, TestDb};

const SECRET: &str = "a-bank-withdrawal-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-withdrawal-db-internal-secret-long-enough";
const USER_A: &str = "11111111-1111-4111-8111-111111111111";
const USER_B: &str = "22222222-2222-4222-8222-222222222222";
const ADA: &str = USER_A;
const BOB: &str = USER_B;
const CARA: &str = "33333333-3333-4333-8333-333333333333";
const NO_SUCH_USER: &str = "99999999-0000-4000-8000-000000000000";
const W1: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const W2: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

thread_local! {
    static CLOCK: Cell<i64> = const { Cell::new(0) };
}

fn clock() -> Instant {
    let at = CLOCK.with(Cell::get);
    if at == 0 {
        door::system_now()
    } else {
        Instant(at)
    }
}

fn at(iso: &str) -> i64 {
    js_date(iso).unwrap().0
}

fn set_now(ms: i64) {
    CLOCK.with(|n| n.set(ms));
}

/// Our ledger, empty but for one posting that already stands under a withdrawal's key.
struct AlreadyBooked(String);

impl Ledger for AlreadyBooked {
    fn balance(&self, _: &LedgerAccount) -> Result<Amount, String> {
        Ok(Amount::ZERO)
    }
    fn balances(&self, _: &str, _: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(Vec::new())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Ok(Vec::new())
    }
    fn tx_by_key(&self, key: &str) -> Result<Option<LedgerTx>, String> {
        Ok((key == self.0).then(|| LedgerTx {
            key: key.to_owned(),
            id: "tx-1".to_owned(),
            posted_at: clock(),
            entries: Vec::new(),
        }))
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
    fn read(&self, user_id: &str) -> Result<LockState, svc_bank::errors::Refusal> {
        SecurityLock::read(&*self.0, user_id)
    }
}
impl PartyHandles for Identity {
    fn handle_of(&self, user_id: &str) -> Result<Option<String>, HandleUnavailable> {
        self.0.handle_of(user_id)
    }
}
impl ExtraControls for Identity {
    fn read(&self, user_id: &str) -> Result<Extras, svc_bank::errors::Refusal> {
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

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

struct Bank {
    door: BankDoor,
    db: TestDb,
    identity: Identity,
}

fn partner_wiring(held: &[&str]) -> PartnerWiring {
    PartnerWiring {
        partner: Some(support::partner_of(held)),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    }
}

fn spaces_wiring(ledger: Box<dyn Ledger>) -> SpacesWiring {
    SpacesWiring {
        ledger,
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("20".to_owned()),
            unlock_wait_hours: Some("24".to_owned()),
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    }
}

fn transfers_wiring(identity: &Identity) -> TransfersWiring {
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = Some(Box::new(identity.clone()));
    w
}

fn door_for(
    db: &TestDb,
    ledger: Box<dyn Ledger>,
    identity: &Identity,
    partner: PartnerWiring,
) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: clock,
        store: db.store(),
    })
    .unwrap()
    .with_partner(partner)
    .with_spaces(spaces_wiring(ledger))
    .with_transfers(transfers_wiring(identity))
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let identity = Identity::default();
    let door = door_for(&db, Box::new(EmptyLedger), &identity, partner_wiring(&[]));
    Some(Bank { door, db, identity })
}

impl Bank {
    /// The same bank and database behind another partner and another ledger.
    fn with(&self, partner: PartnerWiring, ledger: Box<dyn Ledger>) -> BankDoor {
        door_for(&self.db, ledger, &self.identity, partner)
    }
    fn store(&self) -> Store {
        self.db.store()
    }
    fn sql(&self, q: &str) -> Result<u64, String> {
        self.db.client().execute(q, &[]).map_err(|e| e.to_string())
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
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
    fn wire_shape(&self) -> String {
        format!(
            "{} {} {} {}",
            self.0,
            self.trpc(),
            self.1
                .get("error")
                .and_then(|e| e.get("data"))
                .and_then(|d| d.get("cause"))
                .map_or("none".to_owned(), Json::compact),
            self.message()
        )
    }
}

fn send(
    door: &BankDoor,
    path: &str,
    input: Option<&str>,
    mut headers: Vec<(String, String)>,
) -> Answer {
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
    let res = door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-transfers-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn call_on(door: &BankDoor, user: &str, path: &str, input: &str) -> Answer {
    send(
        door,
        path,
        (!input.is_empty()).then_some(input),
        person(user),
    )
}

fn signed(service: &str, body: &str) -> Vec<(String, String)> {
    s2s::legacy_headers(service, INTERNAL, body, clock().0.div_euclid(1000)).unwrap()
}

fn text(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn primary(b: &Bank, user: &str, asset: &str) -> String {
    space::with(&b.store(), |c| space::ensure_primary(c, user, asset))
        .unwrap()
        .id
}

fn withdrawal(id: &str) -> String {
    format!(
        r#"{{"transferId":"withdraw:{id}","fromUserId":"{ADA}","toUserId":"{BOB}","assetId":"USDT","amount":"20"}}"#
    )
}

fn settle(door: &BankDoor, body: &str, service: Option<&str>) -> Answer {
    send(
        door,
        "transfers.settleWithdrawal",
        Some(body),
        service.map_or_else(Vec::new, |s| signed(s, body)),
    )
}

fn refused(code: &str) -> Json {
    Json::obj([("state", Json::str("refused")), ("code", Json::str(code))])
}

#[test]
fn a_withdrawal_to_another_person_is_refused_and_nothing_is_kept_or_moved() {
    let Some(b) = bank() else { return };
    let body = withdrawal(W1);
    for _ in 0..2 {
        assert_eq!(
            settle(&b.door, &body, Some("svc-pay")).ok(),
            refused("bank.no_partner_bank")
        );
    }
    let at_partner = b.with(partner_wiring(&[ADA, BOB]), Box::new(EmptyLedger));
    Money(at_partner.partner().partner.as_ref().unwrap()).fund(ADA, None, "USDT", "100");
    assert_eq!(
        settle(&at_partner, &body, Some("svc-pay")).ok(),
        refused("bank.partner_path_not_built")
    );
    assert_eq!(
        Money(at_partner.partner().partner.as_ref().unwrap()).posts(),
        0
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_transfers"), 0);
}

#[test]
fn a_withdrawal_our_ledger_already_booked_is_never_called_refused() {
    let Some(b) = bank() else { return };
    let door = b.with(
        partner_wiring(&[]),
        Box::new(AlreadyBooked(format!("bank.transfer.p2p:withdraw:{W1}:0"))),
    );
    let known = settle(&door, &withdrawal(W1), Some("svc-pay"));
    assert_eq!(known.0, 500, "{}", known.1.compact());
    assert_eq!(
        settle(&door, &withdrawal(W2), Some("svc-pay")).ok(),
        refused("bank.no_partner_bank")
    );
}

#[test]
fn serves_svc_pay_only_another_service_is_forbidden_and_no_service_is_unauthorized() {
    let Some(b) = bank() else { return };
    let body = withdrawal(W1);
    assert_eq!(
        settle(&b.door, &body, Some("svc-trade")).trpc(),
        "FORBIDDEN"
    );
    assert_eq!(settle(&b.door, &body, None).trpc(), "UNAUTHORIZED");
}

#[test]
fn transfers_to_user_with_a_note_writes_no_bank_transfer_messages_row() {
    let Some(b) = bank() else { return };
    let door = b.with(partner_wiring(&[ADA, BOB]), Box::new(EmptyLedger));
    Money(door.partner().partner.as_ref().unwrap()).fund(ADA, None, "USDT", "100");
    let from = primary(&b, ADA, "USDT");
    primary(&b, BOB, "USDT");
    b.sql(
        "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
         VALUES ('USDT', 1000, 10000, 0) ON CONFLICT DO NOTHING",
    )
    .unwrap();
    let sent = call_on(
        &door,
        ADA,
        "transfers.toUser",
        &format!(
            r#"{{"transferId":"touser-note-01","fromSpaceId":"{from}","toUserId":"{BOB}","amount":"4","note":"personal hello","reference":"INV-1"}}"#
        ),
    )
    .ok();
    assert_eq!(text(&sent, "note"), "personal hello");
    assert_eq!(text(&sent, "reference"), "INV-1");
    assert_eq!(b.count("SELECT count(*) FROM bank.transfer_messages"), 0);
    let rows = b
        .db
        .client()
        .query(
            "SELECT note, reference FROM bank.personal_transfers WHERE transfer_id = 'touser-note-01'",
            &[],
        )
        .unwrap();
    let stored: Vec<(Option<String>, Option<String>)> =
        rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    assert_eq!(
        stored,
        vec![(Some("personal hello".to_owned()), Some("INV-1".to_owned()))]
    );
}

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

use service_kit::edge::{self, Principal};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::db::Store;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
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
use svc_bank::transfers::personal::POST_IN_FLIGHT_BOUND_MS;
use svc_bank::transfers::ports::{
    AccountOf, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, NoBus,
    PartyHandles, RecipientState, RecipientUnavailable, SecurityLock,
};
use svc_bank::transfers::refunds::{self, Issue};
use svc_bank::transfers::{self, Settings, Wiring as TransfersWiring};

use support::TestDb;

const SECRET: &str = "a-bank-refund-db-edge-secret-long-enough-ok";
const INTERNAL: &str = "a-bank-refund-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CY: &str = "33333333-3333-4333-8333-333333333333";
const RW: &[&str] = &["bank:read", "bank:write"];
const SEND: &str = "send-refund-0001";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

type Acct = (String, String, String, String);

#[derive(Default)]
struct BookState {
    balances: BTreeMap<Acct, Amount>,
    journal: Vec<(String, LedgerTx)>,
    poison: Option<(String, String, u32)>,
    lose_reply: Option<String>,
    hide: Option<String>,
}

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

fn acct_id(a: &Acct) -> String {
    format!("acct:{}:{}:{}:{}", a.0, a.1, a.2, a.3)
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
        *self.0.lock().unwrap().balances.entry(key).or_default() += amt(amount);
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
                .balances
                .get(&key)
                .copied()
                .unwrap_or(Amount::ZERO),
        )
    }
    fn keys(&self, prefix: &str) -> Vec<String> {
        self.0
            .lock()
            .unwrap()
            .journal
            .iter()
            .map(|(k, _)| k.clone())
            .filter(|k| k.starts_with(prefix))
            .collect()
    }
    fn refunded_in_ledger(&self, transfer_id: &str) -> Amount {
        let st = self.0.lock().unwrap();
        st.journal
            .iter()
            .filter(|(k, _)| {
                k.starts_with(&format!("bank.transfer.p2p:{transfer_id}:")) && !k.ends_with(":0")
            })
            .map(|(_, t)| t.entries[0].amount)
            .sum()
    }
    fn total(&self) -> String {
        format_amount(self.0.lock().unwrap().balances.values().sum())
    }
    fn poison(&self, prefix: &str, code: &str, attempts: u32) {
        self.0.lock().unwrap().poison = Some((prefix.to_owned(), code.to_owned(), attempts));
    }
    fn cure(&self) {
        self.0.lock().unwrap().poison = None;
    }
    fn lose_reply(&self, prefix: &str) {
        self.0.lock().unwrap().lose_reply = Some(prefix.to_owned());
    }
    fn hide(&self, prefix: Option<&str>) {
        self.0.lock().unwrap().hide = prefix.map(str::to_owned);
    }
}

impl Ledger for Book {
    fn balance(&self, a: &LedgerAccount) -> Result<Amount, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .balances
            .get(&acct(a))
            .copied()
            .unwrap_or(Amount::ZERO))
    }
    fn balances(&self, owner_type: &str, owner: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .balances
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
        Ok(acct_id(&acct(a)))
    }
    fn tx_by_id(&self, tx_id: &str) -> Result<Option<LedgerTx>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .journal
            .iter()
            .find(|(_, t)| t.id == tx_id)
            .map(|(_, t)| t.clone()))
    }
    fn tx_by_key(&self, key: &str) -> Result<Option<LedgerTx>, String> {
        let st = self.0.lock().unwrap();
        if st.hide.as_deref().is_some_and(|p| key.starts_with(p)) {
            return Ok(None);
        }
        Ok(st
            .journal
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, t)| t.clone()))
    }
    fn post_recipe(&self, recipe: &str, input: &Json, key: &str) -> Result<LedgerTx, PostFailure> {
        assert_eq!(recipe, "bankTransfer", "a refund posts only bankTransfer");
        let mut st = self.0.lock().unwrap();
        if let Some((p, code, attempts)) = &st.poison
            && key.starts_with(p.as_str())
        {
            return Err(PostFailure::Coded {
                code: code.clone(),
                message: format!("{code}: LOCAL TEST"),
                attempts: *attempts,
            });
        }
        if let Some((_, t)) = st.journal.iter().find(|(k, _)| k == key) {
            return Ok(t.clone());
        }
        let from = acct_of(input.get("from").unwrap());
        let to = acct_of(input.get("to").unwrap());
        let amount = match input.get("amount") {
            Some(Json::String(a)) => amt(a),
            other => panic!("amount: {other:?}"),
        };
        let held = st.balances.get(&from).copied().unwrap_or(Amount::ZERO);
        if held < amount {
            return Err(PostFailure::Coded {
                code: "ledger.insufficient_funds".to_owned(),
                message: "Insufficient funds: LOCAL TEST".to_owned(),
                attempts: 1,
            });
        }
        *st.balances.entry(from.clone()).or_default() -= amount;
        *st.balances.entry(to.clone()).or_default() += amount;
        let tx = LedgerTx {
            key: String::new(),
            id: format!("tx-{}", st.journal.len() + 1),
            posted_at: door::system_now(),
            entries: vec![
                TxEntry {
                    account_id: acct_id(&from),
                    asset_id: from.2.clone(),
                    direction: "credit".to_owned(),
                    amount,
                },
                TxEntry {
                    account_id: acct_id(&to),
                    asset_id: to.2.clone(),
                    direction: "debit".to_owned(),
                    amount,
                },
            ],
        };
        st.journal.push((key.to_owned(), tx.clone()));
        if st.lose_reply.as_deref().is_some_and(|p| key.starts_with(p)) {
            st.lose_reply = None;
            return Err(PostFailure::Unknown("timeout: LOCAL TEST".to_owned()));
        }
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

fn partner_wiring(custody_layer: &str) -> PartnerWiring {
    PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        custody_layer: custody_layer.to_owned(),
        cash_legs: None,
        pay_in: None,
    }
}

fn spaces_wiring(ledger: &Book) -> SpacesWiring {
    SpacesWiring {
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
    }
}

fn transfers_wiring(identity: &Identity) -> TransfersWiring {
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = Some(Box::new(identity.clone()));
    w.bus = Box::new(NoBus);
    w.settings = Settings {
        producer: "svc-bank".to_owned(),
        ..Settings::default()
    };
    w
}

struct Bank {
    door: BankDoor,
    db: TestDb,
    ledger: Book,
    identity: Identity,
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let ledger = Book::default();
    let identity = Identity::default();
    identity.0.set_handle(ADA, "ada");
    identity.0.set_handle(BOB, "bob");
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
    .with_partner(partner_wiring("on"))
    .with_spaces(spaces_wiring(&ledger))
    .with_transfers(transfers_wiring(&identity));
    Some(Bank {
        door,
        db,
        ledger,
        identity,
    })
}

impl Bank {
    fn store(&self) -> Store {
        self.db.store()
    }
    fn sql(&self, q: &str) {
        self.db.client().execute(q, &[]).unwrap();
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
    fn with<T>(
        &self,
        custody_layer: &str,
        now: Option<Instant>,
        f: impl FnOnce(&transfers::Deps<'_>) -> T,
    ) -> T {
        let partner = partner_wiring(custody_layer);
        let spaces = spaces_wiring(&self.ledger);
        let w = transfers_wiring(&self.identity);
        let store = self.store();
        let custody = partner.custody(&store);
        f(&transfers::Deps {
            store: &store,
            ledger: &self.ledger,
            custody: &custody,
            partner: &partner,
            spaces: &spaces,
            w: &w,
            now: now.unwrap_or_else(door::system_now),
        })
    }
    fn primary(&self, user: &str) -> String {
        space::with(&self.store(), |c| space::ensure_primary(c, user, "USDT"))
            .unwrap()
            .id
    }
    fn paid(&self, amount: &str) -> String {
        let from = self.primary(ADA);
        self.primary(BOB);
        self.ledger.fund(ADA, "100");
        self.sql(
            "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
             VALUES ('USDT', 1000, 10000, 0) ON CONFLICT DO NOTHING",
        );
        let sent = call(
            self,
            ADA,
            "transfers.toUser",
            &format!(
                r#"{{"transferId":"{SEND}","fromSpaceId":"{from}","toUserId":"{BOB}","amount":"{amount}"}}"#
            ),
        );
        sent.ok();
        SEND.to_owned()
    }
}

fn person(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(RW.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("44444444-4444-4444-8444-444444444444")),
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
        let data = self.1.get("error").and_then(|e| e.get("data"));
        match data
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"))
            .or_else(|| data.and_then(|d| d.get("intafacedCode")))
        {
            Some(Json::String(c)) => c.clone(),
            _ => format!("no code: {}", self.1.compact()),
        }
    }
    fn refused(&self, code: &str) {
        assert_ne!(self.0, 200, "{code} expected, got {}", self.1.compact());
        assert_eq!(self.code(), code, "{}", self.1.compact());
    }
}

fn call(b: &Bank, user: &str, path: &str, input: &str) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input.to_owned()),
    };
    let headers = person(user);
    let res = b.door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-refund-db",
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

fn issue(b: &Bank, user: &str, seq: i64, amount: &str) -> Answer {
    call(
        b,
        user,
        "personalRefund.issue",
        &format!(r#"{{"transferId":"{SEND}","sequence":{seq},"amount":"{amount}"}}"#),
    )
}

fn issue_for(b: &Bank, user: &str, seq: i64, amount: &str, ask_id: &str) -> Answer {
    call(
        b,
        user,
        "personalRefund.issue",
        &format!(
            r#"{{"transferId":"{SEND}","sequence":{seq},"amount":"{amount}","askId":"{ask_id}"}}"#
        ),
    )
}

fn payment(b: &Bank, user: &str) -> Json {
    call(
        b,
        user,
        "personalRefund.forTransfer",
        &format!(r#"{{"transferId":"{SEND}"}}"#),
    )
    .ok()
}

fn ask_for(b: &Bank, amount: Option<&str>, key: &str) -> Answer {
    let amount = amount.map_or(String::new(), |a| format!(r#","amount":"{a}""#));
    call(
        b,
        ADA,
        "personalRefund.ask",
        &format!(r#"{{"transferId":"{SEND}"{amount},"idempotencyKey":"{key}"}}"#),
    )
}

fn principal(user: &str) -> Principal {
    Principal {
        user_id: user.to_owned(),
        scopes: RW.iter().map(|s| (*s).to_owned()).collect(),
        tier: "full".to_owned(),
        mfa: true,
        kid: None,
        sub_account: None,
        sid: "44444444-4444-4444-8444-444444444444".to_owned(),
        fam: None,
        dev: None,
    }
}

fn reserved(b: &Bank) -> i64 {
    b.count("SELECT count(*) FROM bank.personal_refunds WHERE status = 'reserved'")
}

// Catches: a refund posted under the send's own key or a fresh one on each retry, so the sender is paid back twice or
// the send is overwritten; only the ledger's journal of keys after a real post shows it.
#[test]
fn a_recipient_refunds_in_full_and_the_money_goes_back_once() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    assert_eq!(b.ledger.available(BOB), "10");
    let before = b.ledger.total();

    let r = issue(&b, BOB, 1, "10").ok();
    assert_eq!(s(&r, "status"), "completed");
    assert_eq!(s(&r, "refundId"), format!("refund:{id}:1"));
    assert_eq!(s(&r, "sequence"), "1");
    assert_eq!(b.ledger.available(ADA), "100");
    assert_eq!(b.ledger.available(BOB), "0");
    assert_eq!(b.ledger.total(), before);
    assert_eq!(
        b.ledger.keys(&format!("bank.transfer.p2p:{id}:")),
        vec![
            format!("bank.transfer.p2p:{id}:0"),
            format!("bank.transfer.p2p:{id}:1")
        ]
    );

    let again = issue(&b, BOB, 1, "10").ok();
    assert_eq!(again, r, "a retry answers the same refund");
    assert_eq!(b.ledger.keys(&format!("bank.transfer.p2p:{id}:")).len(), 2);
    assert_eq!(b.ledger.available(ADA), "100");

    for user in [ADA, BOB] {
        let p = payment(&b, user);
        assert_eq!(s(&p, "state"), "refunded");
        assert_eq!(s(&p, "refunded"), "10");
        assert_eq!(s(&p, "refundable"), "0");
        assert_eq!(s(&p, "confirming"), "0");
        assert_eq!(s(&p, "nextSequence"), "2");
        assert_eq!(s(&p, "blocker"), "null");
    }
    assert_eq!(s(&payment(&b, ADA), "role"), "sender");
    assert_eq!(s(&payment(&b, BOB), "role"), "recipient");
    issue(&b, BOB, 2, "0.01").refused("bank.personal_refund_nothing_left");
}

// Catches: a refund that takes more than is left of the payment, skips a refund number, or reuses one on other terms;
// the cap is read under the payment's lock from rows only Postgres holds.
#[test]
fn partial_refunds_add_up_to_what_was_received_and_never_past_it() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");

    assert_eq!(s(&issue(&b, BOB, 1, "4").ok(), "status"), "completed");
    let p = payment(&b, ADA);
    assert_eq!(s(&p, "state"), "partly_refunded");
    assert_eq!(s(&p, "refunded"), "4");
    assert_eq!(s(&p, "refundable"), "6");

    issue(&b, BOB, 2, "6.000000000000000001").refused("bank.personal_refund_exceeds_received");
    issue(&b, BOB, 3, "1").refused("bank.personal_refund_sequence");
    issue(&b, BOB, 1, "5").refused("bank.personal_refund_conflict");
    issue(&b, BOB, 2, "0").refused("bank.validation_failed");
    assert_eq!(b.ledger.available(ADA), "94");

    issue(&b, BOB, 2, "6").ok();
    let p = payment(&b, BOB);
    assert_eq!(s(&p, "state"), "refunded");
    assert_eq!(s(&p, "refunded"), "10");
    assert_eq!(b.ledger.refunded_in_ledger(&id), amt("10"));
    assert_eq!(b.ledger.available(ADA), "100");
    issue(&b, BOB, 3, "0.000000000000000001").refused("bank.personal_refund_nothing_left");
}

// Catches: a stranger, or the wrong party, reading a payment's refunds or moving money from it by its id; the door's
// scope check admits any signed-in customer.
#[test]
fn only_the_two_people_of_the_payment_see_or_move_it() {
    let Some(b) = bank() else { return };
    b.paid("10");
    issue(&b, ADA, 1, "1").refused("bank.personal_transfer_not_found");
    issue(&b, CY, 1, "1").refused("bank.personal_transfer_not_found");
    call(
        &b,
        CY,
        "personalRefund.forTransfer",
        &format!(r#"{{"transferId":"{SEND}"}}"#),
    )
    .refused("bank.personal_transfer_not_found");
    call(
        &b,
        BOB,
        "personalRefund.ask",
        &format!(r#"{{"transferId":"{SEND}","idempotencyKey":"refund-ask-bob1"}}"#),
    )
    .refused("bank.personal_transfer_not_found");
    let asked = ask_for(&b, Some("3"), "refund-ask-0001").ok();
    let ask_id = s(&asked, "askId");
    for (user, path) in [
        (CY, "personalRefund.decline"),
        (ADA, "personalRefund.decline"),
        (CY, "personalRefund.cancel"),
        (BOB, "personalRefund.cancel"),
    ] {
        call(&b, user, path, &format!(r#"{{"askId":"{ask_id}"}}"#))
            .refused("bank.personal_refund_not_found");
    }
    issue_for(&b, CY, 1, "3", &ask_id).refused("bank.personal_transfer_not_found");
    assert_eq!(b.ledger.available(BOB), "10");
}

// Catches: an ask answered twice, withdrawn after it was refunded, or a second open ask on one payment; held by row
// locks and a partial unique index only a database run exercises.
#[test]
fn an_ask_is_open_until_answered_and_one_refund_answers_it() {
    let Some(b) = bank() else { return };
    b.paid("10");

    let asked = ask_for(&b, None, "refund-ask-0001").ok();
    assert_eq!(s(&asked, "status"), "open");
    assert_eq!(s(&asked, "amount"), "10");
    assert_eq!(s(&asked, "recipientUserId"), BOB);
    let ask_id = s(&asked, "askId");
    assert_eq!(ask_for(&b, None, "refund-ask-0001").ok(), asked);
    ask_for(&b, Some("2"), "refund-ask-0001").refused("bank.personal_refund_conflict");
    ask_for(&b, None, "refund-ask-0002").refused("bank.personal_refund_ask_open");
    ask_for(&b, Some("11"), "refund-ask-0003").refused("bank.personal_refund_ask_open");

    let inbox = call(
        &b,
        BOB,
        "personalRefund.list",
        r#"{"direction":"incoming","status":"open","limit":10}"#,
    )
    .ok();
    let Json::Array(rows) = &inbox else { panic!() };
    assert_eq!(rows.len(), 1);
    assert_eq!(s(&rows[0], "askId"), ask_id);
    call(
        &b,
        BOB,
        "personalRefund.list",
        r#"{"direction":"incoming"}"#,
    )
    .refused("bank.personal_refund_list_limit_unset");
    let mine = call(
        &b,
        ADA,
        "personalRefund.list",
        r#"{"direction":"outgoing","limit":10}"#,
    )
    .ok();
    let Json::Array(mine) = &mine else { panic!() };
    assert_eq!(mine.len(), 1);

    let declined = call(
        &b,
        BOB,
        "personalRefund.decline",
        &format!(r#"{{"askId":"{ask_id}","note":"It was for the tickets"}}"#),
    )
    .ok();
    assert_eq!(s(&declined, "status"), "declined");
    assert_eq!(s(&declined, "declineNote"), "It was for the tickets");
    assert_eq!(
        s(
            &call(
                &b,
                BOB,
                "personalRefund.decline",
                &format!(r#"{{"askId":"{ask_id}"}}"#)
            )
            .ok(),
            "status"
        ),
        "declined"
    );
    call(
        &b,
        ADA,
        "personalRefund.cancel",
        &format!(r#"{{"askId":"{ask_id}"}}"#),
    )
    .refused("bank.personal_refund_ask_closed");
    issue_for(&b, BOB, 1, "1", &ask_id).refused("bank.personal_refund_ask_closed");
    assert_eq!(b.ledger.available(ADA), "90");

    let second = ask_for(&b, Some("2.5"), "refund-ask-0004").ok();
    let second_id = s(&second, "askId");
    let r = issue_for(&b, BOB, 1, "2", &second_id).ok();
    assert_eq!(s(&r, "askId"), second_id);
    let p = payment(&b, ADA);
    let Some(Json::Array(asks)) = p.get("asks") else {
        panic!()
    };
    assert_eq!(s(&asks[0], "status"), "refunded");
    assert_eq!(s(&asks[0], "refundId"), s(&r, "refundId"));
    assert_eq!(s(&asks[1], "status"), "declined");
    call(
        &b,
        ADA,
        "personalRefund.cancel",
        &format!(r#"{{"askId":"{second_id}"}}"#),
    )
    .refused("bank.personal_refund_ask_closed");
    issue_for(&b, BOB, 2, "0.5", &second_id).refused("bank.personal_refund_ask_closed");

    let third = ask_for(&b, None, "refund-ask-0005").ok();
    assert_eq!(s(&third, "amount"), "8");
    let cancelled = call(
        &b,
        ADA,
        "personalRefund.cancel",
        &format!(r#"{{"askId":"{}"}}"#, s(&third, "askId")),
    )
    .ok();
    assert_eq!(s(&cancelled, "status"), "cancelled");
    ask_for(&b, Some("8.01"), "refund-ask-0006").refused("bank.personal_refund_exceeds_received");
}

// Catches: a lost ledger reply treated as a failure (amount freed while the money moved) or re-posted blind; the
// fake ledger lands the post and drops its answer.
#[test]
fn a_lost_reply_is_read_back_by_its_key_and_never_posted_twice() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let key = format!("bank.transfer.p2p:{id}:1");

    b.ledger.lose_reply(&key);
    let r = issue(&b, BOB, 1, "3").ok();
    assert_eq!(s(&r, "status"), "completed");
    assert_eq!(b.ledger.keys(&key).len(), 1);
    assert_eq!(b.ledger.available(ADA), "93");

    b.ledger.lose_reply(&format!("bank.transfer.p2p:{id}:2"));
    b.ledger.hide(Some(&format!("bank.transfer.p2p:{id}:2")));
    issue(&b, BOB, 2, "4").refused("bank.personal_refund_unconfirmed");
    assert_eq!(reserved(&b), 1);
    let p = payment(&b, ADA);
    assert_eq!(s(&p, "confirming"), "4");
    assert_eq!(s(&p, "refunded"), "3");
    assert_eq!(s(&p, "refundable"), "3");
    issue(&b, BOB, 3, "3.01").refused("bank.personal_refund_exceeds_received");
    assert_eq!(
        b.ledger.available(ADA),
        "97",
        "the post landed; only its reply was lost"
    );

    b.ledger.hide(None);
    let p = payment(&b, BOB);
    assert_eq!(s(&p, "confirming"), "0");
    assert_eq!(s(&p, "refunded"), "7");
    assert_eq!(reserved(&b), 0);
    assert_eq!(s(&issue(&b, BOB, 2, "4").ok(), "status"), "completed");
    assert_eq!(b.ledger.keys(&format!("bank.transfer.p2p:{id}:2")).len(), 1);
    assert_eq!(b.ledger.refunded_in_ledger(&id), amt("7"));
}

// Catches: a refused post leaving its reservation behind, so the payment can never be refunded in full; or a locked
// space refunded from.
#[test]
fn a_refused_post_strands_nothing_and_the_same_refund_can_be_made_again() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let key = format!("bank.transfer.p2p:{id}:1");

    b.ledger.poison(&key, "ledger.frozen", 1);
    let frozen = issue(&b, BOB, 1, "5");
    assert_eq!(frozen.0, 412, "{}", frozen.1.compact());
    assert_eq!(reserved(&b), 0);
    assert_eq!(b.ledger.available(ADA), "90");
    b.ledger.cure();

    b.sql("UPDATE bank.spaces SET locked_until = now() + interval '1 day' WHERE user_id = '22222222-2222-4222-8222-222222222222'");
    issue(&b, BOB, 1, "5").refused("bank.space_locked");
    b.sql("UPDATE bank.spaces SET locked_until = NULL WHERE user_id = '22222222-2222-4222-8222-222222222222'");

    b.ledger.poison(&key, "ledger.insufficient_funds", 1);
    issue(&b, BOB, 1, "5").refused("bank.insufficient_funds");
    assert_eq!(reserved(&b), 0);
    b.ledger.cure();

    assert_eq!(s(&issue(&b, BOB, 1, "5").ok(), "status"), "completed");
    assert_eq!(b.ledger.available(ADA), "95");
}

// Catches: a refund of unknown outcome released before a late post could still land, which would let the payment be
// refunded past what it brought in.
#[test]
fn an_unknown_outcome_waits_out_the_bound_before_the_refund_is_released() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let key = format!("bank.transfer.p2p:{id}:1");

    b.ledger.poison(&key, "ledger.frozen", 2);
    issue(&b, BOB, 1, "6").refused("bank.personal_refund_unconfirmed");
    assert_eq!(reserved(&b), 1);
    issue(&b, BOB, 2, "5").refused("bank.personal_refund_exceeds_received");
    b.ledger.cure();

    let soon = Instant(door::system_now().0 + POST_IN_FLIGHT_BOUND_MS - 60_000);
    b.with("on", Some(soon), |d| refunds::settle(d, &id).unwrap());
    assert_eq!(
        reserved(&b),
        1,
        "a post that may still land keeps its place"
    );

    let later = Instant(door::system_now().0 + POST_IN_FLIGHT_BOUND_MS + 60_000);
    b.with("on", Some(later), |d| refunds::settle(d, &id).unwrap());
    assert_eq!(
        reserved(&b),
        0,
        "past the bound, no post under the key means none was made"
    );
    assert_eq!(b.ledger.available(ADA), "90");
    assert_eq!(s(&issue(&b, BOB, 1, "6").ok(), "status"), "completed");
    assert_eq!(b.ledger.available(ADA), "96");
}

// Catches: a retry's definite refusal freeing a reservation whose first attempt may still land (a planted fault that
// always frees it fails here).
#[test]
fn a_retry_inside_the_bound_keeps_its_reservation_when_the_ledger_refuses_it() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let key = format!("bank.transfer.p2p:{id}:1");
    b.ledger.poison(&key, "ledger.frozen", 2);
    issue(&b, BOB, 1, "6").refused("bank.personal_refund_unconfirmed");
    b.ledger.poison(&key, "ledger.frozen", 1);
    let again = issue(&b, BOB, 1, "6");
    assert_eq!(again.0, 412, "{}", again.1.compact());
    assert_eq!(
        reserved(&b),
        1,
        "the first attempt may still land, so the retry's refusal does not free its amount"
    );
    b.ledger.cure();
    assert_eq!(s(&issue(&b, BOB, 1, "6").ok(), "status"), "completed");
    assert_eq!(b.ledger.refunded_in_ledger(&id), amt("6"));
}

// Catches: a post that lands after its reservation was released (past the in-flight bound) left with no row, so what is
// left of the payment is overstated and it can be refunded past what it brought in.
#[test]
fn a_post_that_lands_after_its_reservation_was_released_is_still_recorded() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let key = format!("bank.transfer.p2p:{id}:1");
    b.ledger.lose_reply(&key);
    b.ledger.hide(Some(&key));
    issue(&b, BOB, 1, "4").refused("bank.personal_refund_unconfirmed");
    let row = b.with("on", None, |d| {
        space::with(d.store, |c| refunds::refunds_of(c, &id)).unwrap()
    });
    assert_eq!(row.len(), 1);
    b.sql("DELETE FROM bank.personal_refunds");
    b.ledger.hide(None);
    let tx = b.ledger.keys(&key);
    assert_eq!(tx.len(), 1);
    let tx_id = b.ledger.tx_by_key(&key).unwrap().map(|t| t.id).unwrap();
    let kept = b.with("on", None, |d| {
        refunds::mark_posted(d, &row[0], &tx_id).unwrap()
    });
    assert_eq!(kept.status, "posted");
    let p = payment(&b, ADA);
    assert_eq!(s(&p, "refunded"), "4");
    assert_eq!(s(&p, "refundable"), "6");
    issue(&b, BOB, 2, "6.01").refused("bank.personal_refund_exceeds_received");
    assert_eq!(b.ledger.refunded_in_ledger(&id), amt("4"));
}

// Catches: a held, returned or partner-moved payment refunded through the ledger, paying the sender twice or moving
// money this ledger does not hold.
#[test]
fn a_payment_on_hold_or_held_at_the_partner_is_not_refunded_here() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    b.sql(&format!(
        "INSERT INTO bank.received_holds (transfer_id, recipient_user_id, payer_user_id, asset_id, amount, \
         reason_class, state, release_at, hold_tx_id) VALUES ('{id}', '{BOB}', '{ADA}', 'USDT', 10, 'stranger', \
         'held', now() + interval '7 days', 'tx-hold')"
    ));
    issue(&b, BOB, 1, "1").refused("bank.personal_refund_on_hold");
    ask_for(&b, None, "refund-ask-0001").refused("bank.personal_refund_on_hold");
    let p = payment(&b, ADA);
    assert_eq!(s(&p, "blocker"), "bank.personal_refund_on_hold");
    assert_eq!(s(&p, "refundable"), "0");

    b.sql(&format!(
        "UPDATE bank.received_holds SET state = 'returned', outcome_tx_id = 'tx-back', decided_by = '{BOB}', \
         decided_at = now() WHERE transfer_id = '{id}'"
    ));
    issue(&b, BOB, 1, "1").refused("bank.personal_refund_nothing_left");
    assert_eq!(s(&payment(&b, BOB), "state"), "returned");

    b.sql(&format!(
        "UPDATE bank.personal_transfers SET partner_move_id = 'mv-1', ledger_tx_id = NULL WHERE transfer_id = '{id}'"
    ));
    issue(&b, BOB, 1, "1").refused("bank.partner_path_not_built");
    ask_for(&b, None, "refund-ask-0002").refused("bank.partner_path_not_built");
    assert_eq!(
        s(&payment(&b, ADA), "blocker"),
        "bank.partner_path_not_built"
    );
    assert_eq!(b.ledger.available(BOB), "10");
}

// Catches: a customer-to-customer post attempted with the custodial layer off (launch), or a reservation left behind
// by the refusal.
#[test]
fn with_the_custody_layer_off_nothing_is_reserved_or_posted() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let got = b.with("off", None, |d| {
        refunds::issue(
            d,
            &principal(BOB),
            &Issue {
                actor: BOB,
                transfer_id: &id,
                sequence: 1,
                amount: amt("1"),
                amount_text: "1",
                ask_id: None,
                note: None,
                step_up_approval_id: None,
            },
        )
    });
    let Err(svc_bank::errors::Refusal::Bank(e)) = got else {
        panic!("{got:?}")
    };
    assert_eq!(e.row.code, "bank.no_partner_bank");
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_refunds"), 0);
    assert_eq!(b.ledger.refunded_in_ledger(&id), Amount::ZERO);
}

// Catches: concurrent retries of one refund posting twice or leaving a ledger post without its row, so the rows and
// the ledger disagree on what was paid back; only real threads against Postgres race.
#[test]
fn the_refund_rows_and_the_ledger_agree_after_racing_retries_and_crashes() {
    let Some(b) = bank() else { return };
    let id = b.paid("10");
    let mut seed: u64 = 0x2545_F491_4F6C_DD1D;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for round in 0..12 {
        let p = payment(&b, BOB);
        let n: i64 = s(&p, "nextSequence").parse().unwrap();
        let cents = next() % 300 + 1;
        let amount = format_amount(Amount::from_scaled(
            i128::from(cents) * 10_000_000_000_000_000,
        ));
        let key = format!("bank.transfer.p2p:{id}:{n}");
        match next() % 3 {
            0 => b.ledger.lose_reply(&key),
            1 => b.ledger.poison(&key, "ledger.frozen", 1),
            _ => {}
        }
        std::thread::scope(|scope| {
            for _ in 0..4 {
                let amount = amount.clone();
                let b = &b;
                scope.spawn(move || {
                    let _ = issue(b, BOB, n, &amount);
                });
            }
        });
        b.ledger.cure();
        let _ = issue(&b, BOB, n, &amount);
        let rows = b.count("SELECT count(*) FROM bank.personal_refunds WHERE status = 'posted'");
        let in_ledger = b.ledger.keys(&format!("bank.transfer.p2p:{id}:")).len() - 1;
        assert_eq!(
            usize::try_from(rows).unwrap(),
            in_ledger,
            "round {round}: one posted row per ledger post"
        );
        assert!(
            b.ledger.refunded_in_ledger(&id) <= amt("10"),
            "round {round}"
        );
    }
    let p = payment(&b, ADA);
    let refunded = amt(&s(&p, "refunded"));
    assert_eq!(refunded, b.ledger.refunded_in_ledger(&id));
    assert!(refunded <= amt("10"));
    assert_eq!(
        amt(&b.ledger.available(ADA)),
        amt("90") + refunded,
        "the sender got back exactly what the rows say"
    );
    assert_eq!(b.ledger.total(), "100");
}

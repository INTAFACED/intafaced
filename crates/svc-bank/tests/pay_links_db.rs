//! PP-send-request-23 (J-pay-09): personal and one-time payment links, through the door and on a real database.
//! Every refusal a link call lists is produced here, and the invariant is held under concurrent and random pays: a
//! one-time link produces at most one send, and the book never gains or loses money.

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
use service_kit::time::Instant;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::pay_links;
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, LedgerTx, Lookup, Lookups,
    PostFailure, TxEntry,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::ports::{
    AccountOf, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, NoBus,
    PartyHandles, RecipientState, RecipientStatus, RecipientUnavailable, SecurityLock,
};
use svc_bank::transfers::{self, Settings, Wiring as TransfersWiring};

use support::TestDb;

const SECRET: &str = "a-bank-pay-links-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-pay-links-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CY: &str = "33333333-3333-4333-8333-333333333333";
const DEE: &str = "44444444-4444-4444-8444-444444444444";
const EVE: &str = "55555555-5555-4555-8555-555555555555";
const GONE: &str = "99999999-0000-4000-8000-000000000000";
const RW: &[&str] = &["bank:read", "bank:write"];
const PAY_1: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const PAY_2: &str = "aaaaaaaa-0000-4000-8000-000000000002";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

type Acct = (String, String, String, String);

#[derive(Default)]
struct BookState {
    balances: BTreeMap<Acct, Amount>,
    journal: Vec<(String, LedgerTx)>,
    unreadable: bool,
    /// A refusal that does not prove the post was not committed (it came after a retry).
    unsure: bool,
}

/// The ledger, kept in memory: one journal keyed by idempotency key, as svc-ledger keeps it.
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
    fn total(&self) -> Amount {
        self.0.lock().unwrap().balances.values().copied().sum()
    }
    fn keys_with(&self, part: &str) -> Vec<String> {
        self.0
            .lock()
            .unwrap()
            .journal
            .iter()
            .map(|(k, _)| k.clone())
            .filter(|k| k.contains(part))
            .collect()
    }
    fn unreadable(&self, on: bool) {
        self.0.lock().unwrap().unreadable = on;
    }
    fn unsure(&self, on: bool) {
        self.0.lock().unwrap().unsure = on;
    }
    fn book_key(&self, key: &str) {
        self.0.lock().unwrap().journal.push((
            key.to_owned(),
            LedgerTx {
                key: key.to_owned(),
                id: "tx-planted".to_owned(),
                posted_at: door::system_now(),
                entries: Vec::new(),
            },
        ));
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
        if st.unreadable {
            return Err("the ledger did not answer".to_owned());
        }
        Ok(st
            .journal
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, t)| t.clone()))
    }
    fn post_recipe(&self, recipe: &str, input: &Json, key: &str) -> Result<LedgerTx, PostFailure> {
        assert_eq!(
            recipe, "bankTransfer",
            "a link's send posts only bankTransfer"
        );
        let mut st = self.0.lock().unwrap();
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
                message: format!(
                    "Insufficient funds: {} < {}",
                    format_amount(held),
                    format_amount(amount)
                ),
                attempts: if st.unsure { 2 } else { 1 },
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

fn partner_wiring() -> PartnerWiring {
    PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        custody_layer: "on".to_owned(),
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

fn transfers_wiring(identity: &Identity, handles: bool) -> TransfersWiring {
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = handles.then(|| Box::new(identity.clone()) as Box<dyn PartyHandles>);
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

fn bank_with(handles: bool) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let ledger = Book::default();
    let identity = Identity::default();
    identity.0.set_status(GONE, RecipientStatus::NotFound);
    for (user, handle) in [
        (ADA, "ada"),
        (BOB, "bob"),
        (CY, "cy"),
        (DEE, "dee"),
        (EVE, "eve"),
    ] {
        identity.0.set_handle(user, handle);
    }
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
    .with_partner(partner_wiring())
    .with_spaces(spaces_wiring(&ledger))
    .with_transfers(transfers_wiring(&identity, handles));
    let b = Bank {
        door,
        db,
        ledger,
        identity,
    };
    b.sql(
        "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
         VALUES ('USDT', 1000, 10000, 0)",
    );
    Some(b)
}

fn bank() -> Option<Bank> {
    bank_with(true)
}

impl Bank {
    fn sql(&self, q: &str) {
        self.db.client().execute(q, &[]).unwrap();
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
    /// The user's USDT primary, made if missing; the payer pays from it.
    fn primary(&self, user: &str) -> String {
        space::with(&self.db.store(), |c| space::ensure_primary(c, user, "USDT"))
            .unwrap()
            .id
    }
    fn funded(&self, user: &str, amount: &str) -> String {
        let id = self.primary(user);
        self.ledger.fund(user, amount);
        id
    }
    fn deps<T>(&self, handles: bool, now: Instant, f: impl FnOnce(&transfers::Deps<'_>) -> T) -> T {
        let partner = partner_wiring();
        let spaces = spaces_wiring(&self.ledger);
        let w = transfers_wiring(&self.identity, handles);
        let store = self.db.store();
        let custody = partner.custody(&store);
        f(&transfers::Deps {
            store: &store,
            ledger: &self.ledger,
            custody: &custody,
            partner: &partner,
            spaces: &spaces,
            w: &w,
            now,
        })
    }
    fn sends_for(&self, link: &str) -> i64 {
        self.count(&format!(
            "SELECT count(*) FROM bank.personal_transfers WHERE transfer_id = 'paylink:{link}' \
                OR transfer_id LIKE 'paylink:{link}:%'"
        ))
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
    /// The whole answer, where a refusal's code and words are found.
    fn says(&self) -> String {
        self.1.compact()
    }
    /// Refused, naming this code (or, for an input check or the ledger, these words).
    fn refused(&self, code: &str) {
        assert_ne!(self.0, 200, "{code} expected, got {}", self.says());
        assert!(
            self.says().contains(code),
            "{code} expected, got {}",
            self.says()
        );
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
        "req-pay-links-db",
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

fn obj(fields: &[(&str, &str)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), Json::str(*v)))
            .collect(),
    )
}

fn create(b: &Bank, owner: &str, fields: &[(&str, &str)]) -> Answer {
    call(b, owner, "payLinks.create", &obj(fields))
}

fn one_time(b: &Bank, owner: &str, key: &str, amount: &str) -> String {
    s(
        &create(
            b,
            owner,
            &[
                ("kind", "one_time"),
                ("clientKey", key),
                ("assetId", "USDT"),
                ("amount", amount),
                ("note", "Dinner"),
            ],
        )
        .ok(),
        "linkId",
    )
}

fn pay(b: &Bank, payer: &str, fields: &[(&str, &str)]) -> Answer {
    call(b, payer, "payLinks.pay", &obj(fields))
}

fn resolve(b: &Bank, viewer: &str, link: &str) -> Answer {
    call(b, viewer, "payLinks.resolve", &obj(&[("linkId", link)]))
}

fn list(b: &Bank, owner: &str) -> Vec<Json> {
    match call(
        b,
        owner,
        "payLinks.list",
        &Json::obj([("limit", Json::Number(100.0))]),
    )
    .ok()
    {
        Json::Array(a) => a,
        other => panic!("{}", other.compact()),
    }
}

fn listed(b: &Bank, owner: &str, link: &str) -> Json {
    list(b, owner)
        .into_iter()
        .find(|l| s(l, "linkId") == link)
        .unwrap()
}

// Catches: a retried create making a second link, a reused key changing a link's terms, or two live personal links for one member; the unique keys hold only what the code asks them, and no other test makes a link.
#[test]
fn a_member_makes_one_personal_link_and_a_retried_create_returns_it() {
    let Some(b) = bank() else { return };
    let made = create(
        &b,
        ADA,
        &[("kind", "personal"), ("clientKey", "ada-personal-1")],
    )
    .ok();
    let link = s(&made, "linkId");
    assert!(pay_links::is_link_id(&link), "{link}");
    assert_eq!(s(&made, "kind"), "personal");
    assert_eq!(s(&made, "state"), "active");
    assert_eq!(s(&made, "amount"), "null");
    assert_eq!(s(&made, "paidCount"), "0");

    let again = create(
        &b,
        ADA,
        &[("kind", "personal"), ("clientKey", "ada-personal-1")],
    )
    .ok();
    assert_eq!(s(&again, "linkId"), link, "the same key is the same link");

    create(
        &b,
        ADA,
        &[
            ("kind", "personal"),
            ("clientKey", "ada-personal-1"),
            ("note", "Rent"),
        ],
    )
    .refused("bank.pay_link_conflict");
    create(
        &b,
        ADA,
        &[("kind", "personal"), ("clientKey", "ada-personal-2")],
    )
    .refused("bank.pay_link_personal_exists");
    assert_eq!(
        b.count("SELECT count(*) FROM bank.pay_links WHERE kind = 'personal'"),
        1
    );

    call(&b, ADA, "payLinks.revoke", &obj(&[("linkId", &link)])).ok();
    let fresh = create(
        &b,
        ADA,
        &[("kind", "personal"), ("clientKey", "ada-personal-2")],
    )
    .ok();
    assert_ne!(
        s(&fresh, "linkId"),
        link,
        "after a revoke, a new personal link"
    );
    let states: Vec<(String, String)> = list(&b, ADA)
        .iter()
        .map(|l| (s(l, "linkId"), s(l, "state")))
        .collect();
    assert!(states.contains(&(link, "revoked".to_owned())), "{states:?}");
    assert!(
        states.contains(&(s(&fresh, "linkId"), "active".to_owned())),
        "{states:?}"
    );
    assert!(list(&b, BOB).is_empty(), "a list is the owner's own");
}

// Catches: a link made with an amount but no asset, an expiry in the past, a control character in its note, or for someone who cannot receive (or while identity cannot say); each is a handler check the input schema cannot express.
#[test]
fn a_create_refuses_what_it_cannot_honour() {
    let Some(b) = bank() else { return };
    create(
        &b,
        ADA,
        &[
            ("kind", "one_time"),
            ("clientKey", "no-asset-1"),
            ("amount", "5"),
        ],
    )
    .refused("bank.pay_link_amount_needs_asset");
    create(
        &b,
        ADA,
        &[
            ("kind", "one_time"),
            ("clientKey", "past-expiry-1"),
            ("expiresAt", "2020-01-01T00:00:00Z"),
        ],
    )
    .refused("bank.pay_link_expiry_past");
    create(
        &b,
        ADA,
        &[
            ("kind", "one_time"),
            ("clientKey", "bad-note-1"),
            ("note", "a\u{7}b"),
        ],
    )
    .refused("bank.personal_note_invalid");
    create(
        &b,
        GONE,
        &[("kind", "personal"), ("clientKey", "gone-personal")],
    )
    .refused("bank.recipient_cannot_receive");
    *b.identity.0.recipient_failure.lock().unwrap() = Some(RecipientUnavailable {
        message: "IDENTITY_URL is unset (LOCAL TEST)".to_owned(),
        unset: true,
    });
    create(
        &b,
        ADA,
        &[("kind", "personal"), ("clientKey", "unset-check")],
    )
    .refused("bank.recipient_check_unset");
    *b.identity.0.recipient_failure.lock().unwrap() = Some(RecipientUnavailable {
        message: "identity timed out (LOCAL TEST)".to_owned(),
        unset: false,
    });
    create(
        &b,
        ADA,
        &[("kind", "personal"), ("clientKey", "down-check")],
    )
    .refused("bank.recipient_check_unavailable");
    *b.identity.0.recipient_failure.lock().unwrap() = None;
    create(&b, ADA, &[("kind", "forever"), ("clientKey", "bad-kind-1")]).refused("Invalid option");
    assert_eq!(
        b.count("SELECT count(*) FROM bank.pay_links"),
        0,
        "no link was made"
    );
}

// Catches: a payer shown the wrong payee or amount, or a payee named while identity is unwired or has no handle for them, before money moves; only the handler joins the link to identity.
#[test]
fn anyone_signed_in_resolves_a_link_to_its_payee_and_amount() {
    let Some(b) = bank() else { return };
    let link = one_time(&b, ADA, "dinner-resolve", "12.5");
    let seen = resolve(&b, BOB, &link).ok();
    assert_eq!(s(&seen, "payeeHandle"), "ada");
    assert_eq!(s(&seen, "payeeUserId"), ADA);
    assert_eq!(s(&seen, "amount"), "12.5");
    assert_eq!(s(&seen, "assetId"), "USDT");
    assert_eq!(s(&seen, "note"), "Dinner");
    assert_eq!(s(&seen, "kind"), "one_time");
    assert_eq!(s(&seen, "yours"), "false");
    assert_eq!(s(&resolve(&b, ADA, &link).ok(), "yours"), "true");
    resolve(&b, BOB, "abcdefghijklmnopqrst").refused("bank.pay_link_not_found");

    let now = door::system_now();
    let unset = b
        .deps(false, now, |d| pay_links::resolve(d, BOB, &link))
        .unwrap_err();
    assert!(
        format!("{unset:?}").contains("bank.party_handles_unset"),
        "{unset:?}"
    );
    b.identity.0.handles.lock().unwrap().remove(ADA);
    resolve(&b, BOB, &link).refused("bank.recipient_cannot_receive");
}

// Catches: a one-time link paid twice (a retry or a second payer making a second send), or the money going anywhere but the owner; the money path is shared, and only this flow ties it to the link.
#[test]
fn paying_a_fixed_one_time_link_sends_to_its_owner_once() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let from = b.funded(BOB, "100");
    let cy_from = b.funded(CY, "100");
    let link = one_time(&b, ADA, "dinner-once", "12.5");

    let paid = pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).ok();
    assert_eq!(s(&paid, "linkId"), link);
    assert_eq!(s(&paid, "transferId"), format!("paylink:{link}"));
    assert_eq!(s(&paid, "amount"), "12.5");
    assert_eq!(
        s(&paid, "note"),
        "Dinner",
        "the link's note travels with the send"
    );
    let tx = s(&paid, "ledgerTxId");
    assert_ne!(tx, "null");
    assert_eq!(b.ledger.available(BOB), "87.5");
    assert_eq!(b.ledger.available(ADA), "12.5");

    let again = pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).ok();
    assert_eq!(s(&again, "ledgerTxId"), tx, "a retry is the same send");
    assert_eq!(b.ledger.available(BOB), "87.5");

    pay(&b, CY, &[("linkId", &link), ("fromSpaceId", &cy_from)]).refused("bank.pay_link_spent");
    resolve(&b, CY, &link).refused("bank.pay_link_spent");
    assert_eq!(b.ledger.available(CY), "100");
    assert_eq!(b.sends_for(&link), 1);
    assert_eq!(b.ledger.keys_with(&link).len(), 1);
    let mine = listed(&b, ADA, &link);
    assert_eq!(s(&mine, "state"), "spent");
    assert_eq!(s(&mine, "paidCount"), "1");
}

// Catches: a retried personal-link payment sending twice, two payments merging into one, or a revoked link still taking new money while an earlier payment can no longer be read back.
#[test]
fn a_personal_link_is_paid_once_per_pay_id_and_a_revoke_stops_new_payments() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let from = b.funded(BOB, "100");
    let link = s(
        &create(&b, ADA, &[("kind", "personal"), ("clientKey", "ada-tips")]).ok(),
        "linkId",
    );
    let first = pay(
        &b,
        BOB,
        &[
            ("linkId", &link),
            ("fromSpaceId", &from),
            ("payId", PAY_1),
            ("amount", "3"),
        ],
    )
    .ok();
    assert_eq!(
        s(&first, "transferId"),
        format!("paylink:{link}:aaaaaaaa000040008000000000000001")
    );
    let retry = pay(
        &b,
        BOB,
        &[
            ("linkId", &link),
            ("fromSpaceId", &from),
            ("payId", PAY_1),
            ("amount", "3"),
        ],
    )
    .ok();
    assert_eq!(s(&retry, "ledgerTxId"), s(&first, "ledgerTxId"));
    pay(
        &b,
        BOB,
        &[
            ("linkId", &link),
            ("fromSpaceId", &from),
            ("payId", PAY_2),
            ("amount", "4"),
        ],
    )
    .ok();
    assert_eq!(b.ledger.available(ADA), "7");
    assert_eq!(b.ledger.available(BOB), "93");
    assert_eq!(s(&listed(&b, ADA, &link), "paidCount"), "2");

    call(&b, ADA, "payLinks.revoke", &obj(&[("linkId", &link)])).ok();
    let third = "aaaaaaaa-0000-4000-8000-000000000003";
    pay(
        &b,
        BOB,
        &[
            ("linkId", &link),
            ("fromSpaceId", &from),
            ("payId", third),
            ("amount", "1"),
        ],
    )
    .refused("bank.pay_link_revoked");
    let late = pay(
        &b,
        BOB,
        &[
            ("linkId", &link),
            ("fromSpaceId", &from),
            ("payId", PAY_1),
            ("amount", "3"),
        ],
    )
    .ok();
    assert_eq!(
        s(&late, "ledgerTxId"),
        s(&first, "ledgerTxId"),
        "a payment made before the revoke is still answered"
    );
    assert_eq!(b.ledger.available(ADA), "7");
}

// Catches: paying one's own link, overriding a fixed amount, a missing amount or pay id, another asset, a bad note, an expired, revoked or unknown link, or someone revoking another's link, each moving money or leaving a claim behind; these are handler checks no schema holds.
#[test]
fn a_pay_refuses_each_way_it_cannot_send() {
    let Some(b) = bank() else { return };
    let ada_from = b.funded(ADA, "50");
    let from = b.funded(BOB, "100");
    let fixed = one_time(&b, ADA, "fixed-refusals", "10");
    let open = s(
        &create(
            &b,
            ADA,
            &[("kind", "one_time"), ("clientKey", "open-refusals")],
        )
        .ok(),
        "linkId",
    );
    let personal = s(
        &create(
            &b,
            ADA,
            &[("kind", "personal"), ("clientKey", "personal-refusals")],
        )
        .ok(),
        "linkId",
    );
    let usdc = s(
        &create(
            &b,
            ADA,
            &[
                ("kind", "one_time"),
                ("clientKey", "usdc-refusals"),
                ("assetId", "USDC"),
            ],
        )
        .ok(),
        "linkId",
    );

    pay(
        &b,
        BOB,
        &[("linkId", "abcdefghijklmnopqrst"), ("fromSpaceId", &from)],
    )
    .refused("bank.pay_link_not_found");
    pay(&b, ADA, &[("linkId", &fixed), ("fromSpaceId", &ada_from)]).refused("bank.pay_link_self");
    pay(
        &b,
        BOB,
        &[("linkId", &fixed), ("fromSpaceId", &from), ("amount", "9")],
    )
    .refused("bank.pay_link_amount_fixed");
    pay(&b, BOB, &[("linkId", &open), ("fromSpaceId", &from)])
        .refused("bank.pay_link_amount_unset");
    pay(
        &b,
        BOB,
        &[("linkId", &usdc), ("fromSpaceId", &from), ("amount", "1")],
    )
    .refused("bank.pay_link_asset_mismatch");
    pay(
        &b,
        BOB,
        &[
            ("linkId", &personal),
            ("fromSpaceId", &from),
            ("amount", "1"),
        ],
    )
    .refused("bank.pay_link_pay_id_unset");
    pay(
        &b,
        BOB,
        &[
            ("linkId", &open),
            ("fromSpaceId", &from),
            ("amount", "1"),
            ("note", "x\u{1}y"),
        ],
    )
    .refused("bank.personal_note_invalid");

    b.sql(&format!(
        "UPDATE bank.pay_links SET expires_at = now() - interval '1 minute' WHERE link_id = '{open}'"
    ));
    pay(
        &b,
        BOB,
        &[("linkId", &open), ("fromSpaceId", &from), ("amount", "1")],
    )
    .refused("bank.pay_link_expired");
    resolve(&b, BOB, &open).refused("bank.pay_link_expired");
    assert_eq!(s(&listed(&b, ADA, &open), "state"), "expired");

    call(&b, ADA, "payLinks.revoke", &obj(&[("linkId", &fixed)])).ok();
    pay(&b, BOB, &[("linkId", &fixed), ("fromSpaceId", &from)]).refused("bank.pay_link_revoked");
    resolve(&b, BOB, &fixed).refused("bank.pay_link_revoked");
    call(&b, BOB, "payLinks.revoke", &obj(&[("linkId", &personal)]))
        .refused("bank.pay_link_not_found");
    call(
        &b,
        ADA,
        "payLinks.revoke",
        &obj(&[("linkId", "abcdefghijklmnopqrst")]),
    )
    .refused("bank.pay_link_not_found");

    assert_eq!(b.ledger.available(BOB), "100", "no refusal moved money");
    assert_eq!(b.ledger.available(ADA), "50");
    assert_eq!(
        b.count("SELECT count(*) FROM bank.personal_transfers"),
        0,
        "and none reserved a send"
    );
    assert_eq!(
        b.count("SELECT count(*) FROM bank.pay_links WHERE claimed_by IS NOT NULL"),
        0,
        "and none kept a claim"
    );
}

// Catches: a payer with too little money holding a one-time link's claim forever, so its owner is never paid; the release depends on the send path's own outcome, which no other test reads.
#[test]
fn a_payer_who_cannot_pay_does_not_burn_a_one_time_link() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let poor = b.funded(CY, "1");
    let from = b.funded(BOB, "100");
    let link = one_time(&b, ADA, "dinner-poor", "12.5");

    let short = pay(&b, CY, &[("linkId", &link), ("fromSpaceId", &poor)]);
    short.refused("bank.insufficient_funds");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.pay_links WHERE link_id = '{link}' AND claimed_by IS NULL"
        )),
        1,
        "the claim was released: nothing was sent under it"
    );
    resolve(&b, BOB, &link).ok();
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).ok();
    assert_eq!(b.ledger.available(ADA), "12.5");
    assert_eq!(b.ledger.available(CY), "1");
    assert_eq!(b.sends_for(&link), 1);
}

// Catches: a claim released, or taken over, while its send may still post, which would let a second payer send too; or a claim never freed once the send path itself abandons the reservation.
#[test]
fn a_send_the_ledger_left_unsure_holds_the_link_until_the_send_path_would_abandon_it() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let poor = b.funded(CY, "1");
    let from = b.funded(BOB, "100");
    let link = one_time(&b, ADA, "dinner-unsure", "12.5");

    b.ledger.unsure(true);
    pay(&b, CY, &[("linkId", &link), ("fromSpaceId", &poor)]).refused("bank.insufficient_funds");
    b.ledger.unsure(false);
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.personal_transfers WHERE transfer_id = 'paylink:{link}' AND status = 'reserved'"
        )),
        1,
        "the send path keeps a send it cannot prove unmade"
    );
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).refused("bank.pay_link_spent");

    b.sql(&format!(
        "UPDATE bank.pay_links SET claimed_at = now() - interval '10 minutes' WHERE link_id = '{link}'"
    ));
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).refused("bank.pay_link_spent");

    b.sql(&format!(
        "UPDATE bank.personal_transfers SET created_at = now() - interval '20 minutes' WHERE transfer_id = 'paylink:{link}'"
    ));
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).ok();
    assert_eq!(b.ledger.available(ADA), "12.5");
    assert_eq!(b.ledger.available(CY), "1");
    assert_eq!(b.sends_for(&link), 1);
    assert_eq!(b.ledger.keys_with(&link).len(), 1);
}

// Catches: a second payer taking a one-time link while the first payer's send is within its in-flight bound, while the ledger cannot be read, or after the ledger already holds the send; floor 3: whose money is stranded if this crashes here.
#[test]
fn a_claim_whose_send_may_still_land_holds_the_link() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let from = b.funded(BOB, "100");
    let link = one_time(&b, ADA, "dinner-held", "12.5");
    let claim = |minutes: i64| {
        b.sql(&format!(
            "UPDATE bank.pay_links SET claimed_by = '{DEE}', claim_transfer_id = 'paylink:{link}', \
             claimed_at = now() - interval '{minutes} minutes' WHERE link_id = '{link}'"
        ));
    };

    claim(1);
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).refused("bank.pay_link_spent");

    claim(60);
    b.ledger.unreadable(true);
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).refused("bank.pay_link_spent");
    b.ledger.unreadable(false);

    b.ledger
        .book_key(&format!("bank.transfer.p2p:paylink:{link}:0"));
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).refused("bank.pay_link_spent");
    assert_eq!(b.ledger.available(BOB), "100");

    let Some(b) = bank() else { return };
    b.primary(ADA);
    let from = b.funded(BOB, "100");
    let link = one_time(&b, ADA, "dinner-stale", "12.5");
    b.sql(&format!(
        "UPDATE bank.pay_links SET claimed_by = '{DEE}', claim_transfer_id = 'paylink:{link}', \
         claimed_at = now() - interval '60 minutes' WHERE link_id = '{link}'"
    ));
    pay(&b, BOB, &[("linkId", &link), ("fromSpaceId", &from)]).ok();
    assert_eq!(
        b.ledger.available(ADA),
        "12.5",
        "a stale claim that never sent is taken over"
    );
}

// Catches: concurrent payers each claiming a one-time link and each sending; a lost lock or a per-payer key would let that through, and only concurrent pays on a real database show it.
#[test]
fn a_one_time_link_produces_at_most_one_send_when_payers_race() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let payers: Vec<(&str, String)> = [BOB, CY, DEE, EVE]
        .iter()
        .map(|u| (*u, b.funded(u, "100")))
        .collect();
    for round in 0..3 {
        let link = one_time(&b, ADA, &format!("race-round-{round}"), "7");
        let before = b.ledger.total();
        let answers: Vec<Answer> = std::thread::scope(|sc| {
            let handles: Vec<_> = payers
                .iter()
                .flat_map(|(u, from)| [(*u, from.clone()), (*u, from.clone())])
                .map(|(u, from)| {
                    let b = &b;
                    let link = link.clone();
                    sc.spawn(move || pay(b, u, &[("linkId", &link), ("fromSpaceId", &from)]))
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        let won: Vec<&Answer> = answers.iter().filter(|a| a.0 == 200).collect();
        assert!(!won.is_empty(), "someone paid: {answers:?}");
        let txs: std::collections::BTreeSet<String> =
            won.iter().map(|a| s(&a.ok(), "ledgerTxId")).collect();
        assert_eq!(txs.len(), 1, "every success is the one send: {answers:?}");
        for a in answers.iter().filter(|a| a.0 != 200) {
            a.refused("bank.pay_link_spent");
        }
        assert_eq!(b.sends_for(&link), 1);
        assert_eq!(b.ledger.keys_with(&link).len(), 1);
        assert_eq!(b.ledger.total(), before, "the book neither gains nor loses");
    }
    assert_eq!(b.ledger.available(ADA), "21");
}

/// A small, seeded generator (no library): xorshift64*.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

// Catches: an interleaving of pays, retries, revokes, refusals and failed sends that sends a one-time link twice or creates or loses money; written cases cover the orders someone thought of, this walk covers the rest.
#[test]
fn random_pays_retries_revokes_and_failures_never_send_a_one_time_link_twice() {
    let Some(b) = bank() else { return };
    b.primary(ADA);
    let payers: Vec<(&str, String)> = [(BOB, "100"), (CY, "100"), (DEE, "3"), (EVE, "0")]
        .iter()
        .map(|(u, a)| (*u, b.funded(u, a)))
        .collect();
    let total = b.ledger.total();
    for seed in 1..=12_u64 {
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let amount = ["2", "5", "12.5"][usize::try_from(rng.below(3)).unwrap()];
        let link = one_time(&b, ADA, &format!("random-{seed}"), amount);
        for _ in 0..8 {
            match rng.below(10) {
                0 => {
                    call(&b, ADA, "payLinks.revoke", &obj(&[("linkId", &link)])).ok();
                }
                1 => {
                    let (u, from) = &payers[usize::try_from(rng.below(4)).unwrap()];
                    let _ = pay(
                        &b,
                        u,
                        &[("linkId", &link), ("fromSpaceId", from), ("amount", "1")],
                    );
                }
                _ => {
                    let (u, from) = &payers[usize::try_from(rng.below(4)).unwrap()];
                    let a = pay(&b, u, &[("linkId", &link), ("fromSpaceId", from)]);
                    if a.0 != 200 {
                        let code = a.says();
                        assert!(
                            [
                                "bank.pay_link_spent",
                                "bank.pay_link_revoked",
                                "Insufficient",
                            ]
                            .iter()
                            .any(|c| code.contains(c)),
                            "seed {seed}: {}",
                            a.1.compact()
                        );
                    }
                }
            }
            assert!(
                b.sends_for(&link) <= 1,
                "seed {seed}: two sends for one link"
            );
            assert!(b.ledger.keys_with(&link).len() <= 1, "seed {seed}");
            assert_eq!(
                b.ledger.total(),
                total,
                "seed {seed}: the book moved money in or out"
            );
        }
    }
    let paid = b.count(
        "SELECT count(*) FROM bank.personal_transfers WHERE status = 'posted' AND to_user_id = \
         '11111111-1111-4111-8111-111111111111'",
    );
    let spent = b.count(
        "SELECT count(*) FROM bank.pay_links l WHERE EXISTS (SELECT 1 FROM bank.personal_transfers t \
           WHERE t.transfer_id = 'paylink:' || l.link_id AND t.status = 'posted')",
    );
    assert_eq!(
        paid, spent,
        "every send to the owner is one link's one send"
    );
}

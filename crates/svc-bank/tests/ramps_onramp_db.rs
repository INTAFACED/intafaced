//! Slice `ramps`' on-ramp half against the Rust door on a real Postgres: add money, the customer's quotes and on-ramps,
//! the operator's credit, the desk's ramp reads, the pay-in partner's job doors, TEST page and loopback record. Each test
//! is named after the TypeScript test's words and enters through the door, as the TypeScript drives the router; the
//! partner's "paid" and "returned", which the TypeScript calls on the service, go through their signed job doors here,
//! and its approve through `/test/payin-sim/pay/:id/approve`.
//!
//! Ported:
//! - `ramps/add-money.db`: all 45. The two `partnerHolds` tests call it through the door (a call of slice `spaces`); the
//!   tests that check a credit's hold read it from the TEST partner itself. `paid with no hash` goes through the job
//!   door, whose body shape refuses `0x1234` (`bank.validation_failed`) before the work would.
//! - `ops/onramp-quotes.db`: all 5 (its two page-size refusals in one test, over both calls).
//! - `ramps/ramps.test`: the on-ramp and credit tests (no programme, fiat with mode none, a live rail, no or sandbox pay
//!   rails, a moving rail id, a non-positive fiat amount, a blank asset, the deposit, idempotence and its conflict). A
//!   negative amount is refused by the door's schema, so only `0` reaches the credit. Left: its off-ramp, cooling,
//!   destination, sanctions-on-send and conservation tests (the off-ramp is ported elsewhere) and its pure programme
//!   tests (held by `rails.rs`).
//! - `ramps/ramps-fiat-product`, `ramps/ramps.reachable`: the programme, `fiatSettle` (empty, in-repo, live) and `live`
//!   doors, and a customer refused `ops.creditOnramp`. Left: their off-ramp halves and source-text checks.
//! - `ramps/customer-ramps-deposits`: `onrampQuote`, `onrampCreate`, the bank-transfer instruction and `offrampQuote`'s
//!   refusals. Left: `offrampQuote` with a fee schedule (no fee source is wired anywhere yet) and the address-book,
//!   deposit and asset tests (other parts of the slice).
//! - `ramps/test-ramp-switches`: both.
//! - `ops/ramp-health`, `ops/ramp-metrics`, `ramps/payin-sim`, `ramps/test-ramp-partner-record`: through the doors (the
//!   window refusal and the crypto rail's attempts; no data versus the partner's book; the page; the record on loopback
//!   only and equal to the desk). Left: their pure catalogue-parsing and book-arithmetic unit tests, and
//!   `onramp-sim`, `pay-fiat-adapter`, `ramp-partner-book` unit suites, whose functions are pure and not doors.
//! - `ramps/ramp-kind-crypto`: the fiat refusals. Left: its direct-insert table checks (the migration's).
//!
//! Added for the Rust port's money path: a credit whose ledger answer is lost after booking, one svc-ledger refuses,
//! and one with the custodial layer off.
//!
//! The ledger is a stand-in that books `deposit` once per business key, can refuse with svc-ledger's code, or loses its
//! answer after booking. Without `TEST_DATABASE_URL` each test skips; with `REQUIRE_POSTGRES=1` it fails.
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

use k256::ecdsa::SigningKey;
use service_kit::approvals::{
    ConsumeError, ConsumeInput, Consumed, Facts, PrincipalBinding, random_uuid,
};
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use sha3::{Digest, Keccak256};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::partner::{AccountRef, Funding, TestPartner};
use svc_bank::ramps::onramp::payin::{self, PayinSim};
use svc_bank::ramps::onramp::{Wiring as OnrampWiring, add_money, sim};
use svc_bank::ramps::{Settings as RampSettings, Wiring as RampsWiring};
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, LedgerTx, Lookup, Lookups,
    PostFailure,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::Rules;
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::{Approvals, Wiring as TransfersWiring};

use service_kit::server::Reply;
use support::TestDb;

const SECRET: &str = "a-bank-ramps-onramp-db-edge-secret-long-ok";
const INTERNAL: &str = "a-bank-ramps-onramp-db-internal-secret-ok";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const OPERATOR: &str = "77777777-7777-4777-8777-777777777777";
const APPROVER: &str = "88888888-8888-4888-8888-888888888888";
const CUSTOMER: &[&str] = &["bank:read", "bank:write"];
const KEY: &str = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const WALLET: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const STRANGER_KEY: &str = "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const CLEAR_LIST: &str = "*:0x00000000000000000000000000000000005a1c7d";

fn uuid() -> String {
    random_uuid().unwrap()
}

fn now_ms() -> i64 {
    door::system_now().0
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Default)]
struct BookState {
    booked: Vec<(String, String, Json)>,
    available: BTreeMap<(String, String), Amount>,
    refuse: Option<String>,
    lose_next: bool,
    asked: usize,
}

#[derive(Clone, Default)]
struct Book(Arc<Mutex<BookState>>);

impl Book {
    fn journal(&self) -> Vec<(String, String, Json)> {
        self.0.lock().unwrap().booked.clone()
    }
    fn available(&self, user: &str) -> Amount {
        self.0
            .lock()
            .unwrap()
            .available
            .get(&(user.to_owned(), "USDT".to_owned()))
            .copied()
            .unwrap_or(Amount::ZERO)
    }
}

impl Ledger for Book {
    fn balance(&self, a: &LedgerAccount) -> Result<Amount, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .available
            .get(&(a.owner_id.clone(), a.asset_id.clone()))
            .copied()
            .unwrap_or(Amount::ZERO))
    }
    fn balances(&self, _t: &str, _o: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(Vec::new())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Ok(Vec::new())
    }
    fn post_recipe(&self, recipe: &str, input: &Json, key: &str) -> Result<LedgerTx, PostFailure> {
        let mut st = self.0.lock().unwrap();
        st.asked += 1;
        if let Some(code) = st.refuse.clone() {
            return Err(PostFailure::Coded {
                code,
                message: "svc-ledger refused the post".to_owned(),
                attempts: 1,
            });
        }
        let n = st.booked.iter().position(|(_, k, _)| k == key);
        let id = match n {
            Some(i) => format!("tx-{i}"),
            None => {
                assert_eq!(recipe, "deposit");
                let user = s(input, "userId");
                let asset = s(input, "assetId");
                let amount = amt(&s(input, "amount"));
                *st.available.entry((user, asset)).or_default() += amount;
                st.booked
                    .push((recipe.to_owned(), key.to_owned(), input.clone()));
                format!("tx-{}", st.booked.len() - 1)
            }
        };
        if std::mem::take(&mut st.lose_next) {
            return Err(PostFailure::Unknown("reply lost after commit".to_owned()));
        }
        Ok(LedgerTx {
            id,
            key: key.to_owned(),
            posted_at: door::system_now(),
            entries: Vec::new(),
        })
    }
}

type Issued = (BTreeMap<String, (String, String)>, usize);

#[derive(Clone, Default)]
struct Desk(Arc<Mutex<Issued>>);

impl Desk {}

impl Approvals for Desk {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        _principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        let mut st = self.0.lock().unwrap();
        let refused = || ConsumeError::Refused("approval does not match this change".to_owned());
        let (action, hash) = st.0.remove(input.approval_id).ok_or_else(refused)?;
        if hash != input.payload_hash || input.target_id != action {
            return Err(refused());
        }
        st.1 += 1;
        Ok((
            Consumed {
                action_type: action.clone(),
                target_service: "svc-bank".to_owned(),
                target_id: action,
                status: "CONSUMED".to_owned(),
                requester_id: OPERATOR.to_owned(),
                approver_id: Some(APPROVER.to_owned()),
                approver_is_founder: Some(true),
                requester_is_founder: Some(true),
            },
            Facts {
                kind: None,
                expires_at: Instant(now_ms() + 60_000).iso(),
            },
        ))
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

#[derive(Default)]
struct Opts {
    stand_in: Option<sim::OnrampSim>,
    payin: Option<PayinSim>,
    partner: Option<TestPartner>,
    custody_off: bool,
    sanctions: Option<&'static str>,
}

struct Bank {
    db: TestDb,
    ledger: Book,
    desk: Desk,
}

fn rates(seconds: i64, lines: &[(&str, &str)]) -> sim::OnrampSim {
    let quotes: Vec<String> = lines
        .iter()
        .map(|(country, method)| {
            format!(
                r#"{{"country":"{country}","method":"{method}","asset":"USDT","payCurrency":"EUR","rate":"2","fee":"1","deliveryEstimate":{}}}"#,
                if seconds == 30 { r#""TEST 1 day""# } else { "null" }
            )
        })
        .collect();
    let raw = format!(
        r#"{{"label":"TEST add-money stand-in","quoteValidSeconds":{seconds},"quotes":[{}]}}"#,
        quotes.join(",")
    );
    sim::OnrampSim {
        catalogue: sim::parse(Some(&raw)).unwrap(),
    }
}

fn pay_in(bank_transfer: bool) -> PayinSim {
    let raw = if bank_transfer {
        r#"{"label":"TEST pay-in stand-in","methods":["pay_by_bank"],"bankTransfer":{"accountName":"TEST pay-in stand-in account","accountRef":"NL91 ABNA 0417 1643 00"}}"#
    } else {
        r#"{"label":"TEST pay-in stand-in","methods":["pay_by_bank"]}"#
    };
    PayinSim::new(
        payin::parse(Some(raw)).unwrap(),
        url::Url::parse("http://127.0.0.1:14999").unwrap(),
        url::Url::parse("http://127.0.0.1:3210/bank/ramps/new").unwrap(),
        None,
    )
}

fn stack() -> Opts {
    Opts {
        stand_in: Some(rates(
            600,
            &[("NL", "pay_by_bank"), ("NL", "bank_transfer")],
        )),
        payin: Some(pay_in(false)),
        ..Opts::default()
    }
}

impl Bank {
    fn door(&self, o: Opts) -> BankDoor {
        let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        let mut transfers = TransfersWiring::none();
        transfers.approvals = Box::new(self.desk.clone());
        let onramp = OnrampWiring {
            stand_in: o.stand_in,
            partner: o.payin,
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
            store: self.db.store(),
        })
        .unwrap()
        .with_partner(PartnerWiring {
            partner: o.partner,
            freeze: Box::new(Open),
            custody_layer: if o.custody_off { "off" } else { "on" }.to_owned(),
            cash_legs: None,
            pay_in: None,
        })
        .with_spaces(SpacesWiring {
            ledger: Box::new(self.ledger.clone()),
            directory: Box::new(NoPeople),
            lookups: Lookups::default(),
            rules: Rules {
                space_limit: None,
                unlock_wait_hours: None,
            },
            terms: Terms {
                invite_minutes: None,
                people_cap: None,
                card_programme: ("card-sim".to_owned(), true),
            },
            tables: Tables { currencies: None },
        })
        .with_transfers(transfers)
        .with_ramps(RampsWiring {
            settings: RampSettings {
                destination_sanctions: Some(o.sanctions.unwrap_or(CLEAR_LIST).to_owned())
                    .filter(|s| !s.is_empty()),
                app_env: Some("test".to_owned()),
                node_env: Some("test".to_owned()),
                ..RampSettings::default()
            },
            book: svc_bank::ramps::book::Wiring::none(),
            onramp,
        })
    }
    fn sql(&self, q: &str) {
        self.db.client().batch_execute(q).unwrap();
    }
    fn count(&self, q: &str) -> i64 {
        self.db.count(q)
    }
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    Some(Bank {
        db,
        ledger: Book::default(),
        desk: Desk::default(),
    })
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
    fn data(&self, k: &str) -> Option<Json> {
        self.1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get(k))
            .cloned()
    }
    fn cause(&self) -> String {
        if let Some(Json::String(c)) = self.data("cause").and_then(|c| c.get("code").cloned()) {
            return c;
        }
        match self.1.get("code") {
            Some(Json::String(c)) if self.0 != 200 => c.clone(),
            _ => format!("no cause: {} {}", self.0, self.1.compact()),
        }
    }
    fn body(&self) -> Json {
        assert_eq!(self.0, 200, "{}", self.1.compact());
        self.1.clone()
    }

    fn trpc(&self) -> String {
        match self.data("code") {
            Some(Json::String(c)) => c,
            _ => format!("ok: {}", self.1.compact()),
        }
    }
}

fn send(
    door: &BankDoor,
    method: &str,
    url: &str,
    body: &str,
    headers: &[(String, String)],
) -> (u16, String) {
    let res = door.handle_from(
        &Request {
            method,
            url,
            headers,
            body,
        },
        "req-ramps-onramp-db",
        "127.0.0.1",
    );
    (res.status, res.body)
}

fn call(door: &BankDoor, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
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
    let mut headers = person(user, scopes);
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let (status, body) = send(door, method, &url, &body, &headers);
    Answer(status, json::parse(&body).unwrap())
}

fn job(door: &BankDoor, path: &str, input: &Json) -> Answer {
    let body = input.compact();
    let mut headers = s2s::legacy_headers("svc-bank", INTERNAL, &body, system_seconds()).unwrap();
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let (status, out) = send(door, "POST", path, &body, &headers);
    Answer(status, json::parse(&out).unwrap())
}

fn obj(fields: &[(&str, Json)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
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

fn matches(got: &Json, want: &Json) {
    match want {
        Json::Object(fields) => {
            for (k, v) in fields {
                let g = got
                    .get(k)
                    .unwrap_or_else(|| panic!("no {k} in {}", got.compact()));
                matches(g, v);
            }
        }
        other => assert_eq!(got, other, "in {}", got.compact()),
    }
}

fn without_onramp(j: &Json) -> Json {
    match j {
        Json::Object(f) => Json::Object(f.iter().filter(|(k, _)| k != "onramp").cloned().collect()),
        other => other.clone(),
    }
}

fn ask(amount: &str, country: &str) -> Vec<(&'static str, Json)> {
    vec![
        ("assetId", Json::str("USDT")),
        ("amount", Json::str(amount)),
        ("country", Json::str(country)),
    ]
}

fn with(mut base: Vec<(&'static str, Json)>, more: &[(&'static str, Json)]) -> Json {
    for (k, v) in more {
        base.retain(|(b, _)| b != k);
        base.push((k, v.clone()));
    }
    obj(&base)
}

fn methods(door: &BankDoor, user: &str, amount: &str, country: &str) -> Vec<Json> {
    arr(&call(
        door,
        user,
        CUSTOMER,
        "addMoney.methods",
        &obj(&ask(amount, country)),
    )
    .ok()
    .get("methods")
    .cloned()
    .unwrap())
}

fn method<'m>(ms: &'m [Json], m: &str) -> &'m Json {
    ms.iter().find(|x| s(x, "method") == m).unwrap()
}

fn quote_id(ms: &[Json], m: &str) -> String {
    s(method(ms, m).get("quote").unwrap(), "quoteId")
}

fn start(door: &BankDoor, user: &str, input: &Json) -> Answer {
    call(door, user, CUSTOMER, "addMoney.start", input)
}

fn requests(door: &BankDoor, user: &str) -> Vec<Json> {
    arr(&call(
        door,
        user,
        CUSTOMER,
        "addMoney.requests",
        &obj(&[("limit", Json::int(10))]),
    )
    .ok())
}

fn request_of(door: &BankDoor, user: &str, id: &str) -> Answer {
    call(
        door,
        user,
        CUSTOMER,
        "addMoney.request",
        &obj(&[("requestId", Json::str(id))]),
    )
}

fn paid(door: &BankDoor, id: &str, amount: &str, currency: &str, tx: Option<&str>) -> Answer {
    let mut f = vec![
        ("requestId", Json::str(id)),
        ("paidAmount", Json::str(amount)),
        ("payCurrency", Json::str(currency)),
    ];
    if let Some(t) = tx {
        f.push(("deliveryTx", Json::str(t)));
    }
    job(door, "/internal/jobs/payin-sim/paid", &obj(&f))
}

fn returned(door: &BankDoor, id: &str) -> Answer {
    job(
        door,
        "/internal/jobs/payin-sim/returned",
        &obj(&[("requestId", Json::str(id))]),
    )
}

fn approve(door: &BankDoor, id: &str) -> (u16, String) {
    let headers = vec![(
        "content-type".to_owned(),
        "application/x-www-form-urlencoded".to_owned(),
    )];
    send(
        door,
        "POST",
        &format!("/test/payin-sim/pay/{id}/approve"),
        "",
        &headers,
    )
}

fn opened_view(door: &BankDoor, id: &str) -> Result<add_money::PageAnswer, Refusal> {
    door.ramps_deps(door.now(), |d| {
        let o = svc_bank::ramps::onramp::Onramp { w: &d.w.onramp };
        add_money::opened(d, &o, id)
    })
}

fn opened(door: &BankDoor, user: &str) -> (Json, Json) {
    let nl = ask("12.345678", "NL");
    let ms = methods(door, user, "12.345678", "NL");
    let quote = method(&ms, "pay_by_bank").get("quote").cloned().unwrap();
    let request = start(
        door,
        user,
        &with(
            nl,
            &[
                ("requestId", Json::str(uuid())),
                ("method", Json::str("pay_by_bank")),
                ("quoteId", Json::str(s(&quote, "quoteId"))),
            ],
        ),
    )
    .ok();
    (quote, request)
}

fn personal_sign(message: &str, key_hex: &str) -> String {
    let key: Vec<u8> = (0..key_hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&key_hex[i..i + 2], 16).unwrap())
        .collect();
    let key = SigningKey::from_slice(&key).unwrap();
    let mut h = Keccak256::new();
    h.update(format!("\x19Ethereum Signed Message:\n{}", message.len()).as_bytes());
    h.update(message.as_bytes());
    let digest = h.finalize();
    let (sig, id) = key.sign_prehash_recoverable(&digest);
    let mut out = sig.to_bytes().to_vec();
    out.push(id.to_byte() + 27);
    format!(
        "0x{}",
        out.iter().map(|b| format!("{b:02x}")).collect::<String>()
    )
}

fn wallet_start(
    door: &BankDoor,
    user: &str,
    id: &str,
    signature: Option<String>,
    quote: Option<&str>,
) -> Answer {
    let mut f = vec![
        ("requestId", Json::str(id)),
        ("method", Json::str("pay_by_bank")),
        ("walletAddress", Json::str(WALLET)),
    ];
    if let Some(sig) = signature {
        f.push(("walletSignature", Json::str(sig)));
    }
    if let Some(q) = quote {
        f.push(("quoteId", Json::str(q)));
    }
    start(door, user, &with(ask("12.345678", "NL"), &f))
}

fn to_wallet(door: &BankDoor, user: &str) -> (Json, Json) {
    let ms = methods(door, user, "12.345678", "NL");
    let quote = method(&ms, "pay_by_bank").get("quote").cloned().unwrap();
    let id = uuid();
    let sig = personal_sign(&add_money::wallet_delivery_message(&id, WALLET), KEY);
    let request = wallet_start(door, user, &id, Some(sig), Some(&s(&quote, "quoteId"))).ok();
    (quote, request)
}

const TX: &str = "0xabababababababababababababababababababababababababababababababab";

#[test]
fn an_accepted_quote_must_be_the_callers_own_and_on_the_requests_terms_otherwise_nothing_is_kept_or_opened()
 {
    let Some(b) = bank() else { return };
    let door = b.door(Opts {
        payin: Some(pay_in(true)),
        ..stack()
    });
    let q = quote_id(&methods(&door, ADA, "1", "nl"), "bank_transfer");
    for more in [
        vec![("amount", Json::str("20"))],
        vec![("assetId", Json::str("USDC"))],
        vec![("country", Json::str("FR"))],
    ] {
        let mut f = vec![
            ("requestId", Json::str(uuid())),
            ("method", Json::str("bank_transfer")),
            ("quoteId", Json::str(&q)),
        ];
        f.extend(more);
        assert_eq!(
            start(&door, ADA, &with(ask("1", "nl"), &f)).cause(),
            "bank.ramp_conflict"
        );
    }
    let stolen = start(
        &door,
        BOB,
        &with(
            ask("1", "nl"),
            &[
                ("requestId", Json::str(uuid())),
                ("method", Json::str("bank_transfer")),
                ("quoteId", Json::str(&q)),
            ],
        ),
    );
    assert_eq!(stolen.cause(), "bank.onramp_quote_missing");
    assert_eq!(b.count("SELECT count(*) FROM bank.add_money_requests"), 0);
    assert_eq!(b.count("SELECT count(*) FROM bank.customer_onramps"), 0);
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn paid_credits_the_quote_receive_amount_exactly_once_through_the_deposit_recipe_from_its_rail() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    approve(&door, &id);
    let pay = s(&quote, "payAmount");
    let first = paid(&door, &id, &pay, "EUR", None).body();
    matches(
        &first,
        &obj(&[
            ("status", Json::str("credited")),
            ("creditedAmount", Json::str(s(&quote, "amount"))),
        ]),
    );
    for at in ["createdAt", "openedAt", "pendingAt", "creditedAt"] {
        assert_ne!(s(&first, at), "null");
    }
    let (second, third) = std::thread::scope(|sc| {
        let a = sc.spawn(|| paid(&door, &id, &pay, "EUR", None).body());
        let c = sc.spawn(|| paid(&door, &id, &pay, "EUR", None).body());
        (a.join().unwrap(), c.join().unwrap())
    });
    assert_eq!(second, first);
    assert_eq!(third, first);
    let journal = b.ledger.journal();
    assert_eq!(journal.len(), 1);
    assert_eq!(
        journal[0].1,
        format!("deposit:{}:add-money:{id}", payin::PAYIN_SIM_RAIL)
    );
    assert_eq!(b.ledger.available(ADA), amt(&s(&quote, "amount")));
    matches(&request_of(&door, ADA, &id).ok(), &without_onramp(&first));
    let staff = |path| {
        call(
            &door,
            "staff",
            &["admin:read"],
            path,
            &obj(&[("limit", Json::int(10))]),
        )
        .ok()
    };
    let shown = arr(&staff("ops.onrampQuotes"));
    let ours = shown
        .iter()
        .find(|q| s(q, "quoteId") == s(&quote, "quoteId"))
        .unwrap();
    for key in ["payAmount", "fee", "rate"] {
        assert_eq!(s(ours, key), s(&quote, key), "{key}");
    }
    assert_eq!(s(ours, "userId"), ADA);
    assert!(arr(staff("ops.onrampFeesNotKnown").get("rows").unwrap()).is_empty());
}

#[test]
fn a_wallet_the_person_has_not_signed_for_or_signed_for_another_request_is_refused_before_anything_is_kept()
 {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let id = uuid();
    for sig in [
        None,
        Some(personal_sign(
            &add_money::wallet_delivery_message(&id, WALLET),
            STRANGER_KEY,
        )),
        Some(personal_sign(
            &add_money::wallet_delivery_message(&uuid(), WALLET),
            KEY,
        )),
    ] {
        assert_eq!(
            wallet_start(&door, ADA, &id, sig, None).cause(),
            "bank.wallet_delivery_unproven"
        );
    }
    assert_eq!(b.count("SELECT count(*) FROM bank.add_money_requests"), 0);
    assert_eq!(b.count("SELECT count(*) FROM bank.customer_onramps"), 0);
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn a_wallet_the_sanctions_list_names_or_any_while_the_list_is_unset_is_refused_before_anything_is_kept()
 {
    let Some(b) = bank() else { return };
    let listed: &'static str = Box::leak(format!("*:{WALLET}").into_boxed_str());
    let mut codes = Vec::new();
    for list in [listed, ""] {
        let door = b.door(Opts {
            sanctions: Some(list),
            ..stack()
        });
        let id = uuid();
        let sig = personal_sign(&add_money::wallet_delivery_message(&id, WALLET), KEY);
        codes.push(wallet_start(&door, ADA, &id, Some(sig), None).cause());
    }
    assert_eq!(
        codes,
        [
            "bank.destination_sanctions_listed",
            "bank.destination_sanctions_unset"
        ]
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.add_money_requests"), 0);
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn another_transfer_for_a_delivered_purchase_or_a_transfer_for_a_balance_request_is_a_conflict() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = to_wallet(&door, ADA);
    let id = s(&request, "requestId");
    let pay = s(&quote, "payAmount");
    paid(&door, &id, &pay, "EUR", Some(TX)).body();
    let other = format!("0x{}", "cd".repeat(32));
    assert_eq!(
        paid(&door, &id, &pay, "EUR", Some(&other)).cause(),
        "bank.ramp_conflict"
    );
    let (bq, br) = opened(&door, BOB);
    let bid = s(&br, "requestId");
    assert_eq!(
        paid(&door, &bid, &s(&bq, "payAmount"), "EUR", Some(TX)).cause(),
        "bank.ramp_conflict"
    );
    assert_eq!(s(&request_of(&door, BOB, &bid).ok(), "status"), "opened");
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn a_delivered_purchase_is_never_returned_here_and_the_same_id_for_a_balance_is_a_conflict() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = to_wallet(&door, ADA);
    let id = s(&request, "requestId");
    paid(&door, &id, &s(&quote, "payAmount"), "EUR", Some(TX)).body();
    assert_eq!(returned(&door, &id).cause(), "bank.ramp_conflict");
    let again = start(
        &door,
        ADA,
        &with(
            ask("12.345678", "NL"),
            &[
                ("requestId", Json::str(&id)),
                ("method", Json::str("pay_by_bank")),
            ],
        ),
    );
    assert_eq!(again.cause(), "bank.ramp_conflict");
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn refuses_a_wallet_that_is_not_an_address_before_keeping_anything() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let a = start(
        &door,
        ADA,
        &with(
            ask("12.345678", "NL"),
            &[
                ("requestId", Json::str(uuid())),
                ("method", Json::str("pay_by_bank")),
                ("walletAddress", Json::str(format!("0x{}", "0".repeat(40)))),
            ],
        ),
    );
    assert_eq!(a.cause(), "bank.ramp_invalid_destination");
    assert_eq!(b.count("SELECT count(*) FROM bank.add_money_requests"), 0);
}

#[test]
fn a_crash_after_the_credit_and_before_the_row_said_so_catches_up_on_the_next_paid_crediting_nothing_twice()
 {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    let pay = s(&quote, "payAmount");
    paid(&door, &id, &pay, "EUR", None).body();
    b.sql(&format!(
        "UPDATE bank.add_money_requests SET status = 'opened', credited_at = NULL, credited_amount = NULL, \
           ledger_tx_id = NULL WHERE id = '{id}'"
    ));
    matches(
        &paid(&door, &id, &pay, "EUR", None).body(),
        &obj(&[
            ("status", Json::str("credited")),
            ("creditedAmount", Json::str(s(&quote, "amount"))),
        ]),
    );
    assert_eq!(b.ledger.journal().len(), 1);
    assert_eq!(b.ledger.available(ADA), amt(&s(&quote, "amount")));
}

#[test]
fn paid_in_another_amount_or_currency_than_the_payment_opened_credits_nothing() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    for (amount, currency) in [
        ("25.691355".to_owned(), "EUR"),
        (s(&quote, "payAmount"), "GBP"),
    ] {
        assert_eq!(
            paid(&door, &id, &amount, currency, None).cause(),
            "bank.onramp_paid_mismatch"
        );
    }
    assert!(b.ledger.journal().is_empty());
    assert_eq!(
        opened_view(&door, &id).unwrap().viewed.request.status,
        "opened"
    );
}

fn held_at_partner() -> TestPartner {
    let tp = TestPartner::new().unwrap();
    {
        let mut st = tp.lock();
        let mut sw = st.board.get(ADA);
        sw.custody = "off".to_owned();
        st.board.set(ADA, sw);
    }
    tp
}

fn at_partner(b: &Bank) -> BankDoor {
    b.door(Opts {
        partner: Some(held_at_partner()),
        ..stack()
    })
}

fn fund(door: &BankDoor, id: &str, amount: &str) {
    let p = door.partner().partner.as_ref().unwrap();
    p.lock()
        .fund(
            ADA,
            &Funding {
                fund_id: id.to_owned(),
                asset_id: "USDT".to_owned(),
                amount: amt(amount),
            },
            door.now(),
        )
        .unwrap();
}

fn partner_balance(door: &BankDoor) -> Amount {
    door.partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .book
        .amount(&AccountRef::main(ADA, "USDT"))
}

#[test]
fn returned_is_taken_back_at_the_partner_once_its_hold_goes_and_the_ledger_posts_nothing() {
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    fund(&door, "fund-ada-50r", "50");
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    paid(&door, &id, &s(&quote, "payAmount"), "EUR", None).body();
    let first = returned(&door, &id).body();
    matches(
        &first,
        &obj(&[
            ("status", Json::str("returned")),
            ("creditedBy", Json::str("partner")),
            ("creditedAmount", Json::str(s(&quote, "amount"))),
        ]),
    );
    let (second, third) = std::thread::scope(|sc| {
        let a = sc.spawn(|| returned(&door, &id).body());
        let c = sc.spawn(|| returned(&door, &id).body());
        (a.join().unwrap(), c.join().unwrap())
    });
    assert_eq!(second, first);
    assert_eq!(third, first);
    assert!(b.ledger.journal().is_empty());
    assert_eq!(partner_balance(&door), amt("50"));
    let holds = door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .purchase_holds(ADA, door.now())
        .unwrap()
        .unwrap();
    assert!(holds.holds.is_empty());
}

#[test]
fn a_refused_request_an_unknown_id_or_a_request_someone_else_asks_for_is_never_approved_credited_or_shown()
 {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let refused = start(
        &door,
        ADA,
        &with(
            ask("20", "DE"),
            &[
                ("requestId", Json::str(uuid())),
                ("method", Json::str("card")),
            ],
        ),
    )
    .ok();
    assert_eq!(s(&refused, "status"), "refused");
    let rid = s(&refused, "requestId");
    let (status, body) = approve(&door, &rid);
    assert_eq!(status, 409, "{body}");
    assert!(body.contains("bank.ramp_conflict"));
    assert_eq!(
        paid(&door, &rid, "1", "EUR", None).cause(),
        "bank.ramp_conflict"
    );
    let (status, body) = approve(&door, &uuid());
    assert_eq!(status, 404, "{body}");
    assert!(body.contains("bank.add_money_request_missing"));
    let (_q, request) = opened(&door, ADA);
    assert_eq!(
        request_of(&door, BOB, &s(&request, "requestId")).cause(),
        "bank.add_money_request_missing"
    );
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn with_no_pay_in_partner_wired_approving_and_paid_refuse_by_name_and_nothing_moves() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    let plain = b.door(Opts {
        stand_in: Some(rates(600, &[("NL", "pay_by_bank")])),
        ..Opts::default()
    });
    assert_eq!(approve(&plain, &id).0, 404);
    assert_eq!(
        paid(&plain, &id, &s(&quote, "payAmount"), "EUR", None).cause(),
        "bank.fiat_ramp_socket"
    );
    let page = plain.ramps_deps(plain.now(), |d| {
        let o = svc_bank::ramps::onramp::Onramp { w: &d.w.onramp };
        add_money::approved(d, &o, &id).map(|_| ())
    });
    assert!(matches!(page, Err(Refusal::Bank(e)) if e.row.code == "bank.fiat_ramp_socket"));
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn paid_without_the_transfer_or_with_no_hash_is_refused_and_changes_nothing() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = to_wallet(&door, ADA);
    let id = s(&request, "requestId");
    for tx in [None, Some("0x1234")] {
        let a = paid(&door, &id, &s(&quote, "payAmount"), "EUR", tx);
        let want = if tx.is_some() {
            "bank.validation_failed"
        } else {
            "bank.onramp_delivery_missing"
        };
        assert_eq!(a.cause(), want);
    }
    matches(
        &request_of(&door, ADA, &id).ok(),
        &obj(&[("status", Json::str("opened")), ("deliveredAt", Json::Null)]),
    );
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn the_partner_down_takes_nothing_back_and_leaves_it_credited_for_its_next_returned() {
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    paid(&door, &id, &s(&quote, "payAmount"), "EUR", None).body();
    set_down(&door, true);
    assert_eq!(returned(&door, &id).cause(), "bank.partner_unavailable");
    matches(
        &request_of(&door, ADA, &id).ok(),
        &obj(&[
            ("status", Json::str("credited")),
            ("returnedAt", Json::Null),
        ]),
    );
    set_down(&door, false);
    assert_eq!(s(&returned(&door, &id).body(), "status"), "returned");
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn the_partner_down_credits_nothing_and_leaves_the_request_as_it_was_for_its_next_paid() {
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    let pay = s(&quote, "payAmount");
    set_down(&door, true);
    assert_eq!(
        paid(&door, &id, &pay, "EUR", None).cause(),
        "bank.partner_unavailable"
    );
    matches(
        &request_of(&door, ADA, &id).ok(),
        &obj(&[("status", Json::str("opened")), ("creditedBy", Json::Null)]),
    );
    set_down(&door, false);
    matches(
        &paid(&door, &id, &pay, "EUR", None).body(),
        &obj(&[
            ("status", Json::str("credited")),
            ("creditedBy", Json::str("partner")),
        ]),
    );
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn a_request_not_credited_refused_or_unknown_is_never_returned_and_nothing_moves() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (_q, request) = opened(&door, ADA);
    let refused = start(
        &door,
        ADA,
        &with(
            ask("20", "DE"),
            &[
                ("requestId", Json::str(uuid())),
                ("method", Json::str("card")),
            ],
        ),
    )
    .ok();
    for id in [s(&request, "requestId"), s(&refused, "requestId")] {
        assert_eq!(returned(&door, &id).cause(), "bank.ramp_conflict");
    }
    assert_eq!(
        returned(&door, &uuid()).cause(),
        "bank.add_money_request_missing"
    );
    let v = opened_view(&door, &s(&request, "requestId"))
        .unwrap()
        .viewed
        .request;
    assert_eq!((v.status.as_str(), v.returned_at), ("opened", None));
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn the_same_id_on_other_terms_or_by_someone_else_is_a_conflict_and_requests_are_only_ever_the_callers_own()
 {
    let Some(b) = bank() else { return };
    let door = b.door(Opts::default());
    let id = uuid();
    start(
        &door,
        ADA,
        &with(
            ask("20", "de"),
            &[("requestId", Json::str(&id)), ("method", Json::str("card"))],
        ),
    )
    .ok();
    for (who, amount, m) in [
        (ADA, "21", "card"),
        (ADA, "20", "wallet_pay"),
        (BOB, "20", "card"),
    ] {
        let a = start(
            &door,
            who,
            &with(
                ask(amount, "de"),
                &[("requestId", Json::str(&id)), ("method", Json::str(m))],
            ),
        );
        assert_eq!(a.cause(), "bank.ramp_conflict");
    }
    assert!(requests(&door, BOB).is_empty());
    assert_eq!(requests(&door, ADA).len(), 1);
}

#[test]
fn a_payment_the_custodial_layer_credited_on_the_ledger_is_never_taken_back_here_refused_and_the_ledger_posts_nothing_more()
 {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    paid(&door, &id, &s(&quote, "payAmount"), "EUR", None).body();
    assert_eq!(returned(&door, &id).cause(), "bank.ramp_conflict");
    assert_eq!(b.ledger.journal().len(), 1);
    assert_eq!(b.ledger.available(ADA), amt(&s(&quote, "amount")));
    let v = opened_view(&door, &id).unwrap().viewed.request;
    assert_eq!((v.status.as_str(), v.returned_at), ("credited", None));
}

#[test]
fn paid_is_credited_by_the_partner_once_held_back_until_its_release_time_and_the_ledger_posts_nothing()
 {
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    fund(&door, "fund-ada-50", "50");
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    approve(&door, &id);
    let pay = s(&quote, "payAmount");
    let before = now_ms();
    let first = paid(&door, &id, &pay, "EUR", None).body();
    matches(
        &first,
        &obj(&[
            ("status", Json::str("credited")),
            ("creditedAmount", Json::str(s(&quote, "amount"))),
            ("creditedBy", Json::str("partner")),
        ]),
    );
    let (second, third) = std::thread::scope(|sc| {
        let a = sc.spawn(|| paid(&door, &id, &pay, "EUR", None).body());
        let c = sc.spawn(|| paid(&door, &id, &pay, "EUR", None).body());
        (a.join().unwrap(), c.join().unwrap())
    });
    assert_eq!(second, first);
    assert_eq!(third, first);
    assert!(b.ledger.journal().is_empty());
    assert_eq!(
        partner_balance(&door),
        amt("50") + amt(&s(&quote, "amount"))
    );
    let holds = door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .purchase_holds(ADA, door.now())
        .unwrap()
        .unwrap();
    assert_eq!(holds.holds.len(), 1);
    assert!(holds.released.is_empty());
    let h = &holds.holds[0];
    assert_eq!(
        (h.asset_id.as_str(), h.amount, h.paid_by.as_str()),
        ("USDT", amt(&s(&quote, "amount")), "bank_pull")
    );
    assert!(
        h.release_at.0 >= before + svc_bank::partner::desks::hold_days("bank_pull") * 86_400_000
    );
}

#[test]
fn a_crash_after_the_partner_credited_and_before_the_row_said_so_catches_up_credited_once() {
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    let pay = s(&quote, "payAmount");
    paid(&door, &id, &pay, "EUR", None).body();
    b.sql(&format!(
        "UPDATE bank.add_money_requests SET status = 'opened', credited_at = NULL, credited_amount = NULL, \
           partner_pay_in_ref = NULL WHERE id = '{id}'"
    ));
    matches(
        &paid(&door, &id, &pay, "EUR", None).body(),
        &obj(&[
            ("status", Json::str("credited")),
            ("creditedBy", Json::str("partner")),
        ]),
    );
    assert_eq!(partner_balance(&door), amt(&s(&quote, "amount")));
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn a_crash_after_the_partner_took_it_back_and_before_the_row_said_so_catches_up_taken_back_once() {
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    fund(&door, "fund-ada-50c", "50");
    let (quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    paid(&door, &id, &s(&quote, "payAmount"), "EUR", None).body();
    returned(&door, &id).body();
    b.sql(&format!(
        "UPDATE bank.add_money_requests SET status = 'credited', returned_at = NULL, return_ref = NULL WHERE id = '{id}'"
    ));
    assert_eq!(s(&returned(&door, &id).body(), "status"), "returned");
    assert_eq!(partner_balance(&door), amt("50"));
    assert!(b.ledger.journal().is_empty());
}

fn set_down(door: &BankDoor, down: bool) {
    let p = door.partner().partner.as_ref().unwrap();
    let mut st = p.lock();
    let mut sw = st.board.get(ADA);
    sw.down = down;
    st.board.set(ADA, sw);
}

#[test]
fn approved_on_the_page_is_pending_and_sends_the_payer_back_approving_again_changes_nothing() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (_quote, request) = opened(&door, ADA);
    let id = s(&request, "requestId");
    assert_eq!(
        opened_view(&door, &id).unwrap().return_url,
        format!("http://127.0.0.1:3210/bank/ramps/new?request={id}")
    );
    let page = reply(&door, "GET", &format!("/test/payin-sim/pay/{id}"), &[]);
    assert_eq!(page.response.status, 200);
    assert_eq!(page.content_type, Some("text/html; charset=utf-8"));
    assert_eq!(
        page.headers,
        vec![
            ("cache-control", "no-store".to_owned()),
            (
                "content-security-policy",
                "default-src 'none'; form-action 'self' http://127.0.0.1:3210; frame-ancestors 'none'".to_owned()
            ),
        ]
    );
    let form = vec![(
        "content-type".to_owned(),
        "application/x-www-form-urlencoded".to_owned(),
    )];
    let back = reply(
        &door,
        "POST",
        &format!("/test/payin-sim/pay/{id}/approve"),
        &form,
    );
    assert_eq!(back.response.status, 303);
    assert_eq!(
        back.headers,
        vec![(
            "location",
            format!("http://127.0.0.1:3210/bank/ramps/new?request={id}")
        )]
    );
    let first = request_of(&door, ADA, &id).ok();
    matches(
        &first,
        &obj(&[("status", Json::str("pending")), ("creditedAt", Json::Null)]),
    );
    assert_ne!(s(&first, "pendingAt"), "null");
    assert_eq!(approve(&door, &id).0, 303);
    assert_eq!(request_of(&door, ADA, &id).ok(), first);
    let (status, page) = send(&door, "GET", &format!("/test/payin-sim/pay/{id}"), "", &[]);
    assert_eq!(status, 200);
    assert!(page.contains("This payment is already approved."), "{page}");
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn holds_not_reported_read_not_reported_never_nothing_held_and_what_can_be_withdrawn_is_not_known()
{
    let Some(b) = bank() else { return };
    let door = at_partner(&b);
    fund(&door, "fund-ada-10", "10");
    {
        let p = door.partner().partner.as_ref().unwrap();
        let mut st = p.lock();
        let mut sw = st.board.get(ADA);
        sw.purchase_holds = "not_reported".to_owned();
        st.board.set(ADA, sw);
    }
    let holds = call(&door, ADA, CUSTOMER, "partnerHolds", &Json::Null).ok();
    matches(
        &holds,
        &obj(&[
            ("held", Json::Bool(true)),
            ("reported", Json::Bool(false)),
            ("asOf", Json::Null),
            ("holds", Json::Array(vec![])),
            ("released", Json::Array(vec![])),
        ]),
    );
    let Some(Json::Array(balances)) = holds.get("balances") else {
        panic!("no balances: {}", holds.compact())
    };
    assert_eq!(balances.len(), 1, "{}", holds.compact());
    matches(
        &balances[0],
        &obj(&[
            ("assetId", Json::str("USDT")),
            ("balance", Json::str("10")),
            ("heldBack", Json::Null),
            ("withdrawable", Json::Null),
        ]),
    );
}

#[test]
fn a_bank_transfer_it_gives_bank_details_for_opens_with_its_own_test_reference_and_account_posting_nothing()
 {
    let Some(b) = bank() else { return };
    let door = b.door(Opts {
        payin: Some(pay_in(true)),
        ..stack()
    });
    let ms = methods(&door, ADA, "12.345678", "NL");
    let offered = method(&ms, "bank_transfer");
    assert_eq!(s(offered, "payStandIn"), "TEST pay-in stand-in");
    let id = uuid();
    let input = with(
        ask("12.345678", "NL"),
        &[
            ("requestId", Json::str(&id)),
            ("method", Json::str("bank_transfer")),
            (
                "quoteId",
                Json::str(s(offered.get("quote").unwrap(), "quoteId")),
            ),
        ],
    );
    let row = start(&door, ADA, &input).ok();
    let reference = format!("TEST-{}", id.replace('-', "")[..12].to_uppercase());
    matches(
        &row,
        &obj(&[
            ("status", Json::str("opened")),
            (
                "onramp",
                obj(&[
                    ("partnerRail", Json::str(payin::PAYIN_SIM_RAIL)),
                    ("hostedUrl", Json::Null),
                    (
                        "bankInstructions",
                        obj(&[
                            ("reference", Json::str(reference)),
                            ("accountName", Json::str("TEST pay-in stand-in account")),
                            ("accountRef", Json::str("NL91ABNA0417164300")),
                        ]),
                    ),
                ]),
            ),
        ]),
    );
    assert_eq!(
        start(&door, ADA, &input).ok().get("onramp"),
        row.get("onramp")
    );
    assert!(b.ledger.journal().is_empty());
}

#[test]
fn paid_with_its_on_chain_transfer_is_delivered_once_crediting_nothing_anywhere_here() {
    let Some(b) = bank() else { return };
    let door = b.door(stack());
    let (quote, request) = to_wallet(&door, ADA);
    let id = s(&request, "requestId");
    approve(&door, &id);
    let pay = s(&quote, "payAmount");
    let upper = TX.to_uppercase().replace("0X", "0x");
    let first = paid(&door, &id, &pay, "EUR", Some(&upper)).body();
    matches(
        &first,
        &obj(&[
            ("status", Json::str("delivered")),
            ("deliveryTx", Json::str(TX)),
            ("creditedAt", Json::Null),
            ("creditedAmount", Json::Null),
            ("creditedBy", Json::Null),
        ]),
    );
    assert_ne!(s(&first, "deliveredAt"), "null");
    let (second, third) = std::thread::scope(|sc| {
        let a = sc.spawn(|| paid(&door, &id, &pay, "EUR", Some(&upper)).body());
        let c = sc.spawn(|| paid(&door, &id, &pay, "EUR", Some(&upper)).body());
        (a.join().unwrap(), c.join().unwrap())
    });
    assert_eq!(second, first);
    assert_eq!(third, first);
    assert!(b.ledger.journal().is_empty());
    assert_eq!(b.ledger.available(ADA), Amount::ZERO);
    matches(&request_of(&door, ADA, &id).ok(), &without_onramp(&first));
}

fn reply(door: &BankDoor, method: &str, url: &str, headers: &[(String, String)]) -> Reply {
    door.reply_from(
        &Request {
            method,
            url,
            headers,
            body: "",
        },
        "req-ramps-onramp-db",
        "127.0.0.1",
    )
}

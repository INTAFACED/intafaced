#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

#[path = "automations_pay_yourself_db/bank.rs"]
mod bank_receipts;
#[path = "automations_pay_yourself_db/bill_wait.rs"]
mod bill_wait;
#[path = "automations_pay_yourself_db/friday.rs"]
mod friday;
#[path = "automations_pay_yourself_db/heard.rs"]
mod heard;
#[path = "automations_pay_yourself_db/monthly.rs"]
mod monthly;
#[path = "automations_pay_yourself_db/this_week.rs"]
mod this_week;

use crate::support;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, zod_datetime};
use svc_bank::automations::Wiring as AutomationsWiring;
use svc_bank::automations::pay_yourself::realised::{Read, Realised, RealisedSource};
use svc_bank::automations::pay_yourself::{self, RUN_DUE};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::pay_in::{self, CONFIRMATIONS};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::partner::{AccountRef, TestPartner, payouts_account};
use svc_bank::spaces::Wiring as SpacesWiring;

use support::{EmptyLedger, TestDb};

const SECRET: &str = "bank-pay-yourself-edge-secret-long-enough";
const INTERNAL: &str = "bank-pay-yourself-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const TOKEN: &str = "0x000000000000000000000000000000000000d011";
const TOPIC: &str = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const OWNER: &str = "0x52908400098527886e0f7030069857d2e4169ee7";
const OTHER_OWNER: &str = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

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

fn at(iso: &str) -> Instant {
    zod_datetime(iso, true).unwrap()
}

fn set_now(iso: &str) {
    CLOCK.with(|c| c.set(at(iso).0));
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Default)]
struct ChainState {
    head: u64,
    logs: Vec<Json>,
}

#[derive(Clone)]
struct Chain(Arc<Mutex<ChainState>>);

impl Chain {
    fn new() -> Chain {
        Chain(Arc::new(Mutex::new(ChainState {
            head: 10,
            logs: Vec::new(),
        })))
    }
    fn mine(&self, n: u64) {
        self.0.lock().unwrap().head += n;
    }
    fn transfer(&self, to: &str, units: u128, tx: &str, from: &str) {
        let mut s = self.0.lock().unwrap();
        s.head += 1;
        let pad = |a: &str| Json::str(format!("0x{}{}", "0".repeat(24), &a[2..]));
        let log = Json::obj([
            ("transactionHash", Json::str(tx)),
            ("logIndex", Json::str("0x0")),
            ("blockNumber", Json::str(format!("0x{:x}", s.head))),
            ("data", Json::str(format!("0x{units:x}"))),
            (
                "topics",
                Json::Array(vec![Json::str(TOPIC), pad(from), pad(to)]),
            ),
        ]);
        s.logs.push(log);
    }
}

impl Fetch for Chain {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let body = json::parse(req.body.as_deref().unwrap()).unwrap();
        let s = self.0.lock().unwrap();
        let result = match body.get("method") {
            Some(Json::String(m)) if m == "eth_blockNumber" => Json::str(format!("0x{:x}", s.head)),
            _ => {
                let Some(Json::Array(params)) = body.get("params") else {
                    panic!("params")
                };
                let Some(Json::Array(topics)) = params[0].get("topics") else {
                    panic!("topics")
                };
                let Json::Array(to) = &topics[2] else {
                    panic!("to")
                };
                Json::Array(
                    s.logs
                        .iter()
                        .filter(|l| match l.get("topics") {
                            Some(Json::Array(t)) => to.contains(&t[2]),
                            _ => false,
                        })
                        .cloned()
                        .collect(),
                )
            }
        };
        let id = body.get("id").cloned().unwrap_or(Json::Null);
        Ok(HttpResponse {
            status: 200,
            body: Json::obj([
                ("jsonrpc", Json::str("2.0")),
                ("id", id),
                ("result", result),
            ])
            .compact(),
        })
    }
}

type PaidWeek = (String, String, pay_yourself::realised::Withdrawal);
#[derive(Clone)]
struct Trade(
    Arc<Mutex<(Read, Vec<TradeAsk>)>>,
    Arc<Mutex<Option<PaidWeek>>>,
);

type TradeAsk = (String, Instant, Option<Instant>);

impl Trade {
    fn answers(&self, read: Read) {
        self.0.lock().unwrap().0 = read;
    }
    fn asked(&self) -> Vec<TradeAsk> {
        self.0.lock().unwrap().1.clone()
    }
}

fn realised(amount: &str, accounts: &[(&str, &str)]) -> Read {
    Read::Realised(Realised {
        venue_id: "test-venue".to_owned(),
        as_of: at("2026-11-20T00:00:00Z"),
        realised: amt(amount),
        accounts: accounts
            .iter()
            .map(|(o, a)| ((*o).to_owned(), amt(a)))
            .collect(),
    })
}

impl RealisedSource for Trade {
    fn can_skip(&self, user: &str, key: &str) -> bool {
        self.completed(user, key).is_none()
    }
    fn completed(&self, user: &str, key: &str) -> Option<pay_yourself::realised::Withdrawal> {
        self.1
            .lock()
            .unwrap()
            .as_ref()
            .filter(|(u, k, _)| u == user && k == key)
            .map(|(_, _, r)| r.clone())
    }
    fn weekly_enabled(&self) -> bool {
        true
    }
    fn net(
        &self,
        user_id: &str,
        asset: &str,
        since: Instant,
        until: Instant,
    ) -> Result<Read, Refusal> {
        if user_id == friday::FAILED {
            return Err(Refusal::Other("No trading result".into()));
        }
        let mut answer = self.realised(user_id, asset, since, Some(until))?;
        if let Read::Realised(r) = &mut answer {
            r.venue_id = "intafaced-practice".to_owned();
            r.as_of = until;
        }
        Ok(answer)
    }
    fn realised(
        &self,
        user_id: &str,
        asset: &str,
        since: Instant,
        until: Option<Instant>,
    ) -> Result<Read, Refusal> {
        assert_eq!(asset, "USDC");
        let mut s = self.0.lock().unwrap();
        s.1.push((user_id.to_owned(), since, until));
        Ok(s.0.clone())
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
    chain: Chain,
    trade: Trade,
}

fn bank(db: &TestDb, rail: bool) -> Bank {
    bank_with(db, rail, TestPartner::new().unwrap())
}

fn bank_with(db: &TestDb, rail: bool, partner: TestPartner) -> Bank {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let chain = Chain::new();
    let trade = Trade(
        Arc::new(Mutex::new((
            Read::Unread("bank.realised_unread".to_owned()),
            Vec::new(),
        ))),
        Arc::new(Mutex::new(None)),
    );
    let pay_in = pay_in::for_stack(
        rail,
        Some("http://127.0.0.1:8545"),
        Some("84532"),
        Some(TOKEN),
        Box::new(chain.clone()),
    )
    .unwrap();
    let mut automations = AutomationsWiring::none();
    automations.pay_yourself = pay_yourself::Wiring {
        realised: Some(Box::new(trade.clone())),
        to_wallet: false,
    };
    let door = BankDoor::new(DoorConfig {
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
    .with_partner(PartnerWiring {
        partner: Some(partner),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(EmptyLedger),
        ..SpacesWiring::none()
    })
    .with_automations(automations);
    Bank { door, chain, trade }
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
        ("sid", Json::str("33333333-3333-4333-8333-333333333333")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = service_kit::edge::sign(&raw, SECRET, "DE").unwrap();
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

#[derive(Debug, Clone, PartialEq)]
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
}

fn call(b: &Bank, user: &str, path: &str, input: &str) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let mut headers = person(user);
    let (method, url, body) = match kind {
        Some(Kind::Query) if input.is_empty() => ("GET", format!("/trpc/{path}"), String::new()),
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input.to_owned()),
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
        "req-pay-yourself-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn summary(b: &Bank, user: &str) -> Json {
    call(b, user, "payYourself.summary", "").ok()
}

fn record(b: &Bank, user: &str, key: &str, owner: &str, nonce: &str, amount: &str) -> Answer {
    call(
        b,
        user,
        "payYourself.record",
        &format!(
            r#"{{"moveKey":"{key}","owner":"{owner}","nonce":"{nonce}","amount":"{amount}"}}"#
        ),
    )
}

fn set_rule(b: &Bank, user: &str, weekday: &str, cap: &str) -> Answer {
    call(
        b,
        user,
        "payYourself.setRule",
        &format!(r#"{{"weekday":"{weekday}","cap":"{cap}"}}"#),
    )
}

fn run_due(b: &Bank, signed_as: Option<&str>, body: &str) -> (u16, Json) {
    let mut headers = signed_as.map_or_else(Vec::new, |s| {
        s2s::legacy_headers(s, INTERNAL, body, clock().0.div_euclid(1000)).unwrap()
    });
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = b.door.handle_from(
        &Request {
            method: "POST",
            url: RUN_DUE,
            headers: &headers,
            body,
        },
        "req-pay-yourself-job",
        "127.0.0.1",
    );
    (res.status, json::parse(&res.body).unwrap())
}

fn poll(b: &Bank) {
    let w = b.door.partner();
    w.pay_in
        .as_ref()
        .unwrap()
        .poll(w.partner.as_ref().unwrap(), clock)
        .unwrap();
}

fn partner_usdc(b: &Bank, user: &str) -> Option<Amount> {
    b.door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .report(&AccountRef::main(user, "USDC"), Instant(0))
        .amount
}

fn field(j: &Json, k: &str) -> Json {
    j.get(k).cloned().unwrap_or(Json::Null)
}

fn credits(b: &Bank, user: &str) -> Vec<Json> {
    match field(&summary(b, user), "credits") {
        Json::Array(c) => c,
        other => panic!("{other:?}"),
    }
}

fn credit_rows(b: &Bank, user: &str) -> Vec<(Json, Json, Json)> {
    credits(b, user)
        .iter()
        .map(|c| {
            (
                field(c, "status"),
                field(c, "amount"),
                field(c, "confirmations"),
            )
        })
        .collect()
}

fn moves(db: &TestDb, user: &str) -> Vec<(String, String, String, String)> {
    db.client()
        .query(
            "SELECT move_key, source, status, amount::numeric(38,2)::text FROM bank.pay_yourself_moves \
             WHERE user_id = $1 ORDER BY prepared_at, move_key",
            &[&user],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
        .collect()
}

fn db() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

#[test]
fn gives_each_person_their_own_address_credits_a_transfer_once_after_its_confirmations_and_counts_only_what_it_credited()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    let route = field(&summary(&b, ADA), "payIn");
    let Json::String(address) = field(&route, "address") else {
        panic!("{route:?}")
    };
    assert_eq!(address, pay_in::address(ADA));
    assert_ne!(address, pay_in::address(BOB));
    assert_eq!(field(&route, "label"), Json::str("TEST"));
    assert_eq!(field(&route, "chainId"), Json::int(84532));
    assert_eq!(field(&route, "token"), Json::str(TOKEN));
    assert_eq!(field(&route, "tokenDecimals"), Json::int(6));
    assert_eq!(field(&route, "asset"), Json::str("USDC"));
    assert_eq!(field(&route, "confirmations"), Json::int(12));
    poll(&b);
    b.chain.transfer(
        &address,
        298_750_000,
        "0xaaa",
        "0x52908400098527886E0F7030069857D2E4169EE7",
    );
    poll(&b);
    assert_eq!(
        credit_rows(&b, ADA),
        vec![(Json::str("pending"), Json::str("298.75"), Json::int(1))]
    );
    assert_eq!(field(&credits(&b, ADA)[0], "from"), Json::str(OWNER));
    assert_eq!(partner_usdc(&b, ADA), Some(Amount::ZERO));
    b.chain.mine(CONFIRMATIONS - 2);
    poll(&b);
    assert_eq!(
        credit_rows(&b, ADA),
        vec![(
            Json::str("pending"),
            Json::str("298.75"),
            Json::int(i64::try_from(CONFIRMATIONS - 1).unwrap())
        )]
    );
    assert_eq!(partner_usdc(&b, ADA), Some(Amount::ZERO));
    b.chain.mine(1);
    poll(&b);
    poll(&b);
    let credit = credits(&b, ADA)[0].clone();
    assert_eq!(field(&credit, "status"), Json::str("available"));
    assert_eq!(
        field(&credit, "key"),
        Json::str("bank.pay-in:usdc:84532:0xaaa:0")
    );
    assert!(matches!(field(&credit, "availableAt"), Json::String(_)));
    poll(&b);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("298.75")));
    assert_eq!(credits(&b, BOB), Vec::new());
}

#[test]
fn holds_a_pay_in_pending_while_the_partner_holds_its_answer_and_credits_it_once_the_switch_goes_back()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    let Json::String(address) = field(&field(&summary(&b, ADA), "payIn"), "address") else {
        panic!("address")
    };
    assert_eq!(
        call(&b, ADA, "testPartner.set", r#"{"payIn":"held"}"#).0,
        200
    );
    poll(&b);
    b.chain.transfer(&address, 5_000_000, "0xbbb", OTHER_OWNER);
    b.chain.mine(CONFIRMATIONS);
    poll(&b);
    let held = |b: &Bank| {
        credits(b, ADA)
            .iter()
            .map(|c| (field(c, "status"), field(c, "held")))
            .collect::<Vec<_>>()
    };
    assert_eq!(held(&b), vec![(Json::str("pending"), Json::Bool(true))]);
    assert_eq!(partner_usdc(&b, ADA), Some(Amount::ZERO));
    assert_eq!(
        call(&b, ADA, "testPartner.set", r#"{"payIn":"answered"}"#).0,
        200
    );
    poll(&b);
    assert_eq!(held(&b), vec![(Json::str("available"), Json::Bool(false))]);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("5")));
}

#[test]
fn with_no_pay_in_every_write_refuses_pay_in_unset_and_the_summary_says_so_and_never_reads_a_failed_read_as_zero()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, false);
    assert_eq!(
        record(&b, ADA, "pay-yourself:manual:m1", OWNER, "1", "10").code(),
        "bank.pay_in_unset"
    );
    assert_eq!(
        set_rule(&b, ADA, "friday", "100").code(),
        "bank.pay_in_unset"
    );
    let s = summary(&b, ADA);
    assert_eq!(
        field(&s, "payIn"),
        Json::obj([("unset", Json::str("bank.pay_in_unset"))])
    );
    assert_eq!(
        field(&s, "realised"),
        Json::obj([("unread", Json::str("bank.realised_unread"))])
    );
    assert_eq!(field(&s, "partnerFee"), Json::str("0"));
    assert_eq!(field(&s, "moves"), Json::Array(Vec::new()));
    assert_eq!(field(&s, "credits"), Json::Array(Vec::new()));
    assert_eq!(field(&s, "rule"), Json::Null);
    assert_eq!(
        call(&b, ADA, "testPartner.set", r#"{"fee":"unknown"}"#).0,
        200
    );
    assert_eq!(field(&summary(&b, ADA), "partnerFee"), Json::Null);
    assert_eq!(
        db.count("SELECT count(*) FROM bank.pay_yourself_moves")
            + db.count("SELECT count(*) FROM bank.pay_yourself_rules"),
        0
    );
}

#[test]
fn a_signed_move_is_recorded_once_by_its_key_and_other_facts_under_the_key_are_a_conflict() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-18T09:00:00Z");
    let key = "pay-yourself:manual:ada-1";
    settled(&b, key, "17", "250.5");
    let first = record(
        &b,
        ADA,
        key,
        &OWNER.to_uppercase().replace("0X", "0x"),
        "17",
        "250.5",
    )
    .ok();
    assert_eq!(field(&first, "status"), Json::str("sent"));
    assert_eq!(field(&first, "source"), Json::str("manual"));
    assert_eq!(field(&first, "owner"), Json::str(OWNER));
    assert_eq!(field(&first, "venueNonce"), Json::str("17"));
    assert_eq!(field(&first, "amount"), Json::str("250.5"));
    assert_eq!(field(&first, "assetId"), Json::str("USDC"));
    assert_eq!(
        field(&first, "sentAt"),
        Json::str("2026-11-18T09:00:00.000Z")
    );
    assert_eq!(field(&first, "windowFrom"), Json::Null);
    assert_eq!(record(&b, ADA, key, OWNER, "17", "250.50").ok(), first);
    for (user, owner, nonce, amount) in [
        (ADA, OWNER, "17", "250"),
        (ADA, OTHER_OWNER, "17", "250.5"),
        (ADA, OWNER, "18", "250.5"),
        (BOB, OWNER, "17", "250.5"),
    ] {
        assert_eq!(
            record(&b, user, key, owner, nonce, amount).code(),
            "bank.pay_yourself_conflict"
        );
    }
    assert_eq!(
        record(&b, ADA, "pay-yourself:rule:nobody:1", OWNER, "1", "1").code(),
        "bank.pay_yourself_move_not_found"
    );
    for (key, nonce, amount) in [
        ("not-pay-yourself:manual:1", "1", "1"),
        ("pay-yourself:manual:2", "a.b", "1"),
        ("pay-yourself:manual:3", "1", "0"),
    ] {
        assert_eq!(
            record(&b, ADA, key, OWNER, nonce, amount).code(),
            "bank.validation_failed"
        );
    }
    assert_eq!(
        moves(&db, ADA),
        vec![(
            key.to_owned(),
            "manual".to_owned(),
            "sent".to_owned(),
            "250.50".to_owned()
        )]
    );
    b.trade.answers(realised("40", &[(OWNER, "40")]));
    set_now("2026-11-19T09:00:00Z");
    let s = summary(&b, ADA);
    assert_eq!(field(&s, "moves"), Json::Array(vec![first]));
    assert_eq!(
        field(&s, "realised"),
        Json::obj([
            ("since", Json::str("2026-11-18T09:00:00.000Z")),
            ("asOf", Json::str("2026-11-20T00:00:00.000Z")),
            ("amount", Json::str("40")),
            ("owner", Json::str(OWNER)),
        ])
    );
    assert_eq!(
        b.trade.asked().last().cloned(),
        Some((ADA.to_owned(), at("2026-11-18T09:00:00Z"), None))
    );
}

#[test]
fn a_due_rule_prepares_one_move_for_the_weeks_profit_less_what_was_paid_up_to_its_cap_and_its_signature_marks_it_sent()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    let rule = set_rule(&b, ADA, "friday", "100").ok();
    let Json::String(rule_id) = field(&rule, "id") else {
        panic!("id")
    };
    set_now("2026-11-18T10:00:00Z");
    settled(&b, "pay-yourself:manual:w1", "1", "30");
    assert_eq!(
        record(&b, ADA, "pay-yourself:manual:w1", OWNER, "1", "30").code(),
        "ok"
    );
    b.trade
        .answers(realised("180", &[(OTHER_OWNER, "20"), (OWNER, "160")]));
    set_now("2026-11-19T23:59:59Z");
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":10}"#),
        (
            200,
            json::parse(r#"{"prepared":0,"nothing":0,"unread":0}"#).unwrap()
        )
    );
    set_now("2026-11-20T00:00:00Z");
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":10}"#),
        (
            200,
            json::parse(r#"{"prepared":1,"nothing":0,"unread":0}"#).unwrap()
        )
    );
    assert_eq!(
        b.trade.asked().last().cloned(),
        Some((
            ADA.to_owned(),
            at("2026-11-17T10:00:00Z"),
            Some(at("2026-11-20T00:00:00Z"))
        ))
    );
    let key = format!(
        "pay-yourself:rule:{rule_id}:{}",
        at("2026-11-20T00:00:00Z").0
    );
    assert_eq!(
        moves(&db, ADA)[1],
        (
            key.clone(),
            "rule".to_owned(),
            "prepared".to_owned(),
            "100.00".to_owned()
        )
    );
    let s = summary(&b, ADA);
    let Json::Array(listed) = field(&s, "moves") else {
        panic!("moves")
    };
    let prepared = &listed[0];
    assert_eq!(field(prepared, "owner"), Json::str(OWNER));
    assert_eq!(
        field(prepared, "windowFrom"),
        Json::str("2026-11-17T10:00:00.000Z")
    );
    assert_eq!(
        field(prepared, "windowTo"),
        Json::str("2026-11-20T00:00:00.000Z")
    );
    assert_eq!(field(prepared, "sentAt"), Json::Null);
    let r = field(&s, "rule");
    assert_eq!(
        field(&r, "lastRunAt"),
        Json::str("2026-11-20T00:00:00.000Z")
    );
    assert_eq!(
        field(&r, "nextRunAt"),
        Json::str("2026-11-27T00:00:00.000Z")
    );
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).1,
        json::parse(r#"{"prepared":0,"nothing":0,"unread":0}"#).unwrap()
    );
    set_now("2026-11-20T08:00:00Z");
    settled(&b, &key, "2", "100");
    assert_eq!(
        record(&b, ADA, &key, OWNER, "2", "99").code(),
        "bank.pay_yourself_conflict"
    );
    let sent = record(&b, ADA, &key, OWNER, "2", "100").ok();
    assert_eq!(field(&sent, "status"), Json::str("sent"));
    assert_eq!(field(&sent, "source"), Json::str("rule"));
    assert_eq!(
        field(&sent, "sentAt"),
        Json::str("2026-11-20T08:00:00.000Z")
    );
    assert_eq!(record(&b, ADA, &key, OWNER, "2", "100").ok(), sent);
    assert_eq!(
        record(&b, ADA, &key, OWNER, "3", "100").code(),
        "bank.pay_yourself_conflict"
    );
    // The same $90 of new earnings, reported from the start of the rule.
    b.trade.answers(realised("270", &[(OWNER, "270")]));
    set_now("2026-11-27T00:00:00Z");
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).1,
        json::parse(r#"{"prepared":1,"nothing":0,"unread":0}"#).unwrap(),
        "the move signed on Friday paid the week before, so it takes nothing off this week"
    );
    assert_eq!(
        db.count(
            "SELECT count(*) FROM bank.pay_yourself_moves WHERE status = 'prepared' AND amount = 90"
        ),
        1
    );
}

#[test]
fn a_week_with_no_profit_prepares_nothing_and_a_failed_read_leaves_the_rule_due_for_the_next_pass()
{
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    assert_eq!(set_rule(&b, ADA, "friday", "100").code(), "ok");
    assert_eq!(set_rule(&b, BOB, "friday", "100").code(), "ok");
    set_now("2026-11-20T00:00:00Z");
    b.trade.answers(Read::Unread("trade.venue_down".to_owned()));
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).1,
        json::parse(r#"{"prepared":0,"nothing":0,"unread":2}"#).unwrap()
    );
    assert_eq!(
        db.count(
            "SELECT count(*) FROM bank.pay_yourself_rules WHERE last_run_at IS NULL AND next_run_at = '2026-11-20T00:00:00Z'"
        ),
        2
    );
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).1,
        json::parse(r#"{"prepared":0,"nothing":0,"unread":0}"#).unwrap()
    );
    set_now("2026-11-20T00:00:30Z");
    b.trade.answers(realised("-5", &[(OWNER, "-5")]));
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":1}"#).1,
        json::parse(r#"{"prepared":0,"nothing":1,"unread":0}"#).unwrap()
    );
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":1}"#).1,
        json::parse(r#"{"prepared":0,"nothing":1,"unread":0}"#).unwrap()
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.pay_yourself_moves"), 0);
}

#[test]
fn net_rule_remembers_its_high_across_a_loss_recovery_and_restart() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    let plan = call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    assert_eq!(field(&plan, "earnings"), Json::str("share"));
    let due = |b: &Bank, day: &str, amount: &str| {
        set_now(day);
        b.trade.answers(realised(amount, &[(OWNER, amount)]));
        assert_eq!(run_due(b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
    };
    due(&b, "2026-11-20T00:00:01Z", "200");
    due(&b, "2026-11-20T00:01:00Z", "200");
    let first = moves(&db, ADA);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].3, "51.00");
    settled(&b, &first[0].0, "1", "51");
    assert_eq!(
        record(&b, ADA, &first[0].0, OTHER_OWNER, "1", "51").code(),
        "bank.pay_yourself_conflict"
    );
    assert_eq!(record(&b, ADA, &first[0].0, OWNER, "1", "51").code(), "ok");
    drop(b);
    let again = bank(&db, true);
    due(&again, "2026-11-27T00:00:01Z", "50");
    due(&again, "2026-12-04T00:00:01Z", "200");
    assert_eq!(moves(&db, ADA).len(), 1);
    due(&again, "2026-12-11T00:00:01Z", "240");
    let last = moves(&db, ADA);
    assert_eq!(last.len(), 2);
    assert_eq!(last[1].3, "11.00");
    assert!(moves(&db, BOB).is_empty());
}

#[test]
fn the_weekly_high_is_shared_even_when_different_wallets_win_each_week() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    let due = |when: &str, net: &str, first: &str, second: &str| {
        set_now(when);
        b.trade
            .answers(realised(net, &[(OWNER, first), (OTHER_OWNER, second)]));
        assert_eq!(run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
    };
    due("2026-11-20T00:00:01Z", "-700", "200", "-900");
    assert!(moves(&db, ADA).is_empty());
    due("2026-11-27T00:00:01Z", "200", "300", "-100");
    let first = moves(&db, ADA);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].3, "51.00");
    settled(&b, &first[0].0, "1", "51");
    record(&b, ADA, &first[0].0, OWNER, "1", "51").ok();
    due("2026-12-04T00:00:01Z", "200", "-100", "300");
    assert_eq!(moves(&db, ADA).len(), 1);
    due("2026-12-11T00:00:01Z", "240", "-100", "340");
    let second = moves(&db, ADA);
    assert_eq!(second.len(), 2);
    assert_eq!(second[1].3, "11.00");
    settled(&b, &second[1].0, "2", "11");
    assert_eq!(
        record(&b, ADA, &second[1].0, OTHER_OWNER, "2", "11").code(),
        "bank.pay_yourself_conflict"
    );
    record(&b, ADA, &second[1].0, OWNER, "2", "11").ok();
}

#[test]
fn changing_to_net_excludes_manual_payments_from_before_the_new_rule() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-12T10:00:00Z");
    set_rule(&b, ADA, "friday", "100").ok();
    b.trade.answers(realised("-1", &[(OWNER, "-1")]));
    set_now("2026-11-13T00:01:00Z");
    assert_eq!(run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
    set_now("2026-11-16T10:00:00Z");
    settled(&b, "pay-yourself:manual:older", "1", "50");
    record(&b, ADA, "pay-yourself:manual:older", OWNER, "1", "50").ok();
    set_now("2026-11-18T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    set_now("2026-11-20T00:01:00Z");
    b.trade.answers(realised("40", &[(OWNER, "40")]));
    assert_eq!(run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
    assert_eq!(moves(&db, ADA)[1].3, "11.00");
}

impl svc_bank::transfers::ports::SecurityLock for Open {
    fn pauses(&self, _: &str, now: i64) -> Result<svc_bank::transfers::ports::Pauses, Refusal> {
        Ok(svc_bank::transfers::ports::Pauses {
            observed: now,
            periods: vec![],
        })
    }
    fn read(&self, _user_id: &str) -> Result<svc_bank::transfers::ports::LockState, Refusal> {
        Ok(svc_bank::transfers::ports::LockState {
            locked: false,
            unlocks_at: None,
            self_frozen: false,
        })
    }
}

use svc_bank::kyc_gates::{KycCapabilityState, KycGates, KycGatesState};
use svc_bank::transfers::ports::{
    AccountOf, RecipientState, RecipientStatus, RecipientUnavailable,
};
struct BillAccount(RecipientStatus);
impl RecipientState for BillAccount {
    fn account_of(&self, _: &str) -> Result<Option<AccountOf>, RecipientUnavailable> {
        Ok(Some(AccountOf {
            status: self.0,
            kyc_tier: "full".into(),
        }))
    }
}
struct BillGate(KycCapabilityState);
impl KycGates for BillGate {
    fn read(&self, _: &str) -> Result<KycGatesState, Refusal> {
        Ok(KycGatesState {
            mapped: true,
            capabilities: BTreeMap::from([("transfer_crypto".into(), self.0)]),
        })
    }
}
fn bill_bank(db: &TestDb) -> Bank {
    bill_bank_with(db, TestPartner::new().unwrap())
}
fn bill_bank_with(db: &TestDb, partner: TestPartner) -> Bank {
    let b = bank_with(db, true, partner);
    let partner = b.door.partner().partner.as_ref().unwrap();
    for user in [ADA, BOB] {
        let mut sw = partner.switches(user);
        "off".clone_into(&mut sw.custody);
        partner.lock().board.set(user, sw);
    }
    as_sender(b, RecipientStatus::Active, KycCapabilityState::Active)
}

thread_local! {
    static TOLD: std::cell::RefCell<Vec<Json>> = const { std::cell::RefCell::new(Vec::new()) };
}
/// What the owner is told, in this test's own thread.
struct Tells;
impl svc_bank::transfers::ports::Bus for Tells {
    fn publish(&self, _subject: &str, _id: &str, envelope: &Json) -> Result<(), String> {
        TOLD.with_borrow_mut(|t| t.push(field(envelope, "payload")));
        Ok(())
    }
}

fn as_sender(b: Bank, status: RecipientStatus, capability: KycCapabilityState) -> Bank {
    Bank {
        door: b.door.with_transfers(svc_bank::transfers::Wiring {
            recipients: Box::new(BillAccount(status)),
            kyc_gates: Some(Box::new(BillGate(capability))),
            bus: Box::new(Tells),
            lock: Box::new(Open),
            extras: Box::new(svc_bank::transfers::ports::MemoryIdentity::default()),
            ..svc_bank::transfers::Wiring::none()
        }),
        ..b
    }
}

fn restore_bill_bank(b: &Bank, saved: &str) {
    let w = b.door.partner();
    svc_bank::automations::own_moves::standing::standing(
        w.partner.as_ref().unwrap(),
        w.pay_in.as_ref(),
        b.door.store(),
        ADA,
        &Mutex::new(svc_bank::cards::reads::CardHoldBook::default()),
        &json::parse(saved).unwrap(),
        clock(),
    )
    .unwrap();
}

const RENT: &str = r#"{"action":"reserve","id":"11000000-0000-4000-8000-000000000000","name":"Rent","amount":"50","dueAt":"2026-11-20T00:00:00.000Z"}"#;
fn rent(b: &Bank) -> Json {
    let Json::Array(rows) = field(&summary(b, ADA), "bills") else {
        panic!("bills")
    };
    assert_eq!(rows.len(), 1);
    rows[0].clone()
}
fn tick_bills(b: &Bank) {
    b.door
        .automations_deps(clock(), pay_yourself::bills::run)
        .unwrap();
}

fn bill_funds(b: &Bank, amount: &str) {
    b.door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt(amount))
        .unwrap();
}
#[test]
fn dated_bill_two_devices_one_rent_and_one_payment() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    bill_funds(&b, "100");
    let second = RENT
        .replace("11000000", "22000000")
        .replace("Rent", " rent ");
    let first = call(&b, ADA, "payYourself.bill", RENT).ok();
    assert_eq!(
        call(&b, ADA, "payYourself.bill", &second).code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(
        call(&b, ADA, "payYourself.bill", &second.replace("50", "55")).code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(rent(&b), first);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
    assert_eq!(
        field(&call(&b, BOB, "payYourself.bill", &second).ok(), "stage"),
        Json::str("waiting")
    );
    set_now("2026-11-20T00:00:05Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("paid"));
    let late = call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("reserve", "cancel"),
    )
    .ok();
    assert_eq!(late, rent(&b));
    assert_ne!(field(&late, "receipt"), Json::Null);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
}
#[test]
fn dated_bill_after_its_day_never_collects_new_cash_or_sends_a_late_reserve() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    let _ = call(&b, ADA, "payYourself.bill", RENT).ok();
    set_now("2026-12-25T00:00:05Z");
    bill_funds(&b, "50");
    tick_bills(&b);
    set_now("2026-12-25T00:05:05Z");
    tick_bills(&b);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
    assert_eq!(field(&rent(&b), "stage"), Json::str("cancelled"));
    let next = RENT
        .replace("11000000", "33000000")
        .replace("2026-11-20", "2027-01-01");
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", &next).ok(), "stage"),
        Json::str("reserved")
    );
    set_now("2027-01-02T00:00:00Z");
    tick_bills(&b);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
    assert_eq!(
        b.door
            .partner()
            .partner
            .as_ref()
            .unwrap()
            .lock()
            .book
            .amount(&svc_bank::partner::payouts_account("USDC")),
        amt("0")
    );
}
#[test]
fn dated_bill_keeps_the_total_while_the_card_cannot_take_rent() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    bill_funds(&b, "80");
    let _ = call(&b, ADA, "payYourself.bill", RENT).ok();
    let rows = || {
        let Json::Array(rows) = call(&b, ADA, "spaces.list", r#"{"limit":200}"#).ok() else {
            panic!("spaces")
        };
        rows.into_iter()
            .filter(|r| {
                field(r, "assetId") == Json::str("USDC") && field(r, "heldAt") != Json::Null
            })
            .map(|r| field(&r, "balance"))
            .collect::<Vec<_>>()
    };
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
    let funds = rows();
    assert!(
        funds.contains(&Json::str("30")) && funds.contains(&Json::str("50")) && funds.len() == 2,
        "{funds:?}"
    );
    let _ = call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("reserve", "cancel"),
    )
    .ok();
    assert_eq!(rows(), vec![Json::str("80")]);
}
#[test]
fn dated_bill_self_freeze_stops_payment_but_only_releases_on_thaw() {
    thaw_bill("2026-11-20T00:00:00Z");
}
#[test]
fn dated_bill_due_while_frozen_is_still_cancelled_on_thaw() {
    thaw_bill("2026-11-20T00:02:00Z");
}
fn thaw_bill(thaw: &str) {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let mut b = bill_bank(&db);
    bill_funds(&b, "80");
    let _ = call(&b, ADA, "payYourself.bill", RENT).ok();
    use svc_bank::transfers::ports::{LockState, MemoryIdentity};
    let freeze = |locked: bool, unread| {
        let identity = MemoryIdentity::default();
        if unread {
            *identity.lock_failure.lock().unwrap() = Some(svc_bank::partner::refuse(
                "bank.security_lock_unavailable",
                "Cannot read the lock.",
            ));
        }
        identity.locks.lock().unwrap().insert(
            ADA.into(),
            LockState {
                locked,
                unlocks_at: None,
                self_frozen: !locked,
            },
        );
        svc_bank::transfers::Wiring {
            recipients: Box::new(BillAccount(RecipientStatus::Active)),
            kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
            lock: Box::new(identity),
            extras: Box::new(MemoryIdentity::default()),
            ..svc_bank::transfers::Wiring::none()
        }
    };
    b.door = b.door.with_transfers(freeze(true, false));
    let cancel = RENT.replace("reserve", "cancel");
    assert_eq!(
        call(&b, ADA, "payYourself.bill", &cancel).code(),
        "bank.security_locked"
    );
    b.door = b.door.with_transfers(freeze(false, true));
    assert_eq!(
        call(&b, ADA, "payYourself.bill", &cancel).code(),
        "bank.security_lock_unavailable"
    );
    assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"));
    b.door = b.door.with_transfers(freeze(false, false));
    assert_ne!(call(&b, ADA, "payYourself.bill", RENT).0, 200);
    let release = RENT.replace("reserve", "cancel");
    assert_ne!(call(&b, BOB, "payYourself.bill", &release).0, 200);
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", &release).ok(), "stage"),
        Json::str("cancelling")
    );
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
    assert_eq!(field(&rent(&b), "releaseFrozen"), Json::Bool(true));
    set_now("2026-11-19T23:59:00Z");
    tick_bills(&b);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
    assert_eq!(field(&rent(&b), "stage"), Json::str("cancelling"));
    if at(thaw).0 > at("2026-11-20T00:00:00Z").0 {
        set_now("2026-11-20T00:00:00Z");
        tick_bills(&b);
        assert_eq!(field(&rent(&b), "stage"), Json::str("cancelling"));
        assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
    }
    b = as_sender(b, RecipientStatus::Active, KycCapabilityState::Active);
    set_now(thaw);
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("cancelled"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt("80")));
    set_now("2026-11-20T00:05:00Z");
    tick_bills(&b);
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", &release).ok(), "stage"),
        Json::str("cancelled")
    );
    assert_eq!(partner_usdc(&b, ADA), Some(amt("80")));
    assert_eq!(
        b.door
            .partner()
            .partner
            .as_ref()
            .unwrap()
            .lock()
            .book
            .amount(&svc_bank::partner::payouts_account("USDC")),
        amt("0")
    );
}

#[test]
fn dated_bill_rechecks_extra_controls_before_reserving_and_paying() {
    use svc_bank::transfers::ports::{Extras, MemoryIdentity};
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let mut b = bill_bank(&db);
    bill_funds(&b, "100");
    let locked = || {
        let identity = MemoryIdentity::default();
        identity.set_extras(
            ADA,
            Extras {
                controls: vec!["known_locations".to_owned()],
                allowance: Some(("40".to_owned(), "USDC".to_owned())),
            },
        );
        svc_bank::transfers::Wiring {
            recipients: Box::new(BillAccount(RecipientStatus::Active)),
            kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
            lock: Box::new(Open),
            extras: Box::new(identity),
            ..svc_bank::transfers::Wiring::none()
        }
    };
    b.door = b.door.with_transfers(locked());
    assert_eq!(
        call(&b, ADA, "payYourself.bill", RENT).code(),
        "bank.extra_controls_pending"
    );
    assert_eq!(partner_usdc(&b, ADA), Some(amt("100")));
    b = as_sender(b, RecipientStatus::Active, KycCapabilityState::Active);
    let mut saved = call(&b, ADA, "payYourself.bill", RENT).ok();
    // The entire reservation is unchanged. Only the due-time check is new.
    assert_eq!(saved.get("wait"), None);
    if let Json::Object(fields) = &mut saved {
        fields.push((
            "wait".into(),
            Json::obj([("reason", Json::str("checking"))]),
        ));
    }
    b.door = b.door.with_transfers(locked());
    set_now("2026-11-20T00:00:01Z");
    tick_bills(&b);
    assert_eq!(rent(&b), saved);
    let _ = call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("reserve", "cancel"),
    )
    .ok();
    assert_eq!(partner_usdc(&b, ADA), Some(amt("100")));
}

#[test]
fn dated_bill_concurrent_reviews_take_only_one_reserve() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    bill_funds(&b, "100");
    let gate = std::sync::Barrier::new(2);
    let submit = |input: &str| {
        set_now("2026-11-17T10:00:00Z");
        gate.wait();
        call(&b, ADA, "payYourself.bill", input).code()
    };
    let mut results = std::thread::scope(|scope| {
        let other = scope.spawn(|| submit(&RENT.replace("11000000", "44000000")));
        [submit(RENT), other.join().unwrap()]
    });
    results.sort();
    assert_eq!(results, ["bank.partner_move_conflict", "ok"]);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
    assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"));
}

#[test]
fn a_bill_no_day_has_room_for_is_refused_and_one_that_waits_for_tomorrow_says_so() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    p.lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("9000"))
        .unwrap();
    let bill = |id: &str, amount: &str| {
        RENT.replace("11000000", id)
            .replace("\"50\"", &format!("\"{amount}\""))
    };
    // Nobody is left with a bill that can never be set aside.
    assert_eq!(
        call(&b, ADA, "payYourself.bill", &bill("12000000", "5000.01")).code(),
        "bank.personal_transfer_daily_limit_exceeded"
    );
    assert_eq!(field(&summary(&b, ADA), "bills"), Json::Array(Vec::new()));

    let first = call(&b, ADA, "payYourself.bill", &bill("13000000", "3000")).ok();
    assert_eq!(field(&first, "stage"), Json::str("reserved"));
    let other = bill("14000000", "3000");
    // A duplicate is refused, even on a day with too little left. A different
    // bill still has to wait for the next day's allowance.
    assert_eq!(
        call(&b, ADA, "payYourself.bill", &other).code(),
        "bank.partner_move_conflict"
    );
    let second = call(
        &b,
        ADA,
        "payYourself.bill",
        &other.replace("Rent", "Tuition"),
    )
    .ok();
    assert_eq!(field(&second, "stage"), Json::str("waiting"));
    assert_eq!(field(&second, "why"), Json::str("day"));
    let wait = field(&second, "wait");
    assert_eq!(field(&wait, "reason"), Json::str("day"));
    assert_eq!(field(&wait, "limit"), Json::str("5000"));
    assert_eq!(
        field(&wait, "fromMs"),
        Json::str(at("2026-11-18T10:00:00Z").0.to_string())
    );

    // Midnight gives no new room. A day after the first one went in, the second does.
    let rows = |at: &str| {
        set_now(at);
        tick_bills(&b);
        let Json::Array(rows) = field(&summary(&b, ADA), "bills") else {
            panic!("bills")
        };
        assert_eq!(rows.len(), 2);
        rows
    };
    let waiting = |rows: Vec<Json>| {
        rows.iter()
            .filter(|r| field(r, "stage") == Json::str("waiting"))
            .count()
    };
    assert_eq!(waiting(rows("2026-11-18T00:00:30Z")), 1);
    assert_eq!(waiting(rows("2026-11-18T09:59:30Z")), 1);
    for row in &rows("2026-11-18T10:00:30Z") {
        assert_eq!(field(row, "stage"), Json::str("reserved"), "{row:?}");
    }
    assert_eq!(
        p.lock().card_available(ADA, "USDC", clock()),
        Some(amt("3000"))
    );
}

/// The first money to somebody new is small, or it takes a day. Halves don't get around it, and once they were paid only more than that waits.
#[test]
fn a_larger_bill_to_somebody_new_leaves_a_day_after_it_was_set_up() {
    let Some(db) = db() else { return };
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    p.lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("9000"))
        .unwrap();
    let set_up = |id: &str, name: &str, amount: &str, due: &str| {
        call(
            &b,
            ADA,
            "payYourself.bill",
            &RENT
                .replace("11000000", id)
                .replace("Rent", name)
                .replace("\"50\"", &format!("\"{amount}\""))
                .replace("2026-11-20", due),
        )
        .ok()
    };
    let stages = |at: &str| {
        set_now(at);
        tick_bills(&b);
        let Json::Array(rows) = field(&summary(&b, ADA), "bills") else {
            panic!("bills")
        };
        rows.iter()
            .map(|r| {
                let word = |k: &str| match r.get(k) {
                    Some(Json::String(s)) => s.clone(),
                    _ => String::new(),
                };
                (word("name"), (word("stage"), word("leavesAt")))
            })
            .collect::<BTreeMap<_, _>>()
    };
    let is = |stage: &str, leaves: &str| (stage.to_owned(), leaves.to_owned());
    const DAY_LATER: &str = "2026-11-18T10:00:00.000Z";

    set_now("2026-11-17T10:00:00Z");
    // Whoever sets it up reads at once when it leaves.
    let whole = set_up("21000000", "Whole", "1200", "2026-11-18");
    assert_eq!(field(&whole, "leavesAt"), Json::str(DAY_LATER));
    // The owner hears of it at once, and once. Beside it, a half is no small bill either.
    let told = || {
        TOLD.with_borrow(|t| {
            t.iter()
                .map(|n| match (field(n, "name"), field(n, "leavesAt")) {
                    (Json::String(name), Json::String(at)) => (name, at),
                    other => panic!("{other:?}"),
                })
                .collect::<Vec<_>>()
        })
    };
    assert_eq!(told(), [is("Whole", DAY_LATER)]);
    let far = set_up("22000000", "Far", "1100", "2026-11-25");
    assert_eq!(far.get("leavesAt"), None);
    assert_eq!(told()[1], is("Far", "2026-11-25T00:00:00.000Z"));
    set_up("23000000", "Half one", "900", "2026-11-18");
    set_up("24000000", "Half two", "900", "2026-11-18");
    assert_eq!(told()[3], is("Half two", "2026-11-18T00:00:00.000Z"));

    let midnight = stages("2026-11-18T00:00:30Z");
    assert_eq!(midnight["Whole"], is("reserved", DAY_LATER));
    let halves = [&midnight["Half one"], &midnight["Half two"]];
    assert_eq!(halves.iter().filter(|h| h.0 == "paid").count(), 1);
    assert!(halves.contains(&&is("reserved", DAY_LATER)), "{halves:?}");
    let before = stages("2026-11-18T09:59:59Z");
    assert_eq!(before["Whole"], is("reserved", DAY_LATER));
    assert_eq!(before, midnight);
    assert_eq!(p.lock().book.amount(&payouts_account("USDC")), amt("900"));
    let after = stages("2026-11-18T10:00:30Z");
    for name in ["Whole", "Half one", "Half two"] {
        assert_eq!(after[name], is("paid", ""), "{name}");
    }

    // They were paid $1,200 a day ago. So much and a tenth more doesn't wait any more, under the same name however it is written.
    set_now("2026-11-19T12:00:00Z");
    let known = set_up("25000000", "WHOLE", "1320", "2026-11-20");
    assert_eq!(known.get("leavesAt"), None);
    assert_eq!(told().len(), 4);
    assert_eq!(stages("2026-11-20T00:00:30Z")["WHOLE"], is("paid", ""));
    let different = set_up("26000000", "Again", "1500", "2026-11-21");
    assert!(different.get("leavesAt").is_some());
}

/// A recipient is known up to the largest bill that its owner was told of and that then waited its day, and a tenth more. Small ones, however
/// many, and a bill that went because of that tenth never raise it. Catches: thousands that leave at once, and that nobody is told of.
#[test]
fn a_recipient_is_known_only_up_to_what_waited_and_a_tenth_more() {
    let Some(db) = db() else { return };
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    p.lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("30000"))
        .unwrap();
    let ids = std::cell::Cell::new(31_000_000);
    // Says from when it can leave, if that is later than its day.
    let set_up = |name: &str, amount: &str, due: &str| {
        ids.set(ids.get() + 1);
        let bill = RENT
            .replace("11000000", &ids.get().to_string())
            .replace("Rent", name)
            .replace("\"50\"", &format!("\"{amount}\""))
            .replace("2026-11-20", due);
        call(&b, ADA, "payYourself.bill", &bill)
            .ok()
            .get("leavesAt")
            .is_some()
    };
    let told = || TOLD.with_borrow(Vec::len);
    let sent = || p.lock().book.amount(&payouts_account("USDC"));
    let passes = |at: &str| {
        set_now(at);
        tick_bills(&b);
    };

    // One of a dollar, and five small ones a day each: none of them was told of, so what is larger waits and is told of.
    set_now("2026-11-10T10:00:00Z");
    assert!(!set_up("Dollar", "1", "2026-11-11"));
    passes("2026-11-11T10:00:00Z");
    for day in 11..=15 {
        assert!(!set_up("Small", "300", &format!("2026-11-{}", day + 1)));
        passes(&format!("2026-11-{}T10:00:00Z", day + 1));
    }
    assert_eq!((told(), sent()), (0, amt("1501")));
    passes("2026-11-18T10:00:00Z");
    assert!(set_up("Dollar", "3000", "2026-11-19"));
    assert!(set_up("Small", "1200", "2026-11-19"));
    assert_eq!(told(), 2);
    passes("2026-11-19T09:59:00Z");
    assert_eq!(sent(), amt("1501"));
    passes("2026-11-19T10:01:00Z");
    assert_eq!(sent(), amt("5701"));

    // A rise of 9 % goes at once, and nobody is called about it. One of 11 % is told of and waits.
    passes("2026-11-20T12:00:00Z");
    assert!(!set_up("Small", "1308", "2026-11-21"));
    assert_eq!(told(), 2);
    passes("2026-11-21T00:01:00Z");
    assert_eq!(sent(), amt("7009"));
    passes("2026-11-21T12:00:00Z");
    assert!(set_up("Small", "1332", "2026-11-22"));
    assert_eq!(told(), 3);
    passes("2026-11-22T11:59:00Z");
    assert_eq!(sent(), amt("7009"));
    passes("2026-11-22T12:01:00Z");
    assert_eq!(sent(), amt("8341"));

    // The tenth is that of the bill that waited: 1,332 and not 1,465 that went because of it.
    passes("2026-11-23T13:00:00Z");
    assert!(!set_up("Small", "1465.20", "2026-11-24"));
    passes("2026-11-24T00:01:00Z");
    passes("2026-11-25T12:00:00Z");
    assert!(set_up("Small", "1465.21", "2026-11-26"));
    // And each recipient has an amount of its own.
    assert!(set_up("Smaller", "1300", "2026-11-26"));
}

#[test]
fn a_bill_set_up_right_before_midnight_still_leaves_when_it_was_said_to() {
    let Some(db) = db() else { return };
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    p.lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("9000"))
        .unwrap();
    set_now("2026-11-17T23:59:50Z");
    let body = RENT
        .replace("\"50\"", "\"1200\"")
        .replace("2026-11-20", "2026-11-18");
    let saved = call(&b, ADA, "payYourself.bill", &body).ok();
    assert_eq!(
        field(&saved, "leavesAt"),
        Json::str("2026-11-18T23:59:50.000Z")
    );
    let paid = |at: &str| {
        set_now(at);
        tick_bills(&b);
        p.lock().book.amount(&payouts_account("USDC"))
    };
    assert_eq!(paid("2026-11-18T23:59:45Z"), amt("0"));
    // Its day has just closed. It goes all the same, as the person was told.
    assert_eq!(paid("2026-11-19T00:00:05Z"), amt("1200"));
}

/// Catches: the bank that answers nobody any more because two people set a bill aside at the same moment.
#[test]
fn bills_of_many_people_at_once_stop_nobody() {
    let Some(db) = db() else { return };
    let b: &'static Bank = Box::leak(Box::new(bill_bank(&db)));
    let p = b.door.partner().partner.as_ref().unwrap();
    for user in [ADA, BOB] {
        p.lock()
            .book
            .add(&AccountRef::main(user, "USDC"), amt("1000"))
            .unwrap();
    }
    const EACH: usize = 6;
    let start: &'static std::sync::Barrier = Box::leak(Box::new(std::sync::Barrier::new(8)));
    let (done, all) = std::sync::mpsc::channel();
    for n in 0..8_usize {
        let done = done.clone();
        std::thread::spawn(move || {
            set_now("2026-11-17T10:00:00Z");
            let user = if n % 2 == 0 { ADA } else { BOB };
            start.wait();
            for i in 0..EACH {
                let bill = RENT
                    .replace("11000000", &format!("5{n}{i}00000"))
                    .replace("Rent", &format!("Rent {n} {i}"))
                    .replace("\"50\"", "\"10\"");
                let saved = call(b, user, "payYourself.bill", &bill).ok();
                done.send(field(&saved, "stage")).unwrap();
                // Somebody who only looks gets an answer too.
                summary(b, if n % 2 == 0 { BOB } else { ADA });
            }
        });
    }
    for _ in 0..8 * EACH {
        let stage = all
            .recv_timeout(std::time::Duration::from_secs(60))
            .expect("the bank still answers");
        assert_eq!(stage, Json::str("reserved"));
    }
    // Each was set aside once.
    for user in [ADA, BOB] {
        assert_eq!(
            p.lock().book.amount(&AccountRef::main(user, "USDC")),
            amt("760")
        );
    }
}

#[test]
fn rent_survives_a_losing_week_a_new_phone_a_bank_outage_a_restart_and_a_lost_receipt() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    p.lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("80"))
        .unwrap();
    let saved = call(&b, ADA, "payYourself.bill", RENT).ok();
    assert_eq!(field(&saved, "stage"), Json::str("reserved"));
    assert_eq!(call(&b, ADA, "payYourself.bill", RENT).ok(), saved);
    assert_ne!(
        call(&b, ADA, "payYourself.bill", &RENT.replace("50", "51")).0,
        200
    );
    assert_ne!(call(&b, BOB, "payYourself.bill", RENT).0, 200);
    assert_eq!(field(&summary(&b, BOB), "bills"), Json::Array(Vec::new()));
    assert_eq!(
        p.lock().card_available(ADA, "USDC", clock()),
        Some(amt("30"))
    );
    drop(b);

    // No other action on a phone. The last saved view of Spending was taken BEFORE reservation.
    let b = bill_bank(&db);
    restore_bill_bank(
        &b,
        r#"{"restore":{"amount":"80","sent":"0","spaces":[],"cards":[],"outgoing":[]}}"#,
    );
    b.trade.answers(realised("-900", &[(OWNER, "-900")]));
    let p = b.door.partner().partner.as_ref().unwrap();
    assert_eq!(
        p.lock().card_available(ADA, "USDC", clock()),
        Some(amt("30"))
    );
    set_now("2026-11-19T23:59:59Z");
    tick_bills(&b);
    assert_eq!(rent(&b), saved);
    let mut sw = p.switches(ADA);
    sw.down = true;
    p.lock().board.set(ADA, sw.clone());
    set_now("2026-11-20T00:00:01Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("checking"));
    assert_eq!(
        field(&field(&rent(&b), "wait"), "reason"),
        Json::str("bank")
    );
    assert_eq!(field(&rent(&b), "receipt"), Json::Null);
    sw.down = false;
    "lost".clone_into(&mut sw.next_reply);
    p.lock().board.set(ADA, sw);
    set_now("2026-11-20T00:00:32Z");
    tick_bills(&b);
    let paid = rent(&b);
    assert_eq!(field(&paid, "stage"), Json::str("paid"));
    assert_ne!(field(&paid, "receipt"), Json::Null);
    set_now("2026-11-20T00:01:12Z");
    tick_bills(&b);
    assert_eq!(call(&b, ADA, "payYourself.bill", RENT).ok(), paid);
    assert_eq!(
        p.lock()
            .book
            .amount(&svc_bank::partner::payouts_account("USDC")),
        amt("50")
    );
    assert_eq!(
        p.lock().card_available(ADA, "USDC", clock()),
        Some(amt("30"))
    );
    drop(b);

    // Even an old view which still lists the reserved $50 must not restore it after payment.
    let b = bill_bank(&db);
    restore_bill_bank(
        &b,
        r#"{"restore":{"amount":"30","sent":"50","spaces":[["bill:11000000-0000-4000-8000-000000000000","50"]],"cards":[],"outgoing":[]}}"#,
    );
    tick_bills(&b);
    assert_eq!(rent(&b), paid);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
}

/// The beta gives an account back what it remembers of it after every start. Where the bank's own book lasts, that would be a second time.
#[test]
fn an_account_that_began_with_nothing_is_given_nothing_back_when_the_book_lasts() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let lasting = || {
        let journal = svc_bank::partner::journal::Postgres(service_kit::pg::Pool::new(&db.url, 1));
        bill_bank_with(
            &db,
            TestPartner::new().unwrap().with_journal(Box::new(journal)),
        )
    };
    let give_back = |b: &Bank, amount: &str| {
        b.door
            .partner()
            .partner
            .as_ref()
            .unwrap()
            .lock()
            .fund(
                ADA,
                &svc_bank::partner::Funding {
                    fund_id: "active-account:v1".to_owned(),
                    asset_id: "USDC".to_owned(),
                    amount: amt(amount),
                },
                clock(),
            )
            .map(|_| ())
            .map_err(|e| format!("{e:?}"))
    };
    let b = lasting();
    poll(&b);
    restore_bill_bank(&b, r#"{"open":true}"#);
    assert_eq!(partner_usdc(&b, ADA), Some(Amount::ZERO));
    b.chain
        .transfer(&pay_in::address(ADA), 100_000_000, "0xaaa", OWNER);
    poll(&b);
    b.chain.mine(CONFIRMATIONS);
    poll(&b);
    assert_eq!(partner_usdc(&b, ADA), Some(amt("100")));
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", RENT).ok(), "stage"),
        Json::str("reserved")
    );
    drop(b);

    for _ in 0..2 {
        let b = lasting();
        assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
        assert!(
            give_back(&b, "100")
                .unwrap_err()
                .contains("bank.partner_move_conflict")
        );
        restore_bill_bank(
            &b,
            r#"{"restore":{"amount":"100","sent":"0","spaces":[["bill:11000000-0000-4000-8000-000000000000","50"]],"cards":[],"outgoing":[]}}"#,
        );
        assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
        assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"));
    }

    // The bank dies after it paid and before it wrote that down. The next start finds the payment and makes no second one.
    set_now("2026-11-20T00:00:01Z");
    let b = lasting();
    tick_bills(&b);
    let paid = rent(&b);
    assert_eq!(field(&paid, "stage"), Json::str("paid"));
    drop(b);
    for _ in 0..2 {
        db.client()
            .execute(
                "UPDATE bank.dated_bills SET stage='reserved',receipt=NULL,sent_at=NULL,retry_at='epoch'",
                &[],
            )
            .unwrap();
        let b = lasting();
        restore_bill_bank(
            &b,
            r#"{"restore":{"amount":"100","sent":"0","spaces":[["bill:11000000-0000-4000-8000-000000000000","50"]],"cards":[],"outgoing":[]}}"#,
        );
        tick_bills(&b);
        assert_eq!(rent(&b), paid);
        assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
        let bank = b.door.partner().partner.as_ref().unwrap();
        assert_eq!(bank.lock().book.amount(&payouts_account("USDC")), amt("50"));
    }
}

#[test]
fn a_release_asked_during_an_outage_does_not_pay_on_retry() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", RENT).ok(), "stage"),
        Json::str("waiting")
    );
    p.lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("50"))
        .unwrap();
    set_now("2026-11-18T10:00:00Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"));
    let mut sw = p.switches(ADA);
    sw.down = true;
    p.lock().board.set(ADA, sw.clone());
    let release = RENT.replace("reserve", "cancel");
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", &release).ok(), "stage"),
        Json::str("cancelling")
    );
    sw.down = false;
    p.lock().board.set(ADA, sw);
    set_now("2026-11-20T00:00:01Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("cancelled"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt("50")));
}

#[test]
fn a_bill_rechecks_the_sender_and_permission_when_reserving_and_again_on_the_day() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let mut b = bill_bank(&db);
    b.door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .book
        .add(&AccountRef::main(ADA, "USDC"), amt("80"))
        .unwrap();
    for (status, capability, code) in [
        (
            RecipientStatus::Frozen,
            KycCapabilityState::Active,
            "bank.sender_cannot_send",
        ),
        (
            RecipientStatus::Active,
            KycCapabilityState::Inactive,
            "bank.capability_inactive",
        ),
    ] {
        b = as_sender(b, status, capability);
        assert_eq!(call(&b, ADA, "payYourself.bill", RENT).code(), code);
        assert_eq!(partner_usdc(&b, ADA), Some(amt("80")));
    }
    b = as_sender(b, RecipientStatus::Active, KycCapabilityState::Active);
    let mut saved = call(&b, ADA, "payYourself.bill", RENT).ok();
    // The entire reservation is unchanged. Only the due-time check is new.
    assert_eq!(saved.get("wait"), None);
    if let Json::Object(fields) = &mut saved {
        fields.push((
            "wait".into(),
            Json::obj([("reason", Json::str("checking"))]),
        ));
    }
    assert_eq!(field(&saved, "stage"), Json::str("reserved"));
    set_now("2026-11-20T00:00:01Z");
    b = as_sender(b, RecipientStatus::Frozen, KycCapabilityState::Active);
    tick_bills(&b);
    assert_eq!(rent(&b), saved);
    set_now("2026-11-20T00:01:01Z");
    b = as_sender(b, RecipientStatus::Active, KycCapabilityState::Inactive);
    tick_bills(&b);
    assert_eq!(rent(&b), saved);
    assert_eq!(
        field(
            &call(
                &b,
                ADA,
                "payYourself.bill",
                &RENT.replace("reserve", "cancel")
            )
            .ok(),
            "stage"
        ),
        Json::str("cancelled")
    );
    assert_eq!(partner_usdc(&b, ADA), Some(amt("80")));
}

#[test]
fn an_answer_lost_with_the_phone_can_finish_only_for_the_proved_withdrawal_and_week() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    set_now("2026-11-20T00:00:01Z");
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    b.door
        .automations_deps(clock(), pay_yourself::run_weekly)
        .unwrap();
    let first = moves(&db, ADA);
    assert_eq!(first[0].3, "51.00");
    drop(b);
    let b = bank(&db, true);
    let receipt = pay_yourself::realised::Withdrawal {
        owner: OWNER.into(),
        destination: pay_in::address(ADA),
        amount: amt("23.05"),
        nonce: "197".into(),
        tx_hash: format!("0x{}", "ac".repeat(32)),
    };
    let reconcile = |r| {
        *b.trade.1.lock().unwrap() = Some((ADA.into(), first[0].0.clone(), r));
        b.door
            .automations_deps(clock(), pay_yourself::run_weekly)
            .unwrap();
    };
    for wrong in [
        pay_yourself::realised::Withdrawal {
            owner: OTHER_OWNER.into(),
            ..receipt.clone()
        },
        pay_yourself::realised::Withdrawal {
            destination: pay_in::address(BOB),
            ..receipt.clone()
        },
        pay_yourself::realised::Withdrawal {
            tx_hash: String::new(),
            ..receipt.clone()
        },
        pay_yourself::realised::Withdrawal {
            amount: amt("51.01"),
            ..receipt.clone()
        },
    ] {
        reconcile(wrong);
        assert_eq!(moves(&db, ADA), first);
    }
    reconcile(receipt.clone());
    reconcile(receipt);
    let sent = moves(&db, ADA);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].2, "sent");
    assert_eq!(sent[0].3, "23.05");
    assert_eq!(
        record(&b, ADA, &first[0].0, OWNER, "197", "23.05").code(),
        "ok"
    );
    assert_eq!(
        record(&b, ADA, &first[0].0, OWNER, "197", "51").code(),
        "bank.pay_yourself_conflict"
    );
}

// Catches: a week that somebody brought into their own wallet offered to them again, or one that went to a stranger counted as theirs.
#[test]
fn a_payday_in_the_own_wallet_closes_the_week_once() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    set_now("2026-11-20T00:00:01Z");
    let tick = || {
        b.door
            .automations_deps(clock(), pay_yourself::run_weekly)
            .unwrap();
    };
    tick();
    let first = moves(&db, ADA);
    assert_eq!(first[0].3, "51.00");
    // Nobody pressed: it is still there on Monday, and nothing moved.
    set_now("2026-11-23T09:00:00Z");
    tick();
    assert_eq!(moves(&db, ADA), first);
    let arrives_at = |place: &str| {
        settled(&b, &first[0].0, "197", "51");
        b.trade.1.lock().unwrap().as_mut().unwrap().2.destination = place.into();
        tick();
    };
    arrives_at(OTHER_OWNER);
    assert_eq!(moves(&db, ADA), first);
    arrives_at(OWNER);
    arrives_at(OWNER);
    let sent = moves(&db, ADA);
    assert_eq!(
        sent,
        vec![(
            first[0].0.clone(),
            "rule".into(),
            "sent".into(),
            "51.00".into()
        )]
    );
    // The same wins bring no second payday a week later.
    set_now("2026-11-27T00:00:01Z");
    tick();
    assert_eq!(moves(&db, ADA), sent);
}

fn settled(b: &Bank, key: &str, nonce: &str, amount: &str) {
    *b.trade.1.lock().unwrap() = Some((
        ADA.into(),
        key.into(),
        pay_yourself::realised::Withdrawal {
            owner: OWNER.into(),
            destination: pay_in::address(ADA),
            nonce: nonce.into(),
            amount: amt(amount),
            tx_hash: format!("0x{}", "ac".repeat(32)),
        },
    ));
}

#[test]
fn the_early_receipt_and_the_next_clock_tick_keep_the_same_payday_amount() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    set_now("2026-11-20T00:00:01Z");
    b.door
        .automations_deps(clock(), pay_yourself::run_weekly)
        .unwrap();
    let first = moves(&db, ADA);
    assert_eq!(first[0].3, "51.00");
    let key = &first[0].0;
    assert_eq!(
        record(&b, ADA, key, OWNER, "197", "51").code(),
        "bank.pay_yourself_conflict"
    );
    assert_eq!(moves(&db, ADA), first);
    settled(&b, key, "197", "23.05");
    assert_eq!(
        record(&b, ADA, key, OWNER, "197", "51").code(),
        "bank.pay_yourself_conflict"
    );
    assert_eq!(record(&b, ADA, key, OWNER, "197", "23.05").code(), "ok");
    b.door
        .automations_deps(clock(), pay_yourself::run_weekly)
        .unwrap();
    assert_eq!(
        moves(&db, ADA),
        vec![(key.clone(), "rule".into(), "sent".into(), "23.05".into())]
    );
}

#[test]
fn the_same_manual_move_is_confirmed_once_at_its_own_spending_address() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    let key = "pay-yourself:manual:receipt-a";
    set_now("2026-11-17T10:00:00Z");
    settled(&b, key, "73", "24.5");
    b.trade.1.lock().unwrap().as_mut().unwrap().2.destination = pay_in::address(BOB);
    assert_eq!(
        record(&b, ADA, key, OWNER, "73", "24.5").code(),
        "bank.pay_yourself_conflict"
    );
    assert!(moves(&db, ADA).is_empty());
    settled(&b, key, "73", "24.5");
    assert_eq!(record(&b, ADA, key, OWNER, "73", "24.5").code(), "ok");
    assert_eq!(record(&b, ADA, key, OWNER, "73", "24.5").code(), "ok");
    assert_eq!(moves(&db, ADA).len(), 1);
}

#[test]
fn a_clock_that_returns_late_reads_each_friday_in_order() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    set_now("2026-12-04T00:00:01Z");
    b.trade.answers(realised("-20", &[(OWNER, "-20")]));
    for end in [
        "2026-11-20T00:00:00Z",
        "2026-11-27T00:00:00Z",
        "2026-12-04T00:00:00Z",
    ] {
        b.door
            .automations_deps(clock(), pay_yourself::run_weekly)
            .unwrap();
        assert_eq!(b.trade.asked().last().unwrap().2, Some(at(end)));
    }
    assert!(moves(&db, ADA).is_empty());
}

#[test]
fn a_missing_wallet_keeps_the_week_due_until_its_owner_chooses_another() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    let run = || {
        b.door
            .automations_deps(clock(), pay_yourself::run_weekly)
            .unwrap()
    };
    b.trade.answers(realised("-5", &[(OWNER, "-5")]));
    set_now("2026-11-20T00:00:01Z");
    run();
    b.trade.answers(realised("100", &[(OTHER_OWNER, "100")]));
    set_now("2026-11-27T00:00:01Z");
    run();
    assert!(moves(&db, ADA).is_empty());
    let status = summary(&b, ADA);
    assert_eq!(field(&status, "paydayUnread"), Json::Bool(true));
    assert_eq!(
        field(&status, "paydayWallets"),
        Json::Array(vec![Json::str(OTHER_OWNER)])
    );
    assert_eq!(
        field(&field(&status, "rule"), "earningOwner"),
        Json::str(OWNER)
    );
    let choose = |wallet: &str| {
        call(
            &b,
            ADA,
            "payYourself.setRule",
            &format!(r#"{{"weekday":"friday","cap":"25","earnings":"share","owner":"{wallet}"}}"#),
        )
    };
    assert_ne!(choose(OWNER).code(), "ok");
    choose(OTHER_OWNER).ok();
    run();
    assert_eq!(moves(&db, ADA)[0].3, "26.00");
    let status = summary(&b, ADA);
    assert_eq!(field(&status, "paydayUnread"), Json::Bool(false));
    let Json::Array(rows) = field(&status, "moves") else {
        panic!("missing proposal")
    };
    assert_eq!(field(&rows[0], "owner"), Json::str(OTHER_OWNER));
    assert_eq!(
        field(&rows[0], "windowTo"),
        Json::str("2026-11-27T00:00:00.000Z")
    );
    b.trade.answers(realised("100", &[(OWNER, "100")]));
    assert_ne!(choose(OWNER).code(), "ok");
}

#[test]
fn an_older_cap_counts_the_same_net_results_across_weeks_including_a_loss() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    set_rule(&b, ADA, "friday", "50").ok();
    b.trade.answers(realised("-25", &[(OWNER, "-25")]));
    set_now("2026-11-20T00:00:00Z");
    assert_eq!(run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
    assert!(moves(&db, ADA).is_empty());
    b.trade.answers(realised("75", &[(OWNER, "75")]));
    set_now("2026-11-27T00:00:00Z");
    assert_eq!(run_due(&b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
    assert_eq!(moves(&db, ADA)[0].3, "50.00");
    assert_eq!(
        b.trade.asked().last().unwrap().1,
        at("2026-11-17T10:00:00Z")
    );
    assert_eq!(
        field(&field(&summary(&b, ADA), "rule"), "rewardedHigh"),
        Json::str("75")
    );
}

#[test]
fn changing_an_overdue_older_cap_keeps_the_first_friday_and_the_next() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    set_rule(&b, ADA, "friday", "100").ok();
    set_now("2026-11-21T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    b.trade.answers(realised("-5", &[(OWNER, "-5")]));
    b.door
        .automations_deps(clock(), pay_yourself::run_weekly)
        .unwrap();
    assert_eq!(
        b.trade.asked().last().cloned(),
        Some((
            ADA.to_owned(),
            at("2026-11-17T10:00:00Z"),
            Some(at("2026-11-20T00:00:00Z"))
        ))
    );
    set_now("2026-11-27T00:00:01Z");
    b.trade.answers(realised("20", &[(OWNER, "20")]));
    b.door
        .automations_deps(clock(), pay_yourself::run_weekly)
        .unwrap();
    assert_eq!(moves(&db, ADA)[0].3, "6.00");
}

#[test]
fn pay_now_for_an_early_bill_needs_spending_room_while_the_reservation_is_still_recent() {
    use svc_bank::transfers::ports::{MemoryIdentity, Pauses};
    let Some(db) = db() else { return };
    set_now("2026-11-19T18:00:00Z");
    let mut b = bill_bank(&db);
    bill_funds(&b, "1050");
    call(&b, ADA, "payYourself.bill", RENT).ok();
    let due = at("2026-11-20T00:00:00Z").0;
    let history = MemoryIdentity::default();
    history.pauses.lock().unwrap().insert(
        ADA.into(),
        Pauses {
            observed: 0,
            periods: vec![(due, Some(due + 1))],
        },
    );
    b.door = b.door.with_transfers(svc_bank::transfers::Wiring {
        recipients: Box::new(BillAccount(RecipientStatus::Active)),
        kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
        lock: Box::new(history),
        extras: Box::new(MemoryIdentity::default()),
        ..svc_bank::transfers::Wiring::none()
    });
    set_now("2026-11-20T01:00:00Z");
    let partner = b.door.partner().partner.as_ref().unwrap();
    partner
        .lock()
        .move_raw(
            &svc_bank::partner::MoveRequest {
                key: "morning".into(),
                from: AccountRef::main(ADA, "USDC"),
                to: AccountRef::main(BOB, "USDC"),
                amount: amt("1000"),
                payees: None,
            },
            clock(),
        )
        .unwrap();
    let review = RENT.replace(
        r#""reserve""#,
        &format!(r#""resume","pause":"{}""#, due + 1),
    );
    let refused = call(&b, ADA, "payYourself.bill", &review);
    assert_eq!(
        refused.code(),
        "bank.personal_transfer_daily_limit_exceeded"
    );
    assert!(refused.1.compact().contains("2026-11-21T01:00:00.000Z"));
    assert_eq!(field(&rent(&b), "pause"), Json::str((due + 1).to_string()));
    set_now("2026-11-21T01:00:00Z");
    let paid = call(&b, ADA, "payYourself.bill", &review).ok();
    assert_eq!(field(&paid, "stage"), Json::str("paid"));
}
#[test]
fn declining_a_missed_bill_that_was_waiting_leaves_spending_alone() {
    decline_rent("30", "waiting");
}

#[test]
fn declining_a_missed_bill_that_was_reserved_returns_it_once() {
    decline_rent("80", "reserved");
}

fn with_freeze_history(mut b: Bank, start: i64, end: i64) -> Bank {
    use svc_bank::transfers::ports::{MemoryIdentity, Pauses};
    let history = MemoryIdentity::default();
    history.pauses.lock().unwrap().insert(
        ADA.into(),
        Pauses {
            observed: 0,
            periods: vec![(start, Some(end))],
        },
    );
    b.door = b.door.with_transfers(svc_bank::transfers::Wiring {
        recipients: Box::new(BillAccount(RecipientStatus::Active)),
        kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
        lock: Box::new(history),
        extras: Box::new(MemoryIdentity::default()),
        ..svc_bank::transfers::Wiring::none()
    });
    b
}

fn decline_rent(balance: &str, stage: &str) {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let mut b = bill_bank(&db);
    bill_funds(&b, balance);
    let saved = call(&b, ADA, "payYourself.bill", RENT).ok();
    assert_eq!(field(&saved, "stage"), Json::str(stage));
    let due = at("2026-11-20T00:00:00Z").0;
    b = with_freeze_history(b, due - 1, due + 1);
    set_now("2026-11-20T01:00:00Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "pause"), Json::str((due + 1).to_string()));
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
    let review = RENT.replace(
        r#""reserve""#,
        &format!(r#""release","pause":"{}""#, due + 1),
    );
    let answer = call(&b, ADA, "payYourself.bill", &review).ok();
    assert_eq!(field(&answer, "stage"), Json::str("cancelled"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt(balance)));

    // Recover a previously queued decision, including a lost acknowledgement.
    db.client()
        .execute(
            "UPDATE bank.dated_bills SET stage='cancelling',retry_at='epoch'",
            &[],
        )
        .unwrap();
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("cancelled"));
    let retry = call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("reserve", "cancel"),
    )
    .ok();
    assert_eq!(field(&retry, "stage"), Json::str("cancelled"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt(balance)));
    let partner = b.door.partner().partner.as_ref().unwrap();
    let state = partner.lock();
    assert_eq!(
        state.book.with_prefix("dated-bill:").count(),
        if stage == "reserved" { 2 } else { 0 }
    );
}

#[test]
fn an_empty_pocket_needs_a_fresh_read_before_finishing_a_release() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    bill_funds(&b, "30");
    call(&b, ADA, "payYourself.bill", RENT).ok();
    let partner = b.door.partner().partner.as_ref().unwrap();
    let original = partner.switches(ADA);
    let mut stale = original.clone();
    "stale".clone_into(&mut stale.figures);
    partner.lock().board.set(ADA, stale);
    let answer = call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("reserve", "cancel"),
    )
    .ok();
    assert_eq!(field(&answer, "stage"), Json::str("cancelling"));
    partner.lock().board.set(ADA, original);
    set_now("2026-11-17T10:01:00Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("cancelled"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
}

#[test]
fn a_missed_rent_stays_reserved_through_a_restart_until_its_owner_chooses() {
    missed_rent("50", "80", false);
}
#[test]
fn a_missed_large_rent_keeps_the_original_bill_allowance() {
    missed_rent("1200", "1230", false);
}
#[test]
fn another_freeze_after_review_needs_a_fresh_choice() {
    missed_rent("50", "80", true);
}
fn missed_rent(amount: &str, balance: &str, previous: bool) {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let mut b = bill_bank(&db);
    let instruction = RENT.replace(r#""50""#, &format!(r#""{amount}""#));
    bill_funds(&b, balance);
    call(&b, ADA, "payYourself.bill", &instruction).ok();
    let due = at("2026-11-20T00:00:00Z").0;
    let paused = if previous {
        db.client()
            .execute("UPDATE bank.dated_bills SET reviewed_ms=$1", &[&(due + 2)])
            .unwrap();
        due + 5
    } else {
        due
    };
    b = with_freeze_history(b, paused, paused + 1);
    set_now("2026-11-25T10:00:00Z");
    tick_bills(&b);
    assert_eq!(
        field(&rent(&b), "pause"),
        Json::str((paused + 1).to_string())
    );
    assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
    let review = instruction.replace(
        r#""reserve""#,
        &format!(r#""resume","pause":"{}""#, paused + 1),
    );
    assert_ne!(call(&b, BOB, "payYourself.bill", &review).0, 200);
    for changed in [
        review.replace("Rent", "Other"),
        review.replace(&format!(r#""{amount}""#), r#""55""#),
        review.replace(r#""resume""#, r#""resume","account":"changed""#),
    ] {
        assert_ne!(call(&b, ADA, "payYourself.bill", &changed).0, 200);
    }
    let first_answer = call(&b, ADA, "payYourself.bill", &review).ok();
    // The receipt and the use of room are final before a worker runs.
    assert_eq!(field(&first_answer, "stage"), Json::str("paid"));
    assert_eq!(field(&rent(&b), "stage"), Json::str("paid"));
    assert_ne!(call(&b, ADA, "payYourself.bill", &review).0, 200);
    assert_ne!(
        call(
            &b,
            ADA,
            "payYourself.bill",
            &review.replace("resume", "release")
        )
        .0,
        200
    );
    tick_bills(&b);
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("paid"));
    assert_eq!(partner_usdc(&b, ADA), Some(amt("30")));
}

#[test]
fn skipping_a_proposal_unblocks_the_next_week_and_a_late_receipt_still_counts() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    set_now("2026-11-20T00:00:01Z");
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    let tick = || {
        b.door
            .automations_deps(clock(), pay_yourself::run_weekly)
            .unwrap()
    };
    tick();
    let key = moves(&db, ADA)[0].0.clone();
    let skip = format!(r#"{{"weekday":"friday","cap":"25","skip":"{key}"}}"#);
    assert_ne!(call(&b, BOB, "payYourself.setRule", &skip).0, 200);
    for _ in 0..2 {
        call(&b, ADA, "payYourself.setRule", &skip).ok();
    }
    assert!(summary(&b, ADA).compact().contains("skipped"));
    set_now("2026-11-27T00:00:01Z");
    b.trade.answers(realised("300", &[(OWNER, "300")]));
    tick();
    assert_eq!(moves(&db, ADA).len(), 2);
    settled(&b, &key, "197", "23.05");
    tick();
    assert!(
        moves(&db, ADA)
            .iter()
            .any(|m| m.0 == key && m.2 == "sent" && m.3 == "23.05")
    );
}

#[test]
fn two_slow_bill_reads_leave_the_other_owners_card_and_list_available() {
    use std::sync::{Condvar, mpsc};
    use std::time::{Duration, Instant as Clock};
    use svc_bank::cards::{
        Wiring,
        core::{self, IssueAsk},
    };
    use svc_bank::transfers::ports::{LockState, Pauses, SecurityLock};

    struct Reading {
        entered: mpsc::Sender<()>,
        ready: Arc<(Mutex<bool>, Condvar)>,
    }
    impl SecurityLock for Reading {
        fn read(&self, user: &str) -> Result<LockState, Refusal> {
            SecurityLock::read(&Open, user)
        }
        fn pauses(&self, user: &str, now: i64) -> Result<Pauses, Refusal> {
            if user == ADA {
                let (flag, signal) = &*self.ready;
                let guard = flag.lock().unwrap();
                if !*guard {
                    self.entered.send(()).unwrap();
                    let (_guard, result) = signal
                        .wait_timeout_while(guard, Duration::from_secs(5), |on| !*on)
                        .unwrap();
                    assert!(!result.timed_out());
                }
            }
            Open.pauses(user, now)
        }
    }
    let Some(db) = db() else { return };
    let time = "2026-11-17T10:00:00Z";
    set_now(time);
    let mut b = bill_bank(&db);
    assert_eq!(b.door.store().pool().unwrap().max(), 2);
    let opts = crate::card_ops_kit::Opts::default();
    let (entered, rx) = mpsc::channel();
    let ready = Arc::new((Mutex::new(false), Condvar::new()));
    b.door = b
        .door
        .with_cards(Wiring {
            issuer: opts.issuer,
            rank: opts.rank,
            settings: opts.settings,
            holds: Default::default(),
        })
        .with_transfers(svc_bank::transfers::Wiring {
            lock: Box::new(Reading {
                entered,
                ready: ready.clone(),
            }),
            recipients: Box::new(BillAccount(RecipientStatus::Active)),
            kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
            extras: Box::new(svc_bank::transfers::ports::MemoryIdentity::default()),
            ..svc_bank::transfers::Wiring::none()
        });
    bill_funds(&b, "130");
    let card = crate::card_ops_kit::uuid();
    b.door
        .cards_deps(clock(), |d| {
            core::issue(
                d,
                &IssueAsk {
                    card_id: card.clone(),
                    user_id: BOB.into(),
                    asset_id: "USDC".into(),
                    per_authorization_limit: amt("100"),
                },
            )
        })
        .unwrap();
    let b = &b;
    std::thread::scope(|scope| {
        for request in [
            RENT.to_owned(),
            RENT.replace("11000000", "12000000")
                .replace("Rent", "Water"),
        ] {
            scope.spawn(move || {
                set_now(time);
                let _ = call(b, ADA, "payYourself.bill", &request).ok();
            });
        }
        for _ in 0..2 {
            rx.recv_timeout(Duration::from_secs(3)).unwrap();
        }
        let begin = Clock::now();
        let frozen = b
            .door
            .cards_deps(clock(), |d| core::set_status(d, &card, "frozen", Some(BOB)));
        let spaces = call(b, BOB, "spaces.list", r#"{"limit":200}"#);
        let elapsed = begin.elapsed();
        *ready.0.lock().unwrap() = true;
        ready.1.notify_all();
        assert_eq!(frozen.unwrap().status, "frozen");
        let _ = spaces.ok();
        assert!(
            elapsed < Duration::from_millis(300),
            "freeze and list: {elapsed:?}"
        );
    });
}

#[test]
fn a_new_payee_wait_leaves_free_money_and_room_unchanged_when_paying_a_missed_bill() {
    refused_pay_now("1200", false);
}

#[test]
fn a_full_day_leaves_free_money_and_room_unchanged_when_paying_a_missed_bill() {
    refused_pay_now("50", true);
}

fn refused_pay_now(amount: &str, spent: bool) {
    use svc_bank::transfers::ports::{MemoryIdentity, Pauses};

    let Some(db) = db() else { return };
    set_now("2026-11-19T18:00:00Z");
    let mut b = bill_bank(&db);
    bill_funds(&b, "1");
    let instruction = RENT.replace(r#""50""#, &format!(r#""{amount}""#));
    call(&b, ADA, "payYourself.bill", &instruction).ok();
    let due = at("2026-11-20T00:00:00Z").0;
    let history = MemoryIdentity::default();
    history.pauses.lock().unwrap().insert(
        ADA.into(),
        Pauses {
            observed: 0,
            periods: vec![(due, Some(due + 1))],
        },
    );
    b.door = b.door.with_transfers(svc_bank::transfers::Wiring {
        recipients: Box::new(BillAccount(RecipientStatus::Active)),
        kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
        lock: Box::new(history),
        extras: Box::new(MemoryIdentity::default()),
        ..svc_bank::transfers::Wiring::none()
    });
    set_now("2026-11-20T01:00:00Z");
    bill_funds(&b, "1300");
    let p = b.door.partner().partner.as_ref().unwrap();
    let main = AccountRef::main(ADA, "USDC");
    if spent {
        p.lock()
            .move_raw(
                &svc_bank::partner::MoveRequest {
                    key: "morning".into(),
                    from: main.clone(),
                    to: AccountRef::main(BOB, "USDC"),
                    amount: amt("1000"),
                    payees: None,
                },
                clock(),
            )
            .unwrap();
    }
    let figures = || {
        let mut state = p.lock();
        (
            state.free_now(&main, clock()).unwrap(),
            state.limits(ADA, "USDC", clock()).unwrap().used_today,
        )
    };
    let before = figures();
    let review = instruction.replace(
        r#""reserve""#,
        &format!(r#""resume","pause":"{}""#, due + 1),
    );
    let refused = call(&b, ADA, "payYourself.bill", &review);
    assert_eq!(
        refused.code(),
        "bank.personal_transfer_daily_limit_exceeded"
    );
    let unchanged:bool = db.client().query_one("SELECT stage='waiting' AND reviewed_ms IS NULL AND sent_at IS NULL FROM bank.dated_bills",&[]).unwrap().get(0);
    assert!(unchanged);
    assert_eq!(figures(), before);
    assert!(support::Money(p).moves("dated-bill:").is_empty());
}

#[test]
fn one_owners_unavailable_account_does_not_keep_the_first_fifty_places() {
    let Some(db) = db() else { return };
    set_now("2026-11-17T10:00:00Z");
    let b = bill_bank(&db);
    let p = b.door.partner().partner.as_ref().unwrap();
    let mut switches = p.switches(BOB);
    "on".clone_into(&mut switches.custody);
    p.lock().board.set(BOB, switches);
    bill_funds(&b, "1");
    call(&b, ADA, "payYourself.bill", RENT).ok();
    bill_funds(&b, "50");
    db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,set_up_at,told) SELECT gen_random_uuid(),$1,'Bill '||n,5,'2026-11-20','waiting','epoch','2026-11-16',true FROM generate_series(1,50) n",&[&BOB]).unwrap();
    set_now("2026-11-17T10:02:00Z");
    assert!(
        b.door
            .automations_deps(clock(), pay_yourself::bills::run)
            .is_err()
    );
    let _next = b.door.automations_deps(clock(), pay_yourself::bills::run);
    assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"));
}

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
use std::sync::Mutex;

use service_kit::approvals::random_uuid;
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::Amount;
use service_kit::money::parse_amount;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::cards::core::{IssueAsk, issue};
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::reads::{
    self, CardHoldBook, Figures, Hold, HoldReads, HoldReport, Quote, TEST_CARD_HOLD_DAYS, hold_key,
};
use svc_bank::cards::terms::{CashbackRates, PartnerRates, PartnerTerms, sim_partner_for};
use svc_bank::cards::{Deps, RankTier, Settings, Wiring as CardsWiring};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::refuse;
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::Wiring as SpacesWiring;
use svc_bank::transfers::Wiring as TransfersWiring;

use support::TestDb;

const SECRET: &str = "a-bank-cards-reads-db-edge-secret-long-ok";
const INTERNAL: &str = "a-bank-cards-reads-db-internal-secret-ok";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "22222222-2222-4222-8222-222222222222";
const RW: &[&str] = &["bank:read", "bank:write"];
const AT: &str = "2026-11-08T12:00:00.000Z";
const AT_HOLDS: &str = "2026-11-17T08:00:00.000Z";

fn at(iso: &str) -> Instant {
    js_date(iso).unwrap()
}

fn door_now() -> Instant {
    at(AT)
}

fn uuid() -> String {
    random_uuid().unwrap()
}

fn strings(l: &[&str]) -> Vec<String> {
    l.iter().map(|s| (*s).to_owned()).collect()
}

fn partner() -> PartnerTerms {
    sim_partner_for(
        Some(
            r#"{"custodyMode":"partner_holds","spendFrom":["USDC","BTC","USD"],"lossLiability":null,"reserve":null,"funder":null,"balances":{"USDC":"30","BTC":"0.01","USD":"50"},"programmeFigures":null,"figuresAsOf":null,"fundingAssetId":null,"fundingOffers":null}"#,
        ),
        Some("test"),
        None,
    )
    .unwrap()
}

fn quoting() -> PartnerTerms {
    PartnerTerms {
        rates: Some(PartnerRates {
            in_asset: "USDC".to_owned(),
            per_unit: vec![("BTC".to_owned(), "65000.5".to_owned())],
        }),
        ..partner()
    }
}

fn holds_partner() -> PartnerTerms {
    PartnerTerms {
        rates: Some(PartnerRates {
            in_asset: "USDC".to_owned(),
            per_unit: vec![
                ("BTC".to_owned(), "50000".to_owned()),
                ("USD".to_owned(), "1".to_owned()),
            ],
        }),
        ..partner()
    }
}

struct Posting(Mutex<bool>);

impl Freeze for Posting {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: *self.0.lock().unwrap(),
            cause: None,
        })
    }
}

struct Ranks(BTreeMap<String, String>);

impl RankTier for Ranks {
    fn card_tier_of(&self, user_id: &str) -> Result<String, Refusal> {
        Ok(self
            .0
            .get(user_id)
            .cloned()
            .unwrap_or_else(|| "none".to_owned()))
    }
}

struct RankDown;

impl RankTier for RankDown {
    fn card_tier_of(&self, _: &str) -> Result<String, Refusal> {
        Err(refuse("bank.rank_unavailable", "identity did not answer"))
    }
}

struct Setup {
    issuer: Issuer,
    test_partner: bool,
    custody_layer: &'static str,
    posting: bool,
    spend_assets: Option<Vec<String>>,
    cashback_rates: Option<CashbackRates>,
    rank: Box<dyn RankTier>,
    migrate: bool,
}

impl Default for Setup {
    fn default() -> Setup {
        Setup {
            issuer: Issuer::sim(partner()),
            test_partner: true,
            custody_layer: "on",
            posting: true,
            spend_assets: Some(strings(&["USDC", "BTC", "USD"])),
            cashback_rates: None,
            rank: Box::new(Ranks(BTreeMap::new())),
            migrate: true,
        }
    }
}

struct Bank {
    door: BankDoor,
    db: TestDb,
}

fn bank_with(s: Setup) -> Option<Bank> {
    let db = TestDb::new()?;
    if s.migrate {
        db.migrated();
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
        now: door_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        partner: s.test_partner.then(|| TestPartner::new().unwrap()),
        freeze: Box::new(Posting(Mutex::new(s.posting))),
        custody_layer: s.custody_layer.to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring::none())
    .with_transfers(TransfersWiring::none())
    .with_cards(CardsWiring {
        issuer: s.issuer,
        rank: s.rank,
        holds: Default::default(),
        settings: Settings {
            spend_assets: s.spend_assets,
            cashback_rates: s.cashback_rates,
            ..Settings::default()
        },
    });
    Some(Bank { door, db })
}

fn bank() -> Option<Bank> {
    bank_with(Setup::default())
}

impl Bank {
    fn deps<T>(&self, now: &str, f: impl FnOnce(&Deps<'_>) -> T) -> T {
        self.door.cards_deps(at(now), f)
    }

    fn card(&self, user: &str, asset: &str, settlement: Option<&str>) -> String {
        let id = uuid();
        self.deps(AT, |d| {
            issue(
                d,
                &IssueAsk {
                    card_id: id.clone(),
                    user_id: user.to_owned(),
                    asset_id: asset.to_owned(),
                    per_authorization_limit: parse_amount("1000").unwrap(),
                },
            )
            .unwrap()
        });
        self.db
            .client()
            .execute(
                "UPDATE bank.cards SET settlement_asset_id = COALESCE($2, asset_id) WHERE id = $1::text::uuid",
                &[&id, &settlement],
            )
            .unwrap();
        id
    }
}

struct Auth<'a> {
    card: &'a str,
    reference: &'a str,
    amount: &'a str,
    decision: &'a str,
    decline: Option<&'a str>,
    book: &'a str,
    merchant: Option<&'a str>,
    recurring: bool,
    order: Option<&'a [&'a str]>,
    decided_at: &'a str,
}

impl Default for Auth<'_> {
    fn default() -> Self {
        Auth {
            card: "",
            reference: "",
            amount: "1",
            decision: "approved",
            decline: None,
            book: "partner",
            merchant: None,
            recurring: false,
            order: None,
            decided_at: AT,
        }
    }
}

fn authorize(b: &Bank, a: &Auth<'_>) -> String {
    let id = uuid();
    let approved = a.decision == "approved";
    let partner = a.book == "partner";
    let hold_ref = (partner && approved).then(|| format!("TEST-card-partner:{}", hold_key(&id)));
    let mode = (partner && approved).then_some("partner_holds");
    let ledger_tx = (!partner && approved).then(|| format!("tx-{id}"));
    let status = if approved { "settled" } else { "rejected" };
    let order: Option<Vec<String>> = a.order.map(strings);
    b.db.client()
        .execute(
            "INSERT INTO bank.card_authorizations (id, card_id, authorization_ref, amount, decision, decline_code, status, \
               hold_ledger_tx_id, money_book, partner_hold_ref, partner_mode, merchant, recurring, pay_from_order, decided_at) \
             VALUES ($1::text::uuid, $2::text::uuid, $3, $4::text::numeric, $5::text::bank.card_decision, $6, \
               $7::text::bank.loan_event_status, $8, $9, $10, $11, $12, $13, $14, $15::text::timestamptz)",
            &[
                &id,
                &a.card,
                &a.reference,
                &a.amount,
                &a.decision,
                &a.decline,
                &status,
                &ledger_tx,
                &a.book,
                &hold_ref,
                &mode,
                &a.merchant,
                &a.recurring,
                &order,
                &a.decided_at,
            ],
        )
        .unwrap();
    id
}

#[allow(
    clippy::too_many_arguments,
    reason = "a test helper: each argument is one field of the hold"
)]
fn take_hold(
    book: &Mutex<CardHoldBook>,
    terms: &PartnerTerms,
    authorization: &str,
    user: &str,
    asset: &str,
    amount: &str,
    now: &str,
) {
    let want = parse_amount(amount).unwrap();
    let mut b = book.lock().unwrap();
    let bk = b.book_of(terms, user, asset).unwrap();
    bk.available -= want;
    bk.held += want;
    bk.open.insert(hold_key(authorization));
    b.holds.insert(
        hold_key(authorization),
        Hold {
            partner_ref: format!("TEST-card-partner:{}", hold_key(authorization)),
            user_id: user.to_owned(),
            asset_id: asset.to_owned(),
            mode: "partner_holds".to_owned(),
            amount: want,
            expires_at: Instant(at(now).0 + TEST_CARD_HOLD_DAYS * 86_400_000),
            captured: Amount::ZERO,
            released: Amount::ZERO,
            expired: false,
            drawn: false,
        },
    );
}

fn capture_hold(book: &Mutex<CardHoldBook>, authorization: &str, amount: &str) {
    let take = parse_amount(amount).unwrap();
    let mut b = book.lock().unwrap();
    let (open_left, id) = {
        let h = b.holds.get_mut(&hold_key(authorization)).unwrap();
        h.captured = take;
        (
            h.amount - h.captured - h.released,
            format!("{}|{}", h.user_id, h.asset_id),
        )
    };
    let bk = b.books.get_mut(&id).unwrap();
    bk.held -= take;
    if open_left == Amount::ZERO {
        bk.open.remove(&hold_key(authorization));
    }
}

fn code(r: &Refusal) -> String {
    match r {
        Refusal::Bank(e) => e.row.code.to_owned(),
        other => panic!("not a bank refusal: {other:?}"),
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
    fn trpc(&self) -> String {
        match self.data("code") {
            Some(Json::String(c)) => c,
            _ => "ok".to_owned(),
        }
    }
    fn cause(&self) -> String {
        match self.data("cause").and_then(|c| c.get("code").cloned()) {
            Some(Json::String(c)) => c,
            _ => panic!("no cause: {} {}", self.0, self.1.compact()),
        }
    }
}

fn call(b: &Bank, user: &str, path: &str, input: &Json) -> Answer {
    let input = input.compact();
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) if input == "null" => ("GET", format!("/trpc/{path}"), String::new()),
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
        "req-cards-reads-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn obj(f: &[(&str, Json)]) -> Json {
    Json::Object(
        f.iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn card_input(card: &str, limit: Option<i64>) -> Json {
    let mut f = vec![("cardId", Json::str(card))];
    if let Some(l) = limit {
        f.push(("limit", Json::int(l)));
    }
    obj(&f)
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

fn rows(view: &Json) -> Vec<[String; 5]> {
    arr(view.get("assets").unwrap())
        .iter()
        .map(|r| {
            [
                s(r, "assetId"),
                s(r, "state"),
                s(r, "partnerBalance"),
                s(r, "rate"),
                s(r, "rateAsOf"),
            ]
        })
        .collect()
}

fn row(view: &Json, asset: &str) -> [String; 5] {
    rows(view).into_iter().find(|r| r[0] == asset).unwrap()
}

fn r5(a: &str, b: &str, c: &str, d: &str, e: &str) -> [String; 5] {
    [a, b, c, d, e].map(str::to_owned)
}

type QuoteFn = Box<dyn Fn(&str) -> Option<Result<Option<Quote>, Refusal>>>;

struct Swapped<'a> {
    base: reads::TestCardHolds<'a>,
    quote: Option<QuoteFn>,
}

impl HoldReads for Swapped<'_> {
    fn figures(&self, user: &str, asset: &str) -> Result<Figures, Refusal> {
        self.base.figures(user, asset)
    }
    fn hold_state(&self, key: &str) -> Result<Option<HoldReport>, Refusal> {
        self.base.hold_state(key)
    }
    fn quote(&self, asset: &str, settlement: &str) -> Option<Result<Option<Quote>, Refusal>> {
        match &self.quote {
            Some(q) => q(asset),
            None => self.base.quote(asset, settlement),
        }
    }
}

fn pay_from_with(b: &Bank, now: &str, book: &Mutex<CardHoldBook>, quote: Option<QuoteFn>) -> Json {
    b.deps(now, |d| {
        let base = reads::test_card_holds(d, book).unwrap();
        let holds = Swapped { base, quote };
        reads::pay_from(d, Some(&holds), ADA).unwrap()
    })
}

fn pay_from_bank(issuer_terms: PartnerTerms, test_partner: bool) -> Option<(Bank, String)> {
    let b = bank_with(Setup {
        issuer: Issuer::sim(issuer_terms),
        test_partner,
        ..Setup::default()
    })?;
    let card = b.card(ADA, "USDT", Some("USDC"));
    Some((b, card))
}

#[test]
fn each_offered_asset_carries_the_partner_balance_and_the_partners_quoted_rate_with_its_time_a_silent_partner_is_not_known_never_0()
 {
    let Some((b, _)) = pay_from_bank(quoting(), true) else {
        return;
    };
    let view = call(&b, ADA, "cards.payFrom", &Json::Null).ok();
    assert_eq!(s(&view, "settlementAssetId"), "USDC");
    assert_eq!(
        rows(&view),
        vec![
            r5("USDC", "offered", "30", "1", AT),
            r5("BTC", "offered", "0.01", "65000.5", AT),
            r5("USD", "offered", "50", "null", "null"),
            r5("USDT", "not_offered", "null", "null", "null"),
        ]
    );
    assert_eq!(s(&view, "order"), "null");
    assert_eq!(s(&view, "notUsedForCards"), r#"["trading","agent"]"#);
    assert_eq!(s(&view, "test"), "true");
    assert_eq!(s(&view, "custodyMode"), "partner_holds");
}

#[test]
fn a_partner_that_reports_no_balances_and_quotes_no_rates_reads_each_not_known() {
    let Some((b, _)) = pay_from_bank(
        PartnerTerms {
            balances: None,
            rates: None,
            ..partner()
        },
        true,
    ) else {
        return;
    };
    let view = call(&b, ADA, "cards.payFrom", &Json::Null).ok();
    for r in rows(&view) {
        assert_eq!(r[2..], ["null", "null", "null"], "{r:?}");
    }
}

#[test]
fn the_markets_price_never_stands_in_for_the_partners_quote_and_a_quote_that_is_not_a_positive_decimal_reads_not_known()
 {
    let Some((b, _)) = pay_from_bank(quoting(), false) else {
        return;
    };
    for r in rows(&call(&b, ADA, "cards.payFrom", &Json::Null).ok()) {
        assert_eq!(r[3], "null");
    }
    let Some((b, _)) = pay_from_bank(quoting(), true) else {
        return;
    };
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let view = pay_from_with(
        &b,
        AT,
        &book,
        Some(Box::new(|asset: &str| {
            let rate = if asset == "BTC" { "0" } else { "1e3" };
            Some(Ok(Some(Quote {
                rate: rate.to_owned(),
                as_of: AT.to_owned(),
            })))
        })),
    );
    for r in rows(&view) {
        assert_eq!(r[3], "null", "{r:?}");
    }
}

#[test]
fn a_partner_quote_older_than_the_conversion_policys_window_or_dated_in_the_future_reads_not_known_a_fresh_one_shows()
 {
    let Some((b, _)) = pay_from_bank(quoting(), true) else {
        return;
    };
    let max_age = reads::CONVERSION_MAX_AGE_SECONDS;
    let aged = |seconds: i64| -> QuoteFn {
        let as_of = Instant(at(AT).0 - seconds * 1000).iso();
        Box::new(move |asset: &str| {
            Some(Ok((asset == "BTC").then(|| Quote {
                rate: "65000.5".to_owned(),
                as_of: as_of.clone(),
            })))
        })
    };
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let btc = |q| row(&pay_from_with(&b, AT, &book, Some(q)), "BTC");
    assert_eq!(
        btc(aged(max_age + 1)),
        r5("BTC", "offered", "0.01", "null", "null")
    );
    assert_eq!(btc(aged(-120))[3..], ["null", "null"]);
    let fresh = Instant(at(AT).0 - max_age * 1000).iso();
    assert_eq!(btc(aged(max_age))[3..], ["65000.5".to_owned(), fresh]);
}

#[test]
fn a_partner_whose_quote_throws_reads_each_rate_not_known_and_pay_from_still_opens_with_its_balances()
 {
    let Some((b, _)) = pay_from_bank(quoting(), true) else {
        return;
    };
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let view = pay_from_with(
        &b,
        AT,
        &book,
        Some(Box::new(|_: &str| {
            Some(Err(Refusal::Other("partner quote down".to_owned())))
        })),
    );
    for r in rows(&view) {
        assert_eq!(r[3..], ["null", "null"], "{r:?}");
    }
    assert_eq!(row(&view, "BTC")[1..3], ["offered", "0.01"]);
}

#[test]
fn an_asset_the_partner_map_leaves_out_reads_not_known_not_0() {
    let Some((b, _)) = pay_from_bank(
        PartnerTerms {
            balances: Some(vec![("USDC".to_owned(), "30".to_owned())]),
            ..partner()
        },
        false,
    ) else {
        return;
    };
    let view = call(&b, ADA, "cards.payFrom", &Json::Null).ok();
    assert_eq!(row(&view, "BTC")[2], "null");
    assert_eq!(row(&view, "USDC")[2], "30");
}

#[test]
fn cards_that_settle_in_different_assets_quote_no_rate_rather_than_guess_which_card_pays() {
    let Some((b, _)) = pay_from_bank(quoting(), true) else {
        return;
    };
    b.card(ADA, "USDT", None);
    let view = call(&b, ADA, "cards.payFrom", &Json::Null).ok();
    assert_eq!(s(&view, "settlementAssetId"), "null");
    for r in rows(&view) {
        assert_eq!(r[3], "null");
    }
}

fn order(assets: &[&str]) -> Json {
    obj(&[(
        "assetIds",
        Json::Array(assets.iter().map(|a| Json::str(*a)).collect()),
    )])
}

fn updated_at(b: &Bank) -> String {
    b.db.client()
        .query_one(
            "SELECT updated_at::text FROM bank.card_pay_from_orders WHERE user_id = $1",
            &[&ADA],
        )
        .unwrap()
        .get(0)
}

#[test]
fn saves_the_order_usdc_btc_usd_and_reads_it_back_saving_it_again_changes_nothing() {
    let Some((b, _)) = pay_from_bank(partner(), true) else {
        return;
    };
    let saved = call(
        &b,
        ADA,
        "cards.setPayFromOrder",
        &order(&["USDC", "BTC", "USD"]),
    )
    .ok();
    assert_eq!(s(&saved, "order"), r#"["USDC","BTC","USD"]"#);
    let first = updated_at(&b);
    call(
        &b,
        ADA,
        "cards.setPayFromOrder",
        &order(&["USDC", "BTC", "USD"]),
    )
    .ok();
    assert_eq!(updated_at(&b), first);
    let again = call(&b, ADA, "cards.setPayFromOrder", &order(&["BTC", "USDC"])).ok();
    assert_eq!(s(&again, "order"), r#"["BTC","USDC"]"#);
    assert_eq!(
        s(&call(&b, ADA, "cards.payFrom", &Json::Null).ok(), "order"),
        r#"["BTC","USDC"]"#
    );
}

fn saved_rows(b: &Bank) -> i64 {
    b.db.client()
        .query_one(
            "SELECT count(*)::int8 FROM bank.card_pay_from_orders WHERE user_id = $1",
            &[&ADA],
        )
        .unwrap()
        .get(0)
}

#[test]
fn refuses_an_order_naming_an_asset_the_partner_cannot_spend_from_twice_or_none_and_saves_nothing()
{
    let Some((b, _)) = pay_from_bank(partner(), true) else {
        return;
    };
    let refused = |b: &Bank, assets: &[&str]| call(b, ADA, "cards.setPayFromOrder", &order(assets));
    assert_eq!(
        refused(&b, &["USDC", "USDT"]).cause(),
        "bank.card_pay_from_not_offered"
    );
    let set = |b: &Bank, terms: PartnerTerms, assets: &[String]| {
        b.deps(AT, |d| {
            let w = CardsWiring {
                issuer: Issuer::sim(terms),
                rank: Box::new(Ranks(BTreeMap::new())),
                holds: Default::default(),
                settings: d.settings().clone(),
            };
            let d2 = Deps { t: d.t, w: &w };
            reads::set_pay_from_order(&d2, None, ADA, assets)
        })
    };
    let narrow = PartnerTerms {
        spend_from: Some(strings(&["USDC", "USD"])),
        ..partner()
    };
    assert_eq!(
        code(&set(&b, narrow, &strings(&["BTC"])).unwrap_err()),
        "bank.card_pay_from_not_offered"
    );
    let unlisted = PartnerTerms {
        spend_from: None,
        ..partner()
    };
    assert_eq!(
        code(&set(&b, unlisted, &strings(&["USDC"])).unwrap_err()),
        "bank.card_pay_from_not_offered"
    );
    assert_eq!(
        code(&set(&b, partner(), &strings(&["USDC", "USDC"])).unwrap_err()),
        "bank.card_pay_from_order_invalid"
    );
    assert_eq!(
        code(&set(&b, partner(), &[]).unwrap_err()),
        "bank.card_pay_from_order_invalid"
    );
    assert_eq!(
        refused(&b, &["USDC", "USDC"]).cause(),
        "bank.card_pay_from_order_invalid"
    );
    assert_eq!(refused(&b, &[]).trpc(), "BAD_REQUEST");
    assert_eq!(saved_rows(&b), 0);
}

#[test]
fn with_the_owner_list_unset_no_order_can_be_saved_j_bank_29_1_bank_card_spend_assets_unset() {
    let Some(b) = bank_with(Setup {
        spend_assets: None,
        ..Setup::default()
    }) else {
        return;
    };
    assert_eq!(
        call(&b, ADA, "cards.setPayFromOrder", &order(&["USDC"])).cause(),
        "bank.card_spend_assets_unset"
    );
    assert_eq!(saved_rows(&b), 0);
}

fn unmigrated(issuer: Issuer) -> Option<Bank> {
    bank_with(Setup {
        issuer,
        spend_assets: None,
        migrate: false,
        ..Setup::default()
    })
}

#[test]
fn no_issuer_and_no_owner_list_bank_no_card_issuer_not_the_list() {
    let Some(b) = unmigrated(Issuer::None) else {
        return;
    };
    assert_eq!(
        call(&b, ADA, "cards.payFrom", &Json::Null).cause(),
        "bank.no_card_issuer"
    );
}

#[test]
fn the_simulator_in_a_live_deployment_bank_card_sim_not_live_not_the_list() {
    let Some(b) = unmigrated(Issuer::for_setting("card-sim", true, partner())) else {
        return;
    };
    assert_eq!(
        call(&b, ADA, "cards.payFrom", &Json::Null).cause(),
        "bank.card_sim_not_live"
    );
}

#[test]
fn card_sim_on_a_test_posture_and_no_owner_list_bank_card_spend_assets_unset() {
    let Some(b) = unmigrated(Issuer::sim(PartnerTerms::nothing_reported())) else {
        return;
    };
    assert_eq!(
        call(&b, ADA, "cards.payFrom", &Json::Null).cause(),
        "bank.card_spend_assets_unset"
    );
}

fn holds_bank() -> Option<(Bank, String)> {
    let b = bank_with(Setup {
        issuer: Issuer::sim(holds_partner()),
        ..Setup::default()
    })?;
    let card = b.card(ADA, "USDT", Some("USDC"));
    call(
        &b,
        ADA,
        "cards.setPayFromOrder",
        &order(&["USDC", "BTC", "USD"]),
    )
    .ok();
    Some((b, card))
}

#[test]
fn pay_from_shows_the_partners_own_quote_and_its_time_and_none_without_a_partner_that_quotes() {
    let Some((b, _)) = holds_bank() else {
        return;
    };
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let view = pay_from_with(&b, AT_HOLDS, &book, None);
    let offered: Vec<[String; 5]> = rows(&view)
        .into_iter()
        .filter(|r| r[1] == "offered")
        .collect();
    assert_eq!(
        offered,
        vec![
            r5("USDC", "offered", "30", "1", AT_HOLDS),
            r5("BTC", "offered", "0.01", "50000", AT_HOLDS),
            r5("USD", "offered", "50", "1", AT_HOLDS),
        ]
    );
    let none = b.deps(AT_HOLDS, |d| reads::pay_from(d, None, ADA).unwrap());
    for r in rows(&none) {
        assert_eq!(r[3], "null");
    }
}

fn partner_held_bank(posting: bool) -> Option<(Bank, String)> {
    let b = bank_with(Setup {
        issuer: Issuer::sim(partner()),
        posting,
        ..Setup::default()
    })?;
    let card = b.card(ADA, "USDC", None);
    assert_eq!(
        s(
            &call(
                &b,
                ADA,
                "testPartner.set",
                &obj(&[("custody", Json::str("off"))])
            )
            .ok(),
            "custody"
        ),
        "off"
    );
    Some((b, card))
}

fn partner_held(b: &Bank, book: &Mutex<CardHoldBook>, card: &str) -> Json {
    b.deps(AT, |d| {
        let holds = reads::test_card_holds(d, book).unwrap();
        reads::partner_held(d, Some(&holds), card, Some(10.0)).unwrap()
    })
}

#[test]
fn planted_an_approved_authorisation_is_held_by_the_partner_from_the_partner_balance() {
    let Some((b, card)) = partner_held_bank(true) else {
        return;
    };
    let auth = authorize(
        &b,
        &Auth {
            card: &card,
            reference: "jb14-hold-1",
            amount: "40",
            ..Auth::default()
        },
    );
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let terms = PartnerTerms {
        balances: Some(vec![("USDC".to_owned(), "100".to_owned())]),
        ..partner()
    };
    take_hold(&book, &terms, &auth, ADA, "USDC", "40", AT);
    let view = partner_held(&b, &book, &card);
    assert_eq!(s(&view, "heldBy"), "partner");
    let auths = arr(view.get("authorizations").unwrap());
    assert_eq!(auths.len(), 1);
    assert_eq!(s(&auths[0], "authorizationId"), auth);
    let report = auths[0].get("report").unwrap();
    assert_eq!(
        (s(report, "status"), s(report, "amount"), s(report, "open")),
        ("held".to_owned(), "40".to_owned(), "40".to_owned())
    );
    assert_eq!(
        s(report, "partnerRef"),
        format!("TEST-card-partner:card.partner.hold:{auth}")
    );
}

#[test]
fn frozen_reads_stay_open_figures_and_the_partner_held_view() {
    let Some((b, card)) = partner_held_bank(false) else {
        return;
    };
    let auth = authorize(
        &b,
        &Auth {
            card: &card,
            reference: "freeze-read",
            amount: "40",
            ..Auth::default()
        },
    );
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let terms = PartnerTerms {
        balances: Some(vec![("USDC".to_owned(), "100".to_owned())]),
        ..partner()
    };
    take_hold(&book, &terms, &auth, ADA, "USDC", "40", AT);
    let view = partner_held(&b, &book, &card);
    assert_eq!(s(&view, "heldBy"), "partner");
    let figures = view.get("figures").unwrap();
    assert_eq!(
        (s(figures, "available"), s(figures, "held")),
        ("60".to_owned(), "40".to_owned())
    );
    let report = arr(view.get("authorizations").unwrap())[0]
        .get("report")
        .cloned()
        .unwrap();
    assert_eq!(s(&report, "status"), "held");
    let door = call(&b, ADA, "cards.partnerHeld", &card_input(&card, Some(10))).ok();
    assert_eq!(s(&door, "heldBy"), "partner");
}

#[test]
fn testpartner_set_takes_custody_and_cardhold_partnerheld_reads_only_at_the_partner() {
    let Some((b, card)) = partner_held_bank(true) else {
        return;
    };
    let auth = authorize(
        &b,
        &Auth {
            card: &card,
            reference: "door-1",
            amount: "40",
            ..Auth::default()
        },
    );
    b.db.client()
        .execute(
            "INSERT INTO bank.card_settlements (authorization_id, sequence, kind, amount, status, money_book, partner_ref) \
             VALUES ($1::text::uuid, 0, 'capture', 40, 'settled', 'partner', 'ref-cap')",
            &[&auth],
        )
        .unwrap();
    let book = std::sync::Mutex::new(reads::CardHoldBook::default());
    let terms = PartnerTerms {
        balances: Some(vec![("USDC".to_owned(), "100".to_owned())]),
        ..partner()
    };
    take_hold(&book, &terms, &auth, ADA, "USDC", "40", AT);
    capture_hold(&book, &auth, "40");
    let view = partner_held(&b, &book, &card);
    assert_eq!(s(&view, "heldBy"), "partner");
    let figures = view.get("figures").unwrap();
    assert_eq!(
        (
            s(figures, "test"),
            s(figures, "assetId"),
            s(figures, "available"),
            s(figures, "held")
        ),
        (
            "true".to_owned(),
            "USDC".to_owned(),
            "60".to_owned(),
            "0".to_owned()
        )
    );
    let a = &arr(view.get("authorizations").unwrap())[0];
    assert_eq!(
        (s(a, "authorizationId"), s(a, "amount")),
        (auth.clone(), "40".to_owned())
    );
    let report = a.get("report").unwrap();
    assert_eq!(
        (s(report, "status"), s(report, "captured")),
        ("captured".to_owned(), "40".to_owned())
    );
    let door = call(&b, ADA, "cards.partnerHeld", &card_input(&card, Some(10))).ok();
    assert_eq!(s(&door, "heldBy"), "partner");
    assert_eq!(s(door.get("figures").unwrap(), "available"), "30");
    assert_eq!(
        s(&arr(door.get("authorizations").unwrap())[0], "report"),
        "null"
    );
}

#[test]
fn never_returns_one_users_authorisations_under_another_users_card_id() {
    let Some(b) = bank() else {
        return;
    };
    let mine = b.card(ADA, "USDT", None);
    let theirs = b.card(OTHER, "USDT", None);
    authorize(
        &b,
        &Auth {
            card: &mine,
            reference: "auth-1",
            amount: "10",
            book: "ledger",
            ..Auth::default()
        },
    );
    let a = call(&b, ADA, "cards.partnerHeld", &card_input(&theirs, Some(10)));
    assert_eq!((a.0, a.trpc()), (403, "FORBIDDEN".to_owned()));
    let missing = call(&b, ADA, "cards.partnerHeld", &card_input(&uuid(), Some(10)));
    assert_eq!(missing.cause(), "bank.card_not_found");
}

fn rates() -> CashbackRates {
    CashbackRates {
        asset_id: "IFC".to_owned(),
        rates: vec![("none".to_owned(), 100), ("metal".to_owned(), 200)],
    }
}

fn cashback_bank(rank: Box<dyn RankTier>, cashback_rates: Option<CashbackRates>) -> Option<Bank> {
    bank_with(Setup {
        issuer: Issuer::sim(PartnerTerms::nothing_reported()),
        cashback_rates,
        rank,
        ..Setup::default()
    })
}

#[test]
fn refuses_by_name_for_a_tier_with_no_published_rate_and_with_no_rates_and_no_tier() {
    let tiers = BTreeMap::from([(ADA.to_owned(), "obsidian".to_owned())]);
    let Some(b) = cashback_bank(Box::new(Ranks(tiers)), Some(rates())) else {
        return;
    };
    assert_eq!(
        s(
            &call(&b, ADA, "cards.cashback", &Json::Null).ok(),
            "rateBps"
        ),
        "null"
    );
    let Some(none) = cashback_bank(Box::new(Ranks(BTreeMap::new())), None) else {
        return;
    };
    assert_eq!(
        call(&none, ADA, "cards.cashback", &Json::Null).cause(),
        "bank.cashback_rate_unset"
    );
    let Some(down) = cashback_bank(Box::new(RankDown), Some(rates())) else {
        return;
    };
    assert_eq!(
        call(&down, ADA, "cards.cashback", &Json::Null).cause(),
        "bank.rank_unavailable"
    );
}

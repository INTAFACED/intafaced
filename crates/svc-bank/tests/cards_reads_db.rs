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
    self, CardHoldBook, Figures, Hold, HoldReads, HoldReport, Quote,
    TEST_CARD_HOLD_DAYS, hold_key,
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
use crate::card_ops_kit::CUSTOMER;
use crate::card_ops_kit::HOLDER;
use crate::card_ops_kit::Kit;
use crate::card_ops_kit::Opts;
use crate::card_ops_kit::call;
use crate::card_ops_kit::count;
use crate::card_ops_kit::kit;
use crate::card_ops_kit::row;
use crate::card_ops_kit::text;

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

fn partner(balances: &str) -> PartnerTerms {
    let json = format!(
        r#"{{"custodyMode":"partner_holds","spendFrom":["USDC","BTC","USD"],"reserve":null,"balances":{balances},"figuresAsOf":null}}"#
    );
    sim_partner_for(Some(&json), Some("test"), None).unwrap()
}

fn offering(issuer: Issuer, spend_assets: Option<&[&str]>) -> Option<Kit> {
    kit(Opts {
        issuer,
        settings: Settings {
            spend_assets: spend_assets.map(strings),
            ..Settings::default()
        },
        ..Opts::default()
    })
}

fn three_assets() -> Option<Kit> {
    offering(
        Issuer::Sim(Box::new(partner(r#"{"USDC":"30"}"#))),
        Some(&["USDC", "BTC", "USD"]),
    )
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

struct Ranks(Option<&'static str>);

impl RankTier for Ranks {
    fn card_tier_of(&self, _: &str) -> Result<String, Refusal> {
        self.0
            .map(str::to_owned)
            .ok_or_else(|| refuse("bank.rank_unavailable", "identity did not answer"))
    }
}

fn tiers(rank: Option<&'static str>, published: bool) -> Option<Kit> {
    kit(Opts {
        rank: Box::new(Ranks(rank)),
        settings: Settings {
            cashback_rates: published.then(|| CashbackRates {
                asset_id: "IFC".to_owned(),
                rates: vec![("none".to_owned(), 100), ("metal".to_owned(), 200)],
            }),
            ..Settings::default()
        },
        ..Opts::default()
    })
}

#[test]
fn cashback_reads_the_persons_own_tier_and_refuses_by_name_without_rates_or_a_tier() {
    let Some(k) = tiers(Some("metal"), true) else {
        return;
    };
    let read = cashback(&k).ok();
    assert_eq!(
        ["tier", "rateBps", "assetId", "paying", "rates"].map(|f| text(&read, f)),
        [
            "metal",
            "200",
            "IFC",
            "false",
            r#"[{"tier":"none","bps":100},{"tier":"metal","bps":200}]"#
        ]
        .map(str::to_owned)
    );
    let unpublished = tiers(Some("obsidian"), true).unwrap();
    assert_eq!(text(&cashback(&unpublished).ok(), "rateBps"), "null");
    let no_rates = tiers(Some("none"), false).unwrap();
    assert_eq!(cashback(&no_rates).code(), "bank.cashback_rate_unset");
    let no_answer = tiers(None, true).unwrap();
    assert_eq!(cashback(&no_answer).code(), "bank.rank_unavailable");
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
    simulator_pays: bool,
    rank: Box<dyn RankTier>,
    migrate: bool,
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
                    ..IssueAsk::default()
                },
            )
            .unwrap()
        });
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

fn arr(j: &Json, key: &str) -> Vec<Json> {
    match j.get(key) {
        Some(Json::Array(a)) => a.clone(),
        _ => panic!("no list {key}: {}", j.compact()),
    }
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

#[test]
fn an_asset_the_partner_map_leaves_out_reads_not_known_not_0() {
    let Some(k) = three_assets() else { return };
    let view = pay_from(&k).ok();
    let read: Vec<[String; 3]> = arr(&view, "assets")
        .iter()
        .map(|a| {
            [
                text(a, "assetId"),
                text(a, "partnerBalance"),
                text(a, "rate"),
            ]
        })
        .collect();
    assert_eq!(read[0], ["USDC", "30", "null"].map(str::to_owned));
    assert_eq!(read[1], ["BTC", "null", "null"].map(str::to_owned));
}

#[test]
fn saves_the_order_and_reads_it_back_saving_it_again_changes_nothing() {
    let Some(k) = three_assets() else { return };
    let at = || row(&k, "SELECT updated_at::text FROM bank.card_pay_from_orders");
    let saved = save(&k, &["USDC", "BTC", "USD"]).ok();
    assert_eq!(text(&saved, "order"), r#"["USDC","BTC","USD"]"#);
    let first = at();
    save(&k, &["USDC", "BTC", "USD"]).ok();
    assert_eq!(at(), first);
    save(&k, &["BTC", "USDC"]).ok();
    assert_eq!(text(&pay_from(&k).ok(), "order"), r#"["BTC","USDC"]"#);
}

fn order(assets: &[&str]) -> Json {
    Json::obj([(
        "assetIds",
        Json::Array(assets.iter().map(|a| Json::str(*a)).collect()),
    )])
}

fn save(k: &Kit, assets: &[&str]) -> crate::card_ops_kit::Answer {
    call(k, HOLDER, CUSTOMER, "cards.setPayFromOrder", &order(assets))
}

fn pay_from(k: &Kit) -> crate::card_ops_kit::Answer {
    call(k, HOLDER, CUSTOMER, "cards.payFrom", &Json::Null)
}

fn cashback(k: &Kit) -> crate::card_ops_kit::Answer {
    call(k, HOLDER, CUSTOMER, "cards.cashback", &Json::Null)
}

const SAVED: &str = "SELECT count(*) FROM bank.card_pay_from_orders";

fn updated_at(b: &Bank) -> String {
    b.db.client()
        .query_one(
            "SELECT updated_at::text FROM bank.card_pay_from_orders WHERE user_id = $1",
            &[&ADA],
        )
        .unwrap()
        .get(0)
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
    let Some(k) = three_assets() else { return };
    assert_eq!(
        save(&k, &["USDC", "USDT"]).code(),
        "bank.card_pay_from_not_offered"
    );
    assert_eq!(
        save(&k, &["USDC", "USDC"]).code(),
        "bank.card_pay_from_order_invalid"
    );
    assert_eq!(save(&k, &[]).code(), "BAD_REQUEST");
    assert_eq!(count(&k, SAVED), 0);
}

#[test]
fn without_an_issuer_a_live_simulator_or_the_owners_list_the_page_gets_the_reason_by_name() {
    for (issuer, code) in [
        (Issuer::None, "bank.no_card_issuer"),
        (
            Issuer::for_setting("card-sim", true, partner("null")),
            "bank.card_sim_not_live",
        ),
        (
            Issuer::Sim(Box::new(PartnerTerms::nothing_reported())),
            "bank.card_spend_assets_unset",
        ),
    ] {
        let Some(k) = offering(issuer, None) else {
            return;
        };
        assert_eq!(pay_from(&k).code(), code);
        assert_eq!(count(&k, SAVED), 0);
    }
}

fn partner_held(b: &Bank, book: &Mutex<CardHoldBook>, card: &str) -> Json {
    b.deps(AT, |d| {
        let holds = reads::test_card_holds(d, book).unwrap();
        reads::partner_held(d, Some(&holds), card, Some(10.0)).unwrap()
    })
}

fn rates() -> CashbackRates {
    CashbackRates {
        asset_id: "IFC".to_owned(),
        rates: vec![("none".to_owned(), 100), ("metal".to_owned(), 200)],
    }
}

fn spend_with_cashback(b: &Bank, cashback: &str, status: &str, paid_by: &str) -> String {
    let card = b.card(ADA, "IFC", None);
    let auth = authorize(
        b,
        &Auth {
            card: &card,
            reference: &uuid(),
            amount: "4",
            book: if paid_by == "wallet" {
                "partner"
            } else {
                "ledger"
            },
            ..Auth::default()
        },
    );
    let (tx, code, spend, tier): (Option<String>, Option<&str>, Option<&str>, Option<&str>) =
        match (paid_by, status) {
            ("wallet", _) => (None, None, Some("4"), Some("metal")),
            (_, "settled") => (Some(format!("tx-cb-{auth}")), None, None, None),
            (_, "rejected") => (None, Some("bank.cashback_pot_unfunded"), None, None),
            _ => (None, None, None, None),
        };
    b.db.client()
        .execute(
            "INSERT INTO bank.card_cashback (authorization_id, rate_bps, amount, status, ledger_tx_id, rejection_code, paid_by, spend, tier) \
             VALUES ($1::text::uuid, 100, $2::text::numeric, $3::text::bank.loan_event_status, $4, $5, $6, $7::text::numeric, $8)",
            &[&auth, &cashback, &status, &tx, &code, &paid_by, &spend, &tier],
        )
        .unwrap();
    auth
}

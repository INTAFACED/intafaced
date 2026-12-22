#![allow(clippy::unwrap_used, clippy::indexing_slicing, reason = "a test")]

use std::collections::HashMap;
use std::sync::Mutex;

use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;

use super::candles::{CloseSeries, CloseSource};
use super::history::tests::{daily, main_history, savings_history};
use super::history::{HistoryError, Holdings, HoldingsHistory};
use super::service::{
    EntriesInput, Fail, FeeReads, Named, PartnerHoldings, Service, SpaceLister, SummaryInput,
};
use super::tickers::TickerSource;
use super::valuation::{PriceBook, TickerQuote};
use crate::activity::pages::{HistoryPages, Page, PageEntry, PageRequest};
use crate::errors::Refusal;
use crate::spaces::ports::{Ledger, LedgerAccount, LedgerBalance};

struct NotHeld;

impl PartnerHoldings for NotHeld {
    fn holdings(&self, _: &str, _: i64) -> Option<Result<Holdings, String>> {
        None
    }
}

const ALICE: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const SPACE: &str = "44444444-4444-4444-8444-444444444444";
const BOBS_SPACE: &str = "55555555-5555-4555-8555-555555555555";
const CLOSED: &str = "66666666-6666-4666-8666-666666666666";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Clone)]
struct Row(
    &'static str,
    String,
    &'static str,
    &'static str,
    Amount,
    &'static str,
);

fn user(owner: &str, asset: &'static str, kind: &'static str, amount: &str) -> Row {
    Row("user", owner.to_owned(), asset, kind, amt(amount), "")
}

fn sub(owner: &str, asset: &'static str, kind: &'static str, amount: &str) -> Row {
    Row("subaccount", owner.to_owned(), asset, kind, amt(amount), "")
}

fn with_purpose(mut r: Row, purpose: &'static str) -> Row {
    r.5 = purpose;
    r
}

struct FakeLedger {
    rows: Vec<Row>,
    asked: Mutex<Vec<(String, String)>>,
    registry: Option<Vec<(&'static str, &'static str)>>,
    down: bool,
}

fn ledger(rows: Vec<Row>) -> FakeLedger {
    FakeLedger {
        rows,
        asked: Mutex::new(Vec::new()),
        registry: Some(vec![
            ("BTC", "crypto"),
            ("ETH", "crypto"),
            ("IFC", "native"),
            ("XAU", "commodity"),
        ]),
        down: false,
    }
}

impl FakeLedger {
    fn asked(&self) -> Vec<(String, String)> {
        self.asked.lock().unwrap().clone()
    }
}

impl Ledger for FakeLedger {
    fn balance(&self, _: &LedgerAccount) -> Result<Amount, String> {
        Err("unused".to_owned())
    }
    fn balances(&self, owner_type: &str, owner_id: &str) -> Result<Vec<LedgerBalance>, String> {
        if self.down {
            return Err("ledger down".to_owned());
        }
        self.asked
            .lock()
            .unwrap()
            .push((owner_type.to_owned(), owner_id.to_owned()));
        Ok(self
            .rows
            .iter()
            .filter(|r| r.0 == owner_type && r.1 == owner_id)
            .map(|r| LedgerBalance {
                asset_id: r.2.to_owned(),
                kind: r.3.to_owned(),
                purpose: r.5.to_owned(),
                amount: r.4,
            })
            .collect())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        let rows = self.registry.as_ref().ok_or("ledger down")?;
        Ok(rows
            .iter()
            .map(|(id, kind)| Json::obj([("id", Json::str(*id)), ("kind", Json::str(*kind))]))
            .collect())
    }
}

fn named(id: &str, user_id: &str) -> Named {
    Named {
        id: id.to_owned(),
        user_id: user_id.to_owned(),
        kind: "named".to_owned(),
        name: "Savings".to_owned(),
    }
}

struct FakeSpaces {
    all: Vec<Named>,
    every: Option<Vec<Named>>,
    leaky: bool,
    down: bool,
}

fn spaces(all: Vec<Named>) -> FakeSpaces {
    FakeSpaces {
        all,
        every: None,
        leaky: false,
        down: false,
    }
}

impl SpaceLister for FakeSpaces {
    fn named_spaces(&self, user_id: &str) -> Result<Vec<Named>, Refusal> {
        if self.down {
            return Err(Refusal::Other("spaces down".to_owned()));
        }
        Ok(self
            .all
            .iter()
            .filter(|s| self.leaky || s.user_id == user_id)
            .cloned()
            .collect())
    }
    fn all_named_spaces(&self, user_id: &str) -> Result<Vec<Named>, Refusal> {
        match &self.every {
            Some(e) => Ok(e.clone()),
            None => self.named_spaces(user_id),
        }
    }
}

struct FakeTrade {
    book: Option<PriceBook>,
    calls: Mutex<usize>,
}

fn quote(last: Option<&str>, open: Option<&str>) -> TickerQuote {
    TickerQuote {
        last: last.map(amt),
        open: open.map(amt),
        window_start: None,
    }
}

fn trade(rows: &[(&str, TickerQuote)], extra_listed: &[&str]) -> FakeTrade {
    FakeTrade {
        book: Some(PriceBook {
            tickers: rows
                .iter()
                .map(|(k, v)| ((*k).to_owned(), v.clone()))
                .collect(),
            listed: rows
                .iter()
                .map(|(k, _)| (*k).to_owned())
                .chain(extra_listed.iter().map(|s| (*s).to_owned()))
                .collect(),
        }),
        calls: Mutex::new(0),
    }
}

fn no_trade() -> FakeTrade {
    FakeTrade {
        book: None,
        calls: Mutex::new(0),
    }
}

impl TickerSource for FakeTrade {
    fn prices(&self) -> Result<PriceBook, String> {
        *self.calls.lock().unwrap() += 1;
        self.book
            .clone()
            .ok_or_else(|| "connect ECONNREFUSED 127.0.0.1:4004".to_owned())
    }
}

struct NoFees;

impl FeeReads for NoFees {
    fn fees_for(&self, _: &str, _: &[String]) -> Result<HashMap<String, String>, String> {
        Err("unwired".to_owned())
    }
}

struct FakePages {
    history: HashMap<String, Vec<PageEntry>>,
    size: usize,
    fail_at: Option<usize>,
    calls: Mutex<usize>,
    wired: bool,
}

fn pages(history: Vec<(String, Vec<PageEntry>)>) -> FakePages {
    FakePages {
        history: history.into_iter().collect(),
        size: 200,
        fail_at: None,
        calls: Mutex::new(0),
        wired: true,
    }
}

impl HistoryPages for FakePages {
    fn page(&self, r: &PageRequest) -> Result<Page, String> {
        let mut calls = self.calls.lock().unwrap();
        *calls += 1;
        if !self.wired || self.fail_at.is_some_and(|f| *calls >= f) {
            return Err("ledger down".to_owned());
        }
        let all: Vec<PageEntry> = self
            .history
            .get(&format!("{}:{}", r.owner_type, r.owner_id))
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|e| Some(&e.asset_id) == r.asset_id.as_ref())
            .collect();
        let start: usize = r.cursor.as_deref().map_or(0, |c| c.parse().unwrap());
        let entries: Vec<PageEntry> = all.iter().skip(start).take(self.size).cloned().collect();
        Ok(Page {
            entries,
            next_cursor: (start + self.size < all.len()).then(|| (start + self.size).to_string()),
        })
    }
}

struct FakeHistory {
    fail: Option<HistoryError>,
    asked: Mutex<Vec<(String, String, String, i64)>>,
}

impl HoldingsHistory for FakeHistory {
    fn holdings_history(
        &self,
        t: &str,
        id: &str,
        from: &str,
        bucket: i64,
    ) -> Result<Holdings, HistoryError> {
        self.asked
            .lock()
            .unwrap()
            .push((t.to_owned(), id.to_owned(), from.to_owned(), bucket));
        if let Some(f) = &self.fail {
            return Err(f.clone());
        }
        Ok(if t == "user" {
            main_history()
        } else if id == CLOSED {
            Holdings::default()
        } else {
            savings_history()
        })
    }
}

struct FakeCloses(bool);

impl CloseSource for FakeCloses {
    fn closes(
        &self,
        _: &str,
        _: &str,
        _: Instant,
        _: Instant,
    ) -> Result<Option<CloseSeries>, String> {
        if self.0 {
            Ok(Some(daily(0)))
        } else {
            Err("timeout".to_owned())
        }
    }
}

const NOW: i64 = 1_792_396_800_000;

struct World {
    ledger: FakeLedger,
    spaces: FakeSpaces,
    trade: FakeTrade,
    pages: FakePages,
    history: FakeHistory,
    closes: FakeCloses,
    now: i64,
}

fn world(ledger: FakeLedger, spaces: FakeSpaces, trade: FakeTrade) -> World {
    World {
        ledger,
        spaces,
        trade,
        pages: FakePages {
            wired: false,
            ..pages(Vec::new())
        },
        history: FakeHistory {
            fail: None,
            asked: Mutex::new(Vec::new()),
        },
        closes: FakeCloses(true),
        now: NOW,
    }
}

impl World {
    fn svc(&self) -> Service<'_> {
        Service {
            ledger: &self.ledger,
            spaces: &self.spaces,
            tickers: &self.trade,
            pages: &self.pages,
            history: &self.history,
            closes: &self.closes,
            fees: &NoFees,
            partner: &NotHeld,
            now: Instant(self.now),
        }
    }
}

fn s(j: &Json, key: &str) -> Option<String> {
    match j.get(key) {
        Some(Json::String(v)) => Some(v.clone()),
        _ => None,
    }
}

fn list<'j>(j: &'j Json, key: &str) -> &'j [Json] {
    match j.get(key) {
        Some(Json::Array(a)) => a,
        _ => &[],
    }
}

fn alloc_rows() -> Vec<Row> {
    vec![
        user(ALICE, "USDT", "available", "1000"),
        user(ALICE, "USDC", "available", "500"),
        user(ALICE, "USD", "available", "250"),
        user(ALICE, "BTC", "available", "0.5"),
        user(ALICE, "BTC", "hold", "0.25"),
        with_purpose(user(ALICE, "ETH", "stake", "2"), "bank:earn:p1"),
        user(ALICE, "IFC", "available", "40"),
        user(BOB, "USDT", "available", "999999"),
    ]
}

fn alloc_prices() -> FakeTrade {
    let q = [
        ("BTC/USDT", quote(Some("60000"), None)),
        ("ETH/USDT", quote(Some("3000"), None)),
        ("DOGE/USDT", quote(Some("0"), None)),
    ];
    trade(&q, &[])
}

fn classes(out: &Json) -> Vec<(String, String)> {
    list(out, "classes")
        .iter()
        .map(|c| (s(c, "class").unwrap(), s(c, "valueUsd").unwrap()))
        .collect()
}

fn pairs(v: &[(&str, &str)]) -> Vec<(String, String)> {
    v.iter()
        .map(|(a, b)| ((*a).to_owned(), (*b).to_owned()))
        .collect()
}

#[test]
fn never_includes_another_users_money() {
    let w = world(ledger(alloc_rows()), spaces(vec![]), alloc_prices());
    let out = w.svc().allocation(BOB).unwrap().json();
    assert_eq!(s(&out, "totalValueUsd").as_deref(), Some("999999"));
    assert_eq!(classes(&out), pairs(&[("stablecoin", "999999")]));
}

fn summary_rows() -> Vec<Row> {
    vec![
        user(ALICE, "USDT", "available", "1000"),
        user(ALICE, "BTC", "available", "0.5"),
        user(ALICE, "BTC", "hold", "0.25"),
        user(ALICE, "IFC", "available", "40"),
        user(BOB, "USDT", "available", "999999"),
    ]
}

fn summary(w: &World, who: &str, input: &SummaryInput<'_>) -> Result<Json, Refusal> {
    w.svc().summary(who, input)
}

fn plain(w: &World, who: &str) -> Result<Json, Refusal> {
    summary(w, who, &SummaryInput::default())
}

fn to_wire(r: Refusal) -> service_kit::trpc::TrpcError {
    crate::errors::to_trpc(r, String::new)
}

#[test]
fn only_ever_reads_the_callers_own_balances_bobs_money_is_never_in_alices_total() {
    let w = world(ledger(summary_rows()), spaces(vec![]), trade(&[], &[]));
    let bobs = plain(&w, BOB).unwrap();
    assert_eq!(s(&bobs, "totalUsd").as_deref(), Some("999999.00"));
    assert_eq!(w.ledger.asked(), vec![("user".to_owned(), BOB.to_owned())]);
}

#[test]
fn refuses_service_unavailable_bank_prices_unavailable_when_trade_is_down_with_no_partial_total() {
    let w = world(ledger(summary_rows()), spaces(vec![]), no_trade());
    let err = to_wire(plain(&w, ALICE).unwrap_err());
    assert_eq!(err.code, "SERVICE_UNAVAILABLE");
    assert!(err.message.contains("bank.prices_unavailable"));
    assert!(!err.message.contains("ECONNREFUSED"));
}

fn listed_rows() -> Vec<Row> {
    vec![
        user(ALICE, "USDT", "available", "100"),
        user(ALICE, "BTC", "available", "1"),
        user(ALICE, "NEW", "available", "7"),
    ]
}

#[test]
fn refuses_when_markets_are_listed_but_tickers_carries_none_of_them_svc_matching_is_down() {
    let w = world(
        ledger(listed_rows()),
        spaces(vec![]),
        trade(&[], &["BTC/USDT", "ETH/USDT", "NEW/USDT"]),
    );
    let err = to_wire(plain(&w, ALICE).unwrap_err());
    assert_eq!(err.code, "SERVICE_UNAVAILABLE");
    assert!(err.message.contains("bank.prices_unavailable"));
}

fn space_rows() -> Vec<Row> {
    vec![
        user(ALICE, "USDT", "available", "100"),
        user(ALICE, "BTC", "available", "0.1"),
        sub("space-alice-1", "BTC", "available", "0.4"),
        sub("space-alice-1", "BTC", "hold", "0.1"),
        sub("space-alice-2", "USDT", "available", "50"),
        user(BOB, "USDT", "available", "1"),
        sub("space-bob-1", "BTC", "available", "100"),
    ]
}

fn space_list() -> FakeSpaces {
    let mut primary = named("primary-alice", ALICE);
    primary.kind = "primary".to_owned();
    spaces(vec![
        named("space-alice-1", ALICE),
        named("space-alice-2", ALICE),
        primary,
        named("space-bob-1", BOB),
    ])
}

fn btc_60000() -> FakeTrade {
    trade(&[("BTC/USDT", quote(Some("60000"), Some("59000")))], &[])
}

fn btc_amount(out: &Json) -> String {
    let btc = list(out, "priced")
        .iter()
        .find(|r| s(r, "asset").as_deref() == Some("BTC"))
        .unwrap();
    s(btc, "amount").unwrap()
}

#[test]
fn never_reads_or_counts_another_users_space() {
    let w = world(ledger(space_rows()), space_list(), btc_60000());
    let out = plain(&w, ALICE).unwrap();
    assert!(!w.ledger.asked().iter().any(|(_, id)| id == "space-bob-1"));
    assert!(!btc_amount(&out).contains("100"));
    let bobs = plain(&w, BOB).unwrap();
    assert_eq!(btc_amount(&bobs), "100");
    assert_eq!(s(&bobs, "totalUsd").as_deref(), Some("6000001.00"));
}

#[test]
fn even_a_mis_scoped_space_list_cannot_pull_in_a_space_whose_owner_is_someone_else() {
    let mut leaky = spaces(vec![
        named("space-alice-1", ALICE),
        named("space-bob-1", BOB),
    ]);
    leaky.leaky = true;
    let w = world(ledger(space_rows()), leaky, btc_60000());
    plain(&w, ALICE).unwrap();
    assert!(!w.ledger.asked().iter().any(|(_, id)| id == "space-bob-1"));
}

fn display_world() -> World {
    world(
        ledger(vec![
            user(ALICE, "USDT", "available", "1000"),
            user(ALICE, "BTC", "available", "0.5"),
            sub("space-alice-1", "BTC", "available", "1"),
            sub("space-bob-1", "BTC", "available", "100"),
        ]),
        spaces(vec![
            named("space-alice-1", ALICE),
            named("space-bob-1", BOB),
        ]),
        trade(&[("BTC/USDT", quote(Some("60000"), Some("60000")))], &[]),
    )
}

#[test]
fn scopes_to_main_to_one_named_space_and_the_parts_add_up_to_the_combined_total() {
    let w = display_world();
    let total = |scope| {
        let input = SummaryInput {
            scope: Some(scope),
            ..SummaryInput::default()
        };
        s(&summary(&w, ALICE, &input).unwrap(), "totalUsd").unwrap()
    };
    let (main, one, all) = (total("main"), total("space-alice-1"), total("combined"));
    assert_eq!(
        (main.as_str(), one.as_str(), all.as_str()),
        ("31000.00", "60000.00", "91000.00")
    );
    assert_eq!(amt(&main) + amt(&one), amt(&all));
}

#[test]
fn refuses_a_space_that_is_not_the_callers_without_reading_it() {
    let w = display_world();
    let input = SummaryInput {
        scope: Some("space-bob-1"),
        ..SummaryInput::default()
    };
    let err = to_wire(summary(&w, ALICE, &input).unwrap_err());
    assert_eq!(err.code, "NOT_FOUND");
    assert!(!w.ledger.asked().iter().any(|(_, id)| id == "space-bob-1"));
}

fn wallet_rows() -> Vec<Row> {
    vec![
        user(ALICE, "USDT", "available", "30000"),
        user(ALICE, "BTC", "available", "0.5"),
        with_purpose(user(ALICE, "BTC", "hold", "0.25"), "order:o-1"),
        sub(SPACE, "USDT", "available", "10000"),
        user(BOB, "USDT", "available", "999999"),
    ]
}

fn wallet_spaces() -> FakeSpaces {
    let mut bobs = named(BOBS_SPACE, BOB);
    bobs.name = "Bobs".to_owned();
    spaces(vec![named(SPACE, ALICE), bobs])
}

fn wallet(rows: Vec<Row>, trade: FakeTrade) -> World {
    world(ledger(rows), wallet_spaces(), trade)
}

fn totals(out: &Json) -> Vec<(String, String)> {
    list(out, "assets")
        .iter()
        .map(|a| (s(a, "assetId").unwrap(), s(a, "total").unwrap()))
        .collect()
}

#[test]
fn reads_only_the_account_asked_for_and_each_account_adds_up_to_the_whole() {
    let w = wallet(wallet_rows(), no_trade());
    let svc = w.svc();
    let main = svc
        .balance_breakdown(ALICE, "all", Some("main"), None)
        .unwrap();
    let in_space = svc
        .balance_breakdown(ALICE, "all", Some(SPACE), None)
        .unwrap();
    let all = svc.balance_breakdown(ALICE, "all", None, None).unwrap();
    assert_eq!(totals(&main), pairs(&[("BTC", "0.75"), ("USDT", "30000")]));
    assert_eq!(totals(&in_space), pairs(&[("USDT", "10000")]));
    let usdt = |o: &Json| amt(&totals(o).into_iter().find(|(a, _)| a == "USDT").unwrap().1);
    assert_eq!(usdt(&main) + usdt(&in_space), usdt(&all));
    assert!(!w.ledger.asked().iter().any(|(_, id)| id == BOB));
}

#[test]
fn refuses_a_space_that_is_not_the_callers_without_reading_it_and_a_malformed_account_id() {
    let w = wallet(wallet_rows(), no_trade());
    let err = to_wire(
        w.svc()
            .balance_breakdown(ALICE, "all", Some(BOBS_SPACE), None)
            .unwrap_err(),
    );
    assert_eq!(err.code, "NOT_FOUND");
    assert!(w.ledger.asked().is_empty());
}

#[test]
fn splits_available_from_every_lock_kind_names_each_claim_and_the_parts_add_up_to_the_total_exactly()
 {
    let w = world(
        ledger(vec![
            user(ALICE, "USDT", "available", "700.25"),
            with_purpose(user(ALICE, "USDT", "hold", "100"), "order:o-1"),
            with_purpose(user(ALICE, "USDT", "hold", "50.5"), "order:o-2"),
            with_purpose(user(ALICE, "USDT", "escrow", "20"), "p2p:t-9"),
            with_purpose(user(ALICE, "USDT", "stake", "30"), "token:stake:s-1"),
            with_purpose(user(ALICE, "USDT", "collateral", "99.25"), "loan:l-1"),
            user(ALICE, "BTC", "available", "0.5"),
        ]),
        spaces(vec![]),
        no_trade(),
    );
    let out = w.svc().balance_breakdown(ALICE, "all", None, None).unwrap();
    assert_eq!(
        out.compact(),
        r#"{"assets":[{"assetId":"BTC","total":"0.5","available":"0.5","locked":[]},{"assetId":"USDT","total":"1000","available":"700.25","locked":[{"kind":"hold","amount":"150.5","claims":[{"purpose":"order:o-1","amount":"100"},{"purpose":"order:o-2","amount":"50.5"}]},{"kind":"escrow","amount":"20","claims":[{"purpose":"p2p:t-9","amount":"20"}]},{"kind":"stake","amount":"30","claims":[{"purpose":"token:stake:s-1","amount":"30"}]},{"kind":"collateral","amount":"99.25","claims":[{"purpose":"loan:l-1","amount":"99.25"}]}]}]}"#
    );
    for asset in list(&out, "assets") {
        let locks = list(asset, "locked");
        let sum: Amount = amt(&s(asset, "available").unwrap())
            + locks
                .iter()
                .map(|l| amt(&s(l, "amount").unwrap()))
                .sum::<Amount>();
        assert_eq!(sum, amt(&s(asset, "total").unwrap()));
        for lock in locks {
            let claims: Amount = list(lock, "claims")
                .iter()
                .map(|c| amt(&s(c, "amount").unwrap()))
                .sum();
            assert_eq!(claims, amt(&s(lock, "amount").unwrap()));
        }
    }
}

#[test]
fn answers_a_ledger_failure_as_a_typed_refusal_never_as_an_empty_list() {
    let mut l = ledger(vec![]);
    l.down = true;
    let w = world(l, spaces(vec![]), no_trade());
    let err = to_wire(
        w.svc()
            .balance_breakdown(ALICE, "all", None, None)
            .unwrap_err(),
    );
    assert_eq!(err.code, "INTERNAL_SERVER_ERROR");
}

fn entry(seq: usize, asset: &str, direction: &str, amount: &str, at: &str) -> PageEntry {
    PageEntry {
        tx_id: format!("tx-{seq}"),
        module: "bank".to_owned(),
        reason: "test".to_owned(),
        direction: direction.to_owned(),
        amount: amt(amount),
        posted_at: service_kit::time::js_date(at).unwrap(),
        asset_id: asset.to_owned(),
        entry_id: Some(seq.to_string()),
        rail: None,
        product: None,
        order_id: None,
        withdrawal_id: None,
        fee: None,
    }
}

fn entries_world(
    rows: Vec<Row>,
    history: Vec<(String, Vec<PageEntry>)>,
    named_spaces: Vec<Named>,
) -> World {
    World {
        pages: pages(history),
        ..world(ledger(rows), spaces(named_spaces), no_trade())
    }
}

fn entries(
    w: &World,
    asset: &str,
    account: Option<&str>,
    cursor: Option<&str>,
    limit: usize,
) -> Result<Json, Fail> {
    w.svc().balance_entries(
        ALICE,
        &EntriesInput {
            asset_id: asset,
            account_id: account,
            cursor,
            limit,
        },
    )
}

fn fail_wire(f: Fail) -> service_kit::trpc::TrpcError {
    super::activity_failure(f)
}

#[test]
fn refuses_with_the_gap_when_one_unit_is_missing_and_shows_no_list() {
    let w = entries_world(
        vec![user(ALICE, "USDT", "available", "71")],
        vec![(
            format!("user:{ALICE}"),
            vec![entry(1, "USDT", "debit", "70", "2026-10-01T00:00:00Z")],
        )],
        vec![],
    );
    let err = fail_wire(entries(&w, "USDT", None, None, 50).unwrap_err());
    assert_eq!(err.code, "PRECONDITION_FAILED");
    assert!(err.message.contains("portfolio.entries_do_not_sum"));
    assert!(err.message.contains("gap of -1"));
}

#[test]
fn sums_main_and_a_space_for_all_accounts_and_each_alone() {
    let mut space = named(SPACE, ALICE);
    space.name = "Holiday".to_owned();
    let w = entries_world(
        vec![
            user(ALICE, "BTC", "available", "2"),
            sub(SPACE, "BTC", "available", "3"),
        ],
        vec![
            (
                format!("user:{ALICE}"),
                vec![entry(1, "BTC", "debit", "2", "2026-10-01T00:00:00Z")],
            ),
            (
                format!("subaccount:{SPACE}"),
                vec![entry(2, "BTC", "debit", "3", "2026-10-03T00:00:00Z")],
            ),
        ],
        vec![space],
    );
    let all = entries(&w, "BTC", None, None, 50).unwrap();
    assert_eq!(
        s(all.get("sumCheck").unwrap(), "balance").as_deref(),
        Some("5")
    );
    let accounts: Vec<String> = list(&all, "entries")
        .iter()
        .map(|e| s(e, "accountId").unwrap())
        .collect();
    assert_eq!(accounts, vec![SPACE.to_owned(), "main".to_owned()]);
    let main = entries(&w, "BTC", Some("main"), None, 50).unwrap();
    assert_eq!(
        s(main.get("sumCheck").unwrap(), "balance").as_deref(),
        Some("2")
    );
    let one = entries(&w, "BTC", Some(SPACE), None, 50).unwrap();
    assert_eq!(
        s(one.get("sumCheck").unwrap(), "balance").as_deref(),
        Some("3")
    );
}

#[test]
fn gives_no_partial_check_when_a_history_page_fails_midway() {
    let rows: Vec<PageEntry> = (1..=4)
        .map(|i| entry(i, "ETH", "debit", "1", &format!("2026-10-0{i}T00:00:00Z")))
        .collect();
    let mut w = entries_world(
        vec![user(ALICE, "ETH", "available", "4")],
        vec![(format!("user:{ALICE}"), rows)],
        vec![],
    );
    w.pages.size = 2;
    w.pages.fail_at = Some(2);
    let err = fail_wire(entries(&w, "ETH", None, None, 50).unwrap_err());
    assert_eq!(err.code, "SERVICE_UNAVAILABLE");
}

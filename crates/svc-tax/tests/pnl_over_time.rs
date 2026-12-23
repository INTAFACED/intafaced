#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::common;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use common::fake::{self, FakeLedger};
use common::{amt, assert_json, assert_match, f, find, list, some, text, utc};
use svc_tax::inputs::PnlInput;
use svc_tax::json::Json;
use svc_tax::lot_book::{BookInput, Inflow, LotBook, Withdrawal, build_lot_book};
use svc_tax::lot_engine::LotSource;
use svc_tax::own_moves::OwnMove;
use svc_tax::pnl_over_time::{BookTimeline, HELD_KEY, PnlInputs, pnl_over_time};
use svc_tax::ports::{CloseSeries, EngineMethod, Fill, FillLeg, SeriesTimeframe};
use svc_tax::tax::{Amount, Failure, TAX_PNL_PRICES_UNAVAILABLE, TaxDeps};
use svc_tax::time::{self, Instant};

const DAY: i64 = 86_400_000;

fn day(d: i64, hour: i64) -> Instant {
    utc(2026, 10, 1, hour, 0).plus(d - 1)
}

trait Plus {
    fn plus(self, days: i64) -> Instant;
}

impl Plus for Instant {
    fn plus(self, days: i64) -> Instant {
        Instant(self.0 + days * DAY)
    }
}

fn d(n: i64) -> Instant {
    day(n, 0)
}

fn now() -> Instant {
    day(21, 12)
}

fn leg(asset: &str, qty: &str) -> FillLeg {
    FillLeg {
        asset_id: asset.to_owned(),
        amount: amt(qty),
    }
}

fn buy() -> Fill {
    Fill {
        tx_id: "b1".to_owned(),
        posted_at: day(1, 12),
        received: leg("BTC", "1"),
        paid: Some(leg("USDT", "100")),
        fee: Some(Amount::ZERO),
        fee_asset_id: None,
    }
}

fn sell() -> Fill {
    Fill {
        tx_id: "s1".to_owned(),
        posted_at: day(8, 12),
        received: leg("USDT", "150"),
        paid: Some(leg("BTC", "0.5")),
        fee: Some(amt("1.5")),
        fee_asset_id: None,
    }
}

#[derive(Default)]
struct Extra {
    inflows: Vec<Inflow>,
    method: Option<EngineMethod>,
    exclude_transfers: bool,
    withdrawals: Vec<Withdrawal>,
    moves: Vec<OwnMove>,
}

fn book_with(fills: &[Fill], held: &[(&str, &str)], extra: Extra) -> LotBook {
    let held: HashMap<String, Amount> = held
        .iter()
        .map(|(k, v)| ((*k).to_owned(), amt(v)))
        .collect();
    build_lot_book(BookInput {
        fills,
        held: &held,
        method: extra.method.unwrap_or(EngineMethod::Fifo),
        rules: None,
        preview: false,
        choices: None,
        truncated: false,
        outside_inflows: &[],
        inflows: &extra.inflows,
        now: now(),
        override_price_per_unit: None,
        moves: &extra.moves,
        carried_in: &[],
        spaces: None,
        space_held: None,
        withdrawals: &extra.withdrawals,
        include_transfers: !extra.exclude_transfers,
    })
}

fn book_of(fills: &[Fill], held: &[(&str, &str)]) -> LotBook {
    book_with(fills, held, Extra::default())
}

fn daily_from(first: i64, last: i64) -> CloseSeries {
    CloseSeries {
        market: "BTC/USDT".to_owned(),
        candles: (first..=last)
            .map(|n| (d(n).0, amt(&(100 + 10 * n).to_string())))
            .collect(),
    }
}

struct Run {
    book: LotBook,
    from: Instant,
    to: Instant,
    interval: SeriesTimeframe,
    offset: i64,
    closes: HashMap<String, Option<CloseSeries>>,
}

fn base() -> Run {
    Run {
        book: book_of(&[buy(), sell()], &[("BTC", "0.5"), ("USDT", "150")]),
        from: d(2),
        to: d(20),
        interval: SeriesTimeframe::D1,
        offset: 0,
        closes: HashMap::from([("BTC".to_owned(), Some(daily_from(0, 21)))]),
    }
}

fn run_result(r: &Run) -> Result<Json, Failure> {
    pnl_over_time(&PnlInputs {
        book: &r.book,
        from: r.from,
        to: r.to,
        now: now(),
        interval: r.interval,
        utc_offset_minutes: r.offset,
        closes: &r.closes,
        timeline: None,
    })
}

fn run(r: Run) -> Json {
    run_result(&r).unwrap()
}

fn point(out: &Json, at: Instant) -> &Json {
    find(list(out, "points"), "at", &at.iso()).unwrap()
}

fn sum(rows: &[Json]) -> Amount {
    rows.iter().map(|r| amt(&text(r, "usd").unwrap())).sum()
}

fn by_day(out: &Json) -> &[Json] {
    list(out, "byDay")
}

#[test]
fn reads_a_moment_with_no_price_as_missing_never_zero() {
    let out = run(Run {
        closes: HashMap::from([("BTC".to_owned(), Some(daily_from(6, 21)))]),
        ..base()
    });
    let before: Vec<_> = list(&out, "points")
        .iter()
        .filter(|p| time::js_date(&text(p, "at").unwrap()).unwrap() <= d(6))
        .collect();
    assert!(!before.is_empty());
    for p in before {
        assert_match(
            p,
            r#"{"totalUsd":null,"unrealizedUsd":null,"missing":[{"assetId":"BTC","reason":"no_price"}]}"#,
        );
    }
    assert_eq!(
        text(point(&out, d(8)), "totalUsd"),
        Some(f(amt("170") - amt("100")))
    );
    assert_eq!(out.get("periodUsd"), Some(&Json::Null));
    assert_eq!(
        find(by_day(&out), "key", "2026-10-03").unwrap().get("usd"),
        Some(&Json::Null)
    );
    let no_market = run(Run {
        closes: HashMap::from([("BTC".to_owned(), None)]),
        ..base()
    });
    assert!(
        list(&no_market, "points")
            .iter()
            .all(|p| p.get("totalUsd") == Some(&Json::Null))
    );
}

fn no_cost(tx: &str, n: i64, qty: &str) -> Inflow {
    Inflow {
        tx_id: tx.to_owned(),
        posted_at: day(n, 12),
        asset_id: "BTC".to_owned(),
        amount: amt(qty),
        reason: "deposit.credited".to_owned(),
        source: LotSource::Deposit,
        cost_usd: None,
        valued_at: None,
        space_id: None,
    }
}

#[test]
fn names_an_unknown_cost_while_the_deposit_is_held() {
    let held = [("BTC", "0.75"), ("USDT", "150")];
    let out = run(Run {
        book: book_with(
            &[buy(), sell()],
            &held,
            Extra {
                inflows: vec![no_cost("d1", 4, "0.25")],
                ..Extra::default()
            },
        ),
        ..base()
    });
    assert_eq!(text(point(&out, d(4)), "totalUsd"), some("30"));
    assert_match(
        point(&out, d(5)),
        r#"{"totalUsd":null,"missing":[{"assetId":"BTC","reason":"cost_unknown"}]}"#,
    );
    let apart = run(Run {
        book: book_with(
            &[buy(), sell()],
            &held,
            Extra {
                inflows: vec![no_cost("d1", 4, "0.25")],
                exclude_transfers: true,
                ..Extra::default()
            },
        ),
        ..base()
    });
    assert_eq!(text(point(&apart, d(5)), "totalUsd"), some("40"));
    assert_eq!(apart.get("includeTransfers"), Some(&Json::Bool(false)));
}

#[test]
fn by_coin_by_market_and_by_day() {
    let out = run(base());
    assert_eq!(text(&out, "periodUsd"), some("185"));
    assert_json(
        out.get("byAsset").unwrap(),
        r#"[{"key":"BTC","usd":"185"}]"#,
    );
    assert_json(
        out.get("byMarket").unwrap(),
        &format!(r#"[{{"key":"BTC/USDT","usd":"100"}},{{"key":"{HELD_KEY}","usd":"85"}}]"#),
    );
    assert_eq!(by_day(&out).len(), 18);
    assert_json(&by_day(&out)[0], r#"{"key":"2026-10-02","usd":"10"}"#);
    for key in ["byAsset", "byMarket", "byDay"] {
        assert_eq!(sum(list(&out, key)), amt("185"), "{key}");
    }
    assert_eq!(text(&out, "feesUsd"), some("1.5"));
}

#[test]
fn lands_on_the_book_own_open_lots_whatever_the_method() {
    let mut b2 = buy();
    b2.tx_id = "b2".to_owned();
    b2.posted_at = day(3, 12);
    b2.paid = Some(leg("USDT", "300"));
    let mut s2 = sell();
    s2.tx_id = "s2".to_owned();
    s2.posted_at = day(6, 12);
    s2.paid = Some(leg("BTC", "0.7"));
    s2.received = leg("USDT", "140");
    let fills = [buy(), b2, s2, sell()];
    for method in [
        EngineMethod::Fifo,
        EngineMethod::Lifo,
        EngineMethod::Hifo,
        EngineMethod::Average,
    ] {
        let book = book_with(
            &fills,
            &[("BTC", "0.8"), ("USDT", "290")],
            Extra {
                method: Some(method),
                ..Extra::default()
            },
        );
        let at = BookTimeline::new(&book).positions_at(now())["BTC"];
        let j = book.json();
        let asset = find(list(&j, "assets"), "assetId", "BTC").unwrap();
        assert_eq!(Some(f(at.qty)), text(asset, "openQty"), "{method:?}");
        assert_eq!(at.cost.map(f), text(asset, "openCostUsd"), "{method:?}");
    }
}

#[test]
fn follows_coins_moved_to_a_space_and_back() {
    let mv = |tx: &str, n: i64, from: Option<&str>, to: Option<&str>| OwnMove {
        tx_id: tx.to_owned(),
        posted_at: d(n),
        asset_id: "BTC".to_owned(),
        amount: amt("0.2"),
        from: from.map(str::to_owned),
        to: to.map(str::to_owned),
    };
    let book = book_with(
        &[buy(), sell()],
        &[("BTC", "0.5"), ("USDT", "150")],
        Extra {
            moves: vec![
                mv("m1", 10, None, Some("space-1")),
                mv("m2", 12, Some("space-1"), None),
            ],
            ..Extra::default()
        },
    );
    let timeline = BookTimeline::new(&book);
    let qty = |n: i64| f(timeline.positions_at(d(n))["BTC"].qty);
    assert_eq!(qty(9), "0.5");
    assert_eq!(qty(11), "0.3");
    assert_eq!(qty(13), "0.5");
    assert_eq!(timeline.positions_at(d(13))["BTC"].cost.map(f), some("50"));
}

const USER: &str = "u-over-time";

type Asked = Arc<Mutex<Vec<(String, &'static str, String, String)>>>;

fn service_deps() -> (TaxDeps, Asked) {
    let ledger = Arc::new(FakeLedger {
        balances: fake::held(USER, &[("BTC", "0.5"), ("USDT", "150")]),
        fills: Some(Ok(fake::fills(vec![buy(), sell()]))),
        ..FakeLedger::default()
    });
    let asked: Asked = Arc::new(Mutex::new(Vec::new()));
    let seen = asked.clone();
    let mut deps = fake::deps(ledger, now());
    deps.closes = Some(fake::closes(move |asset, timeframe, from, to| {
        seen.lock()
            .unwrap()
            .push((asset.to_owned(), timeframe.name(), from.iso(), to.iso()));
        Ok(Some(daily_from(0, 21)))
    }));
    (deps, asked)
}

fn ask(from: Instant, to: Option<Instant>) -> PnlInput {
    PnlInput {
        from,
        to,
        utc_offset_minutes: 0,
    }
}

#[test]
fn draws_nothing_from_part_of_the_market_data() {
    let (mut deps, _) = service_deps();
    deps.closes = None;
    assert_eq!(
        fake::refused(fake::service(deps).pnl_over_time(USER, &ask(d(10), None))).code,
        TAX_PNL_PRICES_UNAVAILABLE
    );
    let (mut deps, _) = service_deps();
    deps.closes = Some(fake::closes(|_, _, _, _| Err(fake::internal("down"))));
    assert_eq!(
        fake::refused(fake::service(deps).pnl_over_time(USER, &ask(d(10), None))).code,
        TAX_PNL_PRICES_UNAVAILABLE
    );
}

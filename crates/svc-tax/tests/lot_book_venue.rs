//! `lot-book.venue.test.ts`, case for case (J-cex-spot-01 #11, J-portfolio-02 #6): tax.lotBook
//! adds the caller's own venue account beside their ledger book. TEST figures; the ledger here holds nothing.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::too_many_arguments,
    reason = "a test: a failure is the point"
)]

use crate::common;

use std::sync::{Arc, Mutex};

use common::fake::{self, FakeLedger};
use common::{assert_json, assert_match, date, door, list, some, text};
use svc_tax::basis::MemoryBasisStore;
use svc_tax::choices::MemoryChoiceStore;
use svc_tax::inputs::{BasisSetInput, DayMethodInput, LotMethodInput, PickInput, PnlInput};
use svc_tax::json::Json;
use svc_tax::ports::{
    PriceAt, PriceAtTime, VenueAccountActivity, VenueActivity, VenueActivitySource, VenueArrival,
    VenueBalance, VenueFill, VenueOwnMove,
};
use svc_tax::tax::{DepositBasisPolicy, Failure, TAX_LOT_PICK_INVALID, TaxDeps, TaxService};
use svc_tax::time;

const USER: &str = "11111111-1111-4111-8111-111111111111";
const OWNER: &str = "0x00000000000000000000000000000000000000a1";

struct Asked {
    answer: VenueActivity,
    asked: Arc<Mutex<Vec<String>>>,
}

impl VenueActivitySource for Asked {
    fn read(&self, user_id: &str) -> VenueActivity {
        self.asked.lock().unwrap().push(user_id.to_owned());
        self.answer.clone()
    }
}

fn balance(asset: &str, total: &str) -> VenueBalance {
    VenueBalance {
        asset: asset.to_owned(),
        total: total.to_owned(),
    }
}

fn venue_fill(
    id: &str,
    base: &str,
    buy: bool,
    price: &str,
    amount: &str,
    fee: &str,
    fee_asset: &str,
    at: &str,
) -> VenueFill {
    VenueFill {
        fill_id: id.to_owned(),
        symbol: format!("{base}-USDC"),
        base: base.to_owned(),
        quote: "USDC".to_owned(),
        buy,
        price: price.to_owned(),
        amount: amount.to_owned(),
        fee: fee.to_owned(),
        fee_asset: fee_asset.to_owned(),
        filled_at: at.to_owned(),
    }
}

fn account() -> VenueAccountActivity {
    VenueAccountActivity {
        venue_id: "test-venue".to_owned(),
        owner: OWNER.to_owned(),
        sub_account: None,
        balances: vec![balance("USDC", "400"), balance("BTC", "0.00999")],
        fills: vec![venue_fill(
            "f1",
            "BTC",
            true,
            "60000",
            "0.01",
            "0.00001",
            "BTC",
            "2026-11-10T03:00:00.000Z",
        )],
        transfers: None,
        arrivals: None,
        as_of: "2026-11-10T03:00:01.000Z".to_owned(),
    }
}

fn bought() -> VenueActivity {
    VenueActivity::Read {
        test: true,
        accounts: vec![account()],
    }
}

fn deps(answer: Option<VenueActivity>) -> (TaxDeps, Arc<Mutex<Vec<String>>>) {
    let asked = Arc::new(Mutex::new(Vec::new()));
    let ledger = Arc::new(FakeLedger {
        fills: Some(Ok(fake::fills(vec![]))),
        ..FakeLedger::default()
    });
    let mut d = fake::deps(ledger, date("2026-11-11T00:00:00.000Z"));
    d.closes = Some(fake::closes(|_, _, _, _| Ok(None)));
    if let Some(answer) = answer {
        d.venue = Some(Arc::new(Asked {
            answer,
            asked: asked.clone(),
        }));
    }
    (d, asked)
}

fn through_the_door(tax: TaxService) -> Json {
    let wire = door::serve(tax);
    door::data(&door::query(
        &wire,
        &door::signed(USER, &["tax:read"], "DE"),
        "lotBook",
        None,
    ))
}

fn has(j: &Json, code: &str) -> bool {
    list(j, "residuals").contains(&Json::str(code))
}

#[test]
fn asks_for_the_caller_only_and_shows_the_bought_lot_through_the_door() {
    let (d, asked) = deps(Some(bought()));
    let j = through_the_door(fake::service(d));
    assert_eq!(*asked.lock().unwrap(), vec![USER.to_owned()]);
    let lots = list(&j, "lots");
    assert_eq!(lots.len(), 1);
    assert_match(
        &lots[0],
        &format!(
            r#"{{"id":"lot:venue:test-venue:{OWNER}:f1:BTC","venueAccount":"venue:test-venue:{OWNER}","source":"trade",
            "qty":"0.00999","remaining":"0.00999","costUsd":"600","daysHeld":0}}"#
        ),
    );
    assert_match(j.get("venue").unwrap(), r#"{"status":"read","test":true}"#);
    assert_eq!(text(&j, "realizedUsd"), None);
    assert_eq!(text(&j, "indicator"), some("indicator_not_tax_advice"));
}

#[test]
fn names_the_venue_unread_and_shows_no_venue_figure() {
    let (d, _) = deps(Some(VenueActivity::Unavailable));
    let j = through_the_door(fake::service(d));
    assert_json(
        j.get("venue").unwrap(),
        r#"{"status":"unavailable","code":"tax.venue_unavailable"}"#,
    );
    assert!(has(&j, "tax.venue_unavailable"));
    assert!(list(&j, "lots").is_empty());
    assert_eq!(text(&j, "realizedUsd"), None);
}

#[test]
fn with_no_venue_to_ask_the_book_says_so() {
    let (d, _) = deps(None);
    let j = fake::service(d).lot_book(USER, None).unwrap().json();
    assert_json(
        j.get("venue").unwrap(),
        r#"{"status":"unwired","code":"tax.venue_unwired"}"#,
    );
}

#[test]
fn the_result_over_time_does_not_read_the_venue() {
    let (d, asked) = deps(Some(bought()));
    fake::service(d)
        .pnl_over_time(
            USER,
            &PnlInput {
                from: time::zod_datetime("2026-11-09T00:00:00.000Z", true).unwrap(),
                to: None,
                utc_offset_minutes: 0,
            },
        )
        .unwrap();
    assert!(asked.lock().unwrap().is_empty());
}

#[test]
fn a_coin_credited_from_outside_has_no_cost_until_the_person_enters_one() {
    let mut a = account();
    a.balances = vec![balance("ETH", "0.03")];
    a.fills = vec![venue_fill(
        "f2",
        "ETH",
        false,
        "3000",
        "0.02",
        "0.06",
        "USDC",
        "2026-11-10T04:00:00.000Z",
    )];
    a.arrivals = Some(vec![VenueArrival {
        arrival_id: "r1".to_owned(),
        kind: "deposit".to_owned(),
        asset: "ETH".to_owned(),
        amount: "0.05".to_owned(),
        arrived_at: "2026-11-10T02:00:00.000Z".to_owned(),
    }]);
    let (mut d, _) = deps(Some(VenueActivity::Read {
        test: true,
        accounts: vec![a],
    }));
    d.basis = Some(Arc::new(MemoryBasisStore::new()));
    d.deposit_basis = Some(DepositBasisPolicy::Customer);
    let tax = fake::service(d);
    let j = tax.lot_book(USER, None).unwrap().json();
    let lot_id = format!("lot:venue:test-venue:{OWNER}:arrival:r1:ETH");
    let lots = list(&j, "lots");
    assert_eq!(lots.len(), 1);
    assert_match(
        &lots[0],
        &format!(
            r#"{{"id":"{lot_id}","source":"deposit","qty":"0.05","remaining":"0.03","costUsd":null}}"#
        ),
    );
    assert_match(
        &list(&j, "sales")[0],
        r#"{"qty":"0.02","proceedsUsd":"59.94","realizedUsd":null}"#,
    );
    assert_eq!(text(&j, "realizedUsd"), None);
    assert!(!has(&j, "tax.lot_book_unreconciled"));

    tax.basis_override_set(
        USER,
        &BasisSetInput {
            lot_id: lot_id.clone(),
            price_per_unit: "2000".to_owned(),
            date: "2026-11-10".to_owned(),
            source_note: "TEST receipt".to_owned(),
            asset_id: None,
            qty: None,
        },
    )
    .unwrap();
    let priced = tax.lot_book(USER, None).unwrap().json();
    assert_match(
        &list(&priced, "lots")[0],
        &format!(r#"{{"id":"{lot_id}","costUsd":"100","basisSource":"customer-entered"}}"#),
    );
    assert_eq!(
        text(&list(&priced, "sales")[0], "realizedUsd"),
        some("19.94")
    );
    assert_eq!(text(&priced, "realizedUsd"), some("19.94"));

    tax.basis_override_remove(USER, &lot_id).unwrap();
    assert_eq!(
        text(&tax.lot_book(USER, None).unwrap().json(), "realizedUsd"),
        None
    );
}

#[test]
fn picking_a_lot_and_overriding_a_day_work_on_venue_sales() {
    let mut a = account();
    // Two buys (older at 80, newer at 50) and two sales of 2 each, so FIFO, LIFO, HIFO and a picked lot all differ.
    a.balances = vec![balance("SOL", "6")];
    a.fills = vec![
        venue_fill(
            "b1",
            "SOL",
            true,
            "80",
            "5",
            "0",
            "SOL",
            "2026-11-10T01:00:00.000Z",
        ),
        venue_fill(
            "b2",
            "SOL",
            true,
            "50",
            "5",
            "0",
            "SOL",
            "2026-11-10T02:00:00.000Z",
        ),
        venue_fill(
            "s1",
            "SOL",
            false,
            "100",
            "2",
            "0",
            "USDC",
            "2026-11-10T03:00:00.000Z",
        ),
        venue_fill(
            "s2",
            "SOL",
            false,
            "110",
            "2",
            "0",
            "USDC",
            "2026-11-10T04:00:00.000Z",
        ),
    ];
    let (mut d, _) = deps(Some(VenueActivity::Read {
        test: true,
        accounts: vec![a],
    }));
    d.choices = Some(Arc::new(MemoryChoiceStore::new()));
    let tax = fake::service(d);

    let key = format!("venue:test-venue:{OWNER}");
    let lot1 = format!("lot:{key}:b1:SOL");
    let sale2 = format!("{key}:s2");

    tax.set_lot_method(
        USER,
        &LotMethodInput {
            asset_id: None,
            method: Some("LIFO".to_owned()),
        },
    )
    .unwrap();
    tax.pick_sale_lot(
        USER,
        &PickInput {
            sale_tx_id: sale2.clone(),
            asset_id: "SOL".to_owned(),
            lot_id: Some(lot1.clone()),
        },
    )
    .unwrap();
    // A lot that does not exist in the venue account is still refused.
    let bad = tax.pick_sale_lot(
        USER,
        &PickInput {
            sale_tx_id: sale2.clone(),
            asset_id: "SOL".to_owned(),
            lot_id: Some("lot:nope:SOL".to_owned()),
        },
    );
    assert!(matches!(bad, Err(Failure::Refused(e)) if e.code == TAX_LOT_PICK_INVALID));

    tax.set_day_method(
        USER,
        &DayMethodInput {
            day: "2026-11-10".to_owned(),
            asset_id: None,
            method: Some("HIFO".to_owned()),
        },
    )
    .unwrap();
    let j = tax.lot_book(USER, None).unwrap().json();
    let sales = list(&j, "sales");
    assert_eq!(sales.len(), 2);
    // Newest first in the lot book? Check by txId so order is explicit.
    let s1 = sales
        .iter()
        .find(|s| text(s, "txId") == some(&format!("{key}:s1")))
        .unwrap();
    let s2 = sales
        .iter()
        .find(|s| text(s, "txId") == some(&sale2))
        .unwrap();
    assert_eq!(text(s1, "method"), some("HIFO"));
    assert_eq!(text(s1, "methodSource"), some("day"));
    assert_eq!(text(s1, "costUsd"), some("160"));
    assert_eq!(text(s2, "pickedLotId"), some(&lot1));
    assert_eq!(text(s2, "costUsd"), some("160"));
}

#[test]
fn venue_staking_reward_is_valued_by_venue_prices_and_reconciles() {
    struct VenueOnlyPrice;
    impl PriceAtTime for VenueOnlyPrice {
        fn price_at(&self, asset_id: &str, at: time::Instant) -> Result<Option<PriceAt>, Failure> {
            if asset_id != "HYPE" {
                return Ok(None);
            }
            Ok(Some(PriceAt {
                price: svc_tax::money::parse_amount("25").unwrap(),
                market: "HYPE-USDC".to_owned(),
                timeframe: "1m",
                candle_at: at,
            }))
        }
    }

    let mut a = account();
    a.balances = vec![balance("HYPE", "0.2")];
    a.fills = vec![];
    a.arrivals = Some(vec![VenueArrival {
        arrival_id: "staking-reward:0xval:2026-11-10T02:00:00.000Z:0".to_owned(),
        kind: "reward".to_owned(),
        asset: "HYPE".to_owned(),
        amount: "0.2".to_owned(),
        arrived_at: "2026-11-10T02:00:00.000Z".to_owned(),
    }]);
    let (mut d, _) = deps(Some(VenueActivity::Read {
        test: true,
        accounts: vec![a],
    }));
    d.deposit_basis = Some(DepositBasisPolicy::Customer);
    d.venue_prices = Some(Arc::new(VenueOnlyPrice));
    let j = fake::service(d).lot_book(USER, None).unwrap().json();
    let lots = list(&j, "lots");
    assert_eq!(lots.len(), 1);
    assert_match(
        &lots[0],
        r#"{"source":"reward","assetId":"HYPE","qty":"0.2","costUsd":null,"valuedAt":{"usd":"5","market":"HYPE-USDC","timeframe":"1m"}}"#,
    );
    assert!(!has(&j, "tax.lot_book_unreconciled"));
}

#[test]
fn basis_override_applies_to_venue_lot_when_venue_offers_no_arrivals() {
    let mut a = account();
    a.arrivals = None;
    a.balances = vec![balance("ETH", "0.499"), balance("USDC", "1750")];
    a.fills = vec![
        venue_fill(
            "f0",
            "BTC",
            true,
            "60000",
            "0.05",
            "0",
            "USDC",
            "2026-11-10T02:00:00.000Z",
        ),
        VenueFill {
            fill_id: "f1".to_owned(),
            symbol: "ETH-BTC".to_owned(),
            base: "ETH".to_owned(),
            quote: "BTC".to_owned(),
            buy: true,
            price: "0.05".to_owned(),
            amount: "1".to_owned(),
            fee: "0.001".to_owned(),
            fee_asset: "ETH".to_owned(),
            filled_at: "2026-11-10T03:00:00.000Z".to_owned(),
        },
        venue_fill(
            "f2",
            "ETH",
            false,
            "3500",
            "0.5",
            "0",
            "USDC",
            "2026-11-10T04:00:00.000Z",
        ),
    ];
    let (mut d, _) = deps(Some(VenueActivity::Read {
        test: true,
        accounts: vec![a],
    }));
    d.basis = Some(Arc::new(MemoryBasisStore::new()));
    let tax = fake::service(d);

    let key = format!("venue:test-venue:{OWNER}");
    let lot_id = format!("lot:{key}:f1:ETH");
    let sale_tx = format!("{key}:f2");

    let before = tax.lot_book(USER, None).unwrap().json();
    let eth_before = list(&before, "lots")
        .iter()
        .find(|l| text(l, "id") == some(&lot_id))
        .unwrap();
    assert_match(
        eth_before,
        &format!(r#"{{"id":"{lot_id}","qty":"0.999","remaining":"0.499","costUsd":null}}"#),
    );
    let sale_before = list(&before, "sales")
        .iter()
        .find(|s| text(s, "txId") == some(&sale_tx))
        .unwrap();
    assert_eq!(text(sale_before, "realizedUsd"), None);

    tax.basis_override_set(
        USER,
        &BasisSetInput {
            lot_id: lot_id.clone(),
            price_per_unit: "3000".to_owned(),
            date: "2026-11-10".to_owned(),
            source_note: "TEST ETH-BTC fill cost".to_owned(),
            asset_id: None,
            qty: None,
        },
    )
    .unwrap();

    let priced = tax.lot_book(USER, None).unwrap().json();
    let eth_priced = list(&priced, "lots")
        .iter()
        .find(|l| text(l, "id") == some(&lot_id))
        .unwrap();
    assert_match(
        eth_priced,
        &format!(r#"{{"id":"{lot_id}","costUsd":"2997","basisSource":"customer-entered"}}"#),
    );
    let sale_priced = list(&priced, "sales")
        .iter()
        .find(|s| text(s, "txId") == some(&sale_tx))
        .unwrap();
    assert_eq!(text(sale_priced, "realizedUsd"), some("250"));

    tax.basis_override_remove(USER, &lot_id).unwrap();
    let cleared = tax.lot_book(USER, None).unwrap().json();
    let eth_cleared = list(&cleared, "lots")
        .iter()
        .find(|l| text(l, "id") == some(&lot_id))
        .unwrap();
    assert_match(
        eth_cleared,
        &format!(r#"{{"id":"{lot_id}","costUsd":null}}"#),
    );
    let sale_cleared = list(&cleared, "sales")
        .iter()
        .find(|s| text(s, "txId") == some(&sale_tx))
        .unwrap();
    assert_eq!(text(sale_cleared, "realizedUsd"), None);
}

#[test]
fn venue_move_out_of_sub_account_carries_lots_back_to_main_and_reconciles() {
    const SUB: &str = "0x00000000000000000000000000000000000000c5";
    let main_key = format!("venue:test-venue:{OWNER}");
    let sub_key = format!("venue:test-venue:{OWNER}:{SUB}");
    let mut main = account();
    main.transfers = Some(vec![
        VenueOwnMove {
            move_id: "m1".to_owned(),
            sub_account: SUB.to_owned(),
            into_sub_account: true,
            asset: "BTC".to_owned(),
            amount: "0.005".to_owned(),
            settled_at: "2026-11-10T04:00:00.000Z".to_owned(),
        },
        VenueOwnMove {
            move_id: "m2".to_owned(),
            sub_account: SUB.to_owned(),
            into_sub_account: false,
            asset: "BTC".to_owned(),
            amount: "0.005".to_owned(),
            settled_at: "2026-11-10T05:00:00.000Z".to_owned(),
        },
    ]);
    let sub = VenueAccountActivity {
        venue_id: "test-venue".to_owned(),
        owner: OWNER.to_owned(),
        sub_account: Some(SUB.to_owned()),
        balances: vec![balance("BTC", "0")],
        fills: vec![],
        transfers: None,
        arrivals: None,
        as_of: "2026-11-10T05:00:01.000Z".to_owned(),
    };
    let (d, _) = deps(Some(VenueActivity::Read {
        test: true,
        accounts: vec![main, sub],
    }));
    let j = fake::service(d).lot_book(USER, None).unwrap().json();
    assert!(!has(&j, "tax.lot_book_unreconciled"));
    assert!(list(&j, "residuals").is_empty());
    assert!(list(&j, "sales").is_empty());

    let main_asset = list(&j, "assets")
        .iter()
        .find(|a| {
            text(a, "venueAccount").as_deref() == Some(main_key.as_str())
                && text(a, "assetId").as_deref() == Some("BTC")
        })
        .unwrap();
    assert_match(
        main_asset,
        r#"{"openQty":"0.00999","openCostUsd":"600","held":"0.00999"}"#,
    );

    let main_lots: Vec<_> = list(&j, "lots")
        .iter()
        .filter(|l| text(l, "venueAccount").as_deref() == Some(main_key.as_str()))
        .collect();
    assert_eq!(main_lots.len(), 2);
    let returned = main_lots
        .iter()
        .find(|l| l.get("carriedFrom").is_some())
        .unwrap();
    assert_match(
        returned,
        r#"{"acquiredAt":"2026-11-10T03:00:00.000Z","source":"trade","qty":"0.005","remaining":"0.005"}"#,
    );
    assert_match(
        returned.get("carriedFrom").unwrap(),
        &format!(
            r#"{{"lotId":"lot:{main_key}:f1:BTC>{main_key}:move:m1","txId":"{main_key}:move:m2","movedAt":"2026-11-10T05:00:00.000Z"}}"#
        ),
    );
    assert_eq!(returned.get("spaceId"), None);

    let sub_lots: Vec<_> = list(&j, "lots")
        .iter()
        .filter(|l| text(l, "venueAccount").as_deref() == Some(sub_key.as_str()))
        .collect();
    assert_eq!(sub_lots.len(), 1);
    assert_match(sub_lots[0], r#"{"remaining":"0","remainingCostUsd":"0"}"#);
}

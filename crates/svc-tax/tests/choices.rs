#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::common;

use std::sync::Arc;

use common::fake;
use common::{amt, assert_match, find, list, utc};
use svc_tax::choices::{MemoryChoiceStore, no_choices, sale_rules};
use svc_tax::inputs::{LotMethodInput, PickInput};
use svc_tax::json::Json;
use svc_tax::lot_engine::{
    LotSource, MethodSource, Movement, SaleAt, SaleRule, SaleRules, Side, run_lot_engine,
};
use svc_tax::ports::{
    ChoiceStore, CostBasisChoices, DayChoice, EngineMethod, Fill, FillLeg, Ledger, LotPick,
    TaxBalance, TradeFillReader, TradeFills,
};
use svc_tax::tax::{Account, Failure, HistoryEntry, Range, TAX_LOT_PICK_INVALID, TaxService};
use svc_tax::time::Instant;

const USER: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "33333333-3333-4333-8333-333333333333";

fn at(day: i64) -> Instant {
    utc(2026, 10, day, 12, 0)
}

fn sale_at(tx: &str, day: i64, asset: &str) -> Movement {
    Movement {
        tx_id: tx.to_owned(),
        posted_at: at(day),
        asset_id: asset.to_owned(),
        qty: amt("1"),
        side: Side::Dispose {
            proceeds_usd: Some(amt("300")),
            moved_out: false,
            space: None,
        },
    }
}

fn rule_of(rules: &dyn Fn(SaleAt<'_>) -> SaleRule, m: &Movement) -> SaleRule {
    rules(SaleAt {
        tx_id: &m.tx_id,
        posted_at: m.posted_at,
        asset_id: &m.asset_id,
    })
}

fn saved() -> CostBasisChoices {
    CostBasisChoices {
        account_method: Some(EngineMethod::Lifo),
        asset_methods: vec![("ETH".to_owned(), EngineMethod::Hifo)],
        days: vec![
            DayChoice {
                day: "2026-10-05".to_owned(),
                asset_id: Some("BTC".to_owned()),
                method: EngineMethod::Average,
            },
            DayChoice {
                day: "2026-10-05".to_owned(),
                asset_id: None,
                method: EngineMethod::Fifo,
            },
            DayChoice {
                day: "2026-10-06".to_owned(),
                asset_id: None,
                method: EngineMethod::Hifo,
            },
        ],
        picks: vec![LotPick {
            sale_tx_id: "s9".to_owned(),
            asset_id: "BTC".to_owned(),
            lot_id: "lot:b1:BTC".to_owned(),
        }],
        include_transfers: None,
    }
}

#[test]
fn most_specific_first() {
    let rule = sale_rules(&saved(), EngineMethod::Fifo, None);
    let r = |tx: &str, day: i64, asset: &str| {
        let x = rule_of(&rule, &sale_at(tx, day, asset));
        (x.method, x.source)
    };
    assert_eq!(
        r("s1", 5, "BTC"),
        (EngineMethod::Average, MethodSource::Day)
    );
    assert_eq!(r("s2", 5, "ETH"), (EngineMethod::Fifo, MethodSource::Day));
    assert_eq!(r("s3", 6, "ETH"), (EngineMethod::Hifo, MethodSource::Day));
    assert_eq!(r("s4", 7, "ETH"), (EngineMethod::Hifo, MethodSource::Asset));
    assert_eq!(
        r("s5", 7, "BTC"),
        (EngineMethod::Lifo, MethodSource::Account)
    );
    let none = sale_rules(&no_choices(), EngineMethod::Fifo, None);
    let x = rule_of(&none, &sale_at("s6", 7, "BTC"));
    assert_eq!(
        (x.method, x.source),
        (EngineMethod::Fifo, MethodSource::Default)
    );
}

fn buy(tx: &str, day: i64, cost: &str) -> Movement {
    Movement {
        tx_id: tx.to_owned(),
        posted_at: at(day),
        asset_id: "BTC".to_owned(),
        qty: amt("1"),
        side: Side::Acquire {
            cost_usd: Some(amt(cost)),
            source: LotSource::Trade,
            reason: "trade.fill".to_owned(),
            valued_at: None,
            space: None,
            carried: None,
        },
    }
}

fn history() -> Vec<Movement> {
    vec![
        buy("b1", 1, "100"),
        buy("b2", 2, "200"),
        buy("b3", 3, "150"),
        sale_at("s1", 4, "BTC"),
    ]
}

fn account_rule(method: EngineMethod, lot: Option<&str>) -> SaleRule {
    SaleRule {
        method,
        lot_id: lot.map(str::to_owned),
        source: MethodSource::Account,
    }
}

#[test]
fn a_pick_bigger_than_its_lot_takes_the_lot_then_the_method() {
    let mut h: Vec<Movement> = history().into_iter().take(3).collect();
    let mut two = sale_at("s1", 4, "BTC");
    two.qty = amt("2");
    two.side = Side::Dispose {
        proceeds_usd: Some(amt("600")),
        moved_out: false,
        space: None,
    };
    h.push(two);
    let by = |_: SaleAt<'_>| account_rule(EngineMethod::Lifo, Some("lot:b1:BTC"));
    let run = run_lot_engine(&h, &SaleRules::By(&by), None, None);
    let ids: Vec<_> = run.sales[0]
        .matches
        .iter()
        .map(|m| m.lot_id.as_str())
        .collect();
    assert_eq!(ids, vec!["lot:b1:BTC", "lot:b3:BTC"]);
    assert_eq!(run.sales[0].cost_usd, Some(amt("250")));
}

fn fill(tx: &str, day: i64, received: (&str, &str), paid: (&str, &str)) -> Fill {
    Fill {
        tx_id: tx.to_owned(),
        posted_at: at(day),
        received: FillLeg {
            asset_id: received.0.to_owned(),
            amount: amt(received.1),
        },
        paid: Some(FillLeg {
            asset_id: paid.0.to_owned(),
            amount: amt(paid.1),
        }),
        fee: None,
        fee_asset_id: None,
    }
}

fn fills() -> Vec<Fill> {
    vec![
        fill("b1", 1, ("BTC", "1"), ("USDT", "100")),
        fill("b2", 2, ("BTC", "1"), ("USDT", "200")),
        fill("s1", 3, ("USDT", "300"), ("BTC", "1")),
    ]
}

struct ByUser(Vec<(String, Vec<Fill>)>);

impl Ledger for ByUser {
    fn balances(&self, _owner_type: &str, user: &str) -> Result<Vec<TaxBalance>, Failure> {
        Ok(if self.0.iter().any(|(u, _)| u == user) {
            vec![TaxBalance {
                account: Account {
                    owner_type: "user".to_owned(),
                    owner_id: user.to_owned(),
                    asset_id: "BTC".to_owned(),
                    kind: "available".to_owned(),
                },
                purpose: None,
                account_id: "a".to_owned(),
                amount: amt("1"),
            }]
        } else {
            vec![]
        })
    }
    fn history(&self, _account: &Account, _range: Range) -> Result<Vec<HistoryEntry>, Failure> {
        Ok(vec![])
    }
    fn trade_fills(&self) -> Option<&dyn TradeFillReader> {
        Some(self)
    }
}

impl TradeFillReader for ByUser {
    fn trade_fills(&self, user: &str) -> Result<TradeFills, Failure> {
        let mut t = fake::fills(
            self.0
                .iter()
                .find(|(u, _)| u == user)
                .map(|(_, f)| f.clone())
                .unwrap_or_default(),
        );
        t.inflows = Some(vec![]);
        Ok(t)
    }
}

fn reads(by_user: &[(&str, Vec<Fill>)]) -> Arc<ByUser> {
    Arc::new(ByUser(
        by_user
            .iter()
            .map(|(u, f)| ((*u).to_owned(), f.clone()))
            .collect(),
    ))
}

fn service_over(choices: Option<Arc<dyn ChoiceStore>>, r: Arc<ByUser>) -> TaxService {
    let mut d = svc_tax::tax::TaxDeps::new("", r, None, Box::new(|| at(21)));
    d.choices = choices;
    fake::service(d)
}

fn service() -> TaxService {
    service_over(
        Some(Arc::new(MemoryChoiceStore::new())),
        reads(&[(USER, fills())]),
    )
}

fn book(tax: &TaxService, user: &str, method: Option<&str>) -> Json {
    tax.lot_book(user, method).unwrap().json()
}

fn set_method(
    tax: &TaxService,
    asset: Option<&str>,
    method: Option<&str>,
) -> Result<Json, Failure> {
    tax.set_lot_method(
        USER,
        &LotMethodInput {
            asset_id: asset.map(str::to_owned),
            method: method.map(str::to_owned),
        },
    )
}

fn pick(
    tax: &TaxService,
    user: &str,
    sale: &str,
    asset: &str,
    lot: Option<&str>,
) -> Result<Json, Failure> {
    tax.pick_sale_lot(
        user,
        &PickInput {
            sale_tx_id: sale.to_owned(),
            asset_id: asset.to_owned(),
            lot_id: lot.map(str::to_owned),
        },
    )
}

fn first_sale(j: &Json) -> &Json {
    &list(j, "sales")[0]
}

#[test]
fn a_pick_uses_that_lot_and_is_checked_against_the_callers_own_book() {
    let tax = service_over(
        Some(Arc::new(MemoryChoiceStore::new())),
        reads(&[(USER, fills()), (OTHER, fills())]),
    );
    pick(&tax, USER, "s1", "BTC", Some("lot:b2:BTC")).unwrap();
    assert_match(
        first_sale(&book(&tax, USER, None)),
        r#"{"pickedLotId":"lot:b2:BTC","realizedUsd":"100","method":"FIFO"}"#,
    );
    assert_match(
        first_sale(&book(&tax, OTHER, None)),
        r#"{"pickedLotId":null,"realizedUsd":"200"}"#,
    );
    for (sale, asset, lot) in [
        ("nope", "BTC", "lot:b1:BTC"),
        ("s1", "BTC", "lot:zz:BTC"),
        ("s1", "ETH", "lot:b1:BTC"),
    ] {
        let e = fake::refused(pick(&tax, USER, sale, asset, Some(lot)));
        assert_eq!(e.code, TAX_LOT_PICK_INVALID, "{sale} {asset} {lot}");
    }
    let loner = service();
    let e = fake::refused(pick(&loner, OTHER, "s1", "BTC", Some("lot:b1:BTC")));
    assert_eq!(e.code, TAX_LOT_PICK_INVALID);
    pick(&tax, USER, "s1", "BTC", None).unwrap();
    assert_match(
        first_sale(&book(&tax, USER, None)),
        r#"{"pickedLotId":null,"realizedUsd":"200"}"#,
    );
}

#[test]
fn a_sale_at_the_average_cost_takes_no_pick() {
    let tax = service();
    set_method(&tax, Some("BTC"), Some("AVERAGE")).unwrap();
    let e = fake::refused(pick(&tax, USER, "s1", "BTC", Some("lot:b2:BTC")));
    assert_eq!(e.code, TAX_LOT_PICK_INVALID);
    assert_match(
        book(&tax, USER, None).get("choices").unwrap(),
        r#"{"picks":[]}"#,
    );
}

#[test]
fn a_lot_that_arrived_after_the_sale_cannot_be_picked() {
    let mut f = fills();
    let mut late = f[1].clone();
    late.tx_id = "b9".to_owned();
    late.posted_at = at(9);
    f.push(late);
    let tax = service_over(
        Some(Arc::new(MemoryChoiceStore::new())),
        reads(&[(USER, f)]),
    );
    let e = fake::refused(pick(&tax, USER, "s1", "BTC", Some("lot:b9:BTC")));
    assert_eq!(e.code, TAX_LOT_PICK_INVALID);
}

#[test]
fn a_lot_used_up_by_an_earlier_sale_cannot_be_picked_for_a_later_one() {
    let mut more = fills();
    more.push(fill("s2", 5, ("USDT", "250"), ("BTC", "1")));
    more.push(fill("b3", 4, ("BTC", "1"), ("USDT", "150")));
    let tax = service_over(
        Some(Arc::new(MemoryChoiceStore::new())),
        reads(&[(USER, more)]),
    );
    let e = fake::refused(pick(&tax, USER, "s2", "BTC", Some("lot:b1:BTC")));
    assert_eq!(e.code, TAX_LOT_PICK_INVALID);
    pick(&tax, USER, "s2", "BTC", Some("lot:b3:BTC")).unwrap();
    assert_match(
        find(list(&book(&tax, USER, None), "sales"), "txId", "s2").unwrap(),
        r#"{"pickedLotId":"lot:b3:BTC","realizedUsd":"100"}"#,
    );
}

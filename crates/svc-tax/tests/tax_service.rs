#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::common;

use std::sync::Arc;

use common::fake::{self, FakeLedger};
use common::{amt, date, list};
use svc_tax::json::{self, Json};
use svc_tax::ports::{Ledger, TaxBalance};
use svc_tax::tax::{
    Failure, HistoryEntry, TAX_HISTORY_YEARS_UNSET, TAX_JURISDICTION_UNMAPPED,
    TAX_LOT_METHOD_REQUIRED, TaxDeps, TaxService,
};

const OWNER_HISTORY_YEARS: i64 = 10;
const USER: &str = "11111111-1111-4111-8111-111111111111";

fn entry(tx: &str, reason: &str, debit: bool, at: &str) -> HistoryEntry {
    HistoryEntry {
        tx_id: tx.to_owned(),
        reason: reason.to_owned(),
        debit,
        amount: amt("1"),
        posted_at: date(at),
    }
}

fn btc(amount: &str) -> Vec<TaxBalance> {
    let mut b = fake::balance(USER, "BTC", amount);
    b.account_id = "acc-btc".to_owned();
    vec![b]
}

fn empty() -> Arc<FakeLedger> {
    Arc::new(FakeLedger::default())
}

fn tax(map: &str, ledger: Arc<dyn Ledger>, years: Option<i64>) -> TaxService {
    fake::service(TaxDeps::new(
        map,
        ledger,
        years,
        Box::new(|| date("2026-01-02T00:00:00.000Z")),
    ))
}

fn preview(t: &TaxService, method: &str) -> Result<Json, Failure> {
    t.export(USER, "DE", method, None).map(|x| x.preview())
}

fn body(t: &TaxService) -> (Json, String) {
    let text = t.export(USER, "DE", "FIFO", None).unwrap().body;
    (json::parse(&text).unwrap(), text)
}

#[test]
fn a_blank_owner_map_refuses_unmapped() {
    let t = tax("", empty(), None);
    assert_eq!(
        fake::refused(preview(&t, "FIFO")).code,
        TAX_JURISDICTION_UNMAPPED
    );
}

#[test]
fn the_caller_must_select_a_lot_method() {
    let t = tax(r#"["DE"]"#, empty(), None);
    assert_eq!(
        fake::refused(t.export(USER, "DE", "", None).map(|x| x.preview())).code,
        TAX_LOT_METHOD_REQUIRED
    );
}

#[test]
fn ledger_history_without_basis_does_not_invent_a_closed_lot() {
    let reads = Arc::new(FakeLedger {
        balances: btc("0"),
        history: vec![(
            "BTC".to_owned(),
            vec![
                entry("a1", "deposit.credited", true, "2024-01-01T00:00:00.000Z"),
                entry("d1", "trade.fill", false, "2024-02-01T00:00:00.000Z"),
            ],
        )],
        ..FakeLedger::default()
    });
    let t = tax(r#"["DE"]"#, reads, Some(OWNER_HISTORY_YEARS));
    let (b, raw) = body(&t);
    assert!(list(&b, "lotsClosed").is_empty());
    assert!(
        list(&b, "lotsOpen")
            .iter()
            .all(|l| l.get("costBasis") == Some(&Json::Null))
    );
    assert_eq!(b.get("realized"), Some(&Json::Null));
    assert!(!raw.contains(r#""costBasis": "0""#));
    assert!(list(&b, "residuals").contains(&Json::str("tax.cost_basis_unavailable")));
}

#[test]
fn unset_zero_or_past_a_hundred_refuse_by_name() {
    for years in [None, Some(0), Some(101)] {
        let t = tax(r#"["DE"]"#, empty(), years);
        assert_eq!(
            fake::refused(preview(&t, "FIFO")).code,
            TAX_HISTORY_YEARS_UNSET,
            "{years:?}"
        );
    }
}

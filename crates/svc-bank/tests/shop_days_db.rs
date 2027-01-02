#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! The partner's statement beside our book. One figure of it is wrong, and the day stays open until it is explained.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, OTHER, call, text, uuid};
use crate::shop_payments_db::{Pay, alarms, code_of, open, pay, scan, tick};
use crate::till_db::{joins, sales, till};
use service_kit::json::Json;

const DAY: &str = "86400000";
pub fn looked(k: &Kit) -> Vec<Json> {
    k.db.client()
        .execute("UPDATE bank.shop_days SET checked_ms=0", &[])
        .unwrap();
    tick(k);
    let said = call(k, HOLDER, &["admin:read"], "ops.shopDays", &Json::Null).ok();
    match said {
        Json::Array(days) => days,
        _ => Vec::new(),
    }
}
pub fn differences(k: &Kit) -> Vec<String> {
    alarms(k)
        .iter()
        .filter(|a| text(a, "kind") == "difference" && a.get("endedAt") == Some(&Json::Null))
        .map(|a| text(a, "says"))
        .collect()
}
/// One of them is about this payment: its number stands beside it, and its sentence begins and ends like this. The time stands in between.
pub fn is_about(k: &Kit, id: &str, begins: &str, ends: &str) -> bool {
    alarms(k).iter().any(|a| {
        let says = text(a, "says");
        text(a, "kind") == "difference"
            && a.get("endedAt") == Some(&Json::Null)
            && a.get("payment") == Some(&Json::str(id))
            && says.contains(begins)
            && says.ends_with(ends)
            && !says.contains(id)
    })
}

#[test]
fn one_wrong_figure_is_named_and_keeps_its_day_open_until_it_is_right() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "97500").ok(), "code");
    let shop = scan(&k, HOLDER, &code);
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "97500",
        debit: "527",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    assert!(sales(&k, OTHER).0);
    let back = Json::obj([
        ("id", Json::str(uuid())),
        ("sale", Json::str(&sale)),
        ("minor", Json::str("7500")),
    ]);
    call(&k, OTHER, CUSTOMER, "bankPay.tillRefund", &back).ok();
    let today = looked(&k);
    assert_eq!(today.len(), 1);
    assert_eq!(text(&today[0], "state"), "running");

    // The partner's day is over, and its statement has another figure for that payment.
    bank.rehearse(&["wrong", &id, "95700"]);
    bank.rehearse(&["clock", DAY]);
    for _ in 0..2 {
        let days = looked(&k);
        assert_eq!(days.len(), 2);
        let day = days.last().unwrap();
        assert_eq!(
            (text(day, "state"), text(day, "unexplained")),
            ("open".into(), "1800".into())
        );
        assert_eq!(differences(&k).len(), 1);
        assert!(is_about(
            &k,
            &id,
            "The payment of Rp 97,500 ($5.27) to Kopi Satu on ",
            " UTC: our book says Rp 97,500, the partner’s statement says Rp 95,700. Rp 1,800 unexplained."
        ));
    }
    // It sends the right one: the day closes by itself, and stays closed.
    bank.rehearse(&["over"]);
    for _ in 0..2 {
        let days = looked(&k);
        let day = days.last().unwrap();
        assert_eq!(
            [text(day, "state"), text(day, "paid"), text(day, "refunded")],
            ["closed", "97500", "7500"]
        );
        assert!(differences(&k).is_empty());
    }
}

#[test]
fn what_only_one_side_has_keeps_the_day_open_too() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let code = text(&till(&k, OTHER, &uuid(), "18522").ok(), "code");
    let shop = scan(&k, HOLDER, &code);
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    // Rupiah leave the partner without a payment of ours, and our own list has a cent more than left the customer.
    bank.rehearse(&["leave", "49000000"]);
    k.db.client()
        .execute("UPDATE bank.bank_plans SET debit=debit+1", &[])
        .unwrap();
    bank.rehearse(&["clock", DAY]);
    let days = looked(&k);
    assert_eq!(text(days.last().unwrap(), "state"), "open");
    let named = differences(&k).join("\n");
    assert!(named.contains("our book doesn’t have it, the partner’s statement says Rp 981,478"));
    assert!(is_about(
        &k,
        &id,
        "The payment of Rp 18,522 ($1.01) to Kopi Satu on ",
        " UTC: its $1.01 aren’t in our book as they should be."
    ));
}

/// The shop's rupiah went back, and its customer's dollars are held up here. Both books of rupiah agree, and the day still doesn't close.
#[test]
fn a_refund_whose_dollars_have_not_come_back_keeps_the_day_open() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "18522").ok(), "code");
    let (shop, id) = (scan(&k, HOLDER, &code), uuid());
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    assert!(sales(&k, OTHER).0);
    k.posting.freeze(true);
    let back = Json::obj([
        ("id", Json::str(uuid())),
        ("sale", Json::str(&sale)),
        ("minor", Json::str("18522")),
    ]);
    // While payments are stopped for everybody none is begun, so nothing is left half done.
    let refused = call(&k, OTHER, CUSTOMER, "bankPay.tillRefund", &back);
    assert_eq!(refused.code(), "bank.posting_frozen");
    let again = |ms: i64| {
        k.db.client()
            .execute("UPDATE bank.shop_refunds SET retry_ms=$1", &[&ms])
            .unwrap();
    };
    // One that was begun before: the partner gave it back, its answer got lost, and the stop came before the dollars.
    k.posting.freeze(false);
    bank.rehearse(&["lose", "refund", "1"]);
    let _lost = call(&k, OTHER, CUSTOMER, "bankPay.tillRefund", &back);
    k.posting.freeze(true);
    again(0);
    let _held = k.door.run_bank_orders();
    again(i64::MAX);
    bank.rehearse(&["clock", DAY]);
    assert_eq!(text(looked(&k).last().unwrap(), "state"), "open");
    let named = differences(&k);
    assert_eq!(named.len(), 1);
    assert!(named[0].contains("its $1.00 aren’t in our book"));
    k.posting.freeze(false);
    again(0);
    tick(&k);
    assert_eq!(text(looked(&k).last().unwrap(), "state"), "closed");
    assert!(differences(&k).is_empty());
}

/// A partner whose numbers are good for a day gets one of them again on the next day, and pays it again. Each statement alone looks right.
#[test]
fn a_number_that_stands_in_two_statements_is_named_and_keeps_the_later_day_open() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    bank.rehearse(&["daily"]);
    let code = code_of(&k, "Warung Dua");
    let (shop, id) = (scan(&k, HOLDER, &code), uuid());
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "97500",
        debit: "527",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    bank.rehearse(&["clock", DAY]);
    assert_eq!(text(looked(&k).last().unwrap(), "state"), "closed");
    // What we never do, done here by hand: everything we wrote down about having sent it is gone.
    k.db.client()
        .batch_execute(
            "UPDATE bank.shop_payments SET head=NULL,sent_day=NULL;
             UPDATE bank.bank_orders SET attempted=false,stage='submitting'",
        )
        .unwrap();
    tick(&k);
    bank.rehearse(&["clock", DAY]);
    let days = looked(&k);
    let late = days.iter().find(|d| text(d, "state") == "open").unwrap();
    assert_eq!(text(late, "unexplained"), "97500");
    assert_eq!(differences(&k).len(), 1);
    assert!(is_about(
        &k,
        &id,
        "The payment of Rp 97,500 ($5.27) to Warung Dua on ",
        " UTC stands in the partner’s statements more than once. Rp 97,500 unexplained."
    ));
}

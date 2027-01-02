#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! svc-bank pays shops through a partner connection in place of the pretend partner. Each format has a stand-in of such a partner behind it.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, call, text, uuid};
use crate::shop_days_db::{differences, looked};
use crate::shop_payments_db::{Pay, alarms, code_of, has, open, pay, scan, tick};
use service_kit::json::Json;
use std::time::{Duration, Instant};

fn stage(k: &Kit, id: &str) -> String {
    let Json::Array(rows) = call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok() else {
        return String::new();
    };
    text(rows.iter().find(|o| text(o, "id") == id).unwrap(), "stage")
}
/// Such a partner takes some seconds for each payment.
fn ends(k: &Kit, id: &str) -> String {
    let until = Instant::now() + Duration::from_secs(60);
    loop {
        tick(k);
        let is = stage(k, id);
        if is != "accepted" || Instant::now() > until {
            return is;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}
fn a_shop_is_paid_once_and_a_closed_one_costs_nothing(format: &str) {
    let bank = PretendBank::connected(format);
    let Some(k) = open(&bank) else { return };
    // The rate that svc-bank asks at another source is within its limit, and the partner has money of ours.
    looked(&k);
    let pays = |name: &str, minor: &str, debit: &str| {
        let code = code_of(&k, name);
        let shop = scan(&k, HOLDER, &code);
        let id = uuid();
        let bill = Pay {
            id: &id,
            code: &code,
            minor,
            debit,
        };
        pay(&k, HOLDER, &shop, &bill).ok();
        (id, shop, code)
    };
    let (id, shop, code) = pays("Warung Dua", "97500", "528");
    assert_eq!(ends(&k, &id), "arrived", "{format}");
    assert_eq!(has(&k, HOLDER), "34.72");
    // The same payment asked for again is the same payment.
    let again = Pay {
        id: &id,
        code: &code,
        minor: "97500",
        debit: "528",
    };
    pay(&k, HOLDER, &shop, &again).ok();
    assert_eq!(ends(&k, &id), "arrived");
    assert_eq!(has(&k, HOLDER), "34.72");

    let (closed, ..) = pays("Toko Empat", "25000", "136");
    assert_eq!(ends(&k, &closed), "stopped", "{format}");
    assert_eq!(has(&k, HOLDER), "34.72", "their dollars are back");

    assert_eq!(looked(&k).len(), 1);
    assert!(differences(&k).is_empty(), "{:?}", differences(&k));
    assert!(alarms(&k).is_empty(), "{format}");
}
#[test]
fn a_partner_with_tokens_and_signed_calls() {
    a_shop_is_paid_once_and_a_closed_one_costs_nothing("token");
}
#[test]
fn a_partner_with_a_name_and_a_password() {
    a_shop_is_paid_once_and_a_closed_one_costs_nothing("plain");
}
#[test]
fn a_partner_that_speaks_snap() {
    a_shop_is_paid_once_and_a_closed_one_costs_nothing("snap");
}

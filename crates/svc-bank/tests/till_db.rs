#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! Somebody sells something for rupiah: their bill, the code that is paid once, and the rupiah that they read of. The pretend partner runs for real.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, text, uuid};
use crate::shop_payments_db::{Pay, has, identity, open, pay, scan};
use service_kit::json::Json;

pub fn till(k: &Kit, user: &str, id: &str, minor: &str) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.till",
        &Json::obj([
            ("id", Json::str(id)),
            ("minor", Json::str(minor)),
            ("what", Json::str("Two coffees")),
        ]),
    )
}
pub fn joins(k: &Kit, user: &str, name: &str, city: &str) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.tillShop",
        &Json::obj([("name", Json::str(name)), ("city", Json::str(city))]),
    )
}
pub fn sales(k: &Kit, user: &str) -> (bool, Vec<Json>) {
    let said = call(k, user, CUSTOMER, "bankPay.tillSales", &Json::Null).ok();
    let listed = match said.get("sales") {
        Some(Json::Array(sales)) => sales.clone(),
        _ => Vec::new(),
    };
    (said.get("checked") == Some(&Json::Bool(true)), listed)
}

#[test]
fn one_bill_is_paid_once_and_its_shop_reads_rupiah_alone() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let id = uuid();
    // Nothing is sold before the shop has a name. The same answer comes again after a lost one.
    assert_ne!(till(&k, OTHER, &id, "45000").0, 200);
    for (name, city) in [
        ("", "Ubud"),
        ("Kopi", ""),
        ("Café", "Ubud"),
        ("Kopi", "Kota Denpasar Barat"),
    ] {
        assert_ne!(joins(&k, OTHER, name, city).0, 200);
    }
    let shop = joins(&k, OTHER, "Kopi Ubud", "Ubud").ok();
    assert_eq!(joins(&k, OTHER, "Kopi Ubud", "Ubud").ok(), shop);
    let made = till(&k, OTHER, &id, "45000").ok();
    let code = text(&made, "code");
    // The answer got lost, and the phone asks again: one sale, one code. The same number for another price is refused.
    assert_eq!(text(&till(&k, OTHER, &id, "45000").ok(), "code"), code);
    assert_ne!(till(&k, OTHER, &id, "46000").0, 200);
    let (checked, open) = sales(&k, OTHER);
    assert!(checked);
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].get("arrivedMs"), Some(&Json::Null));

    let shop = scan(&k, HOLDER, &code);
    assert_eq!(text(&shop, "name"), "Simulated Kopi Ubud");
    assert_eq!(text(&shop, "minor"), "45000");
    let first = uuid();
    let bill = Pay {
        id: &first,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    assert_ne!(
        pay(
            &k,
            HOLDER,
            &shop,
            &Pay {
                debit: "242",
                ..bill
            }
        )
        .0,
        200
    );
    for _ in 0..2 {
        let receipt = pay(&k, HOLDER, &shop, &bill).ok();
        assert_eq!(text(&receipt, "stage"), "arrived");
    }
    let second = uuid();
    assert_eq!(
        pay(
            &k,
            HOLDER,
            &shop,
            &Pay {
                id: &second,
                ..bill
            }
        )
        .code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(has(&k, HOLDER), "37.57");

    // The shop has its rupiah with the customer's receipt number, and no dollars came to it or are spoken of.
    for _ in 0..2 {
        let (checked, sold) = sales(&k, OTHER);
        assert!(checked);
        assert_eq!(sold.len(), 1);
        assert_eq!(text(&sold[0], "minor"), "45000");
        assert_eq!(text(&sold[0], "receipt"), first);
        assert_ne!(sold[0].get("arrivedMs"), Some(&Json::Null));
        let words = sold[0].compact();
        assert!(!words.contains("243") && !words.contains("USD"), "{words}");
    }
    assert_eq!(has(&k, OTHER), "40");
    // Nobody else reads them, not even who paid.
    assert_eq!(sales(&k, HOLDER).1, Vec::new());
}

#[test]
fn a_frozen_seller_opens_no_code_and_still_reads_what_came() {
    let bank = PretendBank::start();
    let Some(mut k) = open(&bank) else { return };
    let shop = joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let before = till(&k, HOLDER, &uuid(), "18522").ok();
    k.door = {
        let frozen = identity(&k, true);
        k.door.with_transfers(frozen)
    };
    let late = uuid();
    assert_ne!(till(&k, HOLDER, &late, "18522").0, 200);
    assert_ne!(joins(&k, HOLDER, "Kopi Dua", "Ubud").0, 200);
    let said = call(&k, HOLDER, CUSTOMER, "bankPay.tillSales", &Json::Null).ok();
    assert_eq!(said.get("shop"), Some(&shop));
    let (checked, sold) = sales(&k, HOLDER);
    assert!(checked);
    assert_eq!(sold, vec![before]);
    // Nothing of the refused one is left to come back once the account is open again.
    k.door = {
        let free = identity(&k, false);
        k.door.with_transfers(free)
    };
    assert_eq!(sales(&k, HOLDER).1.len(), 1);
    assert_eq!(text(&till(&k, HOLDER, &late, "18522").ok(), "id"), late);
}

#[test]
fn a_shop_hears_when_nobody_can_say_and_two_shops_never_share_a_sale() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    // Two people may use the same number. Each has their own sale.
    let id = uuid();
    let numbers =
        [HOLDER, OTHER].map(|user| text(&joins(&k, user, "Kopi Satu", "Ubud").ok(), "number"));
    assert_ne!(numbers[0], numbers[1]);
    let ours = text(&till(&k, HOLDER, &id, "18522").ok(), "code");
    let theirs = text(&till(&k, OTHER, &id, "18522").ok(), "code");
    assert_ne!(ours, theirs);
    // Whoever tries both sides alone pays their own till.
    let shop = scan(&k, HOLDER, &ours);
    let paid = uuid();
    let bill = Pay {
        id: &paid,
        code: &ours,
        minor: "18522",
        debit: "100",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    drop(bank);
    // It was paid, and the partner that knows is away: then it isn't said to be open as if that were known.
    let (checked, sold) = sales(&k, HOLDER);
    assert!(!checked);
    assert_eq!(sold[0].get("arrivedMs"), Some(&Json::Null));
    for wrong in ["0", "45000.5", "-1", ""] {
        assert_ne!(till(&k, HOLDER, &uuid(), wrong).0, 200);
    }
    assert_ne!(till(&k, HOLDER, &uuid(), "18522").0, 200);
}

#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A sticker with a shop's name and somebody else's number: whoever scans it is warned before anything leaves, and the shop hears of it.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::shop_payments_db::{Pay, code_of, has, open, pay, scan};
use crate::till_db::joins;
use service_kit::json::Json;

const CAFE: &str = "Simulated Kopi Satu";
fn sticker(k: &Kit) -> String {
    let Json::Array(codes) = call(k, HOLDER, CUSTOMER, "bankPay.shopCodes", &Json::Null).ok()
    else {
        return String::new();
    };
    let one = codes
        .iter()
        .rfind(|c| text(c, "name") == CAFE && c.get("minor") == Some(&Json::Null));
    text(one.unwrap(), "code")
}
fn told(k: &Kit) -> Vec<Json> {
    k.bus
        .sent()
        .into_iter()
        .filter(|e| e.0 == "intafaced.bank.shop_number.disputed")
        .map(|e| e.2.get("payload").unwrap().clone())
        .collect()
}

#[test]
fn another_number_under_a_name_they_know_is_said_before_anything_leaves() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let (cafe, fake) = (code_of(&k, CAFE), sticker(&k));
    // Nobody has a reason to doubt either of them yet.
    assert_eq!(scan(&k, HOLDER, &fake).get("usual"), Some(&Json::Null));
    let (shop, first) = (scan(&k, HOLDER, &cafe), uuid());
    let bill = Pay {
        id: &first,
        code: &cafe,
        minor: "45000",
        debit: "243",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    let theirs = scan(&k, HOLDER, &fake);
    assert_eq!(text(&theirs, "usual"), "0001");
    assert_eq!(text(&theirs, "tail"), "0005");
    let second = uuid();
    let other = Pay {
        id: &second,
        code: &fake,
        minor: "18522",
        debit: "100",
    };
    // Also where the phone never showed it.
    assert_eq!(
        pay(&k, HOLDER, &theirs, &other).code(),
        "bank.shop_other_number"
    );
    assert_eq!(has(&k, HOLDER), "37.57");
    assert_eq!(count(&k, "SELECT count(*) FROM bank.bank_plans"), 1);
    // To somebody else it is a name like any other.
    assert_eq!(scan(&k, OTHER, &fake).get("usual"), Some(&Json::Null));
    // They asked at the till and were told that the number is right: from then on both are known.
    let sure = call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(&second)),
            ("payee", Json::str(text(&theirs, "payee"))),
            ("minor", Json::str("18522")),
            ("currency", Json::str("IDR")),
            ("debit", Json::str("100")),
            ("fee", Json::str("0")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("new")),
            ("firstMs", Json::str("now")),
            ("shopCode", Json::str(&fake)),
            ("warned", Json::str("0001")),
        ]),
    )
    .ok();
    assert_eq!(text(&sure, "stage"), "arrived");
    for code in [&cafe, &fake] {
        assert_eq!(scan(&k, HOLDER, code).get("usual"), Some(&Json::Null));
    }
    assert!(told(&k).is_empty());
}

#[test]
fn a_shop_that_joined_hears_of_a_code_with_its_name_and_another_number() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let fake = sticker(&k);
    let yours = text(&joins(&k, OTHER, "KOPI  SATU", "Jakarta").ok(), "number");
    // Also somebody who never paid there is warned.
    for _ in 0..2 {
        assert_eq!(
            text(&scan(&k, HOLDER, &fake), "usual"),
            yours[yours.len() - 4..]
        );
    }
    let said = told(&k);
    assert!(!said.is_empty());
    for one in &said {
        assert_eq!(text(one, "userId"), OTHER);
        assert_eq!(text(one, "number"), "ID0000000000005");
        assert_eq!(text(one, "yours"), yours);
        assert!(!one.compact().contains(HOLDER));
    }
    // The same name in another town is another shop.
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    assert_eq!(scan(&k, HOLDER, &fake).get("usual"), Some(&Json::Null));
}

#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! The partner's answers get lost in every way there is. Each payment still ends as paid, not paid or money back, and nothing goes twice.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::shop_days_db::{differences, looked};
use crate::shop_payments_db::{Pay, alarms, code_of, has, open, pay, scan, tick};
use crate::till_db::{joins, sales, till};
use service_kit::json::Json;

const SHOP: &str = "Warung Dua";
fn order(k: &Kit, id: &str) -> Json {
    let all = call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok();
    let rows = match all {
        Json::Array(rows) => rows,
        _ => Vec::new(),
    };
    rows.into_iter().find(|o| text(o, "id") == id).unwrap()
}
fn stage(k: &Kit, id: &str) -> String {
    text(&order(k, id), "stage")
}
fn is_open(k: &Kit) -> bool {
    let said = call(k, OTHER, CUSTOMER, "bankPay.shopsOpen", &Json::Null).ok();
    said.get("open") == Some(&Json::Bool(true))
}
/// So many milliseconds before the partner's Friday ends. On the Saturday nobody fills up its rupiah, so what is missing there has been paid.
fn nearly_midnight(k: &Kit, bank: &PretendBank, before: i64) {
    let (day, jakarta) = (86_400_000, 7 * 3_600_000);
    let now = k.door.now().0 + jakarta;
    let friday = (now + before) / day..;
    let ends = friday
        .map(|n| (n + 1) * day)
        .find(|end| (end / day) % 7 == 2);
    let ahead = ends.unwrap() - before - now;
    bank.rehearse(&["clock", &ahead.to_string()]);
}
/// Pays so many rupiah at a shop with a sticker, and gives the number of that payment.
fn pays(k: &Kit, name: &str, minor: &str, debit: &str) -> String {
    let code = code_of(k, name);
    let shop = scan(k, HOLDER, &code);
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor,
        debit,
    };
    let _unsure = pay(k, HOLDER, &shop, &bill);
    id
}
pub fn waited(k: &Kit, id: &str) {
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET due_ms=due_ms-21000 WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
}
fn elsewhere(k: &Kit, id: &str) -> Json {
    call(
        k,
        HOLDER,
        CUSTOMER,
        "bankPay.shopElsewhere",
        &Json::obj([("id", Json::str(id))]),
    )
    .ok()
}

#[test]
fn an_answer_lost_before_midnight_is_found_after_it_and_paid_once() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    nearly_midnight(&k, &bank, 10_000);
    bank.rehearse(&["lose", "submit", "1"]);
    let id = pays(&k, SHOP, "97500", "527");
    assert_eq!(stage(&k, &id), "submitting");
    assert!(is_open(&k), "one unknown stops nobody");
    bank.rehearse(&["clock", "20000"]);
    for _ in 0..3 {
        tick(&k);
        assert_eq!(stage(&k, &id), "arrived");
        assert_eq!(has(&k, HOLDER), "34.73");
    }
    assert_eq!(count(&k, "SELECT count(*) FROM bank.bank_orders"), 1);
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.partner_moves WHERE key LIKE '%:pay'"
        ),
        1
    );
    let rail = call(&k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    assert_eq!(text(&rail, "balance"), "49902500");
}

/// A partner whose numbers are good for a day would pay the same number again tomorrow. So we look, on the day it went there, and send nothing twice.
#[test]
fn where_a_number_is_only_good_for_a_day_nothing_is_sent_again() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    bank.rehearse(&["daily"]);
    nearly_midnight(&k, &bank, 90_000);
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "18522").ok(), "code");
    let (shop, sold) = (scan(&k, HOLDER, &code), uuid());
    let bill = Pay {
        id: &sold,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    assert!(sales(&k, OTHER).0);
    bank.rehearse(&["lose", "submit", "1"]);
    let went = pays(&k, SHOP, "97500", "527");
    bank.rehearse(&["lose", "refund", "1"]);
    let back = Json::obj([
        ("id", Json::str(uuid())),
        ("sale", Json::str(&sale)),
        ("minor", Json::str("18522")),
    ]);
    call(&k, OTHER, CUSTOMER, "bankPay.tillRefund", &back).ok();
    bank.rehearse(&["clock", "100000"]);
    // This one never got there. Nobody can know that, so it isn't sent again either.
    bank.rehearse(&["deaf", "submit", "1"]);
    let never = pays(&k, SHOP, "37044", "200");
    let left = || {
        let rail = call(&k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
        text(&rail, "balance")
    };
    for _ in 0..3 {
        k.db.client()
            .execute("UPDATE bank.shop_refunds SET retry_ms=0", &[])
            .unwrap();
        tick(&k);
        assert_eq!(stage(&k, &went), "arrived");
        assert_eq!(stage(&k, &never), "review");
        assert_eq!(
            (left(), has(&k, HOLDER)),
            ("49902500".into(), "32.73".into())
        );
    }
}

#[test]
fn two_unknowns_stop_new_payments_until_each_has_its_own_end() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    // One is refused and one never arrives. Of both, nobody hears.
    bank.rehearse(&["lose", "submit", "1"]);
    let refused = pays(&k, "Toko Empat", "25000", "135");
    assert!(is_open(&k));
    bank.rehearse(&["deaf", "submit", "1"]);
    let never = pays(&k, SHOP, "50000", "270");
    assert!(!is_open(&k));
    assert_eq!(
        alarms(&k)
            .iter()
            .map(|a| text(a, "kind"))
            .collect::<Vec<_>>(),
        ["silence"]
    );
    let before = has(&k, HOLDER);
    let code = code_of(&k, SHOP);
    let (theirs, id) = (scan(&k, OTHER, &code), uuid());
    let next = Pay {
        id: &id,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    assert_eq!(pay(&k, OTHER, &theirs, &next).code(), "bank.shop_not_now");
    assert_eq!((has(&k, HOLDER), has(&k, OTHER)), (before, "40".into()));

    tick(&k);
    assert_eq!(stage(&k, &refused), "stopped");
    assert_eq!(stage(&k, &never), "arrived");
    assert_eq!(has(&k, HOLDER), "37.3");
    assert!(is_open(&k));
    assert_eq!(pay(&k, OTHER, &theirs, &next).0, 200);

    // It answers nothing at all: phones hear it before anybody scans, and again when it is back.
    bank.rehearse(&["silent", "600"]);
    tick(&k);
    assert!(!is_open(&k));
    bank.rehearse(&["over"]);
    tick(&k);
    assert!(is_open(&k));
}

#[test]
fn who_paid_another_way_has_their_dollars_back_whatever_became_of_it() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    // It did reach the shop.
    bank.rehearse(&["lose", "submit", "1"]);
    let went = pays(&k, SHOP, "50000", "270");
    // Not before there is a doubt.
    elsewhere(&k, &went);
    assert_eq!(order(&k, &went).get("elsewhere"), None);
    waited(&k, &went);
    bank.rehearse(&["lose", "submit", "1"]);
    let lost = pays(&k, SHOP, "60000", "324");
    waited(&k, &lost);
    assert_eq!(order(&k, &lost).get("inDoubt"), Some(&Json::Bool(true)));
    for _ in 0..2 {
        let said = elsewhere(&k, &lost);
        assert_eq!(text(&said, "stage"), "arrived");
        assert_eq!(text(&said, "backCents"), "324");
        tick(&k);
    }
    assert!(alarms(&k).iter().any(|a| text(a, "kind") == "paid_twice"));
    // The other one was settled by the timer before they said it. They had been told that they would get it back, so they do.
    assert_eq!(stage(&k, &went), "arrived");
    assert_eq!(has(&k, HOLDER), "37.3");
    assert_eq!(order(&k, &went).get("inDoubt"), Some(&Json::Bool(true)));
    for _ in 0..2 {
        assert_eq!(text(&elsewhere(&k, &went), "backCents"), "270");
        assert_eq!(has(&k, HOLDER), "40");
    }

    // The shop gave nothing back, and their list doesn't say that it did.
    let said = call(&k, HOLDER, CUSTOMER, "spending.list", &Json::Null).ok();
    let rows = match said.get("rows") {
        Some(Json::Array(rows)) => rows.as_slice(),
        _ => &[],
    };
    assert_eq!(rows.len(), 2);
    for row in rows {
        let told = ["kind", "stage", "undone"].map(|key| text(row, key));
        assert_eq!(told, ["shop", "returned", "elsewhere"]);
    }

    // It never reached the shop: called off there, so it can't arrive later either.
    bank.rehearse(&["deaf", "submit", "1"]);
    let never = pays(&k, SHOP, "70000", "378");
    waited(&k, &never);
    assert_eq!(text(&elsewhere(&k, &never), "stage"), "cancelled");
    tick(&k);
    assert_eq!(has(&k, HOLDER), "40");
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.partner_moves WHERE key LIKE '%:refund:elsewhere'"
        ),
        2
    );
}

#[test]
fn a_partner_that_lost_its_book_is_sent_nothing_again() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let first = pays(&k, SHOP, "18522", "100");
    assert_eq!(stage(&k, &first), "arrived");
    bank.rehearse(&["lose", "submit", "1"]);
    let second = pays(&k, SHOP, "37044", "200");
    bank.rehearse(&["forget"]);
    for _ in 0..2 {
        tick(&k);
        assert_eq!(stage(&k, &second), "review");
    }
    assert_eq!(has(&k, HOLDER), "37");
}

/// Catches: a double payment that rings for ever, because nothing ever said that the shop had given the rupiah back.
#[test]
fn a_payment_made_twice_is_over_once_the_shop_gave_all_of_it_back() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "18522").ok(), "code");
    let (shop, id) = (scan(&k, HOLDER, &code), uuid());
    bank.rehearse(&["lose", "submit", "1"]);
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    let _unsure = pay(&k, HOLDER, &shop, &bill);
    waited(&k, &id);
    assert_eq!(text(&elsewhere(&k, &id), "stage"), "arrived");
    let twice = || {
        alarms(&k)
            .iter()
            .filter(|a| text(a, "kind") == "paid_twice")
            .map(|a| a.get("endedAt") == Some(&Json::Null))
            .collect::<Vec<_>>()
    };
    assert_eq!(twice(), [true]);
    assert!(sales(&k, OTHER).0, "the shop reads that it was paid");
    for (part, open) in [("10000", true), ("8522", false)] {
        let back = Json::obj([
            ("id", Json::str(uuid())),
            ("sale", Json::str(&sale)),
            ("minor", Json::str(part)),
        ]);
        let said = call(&k, OTHER, CUSTOMER, "bankPay.tillRefund", &back).ok();
        assert_eq!(text(&said, "state"), "done");
        // Each later look at the payment says the same, and raises nothing anew.
        elsewhere(&k, &id);
        tick(&k);
        assert_eq!(twice(), [open]);
    }
}

/// Catches: one doubt for every partner. Where a payment takes 68 seconds, everybody would be told to pay another way, and pay twice.
#[test]
fn a_slow_partner_is_doubted_only_after_its_own_time() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    bank.rehearse(&["slow", "68", "90"]);
    let slow = pays(&k, SHOP, "50000", "270");
    assert_eq!(stage(&k, &slow), "on_way");
    // 21 seconds, three times.
    waited(&k, &slow);
    waited(&k, &slow);
    waited(&k, &slow);
    assert_eq!(order(&k, &slow).get("inDoubt"), None);
    elsewhere(&k, &slow);
    assert_eq!(order(&k, &slow).get("elsewhere"), None);
    // Its rupiah have left the partner already, and nobody is rung for that.
    bank.rehearse(&["clock", "61000"]);
    looked(&k);
    assert_eq!(differences(&k), Vec::<String>::new());
    bank.rehearse(&["clock", "8000"]);
    tick(&k);
    assert_eq!(stage(&k, &slow), "arrived");
    assert_eq!(order(&k, &slow).get("inDoubt"), None);

    // The next one takes longer than it may.
    let late = pays(&k, SHOP, "60000", "324");
    for _ in 0..5 {
        waited(&k, &late);
    }
    assert_eq!(order(&k, &late).get("inDoubt"), Some(&Json::Bool(true)));

    // One that would have people wait for longer than that pays nobody.
    bank.rehearse(&["slow", "68", "301"]);
    let never = pays(&k, SHOP, "70000", "378");
    assert_eq!(
        count(
            &k,
            &format!("SELECT count(*) FROM bank.bank_plans WHERE id='{never}'")
        ),
        0
    );
}

/// Catches: a payment that the partner takes back after the yes, and dollars that stay away or a day that never closes.
#[test]
fn what_comes_back_after_it_arrived_is_back_with_the_customer_and_explained() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let id = pays(&k, SHOP, "50000", "270");
    assert_eq!(stage(&k, &id), "arrived");
    assert_eq!(has(&k, HOLDER), "37.3");
    bank.rehearse(&["back", &id]);
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    for _ in 0..2 {
        tick(&k);
        assert_eq!(stage(&k, &id), "returned");
        assert_eq!(has(&k, HOLDER), "40");
    }
    bank.rehearse(&["clock", "61000"]);
    looked(&k);
    assert_eq!(differences(&k), Vec::<String>::new());
}

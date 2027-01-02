#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A shop gives a sale back in parts. The pretend partner runs for real and loses the answer to the second one.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::our_part_db::unexplained;
use crate::shop_days_db::{differences, looked};
use crate::shop_payments_db::{Pay, has, open, pay, scan, tick};
use crate::till_db::{joins, sales, till};
use service_kit::json::Json;

fn refund(k: &Kit, user: &str, id: &str, sale: &str, minor: &str) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.tillRefund",
        &Json::obj([
            ("id", Json::str(id)),
            ("sale", Json::str(sale)),
            ("minor", Json::str(minor)),
        ]),
    )
}
fn refunded(k: &Kit) -> String {
    text(sales(k, OTHER).1.first().unwrap(), "refunded")
}
/// What the customer reads of their payment in Activity: how far it is, and the cents that are gone.
fn activity(k: &Kit) -> (String, String) {
    let said = call(k, HOLDER, CUSTOMER, "spending.list", &Json::Null).ok();
    let Some(Json::Array(rows)) = said.get("rows") else {
        return Default::default();
    };
    let row = rows.first().unwrap();
    assert_eq!(text(row, "kind"), "shop", "it isn't called a bank transfer");
    (text(row, "stage"), text(row, "gone"))
}
/// How the day's statement names each change: what was paid, and every part that came back. Over midnight that is two days.
fn statement(k: &Kit) -> Vec<(String, String)> {
    let mut said = Vec::new();
    for day in k.db.client().query("SELECT DISTINCT to_char(to_timestamp(moved_at_ms/1000.0) AT TIME ZONE 'UTC','YYYY-MM-DD') FROM bank.partner_moves WHERE from_user=$1 OR to_user=$1 ORDER BY 1", &[&HOLDER]).unwrap() {
        let day = call(k, HOLDER, CUSTOMER, "spendingDay", &Json::obj([("day", Json::str(day.get::<_, String>(0)))])).ok();
        let Some(Json::Array(rows)) = day.get("changes") else { continue };
        said.extend(rows.iter().filter(|r| text(r, "kind") != "came").map(|r| (text(r, "kind"), text(r, "amount"))));
    }
    said
}

#[test]
fn a_sale_goes_back_in_two_parts_once_each_and_the_customer_has_their_own_dollars() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "300000").ok(), "code");
    let first = uuid();
    assert_eq!(
        refund(&k, OTHER, &first, &sale, "100000").code(),
        "bank.shop_refund_refused",
        "nobody has paid it yet"
    );
    let shop = scan(&k, HOLDER, &code);
    let paid = uuid();
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "300000",
        debit: "1620",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    assert_eq!(has(&k, HOLDER), "23.8");
    assert!(sales(&k, OTHER).0);

    // Pressed twice, it is one refund. Nobody else gives it back, and no other amount goes under its number.
    for _ in 0..2 {
        let said = refund(&k, OTHER, &first, &sale, "100000").ok();
        assert_eq!(text(&said, "state"), "done");
        assert_eq!(has(&k, HOLDER), "29.2");
    }
    assert_ne!(refund(&k, OTHER, &first, &sale, "100001").0, 200);
    assert_ne!(refund(&k, HOLDER, &uuid(), &sale, "1000").0, 200);
    assert_eq!(activity(&k), ("partly_returned".into(), "1080".into()));

    // The partner has the rupiah back and its answer gets lost: nobody knows, nobody is given dollars, and the rest can't go twice.
    bank.rehearse(&["lose", "refund", "1"]);
    let second = uuid();
    let said = refund(&k, OTHER, &second, &sale, "200000").ok();
    assert_eq!(text(&said, "state"), "checking");
    assert_eq!(
        (has(&k, HOLDER), refunded(&k)),
        ("29.2".into(), "100000".into())
    );
    assert_eq!(
        refund(&k, OTHER, &uuid(), &sale, "200000").code(),
        "bank.shop_refund_refused"
    );
    for _ in 0..2 {
        k.db.client()
            .execute("UPDATE bank.shop_refunds SET retry_ms=0", &[])
            .unwrap();
        tick(&k);
        assert_eq!(
            (has(&k, HOLDER), refunded(&k)),
            ("40".into(), "300000".into())
        );
    }
    let again = refund(&k, OTHER, &second, &sale, "200000").ok();
    assert_eq!(text(&again, "state"), "done");
    assert_eq!(activity(&k), ("returned".into(), "0".into()));
    let named = [
        ("shop_aside", "-16.2"),
        ("shop_back", "5.4"),
        ("shop_back", "10.8"),
    ];
    assert_eq!(
        statement(&k),
        named.map(|(kind, n)| (kind.to_owned(), n.to_owned()))
    );
    assert_eq!(
        refund(&k, OTHER, &uuid(), &sale, "1").code(),
        "bank.shop_refund_refused"
    );
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_refunds"), 2);
    // The partner has every rupiah again that it paid out.
    tick(&k);
    let rail = call(&k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    assert_eq!(text(&rail, "balance"), "50000000");
}

#[test]
fn two_refunds_at_once_never_give_back_more_than_the_sale() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "18522").ok(), "code");
    let shop = scan(&k, HOLDER, &code);
    let paid = uuid();
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    assert!(sales(&k, OTHER).0);
    let went = std::thread::scope(|s| {
        let both = [(); 2].map(|()| s.spawn(|| refund(&k, OTHER, &uuid(), &sale, "18522").0));
        both.into_iter()
            .map(|t| t.join().unwrap())
            .filter(|status| *status == 200)
            .count()
    });
    assert_eq!(went, 1);
    assert_eq!(
        (has(&k, HOLDER), refunded(&k)),
        ("40".into(), "18522".into())
    );
    // After seven days it is no longer given back at the old rate.
    k.db.client()
        .execute(
            "UPDATE bank.till_sales SET arrived_ms=arrived_ms-691200000",
            &[],
        )
        .unwrap();
    k.db.client()
        .execute("DELETE FROM bank.shop_refunds", &[])
        .unwrap();
    assert_eq!(
        refund(&k, OTHER, &uuid(), &sale, "1000").code(),
        "bank.shop_refund_refused"
    );
}

/// Catches: a sale that the partner takes back after the shop gave a part of it back, and a guest who gets that part twice.
#[test]
fn a_sale_taken_back_after_a_part_brings_the_guest_only_what_is_left() {
    for is_lost in [false, true] {
        let bank = PretendBank::start();
        let Some(k) = open(&bank) else { return };
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        // Something else that was paid lies there too, so one dollar is gone for good.
        let (first, its) = (uuid(), uuid());
        let code = text(&till(&k, OTHER, &first, "18522").ok(), "code");
        let bill = Pay {
            id: &its,
            code: &code,
            minor: "18522",
            debit: "100",
        };
        pay(&k, HOLDER, &scan(&k, HOLDER, &code), &bill).ok();
        let (sale, paid) = (uuid(), uuid());
        let code = text(&till(&k, OTHER, &sale, "300000").ok(), "code");
        let shop = scan(&k, HOLDER, &code);
        let bill = Pay {
            id: &paid,
            code: &code,
            minor: "300000",
            debit: "1620",
        };
        pay(&k, HOLDER, &shop, &bill).ok();
        assert!(sales(&k, OTHER).0);
        // The partner gave the part back. Once nobody hears that, and it is still open when the whole sale comes back.
        if is_lost {
            bank.rehearse(&["lose", "refund", "1"]);
        }
        let part = refund(&k, OTHER, &uuid(), &sale, "100000").ok();
        let (state, now) = if is_lost {
            ("checking", "22.8")
        } else {
            ("done", "28.2")
        };
        assert_eq!((&*text(&part, "state"), &*has(&k, HOLDER)), (state, now));
        bank.rehearse(&["back", &paid]);
        for _ in 0..3 {
            k.db.client()
                .batch_execute(
                    "UPDATE bank.bank_orders SET retry_ms=0; UPDATE bank.shop_refunds SET retry_ms=0",
                )
                .unwrap();
            tick(&k);
        }
        assert_eq!(has(&k, HOLDER), "39", "what they paid, and not a cent more");
        assert_eq!(activity(&k), ("returned".into(), "0".into()));
        assert_eq!(
            refund(&k, OTHER, &uuid(), &sale, "1000").code(),
            "bank.shop_refund_refused",
            "nothing of it is left"
        );
        // Both books say the same, and so does everybody's part of it.
        bank.rehearse(&["clock", "61000"]);
        looked(&k);
        assert_eq!(differences(&k), Vec::<String>::new());
        assert_eq!(unexplained(&k), []);
    }
}

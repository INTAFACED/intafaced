#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A shop gives a sale back in parts. The pretend partner runs for real and loses the answer to the second one.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::our_part_db::unexplained;
use crate::shop_alarms_db::{kinds, rings, says};
use crate::shop_days_db::{differences, looked};
use crate::shop_payments_db::{Pay, has, open, pay, scan, tick};
use crate::till_days_db::stands;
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
    for goes_wrong in [None, Some("lose"), Some("deaf")] {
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
        // The partner gives the part back and we hear it, or it does and nobody hears that, or it never hears of it.
        if let Some(what) = goes_wrong {
            bank.rehearse(&[what, "refund", "1"]);
        }
        let part = refund(&k, OTHER, &uuid(), &sale, "100000").ok();
        let (state, now) = if goes_wrong.is_some() {
            ("checking", "22.8")
        } else {
            ("done", "28.2")
        };
        assert_eq!((&*text(&part, "state"), &*has(&k, HOLDER)), (state, now));
        bank.rehearse(&["back", &paid]);
        // The refund has no answer for as long as it likes. The guest has all of it, and its answer changes nothing.
        let refunds_come = |at: i64| {
            k.db.client()
                .execute("UPDATE bank.shop_refunds SET retry_ms=$1", &[&at])
                .unwrap();
        };
        refunds_come(i64::MAX);
        tick(&k);
        assert_eq!(has(&k, HOLDER), "39", "{goes_wrong:?}: nothing waits");
        for _ in 0..2 {
            refunds_come(0);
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
        // And the shop has the first sale left, whether the partner gave the part back or took all of it.
        let [back, reversed] = match goes_wrong {
            Some("deaf") => ["0", "300000"],
            _ => ["100000", "200000"],
        };
        assert_eq!(stands(&k), ["318522", back, reversed, "18522", "18522"]);
    }
}

/// A practice shop whose sales come back by themselves (`comes-back.mjs`), for somebody who tries this from Spending: nobody calls anything up at the partner.
#[test]
fn a_sale_at_the_shop_that_comes_back_brings_spending_exactly_the_rest() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Warung Kembali", "Ubud").ok();
    let before = has(&k, HOLDER);
    let (sale, paid) = (uuid(), uuid());
    let code = text(&till(&k, OTHER, &sale, "300000").ok(), "code");
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "300000",
        debit: "1620",
    };
    pay(&k, HOLDER, &scan(&k, HOLDER, &code), &bill).ok();
    assert!(sales(&k, OTHER).0);
    let part = refund(&k, OTHER, &uuid(), &sale, "100000").ok();
    assert_eq!(text(&part, "state"), "done");
    bank.rehearse(&["clock", "240000"]);
    looked(&k);
    assert_eq!(activity(&k).0, "partly_returned", "it isn't time yet");
    bank.rehearse(&["clock", "61000"]);
    for _ in 0..3 {
        looked(&k);
    }
    assert_eq!(
        (has(&k, HOLDER), activity(&k)),
        (before, ("returned".into(), "0".into()))
    );
    bank.rehearse(&["clock", "61000"]);
    looked(&k);
    assert_eq!(differences(&k), Vec::<String>::new());
    assert_eq!(unexplained(&k), []);
}

/// Catches: an alarm that rings for good and can't be settled, because svc-bank stopped right between the partner's answer and the end of its alarm.
#[test]
fn a_refund_that_has_its_answer_rings_no_more_wherever_it_stopped() {
    for (what, before) in [
        ("shop_alarms", "ended_ms"),
        ("shop_refunds", "gave_ms,refused_ms"),
    ] {
        let bank = PretendBank::start();
        let Some(k) = open(&bank) else { return };
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        let (sale, paid) = (uuid(), uuid());
        let code = text(&till(&k, OTHER, &sale, "300000").ok(), "code");
        let bill = Pay {
            id: &paid,
            code: &code,
            minor: "300000",
            debit: "1620",
        };
        pay(&k, HOLDER, &scan(&k, HOLDER, &code), &bill).ok();
        assert!(sales(&k, OTHER).0);
        bank.rehearse(&["lose", "refund", "1"]);
        refund(&k, OTHER, &uuid(), &sale, "100000").ok();
        bank.rehearse(&["deaf", "refund_lookup", "1"]);
        let sql = |text: &str| k.db.client().batch_execute(text).unwrap();
        let round = || {
            sql("UPDATE bank.shop_refunds SET retry_ms=0");
            let _stops = k.door.run_bank_orders();
        };
        sql("UPDATE bank.shop_refunds SET made_ms=made_ms-3600001");
        round();
        assert_eq!(kinds(&k), ["refund_open"]);
        sql(&format!(
            "CREATE FUNCTION bank.stops() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'stopped'; END $$;
             CREATE TRIGGER stops BEFORE UPDATE OF {before} ON bank.{what} FOR EACH ROW EXECUTE FUNCTION bank.stops();"
        ));
        round();
        sql(&format!("DROP TRIGGER stops ON bank.{what}"));
        for _ in 0..2 {
            round();
        }
        assert_eq!(kinds(&k), Vec::<String>::new(), "{what}");
        assert_eq!(has(&k, HOLDER), "29.2");
    }
}

/// Catches: a refund that the partner never says anything about, with nobody who can end it; and dollars that go twice, or a lie about the statement.
#[test]
fn a_refund_without_an_answer_is_settled_once_by_somebody_who_read_the_statement() {
    const WHY: &str = "Read in the partner's statement of today.";
    for (arrives, gave) in [(true, true), (false, false)] {
        let bank = PretendBank::start();
        let Some(k) = open(&bank) else { return };
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        let (sale, paid, part) = (uuid(), uuid(), uuid());
        let code = text(&till(&k, OTHER, &sale, "300000").ok(), "code");
        let bill = Pay {
            id: &paid,
            code: &code,
            minor: "300000",
            debit: "1620",
        };
        pay(&k, HOLDER, &scan(&k, HOLDER, &code), &bill).ok();
        assert!(sales(&k, OTHER).0);
        bank.rehearse(&[if arrives { "lose" } else { "deaf" }, "refund", "1"]);
        refund(&k, OTHER, &part, &sale, "100000").ok();
        bank.rehearse(&["deaf", "refund_lookup", "1000"]);
        let round = || {
            k.db.client()
                .batch_execute(
                    "UPDATE bank.bank_orders SET retry_ms=0; UPDATE bank.shop_refunds SET retry_ms=0",
                )
                .unwrap();
            let _no_answer = k.door.run_bank_orders();
        };
        round();
        assert_eq!(kinds(&k), Vec::<String>::new(), "not within the hour");
        k.db.client()
            .execute("UPDATE bank.shop_refunds SET made_ms=made_ms-3600001", &[])
            .unwrap();
        round();
        round();
        assert_eq!(kinds(&k), ["refund_open"]);
        let alarm = rings(&k).first().unwrap().0.clone();
        let answers = |gave: Option<bool>| {
            let mut said = Json::obj([
                ("id", Json::str(&alarm)),
                ("settled", Json::Bool(true)),
                ("reason", Json::str(WHY)),
            ]);
            if let (Some(gave), Json::Object(fields)) = (gave, &mut said) {
                fields.push(("gave".to_owned(), Json::Bool(gave)));
            }
            call(&k, HOLDER, &["admin:write"], "ops.settleShopAlarm", &said)
        };
        // Only settled isn't an answer, and nobody says no to what stands in the statement.
        assert_eq!(answers(None).code(), "bank.shop_refund_unclear");
        assert_eq!(
            says(&k, &["admin:write"], &alarm, false, WHY).code(),
            "bank.shop_refund_unclear"
        );
        if arrives {
            assert_eq!(answers(Some(false)).code(), "bank.shop_refund_unclear");
        }
        assert_eq!(has(&k, HOLDER), "23.8");
        for _ in 0..2 {
            let said = answers(Some(gave)).ok();
            assert_eq!(text(&said, "ends"), "none");
            assert!(text(&said, "settledWhy").ends_with(WHY));
            round();
            assert_eq!(has(&k, HOLDER), if gave { "29.2" } else { "23.8" });
        }
        // The other word comes too late.
        answers(Some(!gave)).ok();
        bank.rehearse(&["deaf", "refund_lookup", "0"]);
        for _ in 0..2 {
            tick(&k);
        }
        assert_eq!(kinds(&k), Vec::<String>::new());
        assert_eq!(has(&k, HOLDER), if gave { "29.2" } else { "23.8" });
        // What is left of the sale can still go back, and no more.
        let left = if gave { "200000" } else { "300000" };
        refund(&k, OTHER, &uuid(), &sale, left).ok();
        assert_eq!(has(&k, HOLDER), "40");
        bank.rehearse(&["clock", "61000"]);
        looked(&k);
        assert_eq!(differences(&k), Vec::<String>::new());
    }
}

/// Catches: a wrong "no" about a refund that nobody can take back, so the shop's rupiah are gone and the guest never gets their dollars; or gets them twice.
#[test]
fn a_no_that_the_statement_contradicts_later_is_taken_back_once() {
    for then in [
        "nothing",
        "the rest is given back",
        "the sale is taken back",
        "it was taken back before this was written down",
    ] {
        let bank = PretendBank::start();
        let Some(k) = open(&bank) else { return };
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        let (sale, paid, part) = (uuid(), uuid(), uuid());
        let code = text(&till(&k, OTHER, &sale, "300000").ok(), "code");
        let bill = Pay {
            id: &paid,
            code: &code,
            minor: "300000",
            debit: "1620",
        };
        pay(&k, HOLDER, &scan(&k, HOLDER, &code), &bill).ok();
        assert!(sales(&k, OTHER).0);
        bank.rehearse(&["lose", "refund", "1"]);
        refund(&k, OTHER, &part, &sale, "100000").ok();
        bank.rehearse(&["deaf", "refund_lookup", "1000"]);
        let sql = |text: &str| k.db.client().batch_execute(text).unwrap();
        sql("UPDATE bank.shop_refunds SET made_ms=made_ms-3600001,retry_ms=0");
        let _no_answer = k.door.run_bank_orders();
        assert_eq!(kinds(&k), ["refund_open"]);
        // The statement is late: nothing of it is there yet when somebody reads it.
        sql("DELETE FROM bank.shop_lines; UPDATE bank.shop_days SET checked_ms=9000000000000");
        let said = Json::obj([
            ("id", Json::str(&rings(&k).first().unwrap().0)),
            ("settled", Json::Bool(true)),
            (
                "reason",
                Json::str("Read in the partner's statement of today."),
            ),
            ("gave", Json::Bool(false)),
        ]);
        call(&k, HOLDER, &["admin:write"], "ops.settleShopAlarm", &said).ok();
        bank.rehearse(&["deaf", "refund_lookup", "0"]);
        match then {
            "the rest is given back" => {
                refund(&k, OTHER, &uuid(), &sale, "200000").ok();
            }
            "the sale is taken back" | "it was taken back before this was written down" => {
                bank.rehearse(&["back", &paid]);
            }
            _ => {}
        }
        // On a slow machine one round can pass without the partner's answer.
        for _ in 0..3 {
            tick(&k);
        }
        let (before, after) = match then {
            "the rest is given back" => ("34.6", "40"),
            "the sale is taken back" | "it was taken back before this was written down" => {
                ("40", "40")
            }
            _ => ("23.8", "29.2"),
        };
        assert_eq!(has(&k, HOLDER), before, "{then}");
        if then == "it was taken back before this was written down" {
            sql("UPDATE bank.shop_payments SET came_ms=NULL");
        }
        bank.rehearse(&["clock", "61000"]);
        for _ in 0..3 {
            looked(&k);
            sql("UPDATE bank.shop_refunds SET retry_ms=0");
            tick(&k);
        }
        assert_eq!(has(&k, HOLDER), after, "{then}");
        assert_eq!(
            text(&refund(&k, OTHER, &part, &sale, "100000").ok(), "state"),
            "done"
        );
        looked(&k);
        assert_eq!(differences(&k), Vec::<String>::new(), "{then}");
        assert_eq!(kinds(&k), Vec::<String>::new(), "{then}");
        assert_eq!(unexplained(&k), [], "{then}");
    }
}

#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A cashier typed too much and asks the owner for the refund. The owner hears of it, says no or gives it back, and it goes back once.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::shop_payments_db::{Pay, has, open, pay, scan};
use crate::till_db::{joins, sales, till};
use service_kit::json::Json;

fn ask(k: &Kit, user: &str, path: &str, fields: &[(&str, &str)]) -> Answer {
    let input = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)));
    call(k, user, CUSTOMER, path, &Json::Object(input.collect()))
}
fn asks(said: &Json) -> Vec<Json> {
    match said.get("asks") {
        Some(Json::Array(all)) => all.clone(),
        // Neither none nor one, so that no test takes it for an answer.
        _ => vec![Json::Null; 2],
    }
}
fn home(k: &Kit, user: &str) -> Json {
    call(k, user, CUSTOMER, "bankPay.tillAsks", &Json::Null).ok()
}
fn at_till(k: &Kit, user: &str) -> Vec<Json> {
    asks(&call(k, user, CUSTOMER, "bankPay.tillSales", &Json::Null).ok())
}
fn told(k: &Kit) -> Vec<Json> {
    k.bus
        .sent()
        .into_iter()
        .filter(|e| e.0 == "intafaced.bank.shop_refund.requested")
        .map(|e| e.2.get("payload").unwrap().clone())
        .collect()
}

#[test]
fn a_cashier_asks_and_only_the_owner_gives_it_back_once() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    assert_eq!(home(&k, HOLDER).get("sells"), Some(&Json::Bool(false)));
    let made = uuid();
    let hire = [("id", made.as_str()), ("name", "Made"), ("pin", "482913")];
    ask(&k, HOLDER, "bankPay.tillHire", &hire).ok();
    let enter = [("staff", made.as_str()), ("pin", "482913")];
    ask(&k, OTHER, "bankPay.tillEnter", &enter).ok();

    let (sale, first, second) = (uuid(), uuid(), uuid());
    let code = text(&till(&k, OTHER, &sale, "45000").ok(), "code");
    let wants = |id: &str, minor: &str| {
        ask(
            &k,
            OTHER,
            "bankPay.tillAsk",
            &[("id", id), ("sale", &sale), ("minor", minor)],
        )
    };
    assert_eq!(
        wants(&first, "40500").code(),
        "bank.shop_refund_refused",
        "nobody has paid it yet"
    );
    let (shop, paid) = (scan(&k, HOLDER, &code), uuid());
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    pay(&k, HOLDER, &shop, &bill).ok();
    assert!(sales(&k, OTHER).0);
    let before = has(&k, HOLDER);

    assert_eq!(wants(&first, "45001").code(), "bank.shop_refund_refused");
    // The answer got lost, and the phone asks again.
    for _ in 0..2 {
        wants(&first, "40500").ok();
    }
    assert_ne!(
        wants(&first, "40000").0,
        200,
        "the same number is the same ask"
    );
    assert_eq!(wants(&second, "40500").code(), "bank.shop_refund_refused");
    // Asking moves nothing, and the cashier can neither give it back nor answer for the owner.
    let back = [("id", first.as_str()), ("sale", &sale), ("minor", "40500")];
    assert_ne!(ask(&k, OTHER, "bankPay.tillRefund", &back).0, 200);
    assert_ne!(
        ask(&k, OTHER, "bankPay.tillAskNo", &[("id", &first)]).0,
        200
    );
    assert_ne!(ask(&k, HOLDER, "bankPay.tillAsk", &back).0, 200);
    assert_eq!(has(&k, HOLDER), before);

    // The owner reads it on Home and at the till, and their phone is told. Nobody else reads it.
    let said = home(&k, HOLDER);
    assert_eq!(said.get("sells"), Some(&Json::Bool(true)));
    for one in [&asks(&said), &at_till(&k, HOLDER), &at_till(&k, OTHER)] {
        assert_eq!(one.len(), 1);
        assert_eq!(
            [text(&one[0], "id"), text(&one[0], "sale")],
            [first.clone(), sale.clone()]
        );
        assert_eq!(text(&one[0], "minor"), "40500");
        assert_eq!(text(&one[0], "by"), "Made");
    }
    assert!(asks(&home(&k, OTHER)).is_empty());
    let heard = told(&k);
    assert!(!heard.is_empty());
    for one in &heard {
        assert_eq!(text(one, "userId"), HOLDER);
        assert_eq!(text(one, "askId"), first);
        assert_eq!(text(one, "amount"), "Rp 40,500");
    }

    // A no: nothing moves, and the cashier reads it.
    for _ in 0..2 {
        ask(&k, HOLDER, "bankPay.tillAskNo", &[("id", &first)]).ok();
    }
    assert!(asks(&home(&k, HOLDER)).is_empty());
    assert!(at_till(&k, HOLDER).is_empty());
    assert_eq!(at_till(&k, OTHER)[0].get("no"), Some(&Json::Bool(true)));
    assert_eq!(has(&k, HOLDER), before);

    // Asked once more, and a yes on two devices gives back once. The partner has done the first when its answer gets lost, as it also does
    // on a machine too busy to hear it within two seconds (#23465). So nobody says "done" yet, and no dollars move.
    wants(&second, "40500").ok();
    let yes = [("id", second.as_str()), ("sale", &sale), ("minor", "40500")];
    let gives = || text(&ask(&k, HOLDER, "bankPay.tillRefund", &yes).ok(), "state");
    bank.rehearse(&["lose", "refund", "1"]);
    assert_eq!(gives(), "checking");
    assert_eq!(has(&k, HOLDER), before);
    assert!(asks(&home(&k, HOLDER)).is_empty());
    // The next yes finds out. Another answer may come too late there too, so it is pressed a few times, and never forever.
    assert!((0..5).any(|_| gives() == "done"), "it never came to an end");
    assert_eq!(
        (before.as_str(), has(&k, HOLDER).as_str()),
        ("37.57", "39.75")
    );
    // Once it is done, it stays done, and one more yes gives nothing more.
    assert_eq!(gives(), "done");
    assert_eq!(has(&k, HOLDER), "39.75");
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_refunds"), 1);
    let sold = sales(&k, OTHER).1;
    assert_eq!(text(&sold[0], "refunded"), "40500");
    assert!(asks(&home(&k, HOLDER)).is_empty());
    assert!(at_till(&k, OTHER).is_empty());
    let third = uuid();
    assert_eq!(
        wants(&third, "4501").code(),
        "bank.shop_refund_refused",
        "only 4,500 are left"
    );
}

#[test]
fn a_cashier_asks_for_cash_out_of_the_drawer_too() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let made = uuid();
    let hire = [("id", made.as_str()), ("name", "Made"), ("pin", "482913")];
    ask(&k, HOLDER, "bankPay.tillHire", &hire).ok();
    let enter = [("staff", made.as_str()), ("pin", "482913")];
    ask(&k, OTHER, "bankPay.tillEnter", &enter).ok();
    let (drawer, sale, id) = (uuid(), uuid(), uuid());
    let opens = [("id", drawer.as_str()), ("counted", "100000")];
    ask(&k, HOLDER, "bankPay.tillDrawer", &opens).ok();
    let sold = [
        ("id", sale.as_str()),
        ("minor", "45000"),
        ("what", ""),
        ("given", "50000"),
        ("staff", &made),
    ];
    ask(&k, OTHER, "bankPay.tillCash", &sold).ok();
    let back = [("id", id.as_str()), ("sale", &sale), ("minor", "40500")];
    assert_eq!(
        asks(&Json::obj([(
            "asks",
            ask(&k, OTHER, "bankPay.tillAsk", &back).ok()
        )]))
        .len(),
        1
    );
    assert_eq!(asks(&home(&k, HOLDER)).len(), 1);
    ask(&k, HOLDER, "bankPay.tillRefund", &back).ok();
    assert!(asks(&home(&k, HOLDER)).is_empty());
    assert!(at_till(&k, OTHER).is_empty());
}

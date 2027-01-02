#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A whole day at one till with cash: a drawer that is opened once, two cashiers, a sale that is pressed twice, cash that goes back, a shift that is
//! counted while the other goes on, and a day that says to the rupiah what is missing and who had the drawer then.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, call_as, principal_in, text, uuid,
};
use crate::shop_payments_db::{Pay, open, pay, scan};
use crate::till_db::{joins, till};
use service_kit::json::Json;

const ONE: &str = "99999999-9999-4999-8999-999999999999";
const TWO: &str = "88888888-8888-4888-8888-888888888888";
/// Somebody at the till: whose account, on which phone, and the cashier they are there.
#[derive(Clone, Copy)]
struct Hand<'a>(&'a str, &'a str, &'a str);

fn ask(k: &Kit, hand: Hand<'_>, path: &str, fields: &[(&str, &str)]) -> Answer {
    let mut all: Vec<(String, Json)> = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)))
        .collect();
    if !hand.2.is_empty() && !path.ends_with("Enter") {
        all.push(("staff".to_owned(), Json::str(hand.2)));
    }
    let input = if fields.is_empty() {
        Json::Null
    } else {
        Json::Object(all)
    };
    call_as(
        k,
        principal_in(hand.0, CUSTOMER, hand.1),
        &format!("bankPay.{path}"),
        &input,
    )
}
fn cash(k: &Kit, hand: Hand<'_>, id: &str, minor: &str, given: &str) -> Answer {
    let what = ("what", "Coffee");
    ask(
        k,
        hand,
        "tillCash",
        &[("id", id), ("minor", minor), what, ("given", given)],
    )
}
fn list(of: &Json, name: &str) -> Vec<Json> {
    match of.get(name) {
        Some(Json::Array(all)) => all.clone(),
        _ => Vec::new(),
    }
}
fn last(k: &Kit, hand: Hand<'_>) -> String {
    text(
        ask(k, hand, "tillSales", &[]).ok().get("drawer").unwrap(),
        "last",
    )
}

#[test]
fn a_whole_day_with_cash_adds_up_to_the_rupiah() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let owner = Hand(HOLDER, ONE, "");
    let (made, wayan) = (uuid(), uuid());
    for (id, name) in [(&made, "Made"), (&wayan, "Wayan")] {
        let hire = [("id", id.as_str()), ("name", name), ("pin", "482913")];
        ask(&k, owner, "tillHire", &hire).ok();
    }
    // Two phones, each with a shift of its own.
    let (made, wayan) = (Hand(OTHER, ONE, &made), Hand(OTHER, TWO, &wayan));
    for hand in [made, wayan] {
        let enter = [("staff", hand.2), ("pin", "482913")];
        ask(&k, hand, "tillEnter", &enter).ok();
    }

    // No cash before the drawer is open, and two who open it at once open one.
    let first = uuid();
    assert_eq!(
        cash(&k, made, &first, "45000", "50000").code(),
        "bank.till_drawer"
    );
    let float = uuid();
    let opens = [("id", float.as_str()), ("counted", "200000")];
    ask(&k, owner, "tillDrawer", &opens).ok();
    ask(&k, owner, "tillDrawer", &opens).ok();
    let late = [("id", &*uuid()), ("counted", "0")];
    assert_eq!(
        ask(&k, made, "tillDrawer", &late).code(),
        "bank.till_drawer"
    );

    // Pressed three times, two of them at once: one sale.
    std::thread::scope(|s| {
        let both = [(); 2].map(|()| s.spawn(|| cash(&k, made, &first, "45000", "50000").0));
        assert_eq!(both.map(|one| one.join().unwrap()), [200, 200]);
    });
    let sold = cash(&k, made, &first, "45000", "50000").ok();
    assert_eq!(
        (text(&sold, "by"), text(&sold, "given")),
        ("Made".into(), "50000".into())
    );
    for (minor, given) in [("45000", "60000"), ("46000", "50000")] {
        assert_ne!(cash(&k, made, &first, minor, given).0, 200);
    }
    assert_ne!(cash(&k, made, &uuid(), "45000", "44999").0, 200);
    // Nobody writes under another name: what waited on a phone doesn't land on whoever stands there next.
    let wrong = Hand(OTHER, TWO, made.2);
    assert_eq!(
        cash(&k, wrong, &uuid(), "1000", "1000").code(),
        "bank.till_shift_over"
    );
    cash(&k, wayan, &uuid(), "30000", "100000").ok();

    // Each cashier reads their own sales, and nobody but the owner what should lie in the drawer.
    let theirs = ask(&k, wayan, "tillSales", &[]).ok();
    assert_eq!(list(&theirs, "cash").len(), 1);
    let words = theirs.compact();
    assert!(
        !words.contains("\"has\"") && !words.contains("275000"),
        "{words}"
    );
    assert_ne!(ask(&k, wayan, "tillDays", &[]).0, 200);

    // Wayan goes home and counts, while Made sells on. A sale in between: count again.
    let old = last(&k, wayan);
    cash(&k, made, &uuid(), "20000", "20000").ok();
    let count = |id: &str, counted: &str, last: &str, sure: bool| {
        let input = Json::obj([
            ("id", Json::str(id)),
            ("counted", Json::str(counted)),
            ("last", Json::str(last)),
            ("sure", Json::Bool(sure)),
            ("staff", Json::str(wayan.2)),
        ]);
        let who = principal_in(wayan.0, CUSTOMER, wayan.1);
        call_as(&k, who, "bankPay.tillCount", &input)
    };
    assert_eq!(
        count(&uuid(), "295000", &old, true).code(),
        "bank.till_cash_moved"
    );
    // What doesn't fit is counted again before it stands in the book.
    let (id, newest) = (uuid(), last(&k, wayan));
    for (counted, sure) in [
        ("29000", false),
        ("290000", false),
        ("290000", true),
        ("290000", true),
    ] {
        let said = count(&id, counted, &newest, sure).ok();
        assert_eq!(said.get("fits"), Some(&Json::Bool(false)));
    }
    ask(&k, wayan, "tillLeave", &[]).ok();
    assert_eq!(
        cash(&k, wayan, &uuid(), "1000", "1000").code(),
        "bank.till_shift_over"
    );

    // Only the owner gives cash back, once, and no more than the sale was.
    let id = uuid();
    let back = [("id", &*id), ("sale", &*first), ("minor", "15000")];
    assert_ne!(ask(&k, made, "tillRefund", &back).0, 200);
    for _ in 0..2 {
        let said = ask(&k, owner, "tillRefund", &back).ok();
        assert_eq!(text(&said, "state"), "done");
    }
    let more = [("id", &*uuid()), ("sale", &*first), ("minor", "30001")];
    assert_eq!(
        ask(&k, owner, "tillRefund", &more).code(),
        "bank.shop_refund_refused"
    );

    // Somebody pays with their phone.
    let code = text(&till(&k, HOLDER, &uuid(), "97500").ok(), "code");
    let shop = scan(&k, HOLDER, &code);
    let paid = uuid();
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "97500",
        debit: "527",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );

    // 200,000 and 95,000 from three sales, 5,000 missing at Wayan's count, 15,000 given back.
    let open = ask(&k, owner, "tillDays", &[]).ok();
    let open = open.get("open").unwrap();
    let drawer = open.get("cash").unwrap();
    assert_eq!(
        ["float", "sales", "gross", "back", "off", "has"].map(|name| text(drawer, name)),
        ["200000", "3", "95000", "15000", "-5000", "275000"]
    );
    assert_eq!(text(drawer, "last"), last(&k, owner));
    assert_eq!(
        (text(open, "gross"), text(open, "net")),
        ("97500".into(), "97500".into())
    );
    let close = |id: &str, fields: &[(&str, &str)]| {
        let all: Vec<_> = [("id", id)].iter().chain(fields).copied().collect();
        ask(&k, owner, "tillClose", &all)
    };
    assert_eq!(close(&uuid(), &[]).code(), "bank.till_drawer");
    assert_eq!(
        close(&uuid(), &[("counted", "274000"), ("last", &old)]).code(),
        "bank.till_cash_moved"
    );
    let (day, newest) = (uuid(), last(&k, owner));
    for _ in 0..2 {
        close(&day, &[("counted", "274000"), ("last", &newest)]).ok();
    }
    let days = list(&ask(&k, owner, "tillDays", &[]).ok(), "days");
    assert_eq!(days.len(), 1);
    assert_eq!(
        (text(&days[0], "sales"), text(&days[0], "net")),
        ("1".into(), "97500".into())
    );
    let drawer = days[0].get("cash").unwrap();
    assert_eq!(
        (text(drawer, "off"), text(drawer, "has")),
        ("-6000".into(), "274000".into())
    );
    let counts = list(drawer, "counts");
    let said = |at: usize| {
        let hands = list(&counts[at], "hands");
        let hands = hands
            .iter()
            .map(|h| (h.get("by").unwrap().compact(), text(h, "minor")));
        (
            counts[at].get("by").unwrap().compact(),
            text(&counts[at], "off"),
            hands.collect::<Vec<_>>(),
        )
    };
    let who = |name: &str, minor: &str| (name.to_owned(), minor.to_owned());
    assert_eq!(
        said(0),
        (
            "\"Wayan\"".into(),
            "-5000".into(),
            vec![who("\"Made\"", "65000"), who("\"Wayan\"", "30000")]
        )
    );
    // After that count only the owner moved cash, so the other thousand is nobody else's.
    assert_eq!(
        said(1),
        ("null".into(), "-1000".into(), vec![who("null", "-15000")])
    );

    // The file has every line once: the sale with the phone, three in cash, what went back, and two differences.
    let Json::Array(lines) = ask(&k, owner, "tillBook", &[("day", "1")]).ok() else {
        unreachable!()
    };
    let many = |name: &str| {
        lines
            .iter()
            .filter(|l| l.get(name) == Some(&Json::Bool(true)))
            .count()
    };
    assert_eq!(
        (lines.len(), many("cash"), many("back"), many("off")),
        (7, 6, 3, 2)
    );

    // The next day needs its own first count, and what was left in the drawer is no part of it.
    assert_eq!(
        cash(&k, made, &uuid(), "1000", "1000").code(),
        "bank.till_drawer"
    );
    assert_eq!(
        ask(&k, owner, "tillDays", &[])
            .ok()
            .get("open")
            .unwrap()
            .get("cash"),
        Some(&Json::Null)
    );
}

#[test]
fn a_bill_is_paid_partly_in_cash_and_never_over() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let owner = Hand(HOLDER, ONE, "");
    ask(
        &k,
        owner,
        "tillDrawer",
        &[("id", &uuid()), ("counted", "0")],
    )
    .ok();
    let bill = uuid();
    let part = |path: &str, minor: &str| {
        let split = Json::obj([("id", Json::str(&bill)), ("minor", Json::str("100000"))]);
        let input = Json::obj([
            ("id", Json::str(uuid())),
            ("minor", Json::str(minor)),
            ("what", Json::str("")),
            ("given", Json::str(minor)),
            ("split", split),
        ]);
        let who = principal_in(HOLDER, CUSTOMER, ONE);
        call_as(&k, who, path, &input)
    };
    part("bankPay.tillCash", "60000").ok();
    for path in ["bankPay.tillCash", "bankPay.till"] {
        assert_eq!(part(path, "40001").code(), "bank.till_split_over");
    }
    part("bankPay.till", "40000").ok();
    assert_eq!(part("bankPay.tillCash", "1").code(), "bank.till_split_over");
}

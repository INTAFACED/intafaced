#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "integration test"
)]
//! The owner is at home, and a manager runs the till: what each of the three may do, and that somebody who was let go can do nothing any more.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, call_as, principal_in, text, uuid,
};
use crate::shop_payments_db::{Pay, open_for, pay, scan};
use crate::till_db::{joins, till};
use service_kit::json::Json;

const PHONE: &str = "99999999-9999-4999-8999-999999999999";
pub const AYU: &str = "33333333-3333-4333-8333-333333333333";
pub const WAYAN: &str = "44444444-4444-4444-8444-444444444444";
/// Somebody at the till: whose account it is, and who they are there. The owner is nobody there.
#[derive(Clone, Copy)]
pub struct Hand<'a>(pub &'a str, pub &'a str);
pub const OWNER: Hand<'static> = Hand(HOLDER, "");

pub fn ask(k: &Kit, hand: Hand<'_>, path: &str, fields: &[(&str, &str)]) -> Answer {
    let mut all: Vec<(String, Json)> = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)))
        .collect();
    if !hand.1.is_empty() && path != "tillEnter" {
        all.push(("staff".to_owned(), Json::str(hand.1)));
    }
    let input = if fields.is_empty() {
        Json::Null
    } else {
        Json::Object(all)
    };
    let who = principal_in(hand.0, CUSTOMER, PHONE);
    call_as(k, who, &format!("bankPay.{path}"), &input)
}
pub fn list(of: &Json, name: &str) -> Vec<Json> {
    match of.get(name) {
        Some(Json::Array(all)) => all.clone(),
        _ => Vec::new(),
    }
}
/// Somebody new at the owner's till, with their shift begun.
pub fn starts(k: &Kit, user: &str, name: &str, manages: bool) -> String {
    let id = uuid();
    let hire = [("id", id.as_str()), ("name", name), ("pin", "482913")];
    ask(k, OWNER, "tillHire", &hire).ok();
    if manages {
        let role = [("id", id.as_str()), ("role", "manager")];
        ask(k, OWNER, "tillRole", &role).ok();
    }
    enters(k, user, &id).ok();
    id
}
pub fn enters(k: &Kit, user: &str, id: &str) -> Answer {
    ask(
        k,
        Hand(user, ""),
        "tillEnter",
        &[("staff", id), ("pin", "482913")],
    )
}
pub fn cash(k: &Kit, hand: Hand<'_>, minor: &str) -> String {
    let id = uuid();
    let sold = [
        ("id", id.as_str()),
        ("minor", minor),
        ("what", "Coffee"),
        ("given", minor),
    ];
    ask(k, hand, "tillCash", &sold).ok();
    id
}
pub fn opens(k: &Kit, minor: &str) {
    let drawer = [("id", &*uuid()), ("counted", minor)];
    ask(k, OWNER, "tillDrawer", &drawer).ok();
}
fn names(said: &Json) -> Vec<String> {
    let all = match said {
        Json::Array(all) => all.clone(),
        _ => list(said, "staff"),
    };
    all.iter().map(|one| text(one, "name")).collect()
}

// Catches: a manager who can change the shop, a cashier who can do what a manager does, and either of them reading what lies with the partner.
#[test]
fn a_manager_runs_the_till_and_the_shop_stays_the_owners() {
    let bank = PretendBank::start();
    let Some(k) = open_for(&bank, &[HOLDER, OTHER, AYU, WAYAN]) else {
        return;
    };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let (made, ayu) = (
        starts(&k, OTHER, "Made", false),
        starts(&k, AYU, "Ayu", true),
    );
    let (made, ayu) = (Hand(OTHER, &made), Hand(AYU, &ayu));
    opens(&k, "100000");

    // A cashier's unpaid code is called off by the manager, and by no other cashier.
    let wayan = starts(&k, WAYAN, "Wayan", false);
    let wayan = Hand(WAYAN, &wayan);
    let code = uuid();
    till(&k, OTHER, &code, "45000").ok();
    let sale = [("id", code.as_str())];
    assert_ne!(ask(&k, wayan, "tillVoid", &sale).0, 200);
    let off = ask(&k, ayu, "tillVoid", &sale).ok();
    assert_eq!(off.get("closed"), Some(&Json::Bool(true)));

    // The manager reads every sale and only the cashiers' names, and nothing of what the owner has. A cashier reads their own.
    let first = cash(&k, made, "30000");
    cash(&k, wayan, "20000");
    let reads = |hand| ask(&k, hand, "tillSales", &[]).ok();
    let all = reads(ayu);
    assert_eq!(list(&all, "cash").len(), 2);
    assert_eq!(list(&reads(made), "cash").len(), 1);
    assert_eq!(names(&all), ["Made", "Wayan"]);
    assert_eq!(names(&reads(OWNER)), ["Made", "Ayu", "Wayan"]);
    assert!(names(&reads(made)).is_empty());
    for (hand, manages) in [(ayu, true), (made, false), (OWNER, false)] {
        let said = reads(hand);
        assert_eq!(said.get("manages"), Some(&Json::Bool(manages)));
        let held = said.get("held") == Some(&Json::Null);
        assert_eq!(held, hand.0 != HOLDER);
    }

    // What is the owner's alone, and what a cashier can't do either.
    let (new, other) = (uuid(), uuid());
    let hire = [("id", new.as_str()), ("name", "Komang"), ("pin", "111111")];
    let offer = [
        ("from", "14:00"),
        ("to", "17:00"),
        ("zone", "480"),
        ("most", "500000"),
    ];
    let refund = [("id", other.as_str()), ("sale", &first), ("minor", "1000")];
    let owners: [(&str, &[(&str, &str)]); 7] = [
        ("tillHire", &hire),
        ("tillRole", &[("id", made.1), ("role", "manager")]),
        ("tillRole", &[("id", ayu.1), ("role", "cashier")]),
        ("tillFire", &[("id", ayu.1)]),
        ("tillShop", &[("name", "Kopi Dua"), ("city", "Ubud")]),
        ("tillGuests", &[]),
        ("tillOffer", &offer),
    ];
    for (path, fields) in owners {
        for hand in [made, ayu] {
            assert_ne!(ask(&k, hand, path, fields).0, 200, "{path}");
        }
    }
    let week = [("fromMs", "0"), ("toMs", "99999999999999")];
    let managers: [(&str, &[(&str, &str)]); 5] = [
        ("tillRefund", &refund),
        ("tillDays", &[]),
        ("tillBook", &week),
        ("tillClose", &[("id", &new), ("counted", "150000")]),
        ("tillFire", &[("id", wayan.1)]),
    ];
    for (path, fields) in managers {
        assert_ne!(ask(&k, made, path, fields).0, 200, "{path}");
    }
    assert_eq!(names(&reads(OWNER)), ["Made", "Ayu", "Wayan"]);
    assert_eq!(text(reads(OWNER).get("shop").unwrap(), "name"), "Kopi Satu");

    // The manager closes the day, and it says who did. Pressed after their shift ended there, it closes nobody's day.
    let last = text(reads(ayu).get("drawer").unwrap(), "last");
    let day = uuid();
    let close = [
        ("id", day.as_str()),
        ("counted", "150000"),
        ("last", last.as_str()),
    ];
    assert_eq!(
        ask(&k, Hand(AYU, made.1), "tillClose", &close).code(),
        "bank.till_shift_over"
    );
    let days = ask(&k, ayu, "tillClose", &close).ok();
    assert_eq!(days.get("held"), Some(&Json::Null));
    let closed = &list(&days, "days")[0];
    assert_eq!(text(closed, "by"), "Ayu");
    let counts = list(closed.get("cash").unwrap(), "counts");
    assert_eq!(text(&counts[0], "by"), "Ayu");
    assert_eq!(text(&counts[0], "off"), "0");
    let book = ask(&k, ayu, "tillBook", &[("day", "1")]).ok();
    assert!(matches!(&book, Json::Array(lines) if lines.len() == 2));

    // A cashier goes home at once. The other one and the manager work on.
    ask(&k, ayu, "tillFire", &[("id", wayan.1)]).ok();
    assert_eq!(reads(Hand(WAYAN, "")).get("me"), Some(&Json::Null));
    assert_ne!(enters(&k, WAYAN, wayan.1).0, 200);
    assert_eq!(text(&reads(made), "me"), "Made");

    // A cashier again at the next call, and gone at the one after the owner lets them go.
    let role = [("id", ayu.1), ("role", "cashier")];
    ask(&k, OWNER, "tillRole", &role).ok();
    assert_ne!(ask(&k, ayu, "tillDays", &[]).0, 200);
    assert!(list(&reads(ayu), "cash").is_empty());
    ask(&k, OWNER, "tillFire", &[("id", ayu.1)]).ok();
    assert_eq!(reads(Hand(AYU, "")).get("shop"), Some(&Json::Null));
}

// Catches: one manager's shift that opens another shop, also the owner's second one, and a word nobody knows that passes for a cashier.
#[test]
fn a_manager_of_one_shop_is_nobody_in_another() {
    let bank = PretendBank::start();
    let Some(k) = open_for(&bank, &[HOLDER, OTHER, AYU, WAYAN]) else {
        return;
    };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    joins(&k, WAYAN, "Kopi Dua", "Ubud").ok();
    let usd = ("till", "usd");
    ask(&k, OWNER, "tillShop", &[usd, ("name", "Corner")]).ok();
    let there = uuid();
    let hire = [
        ("id", there.as_str()),
        ("name", "Putu"),
        ("pin", "482913"),
        usd,
    ];
    ask(&k, OWNER, "tillHire", &hire).ok();
    let hers = uuid();
    let hire = [("id", hers.as_str()), ("name", "Nyoman"), ("pin", "482913")];
    ask(&k, Hand(WAYAN, ""), "tillHire", &hire).ok();
    let id = starts(&k, AYU, "Ayu", true);
    let ayu = Hand(AYU, &id);

    let second = ask(&k, ayu, "tillSales", &[usd]).ok();
    assert_eq!(second.get("shop"), Some(&Json::Null));
    assert!(names(&second).is_empty());
    for (path, fields) in [
        ("tillFire", vec![("id", there.as_str()), usd]),
        ("tillFire", vec![("id", there.as_str())]),
        ("tillFire", vec![("id", hers.as_str())]),
        ("tillClose", vec![("id", hers.as_str()), usd]),
        (
            "tillBook",
            vec![("fromMs", "0"), ("toMs", "99999999999999"), usd],
        ),
    ] {
        assert_ne!(ask(&k, ayu, path, &fields).0, 200, "{path}");
    }
    assert_eq!(names(&ask(&k, OWNER, "tillSales", &[usd]).ok()), ["Putu"]);
    assert_eq!(
        names(&ask(&k, Hand(WAYAN, ""), "tillSales", &[]).ok()),
        ["Nyoman"]
    );

    let mut db = k.db.client();
    db.batch_execute(
        "ALTER TABLE bank.till_staff DROP CONSTRAINT till_staff_role_check; UPDATE bank.till_staff SET role='supervisor' WHERE name='Ayu'",
    )
    .unwrap();
    let said = ask(&k, Hand(AYU, ""), "tillSales", &[]).ok();
    assert_eq!(
        (said.get("me"), said.get("shop")),
        (Some(&Json::Null), Some(&Json::Null))
    );
    assert_eq!(enters(&k, AYU, &id).code(), "bank.till_pin_wrong");
}

// Catches: a manager's no that is lost or said for somebody else, and a refund in the book that names nobody.
#[test]
fn every_refund_says_who_asked_and_who_gave_it_back() {
    let bank = PretendBank::start();
    let Some(k) = open_for(&bank, &[HOLDER, OTHER, AYU, WAYAN]) else {
        return;
    };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let (made, ayu) = (
        starts(&k, OTHER, "Made", false),
        starts(&k, AYU, "Ayu", true),
    );
    let (made, ayu) = (Hand(OTHER, &made), Hand(AYU, &ayu));
    opens(&k, "100000");
    let sale = cash(&k, made, "30000");
    let asks = |hand| list(&ask(&k, hand, "tillSales", &[]).ok(), "asks");
    let wants = |hand, id: &str, minor| {
        let input = [("id", id), ("sale", sale.as_str()), ("minor", minor)];
        ask(&k, hand, "tillAsk", &input)
    };
    let first = uuid();
    wants(made, &first, "10000").ok();
    for (hand, mine) in [(made, true), (ayu, false), (OWNER, false)] {
        let waits = asks(hand);
        assert_eq!(waits.len(), 1);
        assert_eq!(waits[0].get("mine"), Some(&Json::Bool(mine)));
    }
    assert_ne!(ask(&k, made, "tillAskNo", &[("id", &first)]).0, 200);
    ask(&k, ayu, "tillAskNo", &[("id", &first)]).ok();
    assert!(asks(ayu).is_empty() && asks(OWNER).is_empty());
    assert_eq!(asks(made)[0].get("no"), Some(&Json::Bool(true)));
    let said_no: Option<String> =
        k.db.client()
            .query_one("SELECT no_staff::text FROM bank.till_refund_asks", &[])
            .unwrap()
            .get(0);
    assert_eq!(said_no.as_deref(), Some(ayu.1));

    // The manager asks about a cashier's sale too. Without an ask nobody is named for one.
    let second = uuid();
    wants(ayu, &second, "12000").ok();
    let gives = |id: &str, minor| {
        let input = [("id", id), ("sale", sale.as_str()), ("minor", minor)];
        ask(&k, OWNER, "tillRefund", &input).ok()
    };
    let back = gives(&second, "12000");
    assert_eq!(text(&back, "asked"), "Ayu");
    assert_eq!(back.get("by"), Some(&Json::Null));
    assert_eq!(gives(&uuid(), "1000").get("asked"), Some(&Json::Null));
    let gave = list(&ask(&k, ayu, "tillDays", &[]).ok(), "gave");
    assert_eq!(
        gave.iter()
            .map(|one| (text(one, "minor"), one.get("asked").cloned().unwrap()))
            .collect::<Vec<_>>(),
        [
            ("1000".to_owned(), Json::Null),
            ("12000".to_owned(), Json::str("Ayu"))
        ]
    );

    // The same for what was paid with a code, in the book's own file.
    let id = uuid();
    let code = text(&till(&k, OTHER, &id, "45000").ok(), "code");
    let (shop, paid) = (scan(&k, WAYAN, &code), uuid());
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    pay(&k, WAYAN, &shop, &bill).ok();
    ask(&k, OWNER, "tillSales", &[]).ok();
    let third = uuid();
    let refund = [("id", third.as_str()), ("sale", &id), ("minor", "5000")];
    ask(&k, made, "tillAsk", &refund).ok();
    let back = ask(&k, OWNER, "tillRefund", &refund).ok();
    assert_eq!(text(&back, "asked"), "Made");
    let week = [("fromMs", "0"), ("toMs", "99999999999999")];
    let Json::Array(lines) = ask(&k, ayu, "tillBook", &week).ok() else {
        unreachable!()
    };
    let asked: Vec<_> = lines
        .iter()
        .filter(|one| one.get("back") == Some(&Json::Bool(true)))
        .map(|one| (text(one, "minor"), one.get("asked").cloned().unwrap()))
        .collect();
    assert_eq!(asked.len(), 3);
    assert!(asked.contains(&("5000".to_owned(), Json::str("Made"))));
}

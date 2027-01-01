#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A shop closes its day. One rupiah that the partner's statement has otherwise keeps it open, and a closed day never changes again.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, text, uuid};
use crate::shop_payments_db::{Pay, open, pay, scan};
use crate::till_db::{joins, till};
use service_kit::json::Json;

fn ask(k: &Kit, user: &str, path: &str, fields: &[(&str, &str)]) -> Answer {
    let input = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)));
    call(k, user, CUSTOMER, path, &Json::Object(input.collect()))
}
fn book(k: &Kit) -> Json {
    call(k, OTHER, CUSTOMER, "bankPay.tillDays", &Json::Null).ok()
}
fn list(of: &Json, name: &str) -> Vec<Json> {
    match of.get(name) {
        Some(Json::Array(all)) => all.clone(),
        _ => Vec::new(),
    }
}
/// Gross, fee, what went back and what is left.
fn sums(day: &Json) -> [String; 4] {
    ["gross", "fee", "back", "net"].map(|name| text(day, name))
}
/// OTHER sells, HOLDER pays. The number of the sale and the one on both receipts.
fn sold(k: &Kit, minor: &str, debit: &str) -> (String, String) {
    let (sale, id) = (uuid(), uuid());
    let code = text(&till(k, OTHER, &sale, minor).ok(), "code");
    let shop = scan(k, HOLDER, &code);
    let bill = Pay {
        id: &id,
        code: &code,
        minor,
        debit,
    };
    assert_eq!(text(&pay(k, HOLDER, &shop, &bill).ok(), "stage"), "arrived");
    // The shop reads what came before it gives any of it back.
    let _read = book(k);
    (sale, id)
}

#[test]
fn a_day_closes_once_and_only_when_every_rupiah_is_explained() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let close = |id: &str| ask(&k, OTHER, "bankPay.tillClose", &[("id", id)]);
    assert_eq!(close(&uuid()).code(), "bank.till_day_open", "nothing came");
    let (sale, paid) = sold(&k, "97500", "527");
    let back = [("id", &*uuid()), ("sale", &sale), ("minor", "7500")];
    ask(&k, OTHER, "bankPay.tillRefund", &back).ok();
    let now = book(&k);
    assert_eq!(
        sums(now.get("open").unwrap()),
        ["97500", "0", "7500", "90000"]
    );
    assert_eq!(text(&now, "held"), "90000");
    assert_eq!(now.get("gaps"), Some(&Json::Array(Vec::new())));

    // The statement has one figure otherwise.
    bank.rehearse(&["wrong", &paid, "95700"]);
    let gaps = list(&book(&k), "gaps");
    assert_eq!(gaps.len(), 1);
    assert_eq!(
        ["receipt", "ours", "theirs"].map(|name| text(&gaps[0], name)),
        [paid.as_str(), "97500", "95700"]
    );
    let day = uuid();
    assert_eq!(close(&day).code(), "bank.till_day_open");
    assert!(list(&book(&k), "days").is_empty());
    bank.rehearse(&["over"]);

    // Two presses at once and one after a lost answer: one day.
    let other = uuid();
    std::thread::scope(|s| {
        let asks = [&day, &other].map(|id| s.spawn(|| close(id).0));
        let said = asks.map(|one| one.join().unwrap());
        assert!(said.contains(&200), "{said:?}");
    });
    let _again = close(&day);
    let days = list(&book(&k), "days");
    assert_eq!(days.len(), 1);
    assert_eq!(
        (
            text(&days[0], "no"),
            text(&days[0], "sales"),
            sums(&days[0])
        ),
        (
            "1".into(),
            "1".into(),
            ["97500", "0", "7500", "90000"].map(String::from)
        )
    );
    // What comes later is on the next day, also a refund of a sale from the day before.
    ask(
        &k,
        OTHER,
        "bankPay.tillRefund",
        &[("id", &uuid()), ("sale", &sale), ("minor", "90000")],
    )
    .ok();
    let after = book(&k);
    assert_eq!(after.get("gaps"), Some(&Json::Array(Vec::new())));
    assert_eq!(
        sums(after.get("open").unwrap()),
        ["0", "0", "90000", "-90000"]
    );
    close(&uuid()).ok();
    let days = list(&book(&k), "days");
    assert_eq!(days.len(), 2);
    assert_eq!(sums(&days[1]), ["97500", "0", "7500", "90000"]);

    // All that came went back again, so nothing lies at the partner.
    assert_eq!(text(&book(&k), "held"), "0");

    // The file of the first day, and the same lines by their time.
    let lines = |fields: &[(&str, &str)]| match ask(&k, OTHER, "bankPay.tillBook", fields).ok() {
        Json::Array(lines) => lines,
        _ => Vec::new(),
    };
    let first = lines(&[("day", "1")]);
    assert_eq!(first.len(), 2);
    assert_eq!(
        (text(&first[0], "receipt"), text(&first[1], "of")),
        (paid.clone(), paid)
    );
    assert_eq!(
        lines(&[("fromMs", "0"), ("toMs", "999999999999999")]).len(),
        3
    );
    assert!(lines(&[("fromMs", "0"), ("toMs", "1")]).is_empty());
    // Somebody else reads only their own book, and a cashier none at all.
    assert_eq!(
        ask(&k, HOLDER, "bankPay.tillBook", &[("day", "1")]).ok(),
        Json::Array(Vec::new())
    );
    let made = uuid();
    let hire = [("id", made.as_str()), ("name", "Made"), ("pin", "482913")];
    ask(&k, OTHER, "bankPay.tillHire", &hire).ok();
    let enter = [("staff", made.as_str()), ("pin", "482913")];
    ask(&k, HOLDER, "bankPay.tillEnter", &enter).ok();
    for (path, fields) in [
        ("bankPay.tillBook", vec![("day", "1")]),
        ("bankPay.tillClose", vec![("id", made.as_str())]),
        (
            "bankPay.tillRefund",
            vec![("id", made.as_str()), ("sale", &sale), ("minor", "1")],
        ),
    ] {
        assert_ne!(ask(&k, HOLDER, path, &fields).0, 200, "{path}");
    }
}

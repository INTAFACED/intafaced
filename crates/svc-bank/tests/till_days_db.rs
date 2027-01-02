#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A shop closes its day. One rupiah that the partner's statement has otherwise keeps it open, and a closed day never changes again.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, text, uuid};
use crate::shop_days_db::differences;
use crate::shop_payments_db::{Pay, has, open, pay, scan};
use crate::till_db::{joins, sales, till};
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
fn all(of: Json) -> Vec<Json> {
    match of {
        Json::Array(all) => all,
        _ => Vec::new(),
    }
}
/// Gross, fee, what went back and what is left.
fn sums(day: &Json) -> [String; 4] {
    ["gross", "fee", "back", "net"].map(|name| text(day, name))
}
/// What came, what the shop gave back, what the partner took back, and what is left: of the day that is open, and of everything.
pub fn stands(k: &Kit) -> [String; 5] {
    let now = book(k);
    let open = now.get("open").unwrap();
    let [gross, back, reversed, net] =
        ["gross", "back", "reversed", "net"].map(|name| text(open, name));
    [gross, back, reversed, net, text(&now, "held")]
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

/// The timer comes by a minute later, and nobody asks about any one payment. What the partner's day looks like then.
fn a_minute_passes(k: &Kit) -> Json {
    k.db.client()
        .execute("UPDATE bank.shop_days SET checked_ms=0", &[])
        .unwrap();
    k.door.run_bank_orders().unwrap();
    let days = call(k, HOLDER, &["admin:read"], "ops.shopDays", &Json::Null).ok();
    all(days).into_iter().next().unwrap()
}
/// What was counted of it went back by the partner's word, so nothing of it is left anywhere, and what it was can still be read.
fn leaves_nothing_of(k: &Kit, sale: &str, paid: &str, [back, reversed]: [&str; 2]) {
    assert_eq!(text(&book(k), "held"), "0");
    let sold = sales(k, OTHER).1;
    let one = sold.iter().find(|one| text(one, "id") == sale).unwrap();
    assert_eq!(text(one, "unpaid"), "reversed");
    assert_eq!(text(one.get("reversed").unwrap(), "minor"), reversed);
    let lines = ask(
        k,
        OTHER,
        "bankPay.tillBook",
        &[("fromMs", "0"), ("toMs", "999999999999999")],
    )
    .ok();
    let lines = all(lines);
    let of_it: Vec<&Json> = lines
        .iter()
        .filter(|one| one.get("reversed") == Some(&Json::Bool(true)))
        .collect();
    assert_eq!(of_it.len(), 1, "once");
    let it = *of_it.first().unwrap();
    assert_eq!([text(it, "of"), text(it, "minor")], [paid, reversed]);
    assert_eq!(it.get("back"), Some(&Json::Bool(true)));
    // The day it happened, and not the one it was sold on.
    assert_eq!(
        text(it, "bankMs"),
        text(one.get("reversed").unwrap(), "atMs")
    );
    let went: i64 = lines
        .iter()
        .filter(|one| one.get("back") == Some(&Json::Bool(true)))
        .map(|one| text(one, "minor").parse::<i64>().unwrap())
        .sum();
    assert_eq!(
        went,
        back.parse::<i64>().unwrap() + reversed.parse::<i64>().unwrap()
    );
}

/// Catches: a shop that reads money it no longer has, because the partner took a sale back and its book still counts it.
#[test]
fn a_sale_that_is_reversed_leaves_every_sum_and_no_closed_day_changes() {
    for is_closed in [false, true] {
        let bank = PretendBank::start();
        let Some(k) = open(&bank) else { return };
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        let close = || ask(&k, OTHER, "bankPay.tillClose", &[("id", &*uuid())]);
        let (sale, paid) = sold(&k, "300000", "1620");
        let part = [("id", &*uuid()), ("sale", &*sale), ("minor", "100000")];
        ask(&k, OTHER, "bankPay.tillRefund", &part).ok();
        if is_closed {
            close().ok();
        }
        let before = list(&book(&k), "days");
        bank.rehearse(&["back", &paid]);

        // The partner has it, and our book doesn't yet: the shop reads that, and can't close over it.
        let gaps = list(&book(&k), "gaps");
        assert_eq!(gaps.len(), 1);
        assert_eq!(
            (
                text(&gaps[0], "receipt"),
                text(&gaps[0], "theirs"),
                gaps[0].get("reversed")
            ),
            (paid.clone(), "-200000".into(), Some(&Json::Bool(true)))
        );
        assert_eq!(close().code(), "bank.till_day_open");
        a_minute_passes(&k);
        a_minute_passes(&k);

        let open = if is_closed {
            ["0", "0", "200000", "-200000", "0"]
        } else {
            ["300000", "100000", "200000", "0", "0"]
        };
        assert_eq!(stands(&k), open);
        leaves_nothing_of(&k, &sale, &paid, ["100000", "200000"]);
        let gave = list(&book(&k), "gave");
        assert_eq!(gave.len(), 2);
        assert_eq!(gave[0].get("reversed"), Some(&Json::Bool(true)));
        assert_eq!(text(&gave[0], "minor"), "200000");

        // What was closed stays as it was, and the reversal is on the day it happened, with the number of its sale.
        close().ok();
        let days = list(&book(&k), "days");
        assert_eq!(days.split_first().unwrap().1, before);
        assert_eq!(text(&days[0], "reversed"), "200000");
        let lines = all(ask(
            &k,
            OTHER,
            "bankPay.tillBook",
            &[("day", &*text(&days[0], "no"))],
        )
        .ok());
        assert_eq!(lines.len(), if is_closed { 1 } else { 3 });
        assert_eq!(text(lines.last().unwrap(), "of"), paid);
        assert_eq!(stands(&k), ["0", "0", "0", "0", "0"]);
        assert_eq!(close().code(), "bank.till_day_open", "nothing came since");
    }
}

/// Catches: a payment from Spending whose reversal waits an hour and rings as unexplained meanwhile; and dollars that come twice, because the statement and
/// the hourly look both say it, at the same moment too.
#[test]
fn a_reversal_is_heard_from_the_statement_within_minutes_and_paid_back_once() {
    for is_asked_too in [false, true] {
        let bank = PretendBank::start();
        let Some(k) = open(&bank) else { return };
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        let had = has(&k, HOLDER);
        let (sale, paid) = sold(&k, "300000", "1620");
        let part = [("id", &*uuid()), ("sale", &*sale), ("minor", "100000")];
        ask(&k, OTHER, "bankPay.tillRefund", &part).ok();
        bank.rehearse(&["back", &paid]);
        // Older than what may not have reached both sides yet.
        bank.rehearse(&["clock", "61000"]);
        let today = a_minute_passes(&k);
        assert_eq!(
            ["waiting", "unexplained"].map(|name| text(&today, name)),
            ["200000", "0"],
            "it waits, and nothing is wrong"
        );
        assert_eq!(differences(&k), Vec::<String>::new());
        if is_asked_too {
            k.db.client()
                .batch_execute("UPDATE bank.bank_orders SET retry_ms=0; UPDATE bank.shop_days SET checked_ms=0")
                .unwrap();
            std::thread::scope(|s| {
                for _ in 0..3 {
                    s.spawn(|| k.door.run_bank_orders());
                }
            });
        }
        for _ in 0..2 {
            a_minute_passes(&k);
        }
        assert_eq!(has(&k, HOLDER), had, "all of it, and not a cent more");
        let today = a_minute_passes(&k);
        assert_eq!(
            ["waiting", "unexplained", "reversed"].map(|name| text(&today, name)),
            ["0", "0", "200000"]
        );
        assert_eq!(differences(&k), Vec::<String>::new());
        let back = "SELECT count(*) FROM bank.partner_moves WHERE key LIKE '%:return'";
        assert_eq!(crate::card_ops_kit::count(&k, back), 1);
    }
}
/// Catches: a reversal that never reaches our book and that nobody hears of, because it only ever "waits".
#[test]
fn a_reversal_that_stays_out_of_our_book_rings_after_some_minutes() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let (_, paid) = sold(&k, "300000", "1620");
    bank.rehearse(&["back", &paid]);
    bank.rehearse(&["clock", "660000"]);
    let today = a_minute_passes(&k);
    assert_eq!(
        ["waiting", "unexplained"].map(|name| text(&today, name)),
        ["0", "300000"]
    );
    assert_eq!(differences(&k).len(), 1);
}

/// Catches: a part of a split bill that the partner took back and that nobody can pay any more; and a refund that somebody is still asked for, or may still
/// give, of a sale that is gone.
#[test]
fn a_part_that_is_reversed_can_be_paid_again_and_nobody_is_asked_to_give_it_back() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let made = uuid();
    let hire = [("id", made.as_str()), ("name", "Made"), ("pin", "482913")];
    ask(&k, OTHER, "bankPay.tillHire", &hire).ok();
    let split = uuid();
    let part = |id: &str| {
        let of = Json::obj([("id", Json::str(&split)), ("minor", Json::str("100000"))]);
        let sale = [
            ("id", Json::str(id)),
            ("minor", Json::str("100000")),
            ("what", Json::str("")),
            ("split", of),
        ];
        call(&k, OTHER, CUSTOMER, "bankPay.till", &Json::obj(sale))
    };
    let (sale, paid) = (uuid(), uuid());
    let code = text(&part(&sale).ok(), "code");
    let bill = Pay {
        id: &paid,
        code: &code,
        minor: "100000",
        debit: "540",
    };
    pay(&k, HOLDER, &scan(&k, HOLDER, &code), &bill).ok();
    assert!(sales(&k, OTHER).0);
    assert_eq!(part(&uuid()).code(), "bank.till_split_over");
    let enter = [("staff", made.as_str()), ("pin", "482913")];
    ask(&k, HOLDER, "bankPay.tillEnter", &enter).ok();
    k.db.client()
        .execute("UPDATE bank.till_sales SET staff=$1::text::uuid", &[&made])
        .unwrap();
    let wants = |id: &str| {
        let fields = [("id", id), ("sale", &*sale), ("minor", "1000")];
        ask(&k, HOLDER, "bankPay.tillAsk", &fields)
    };
    wants(&uuid()).ok();
    let asked = || {
        list(
            &call(&k, OTHER, CUSTOMER, "bankPay.tillSales", &Json::Null).ok(),
            "asks",
        )
    };
    assert_eq!(asked().len(), 1);
    bank.rehearse(&["back", &paid]);
    for _ in 0..2 {
        a_minute_passes(&k);
    }
    assert!(asked().is_empty(), "nothing is left to answer");
    assert_eq!(wants(&uuid()).code(), "bank.shop_refund_refused");
    part(&uuid()).ok();
}

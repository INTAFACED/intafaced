#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A shop gives a tenth of a new guest's first bill, and half of it goes back to the guest. It is taken once, after seven days, on what the shop has
//! kept. The pretend partner runs for real, with the answers it loses.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::shop_payments_db::{has, open, scan, tick};
use crate::till_db::{joins, till};
use service_kit::json::Json;

const DAY: i64 = 86_400_000;

pub fn ask(k: &Kit, user: &str, path: &str, fields: &[(&str, &str)]) -> Answer {
    let input = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)));
    call(k, user, CUSTOMER, path, &Json::Object(input.collect()))
}
pub fn offer(k: &Kit, owner: &str, on: bool, most: &str, (from, to): (&str, &str)) -> Answer {
    let input = Json::obj([
        ("on", Json::Bool(on)),
        ("from", Json::str(from)),
        ("to", Json::str(to)),
        ("zone", Json::str("480")),
        ("most", Json::str(most)),
    ]);
    call(k, owner, CUSTOMER, "bankPay.tillOffer", &input)
}
pub const ALL_DAY: (&str, &str) = ("00:00", "00:00");
fn list(of: &Json) -> Vec<Json> {
    match of {
        Json::Array(all) => all.clone(),
        _ => Vec::new(),
    }
}
pub struct Bill {
    pub sale: String,
    pub code: String,
    pub minor: String,
    pub payee: String,
    pub debit: String,
    /// What the guest reads would come back.
    pub back: Option<String>,
}
pub fn bill(k: &Kit, owner: &str, guest: &str, minor: &str) -> Bill {
    let sale = uuid();
    let code = text(&till(k, owner, &sale, minor).ok(), "code");
    let payee = text(&scan(k, guest, &code), "payee");
    let (debit, back) = reads(k, guest, &payee, minor, &code);
    Bill {
        sale,
        code,
        minor: minor.to_owned(),
        payee,
        debit,
        back,
    }
}
fn reads(k: &Kit, guest: &str, payee: &str, minor: &str, code: &str) -> (String, Option<String>) {
    let fields = [("payee", payee), ("minor", minor), ("shopCode", code)];
    let said = ask(k, guest, "bankPay.quote", &fields).ok();
    let back = said.get("preview").unwrap().get("back");
    (text(&said, "debit"), back.map(|one| text(one, "cents")))
}
pub fn pays(k: &Kit, guest: &str, id: &str, bill: &Bill, back: Option<&str>) -> Answer {
    let mut fields = vec![
        ("id", id),
        ("payee", &*bill.payee),
        ("minor", &*bill.minor),
        ("currency", "IDR"),
        ("debit", &*bill.debit),
        ("fee", "0"),
        ("cadence", "once"),
        ("times", "1"),
        ("source", "new"),
        ("firstMs", "now"),
        ("shopCode", &*bill.code),
    ];
    if let Some(back) = back {
        fields.push(("back", back));
    }
    ask(k, guest, "bankPay.schedule", &fields)
}
pub fn days_later(k: &Kit, days: i64) {
    let ms = days * DAY;
    k.db.client()
        .batch_execute(&format!(
            "UPDATE bank.till_sales SET arrived_ms=arrived_ms-{ms} WHERE arrived_ms IS NOT NULL;
             UPDATE bank.bank_orders SET arrived_ms=arrived_ms-{ms} WHERE arrived_ms IS NOT NULL;
             UPDATE bank.till_firsts SET made_ms=made_ms-{ms},retry_ms=retry_ms-{ms};
             UPDATE bank.shop_refunds SET retry_ms=0"
        ))
        .unwrap();
}
fn guests(k: &Kit, owner: &str) -> (Json, Vec<Json>) {
    let said = call(k, owner, CUSTOMER, "bankPay.tillGuests", &Json::Null).ok();
    (
        said.get("offer").unwrap().clone(),
        list(said.get("guests").unwrap()),
    )
}
fn open_day(k: &Kit) -> [String; 4] {
    let said = call(k, OTHER, CUSTOMER, "bankPay.tillDays", &Json::Null).ok();
    assert_eq!(said.get("gaps"), Some(&Json::Array(Vec::new())));
    let day = said.get("open").unwrap();
    ["gross", "back", "guests", "net"].map(|name| text(day, name))
}
/// What the guest reads on their receipt of the newest payment.
fn receipt(k: &Kit, plan: &str) -> (String, String, Option<String>) {
    let all = list(&call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok());
    let order = all.iter().find(|one| text(one, "plan") == plan).unwrap();
    let mine = order.get("newGuest").unwrap();
    (
        text(mine, "state"),
        text(mine, "cents"),
        order.get("backCents").map(|_| text(order, "backCents")),
    )
}

#[test]
fn a_first_bill_costs_the_shop_a_tenth_once_after_seven_days_and_on_what_it_kept() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let offers = || list(&call(&k, HOLDER, CUSTOMER, "bankPay.shopOffers", &Json::Null).ok());
    assert!(offers().is_empty());
    assert_eq!(bill(&k, OTHER, HOLDER, "300000").back, None);
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    assert_eq!(
        (text(&offers()[0], "name"), text(&offers()[0], "upTo")),
        ("Kopi Satu".into(), "5000000".into())
    );
    // The owner is no guest of their own shop.
    assert!(list(&call(&k, OTHER, CUSTOMER, "bankPay.shopOffers", &Json::Null).ok()).is_empty());
    assert_eq!(bill(&k, OTHER, OTHER, "300000").back, None);

    // Rp 30,000 of Rp 300,000, and half of it is 81 of the 1,620 cents.
    let first = bill(&k, OTHER, HOLDER, "300000");
    assert_eq!((&*first.debit, first.back.as_deref()), ("1620", Some("81")));
    // Whoever read something else pays nothing.
    let id = uuid();
    assert_eq!(
        pays(&k, HOLDER, &id, &first, Some("82")).code(),
        "bank.shop_back_changed"
    );
    assert_eq!(has(&k, HOLDER), "40");
    for _ in 0..2 {
        let said = pays(&k, HOLDER, &id, &first, Some("81")).ok();
        assert_eq!(text(&said, "stage"), "arrived");
    }
    assert_eq!(has(&k, HOLDER), "23.8");
    assert_eq!(receipt(&k, &id), ("waiting".into(), "81".into(), None));
    // They are no new guest there any more.
    assert!(offers().is_empty());
    let second = bill(&k, OTHER, HOLDER, "45000");
    assert_eq!(second.back, None);
    assert_eq!(
        pays(&k, HOLDER, &uuid(), &second, Some("12")).code(),
        "bank.shop_back_changed"
    );
    assert_eq!(open_day(&k), ["300000", "0", "0", "300000"]);
    let (set, all) = guests(&k, OTHER);
    assert_eq!(text(&set, "spent"), "30000");
    assert_eq!(all.len(), 1);
    assert_eq!(
        ["receipt", "minor", "cost", "state"].map(|name| text(&all[0], name)),
        [&*id, "300000", "30000", "waiting"]
    );
    // Nobody else reads it, and the offer is theirs alone.
    assert_eq!(guests(&k, HOLDER), (Json::Null, Vec::new()));
    assert_ne!(offer(&k, HOLDER, true, "500000", ALL_DAY).0, 200);

    // A third goes back, and a third of what the guest would have got with it.
    let back = [("id", &*uuid()), ("sale", &first.sale), ("minor", "100000")];
    ask(&k, OTHER, "bankPay.tillRefund", &back).ok();
    assert_eq!(has(&k, HOLDER), "29.2");
    assert_eq!(
        receipt(&k, &id),
        ("waiting".into(), "54".into(), Some("540".into()))
    );
    // Switched off, it keeps what it has promised.
    offer(&k, OTHER, false, "500000", ALL_DAY).ok();
    days_later(&k, 6);
    tick(&k);
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_refunds"), 1);
    days_later(&k, 2);
    // The partner has done it and its answer gets lost: the guest gets nothing yet, and it isn't taken twice.
    bank.rehearse(&["lose", "refund", "1"]);
    assert!(k.door.run_bank_orders().is_err());
    assert_eq!(has(&k, HOLDER), "29.2");
    for _ in 0..3 {
        k.db.client()
            .execute("UPDATE bank.shop_refunds SET retry_ms=0", &[])
            .unwrap();
        tick(&k);
        assert_eq!(has(&k, HOLDER), "29.74");
    }
    assert_eq!(
        receipt(&k, &id),
        ("came".into(), "54".into(), Some("540".into()))
    );
    // Their own list tells the two apart: our part goes back with a refund, and not with this.
    let listed = call(&k, HOLDER, CUSTOMER, "spending.list", &Json::Null).ok();
    let row = &list(listed.get("rows").unwrap())[0];
    assert_eq!(
        ["cents", "gone", "firstBack", "stage"].map(|name| text(row, name)),
        ["1620", "1026", "54", "partly_returned"]
    );
    assert_eq!(open_day(&k), ["300000", "100000", "20000", "180000"]);
    assert_eq!(text(&guests(&k, OTHER).1[0], "state"), "taken");
    let rail = call(&k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    assert_eq!(text(&rail, "balance"), "49820000");
    let id = uuid();
    let closed = ask(&k, OTHER, "bankPay.tillClose", &[("id", &id)]).ok();
    let day = &list(closed.get("days").unwrap())[0];
    assert_eq!(
        ["back", "guests", "net"].map(|name| text(day, name)),
        ["100000", "20000", "180000"]
    );
}

#[test]
fn a_sale_that_goes_back_whole_costs_nothing_more() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    let first = bill(&k, OTHER, HOLDER, "45000");
    let id = uuid();
    pays(&k, HOLDER, &id, &first, first.back.as_deref()).ok();
    assert_eq!(open_day(&k)[0], "45000");
    let back = [("id", &*uuid()), ("sale", &first.sale), ("minor", "45000")];
    ask(&k, OTHER, "bankPay.tillRefund", &back).ok();
    assert_eq!(receipt(&k, &id).0, "none");
    days_later(&k, 8);
    for _ in 0..2 {
        tick(&k);
    }
    assert_eq!(has(&k, HOLDER), "40");
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_refunds"), 1);
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.till_firsts WHERE done_ms IS NOT NULL"
        ),
        1
    );
    // It was their first bill all the same.
    assert_eq!(bill(&k, OTHER, HOLDER, "45000").back, None);
}

#[test]
fn what_the_partner_did_not_take_is_still_owed_and_the_guest_has_nothing_yet() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    let first = bill(&k, OTHER, HOLDER, "300000");
    let id = uuid();
    pays(&k, HOLDER, &id, &first, first.back.as_deref()).ok();
    assert_eq!(open_day(&k)[0], "300000");
    days_later(&k, 8);
    // It is asked for, and the partner's answer is a no.
    bank.rehearse(&["lose", "refund", "1"]);
    assert!(k.door.run_bank_orders().is_err());
    k.db.client()
        .execute("UPDATE bank.shop_refunds SET refused_ms=1", &[])
        .unwrap();
    for _ in 0..2 {
        tick(&k);
    }
    assert_eq!(has(&k, HOLDER), "23.8");
    assert_eq!(receipt(&k, &id), ("owed".into(), "81".into(), None));
    let (set, all) = guests(&k, OTHER);
    assert_eq!(
        ["cost", "state"].map(|name| text(&all[0], name)),
        ["30000", "owed"]
    );
    assert_eq!(text(&set, "spent"), "0");
}

#[test]
fn two_first_bills_at_one_moment_are_one() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    let bills = ["45000", "60000"].map(|minor| bill(&k, OTHER, HOLDER, minor));
    std::thread::scope(|s| {
        let asks = bills.each_ref().map(|one| {
            let k = &k;
            s.spawn(move || pays(k, HOLDER, &uuid(), one, one.back.as_deref()).0)
        });
        let said = asks.map(|one| one.join().unwrap());
        assert_eq!(said.iter().filter(|s| **s == 200).count(), 1, "{said:?}");
    });
    assert_eq!(count(&k, "SELECT count(*) FROM bank.till_firsts"), 1);
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_payments"), 1);
}

#[test]
fn a_shop_spends_no_more_than_it_set_and_only_in_its_hours() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    for (owner, name) in [(OTHER, "Kopi Satu"), (HOLDER, "Warung Dua")] {
        joins(&k, owner, name, "Ubud").ok();
    }
    assert_ne!(offer(&k, OTHER, true, "4999", ALL_DAY).0, 200);
    offer(&k, OTHER, true, "5000", ALL_DAY).ok();
    assert_eq!(bill(&k, OTHER, HOLDER, "50010").back, None);
    assert!(bill(&k, OTHER, HOLDER, "50009").back.is_some());
    // Too little for a cent, so the shop pays nothing either.
    assert_eq!(bill(&k, OTHER, HOLDER, "1000").back, None);

    let minute = (k.door.now().0 / 60_000 + 480) % 1440;
    let at = |n: i64| {
        let n = (n + 1440) % 1440;
        format!("{:02}:{:02}", n / 60, n % 60)
    };
    let (past, soon) = (at(minute - 30), at(minute + 30));
    offer(&k, OTHER, true, "500000", (&soon, &past)).ok();
    assert_eq!(bill(&k, OTHER, HOLDER, "50000").back, None);
    offer(&k, OTHER, true, "5000", (&past, &soon)).ok();
    let mine = bill(&k, OTHER, HOLDER, "50000");
    // Switched off between the price and the hold: nothing is paid.
    offer(&k, OTHER, false, "5000", (&past, &soon)).ok();
    assert_eq!(
        pays(&k, HOLDER, &uuid(), &mine, mine.back.as_deref()).code(),
        "bank.shop_back_changed"
    );
    offer(&k, OTHER, true, "5000", ALL_DAY).ok();
    pays(&k, HOLDER, &uuid(), &mine, mine.back.as_deref()).ok();
    assert_eq!(text(&guests(&k, OTHER).0, "spent"), "5000");

    // Each is a guest of the other: what comes back is less than what it costs, and it comes once.
    offer(&k, HOLDER, true, "500000", ALL_DAY).ok();
    let other = bill(&k, HOLDER, OTHER, "50000");
    pays(&k, OTHER, &uuid(), &other, other.back.as_deref()).ok();
    // This shop has never looked at its till since, so its seven days begin when the partner is asked.
    days_later(&k, 8);
    tick(&k);
    assert_eq!(
        (has(&k, HOLDER), has(&k, OTHER)),
        ("37.43".into(), "37.3".into())
    );
    days_later(&k, 8);
    for _ in 0..2 {
        tick(&k);
    }
    for user in [HOLDER, OTHER] {
        // 270 cents went, and 13 of them came back.
        assert_eq!(has(&k, user), "37.43");
        assert_eq!(text(&guests(&k, user).1[0], "cost"), "5000");
        assert_eq!(text(&guests(&k, user).0, "spent"), "0");
    }
    assert_eq!(bill(&k, HOLDER, OTHER, "50000").back, None);
}

#[test]
fn whoever_has_worked_at_the_till_is_no_new_guest() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    let made = uuid();
    let hire = [("id", &*made), ("name", "Made"), ("pin", "482913")];
    ask(&k, OTHER, "bankPay.tillHire", &hire).ok();
    let enter = [("staff", &*made), ("pin", "482913")];
    ask(&k, HOLDER, "bankPay.tillEnter", &enter).ok();
    // A cashier neither reads nor changes it.
    for (path, input) in [
        ("bankPay.tillGuests", Json::Null),
        (
            "bankPay.tillOffer",
            Json::obj([
                ("on", Json::Bool(false)),
                ("from", Json::str("00:00")),
                ("to", Json::str("00:00")),
                ("zone", Json::str("480")),
                ("most", Json::str("500000")),
            ]),
        ),
    ] {
        assert_ne!(call(&k, HOLDER, CUSTOMER, path, &input).0, 200, "{path}");
    }
    ask(&k, OTHER, "bankPay.tillFire", &[("id", &made)]).ok();
    assert_eq!(bill(&k, OTHER, HOLDER, "45000").back, None);
}

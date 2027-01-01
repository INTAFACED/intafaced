#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! Somebody sells something for rupiah: their bill, the code that is paid once, and the rupiah that they read of. The pretend partner runs for real.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, call, call_as, principal_in, principal_of, text, uuid,
};
use crate::shop_payments_db::{Pay, has, identity, open, pay, scan};
use service_kit::json::Json;

pub fn till(k: &Kit, user: &str, id: &str, minor: &str) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.till",
        &Json::obj([
            ("id", Json::str(id)),
            ("minor", Json::str(minor)),
            ("what", Json::str("Two coffees")),
        ]),
    )
}
pub fn joins(k: &Kit, user: &str, name: &str, city: &str) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.tillShop",
        &Json::obj([("name", Json::str(name)), ("city", Json::str(city))]),
    )
}
pub fn sales(k: &Kit, user: &str) -> (bool, Vec<Json>) {
    let said = call(k, user, CUSTOMER, "bankPay.tillSales", &Json::Null).ok();
    assert!(text(&said, "nowMs").parse::<i64>().unwrap() > 0);
    let listed = match said.get("sales") {
        Some(Json::Array(sales)) => sales.clone(),
        _ => Vec::new(),
    };
    (said.get("checked") == Some(&Json::Bool(true)), listed)
}

#[test]
fn one_bill_is_paid_once_and_its_shop_reads_rupiah_alone() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let id = uuid();
    // Nothing is sold before the shop has a name. The same answer comes again after a lost one.
    assert_ne!(till(&k, OTHER, &id, "45000").0, 200);
    for (name, city) in [
        ("", "Ubud"),
        ("Kopi", ""),
        ("Café", "Ubud"),
        ("Kopi", "Kota Denpasar Barat"),
    ] {
        assert_ne!(joins(&k, OTHER, name, city).0, 200);
    }
    let shop = joins(&k, OTHER, "Kopi Ubud", "Ubud").ok();
    assert_eq!(joins(&k, OTHER, "Kopi Ubud", "Ubud").ok(), shop);
    let made = till(&k, OTHER, &id, "45000").ok();
    let code = text(&made, "code");
    // The answer got lost, and the phone asks again: one sale, one code. The same number for another price is refused.
    assert_eq!(text(&till(&k, OTHER, &id, "45000").ok(), "code"), code);
    assert_ne!(till(&k, OTHER, &id, "46000").0, 200);
    let (checked, open) = sales(&k, OTHER);
    assert!(checked);
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].get("arrivedMs"), Some(&Json::Null));

    let shop = scan(&k, HOLDER, &code);
    assert_eq!(text(&shop, "name"), "Kopi Ubud");
    assert_eq!(text(&shop, "minor"), "45000");
    let first = uuid();
    let bill = Pay {
        id: &first,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    assert_ne!(
        pay(
            &k,
            HOLDER,
            &shop,
            &Pay {
                debit: "242",
                ..bill
            }
        )
        .0,
        200
    );
    for _ in 0..2 {
        let receipt = pay(&k, HOLDER, &shop, &bill).ok();
        assert_eq!(text(&receipt, "stage"), "arrived");
    }
    let second = uuid();
    assert_eq!(
        pay(
            &k,
            HOLDER,
            &shop,
            &Pay {
                id: &second,
                ..bill
            }
        )
        .code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(has(&k, HOLDER), "37.57");

    // The shop has its rupiah with the customer's receipt number, and no dollars came to it or are spoken of.
    for _ in 0..2 {
        let (checked, sold) = sales(&k, OTHER);
        assert!(checked);
        assert_eq!(sold.len(), 1);
        assert_eq!(text(&sold[0], "minor"), "45000");
        assert_eq!(text(&sold[0], "receipt"), first);
        assert_ne!(sold[0].get("arrivedMs"), Some(&Json::Null));
        let words = sold[0].compact();
        // The bare digits can stand in a random code. The amount itself can't, in cents or in dollars.
        let dollars = ["\"243\"", "2.43", "USD"];
        assert!(!dollars.iter().any(|d| words.contains(d)), "{words}");
    }
    assert_eq!(has(&k, OTHER), "40");
    // Nobody else reads them, not even who paid.
    assert_eq!(sales(&k, HOLDER).1, Vec::new());
}

#[test]
fn a_frozen_seller_opens_no_code_and_still_reads_what_came() {
    let bank = PretendBank::start();
    let Some(mut k) = open(&bank) else { return };
    let shop = joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let before = till(&k, HOLDER, &uuid(), "18522").ok();
    k.door = {
        let frozen = identity(&k, true);
        k.door.with_transfers(frozen)
    };
    let late = uuid();
    assert_ne!(till(&k, HOLDER, &late, "18522").0, 200);
    assert_ne!(joins(&k, HOLDER, "Kopi Dua", "Ubud").0, 200);
    let said = call(&k, HOLDER, CUSTOMER, "bankPay.tillSales", &Json::Null).ok();
    assert_eq!(said.get("shop"), Some(&shop));
    let (checked, sold) = sales(&k, HOLDER);
    assert!(checked);
    assert_eq!(sold, vec![before]);
    // Nothing of the refused one is left to come back once the account is open again.
    k.door = {
        let free = identity(&k, false);
        k.door.with_transfers(free)
    };
    assert_eq!(sales(&k, HOLDER).1.len(), 1);
    assert_eq!(text(&till(&k, HOLDER, &late, "18522").ok(), "id"), late);
}

#[test]
fn a_shop_hears_when_nobody_can_say_and_two_shops_never_share_a_sale() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    // Two people may use the same number. Each has their own sale.
    let id = uuid();
    let numbers =
        [HOLDER, OTHER].map(|user| text(&joins(&k, user, "Kopi Satu", "Ubud").ok(), "number"));
    assert_ne!(numbers[0], numbers[1]);
    let ours = text(&till(&k, HOLDER, &id, "18522").ok(), "code");
    let theirs = text(&till(&k, OTHER, &id, "18522").ok(), "code");
    assert_ne!(ours, theirs);
    // Whoever tries both sides alone pays their own till.
    let shop = scan(&k, HOLDER, &ours);
    let paid = uuid();
    let bill = Pay {
        id: &paid,
        code: &ours,
        minor: "18522",
        debit: "100",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    drop(bank);
    // It was paid, and the partner that knows is away: then it isn't said to be open as if that were known.
    let (checked, sold) = sales(&k, HOLDER);
    assert!(!checked);
    assert_eq!(sold[0].get("arrivedMs"), Some(&Json::Null));
    for wrong in ["0", "45000.5", "-1", ""] {
        assert_ne!(till(&k, HOLDER, &uuid(), wrong).0, 200);
    }
    assert_ne!(till(&k, HOLDER, &uuid(), "18522").0, 200);
}

fn list(of: &Json) -> Vec<Json> {
    match of {
        Json::Array(all) => all.clone(),
        _ => Vec::new(),
    }
}
fn staff(k: &Kit, user: &str, path: &str, fields: &[(&str, &str)]) -> Answer {
    let input = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)));
    call(k, user, CUSTOMER, path, &Json::Object(input.collect()))
}
fn day(k: &Kit, user: &str) -> Json {
    call(k, user, CUSTOMER, "bankPay.tillSales", &Json::Null).ok()
}

#[test]
fn a_cashier_sells_for_the_shop_and_reaches_nothing_else() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let owners = till(&k, HOLDER, &uuid(), "16000").ok();
    let made = uuid();
    let hire = [("id", made.as_str()), ("name", "Made"), ("pin", "482913")];
    staff(&k, HOLDER, "bankPay.tillHire", &hire).ok();
    assert_eq!(
        list(&staff(&k, HOLDER, "bankPay.tillHire", &hire).ok()).len(),
        1
    );
    // Somebody without a shop hires nobody, and nobody else can let this one go.
    let id = uuid();
    assert_ne!(
        staff(
            &k,
            OTHER,
            "bankPay.tillHire",
            &[("id", &id), ("name", "Eve"), ("pin", "111111")]
        )
        .0,
        200
    );
    assert_ne!(
        staff(&k, OTHER, "bankPay.tillFire", &[("id", &made)]).0,
        200
    );

    // The link alone is nothing, and neither is a PIN for a link that leads nowhere.
    assert_eq!(day(&k, OTHER).get("shop"), Some(&Json::Null));
    for (link, pin) in [(&made, "482914"), (&id, "482913")] {
        let said = staff(
            &k,
            OTHER,
            "bankPay.tillEnter",
            &[("staff", link), ("pin", pin)],
        );
        assert_eq!(said.code(), "bank.till_pin_wrong");
    }
    staff(
        &k,
        OTHER,
        "bankPay.tillEnter",
        &[("staff", &made), ("pin", "482913")],
    )
    .ok();
    let sold = till(&k, OTHER, &uuid(), "45000").ok();
    assert_eq!(text(&sold, "by"), "Made");
    let theirs = day(&k, OTHER);
    assert_eq!(text(&theirs, "me"), "Made");
    assert_eq!(theirs.get("sales"), Some(&Json::Array(vec![sold.clone()])));
    assert_eq!(theirs.get("staff"), Some(&Json::Array(Vec::new())));
    // The owner sees both, and who sold what.
    let all = day(&k, HOLDER);
    assert_eq!(all.get("me"), Some(&Json::Null));
    assert_eq!(all.get("sales"), Some(&Json::Array(vec![sold, owners])));
    // The same account on another phone has given no PIN there.
    let elsewhere = principal_in(OTHER, CUSTOMER, "88888888-8888-4888-8888-888888888888");
    let said = call_as(&k, elsewhere, "bankPay.tillSales", &Json::Null).ok();
    assert_eq!(said.get("shop"), Some(&Json::Null));

    // Their page loads again, and the sign-in gets its next session: the shift goes on, and its link is known.
    let reloaded = || {
        let (phone, next) = (
            "99999999-9999-4999-8999-999999999999",
            "77777777-7777-4777-8777-777777777777",
        );
        call_as(
            &k,
            principal_of(OTHER, CUSTOMER, phone, next),
            "bankPay.tillSales",
            &Json::Null,
        )
        .ok()
    };
    assert_eq!(text(&reloaded(), "me"), "Made");
    assert_eq!(text(&reloaded(), "link"), made);

    // Let go: out at once, and the PIN opens nothing any more.
    staff(&k, HOLDER, "bankPay.tillFire", &[("id", &made)]).ok();
    assert_ne!(till(&k, OTHER, &uuid(), "16000").0, 200);
    assert_eq!(day(&k, OTHER).get("shop"), Some(&Json::Null));
    assert_eq!(reloaded().get("me"), Some(&Json::Null));
    let again = staff(
        &k,
        OTHER,
        "bankPay.tillEnter",
        &[("staff", &made), ("pin", "482913")],
    );
    assert_eq!(again.code(), "bank.till_pin_wrong");
    assert_eq!(
        text(&list(day(&k, HOLDER).get("sales").unwrap())[0], "by"),
        "Made"
    );
}

#[test]
fn five_wrong_pins_rest_the_link_and_a_frozen_owner_stops_every_till() {
    let bank = PretendBank::start();
    let Some(mut k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let (made, wayan) = (uuid(), uuid());
    for (id, name) in [(&made, "Made"), (&wayan, "Wayan")] {
        staff(
            &k,
            HOLDER,
            "bankPay.tillHire",
            &[("id", id), ("name", name), ("pin", "482913")],
        )
        .ok();
    }
    staff(
        &k,
        OTHER,
        "bankPay.tillEnter",
        &[("staff", &wayan), ("pin", "482913")],
    )
    .ok();
    k.door = {
        let frozen = identity(&k, true);
        k.door.with_transfers(frozen)
    };
    assert_ne!(till(&k, OTHER, &uuid(), "16000").0, 200);
    k.door = {
        let free = identity(&k, false);
        k.door.with_transfers(free)
    };
    till(&k, OTHER, &uuid(), "16000").ok();
    for _ in 0..5 {
        let said = staff(
            &k,
            OTHER,
            "bankPay.tillEnter",
            &[("staff", &made), ("pin", "000000")],
        );
        assert_eq!(said.code(), "bank.till_pin_wrong");
    }
    // Now the right one doesn't help either, from this account at any link, or from another account at this one.
    for (who, link) in [(OTHER, &made), (OTHER, &wayan), (HOLDER, &made)] {
        let said = staff(
            &k,
            who,
            "bankPay.tillEnter",
            &[("staff", link), ("pin", "482913")],
        );
        assert_eq!(said.code(), "bank.till_pin_locked");
    }
    // The shift that had begun goes on until they leave.
    assert_eq!(text(&day(&k, OTHER), "me"), "Wayan");
    call(&k, OTHER, CUSTOMER, "bankPay.tillLeave", &Json::Null).ok();
    assert_eq!(day(&k, OTHER).get("me"), Some(&Json::Null));
}

fn part(k: &Kit, id: &str, minor: &str, whole: (&str, &str)) -> Answer {
    let of = Json::obj([("id", Json::str(whole.0)), ("minor", Json::str(whole.1))]);
    let sale = [
        ("id", Json::str(id)),
        ("minor", Json::str(minor)),
        ("what", Json::str("")),
        ("split", of),
    ];
    call(k, HOLDER, CUSTOMER, "bankPay.till", &Json::obj(sale))
}
#[test]
fn the_parts_of_a_bill_are_never_more_than_the_bill() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    let (split, first) = (uuid(), uuid());
    let bill = (split.as_str(), "100000");
    let sold = part(&k, &first, "60000", bill).ok();
    // The same part again is the same one, and it isn't counted twice.
    assert_eq!(part(&k, &first, "60000", bill).ok(), sold);
    assert_eq!(text(sold.get("split").unwrap(), "minor"), "100000");
    assert_eq!(
        part(&k, &uuid(), "40001", bill).code(),
        "bank.till_split_over"
    );
    // Nobody makes the bill bigger with a later part.
    assert_ne!(part(&k, &uuid(), "1000", (&split, "900000")).0, 200);
    // Called off, it counts no more, and nobody pays it.
    assert_ne!(
        staff(&k, OTHER, "bankPay.tillVoid", &[("id", &first)]).0,
        200
    );
    for _ in 0..2 {
        let off = staff(&k, HOLDER, "bankPay.tillVoid", &[("id", &first)]).ok();
        assert_eq!(off.get("closed"), Some(&Json::Bool(true)));
    }
    let shop = scan(&k, HOLDER, &text(&sold, "code"));
    assert_eq!(shop.get("closed"), Some(&Json::Bool(true)));
    // Two at the same moment: one of them gets a code.
    let codes: Vec<u16> = std::thread::scope(|s| {
        let asks: Vec<_> = (0..2)
            .map(|_| s.spawn(|| part(&k, &uuid(), "60000", bill).0))
            .collect();
        asks.into_iter().map(|one| one.join().unwrap()).collect()
    });
    assert_eq!(codes.iter().filter(|code| **code == 200).count(), 1);
    part(&k, &uuid(), "40000", bill).ok();
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "integration test"
)]
//! The owner's two limits hold whatever else happens at the same moment.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, HOLDER, Kit, OTHER, count, text, uuid};
use crate::shop_payments_db::{Pay, has, open_for, pay, scan, tick};
use crate::till_db::{joins, till};
use crate::till_manager_db::{
    AYU, Hand, OWNER, WAYAN, ask, cash, enters, list, opens, starts as start,
};
use std::sync::Barrier;

const NO: &str = "bank.shop_refund_refused";
const REFUNDS: &str = "SELECT count(*) FROM bank.shop_refunds";

fn kit(bank: &PretendBank) -> Option<Kit> {
    let k = open_for(bank, &[HOLDER, OTHER, AYU, WAYAN])?;
    joins(&k, HOLDER, "Kopi Satu", "Ubud").ok();
    opens(&k, "100000");
    Some(k)
}
fn allow(k: &Kit, one: &str, day: &str) -> Answer {
    ask(k, OWNER, "tillLimits", &[("one", one), ("day", day)])
}
fn back(k: &Kit, hand: Hand<'_>, id: &str, sale: &str, minor: &str) -> Answer {
    let input = [("id", id), ("sale", sale), ("minor", minor)];
    ask(k, hand, "tillRefund", &input)
}
fn wants(k: &Kit, hand: Hand<'_>, sale: &str, minor: &str) -> (String, Answer) {
    let id = uuid();
    let input = [("id", id.as_str()), ("sale", sale), ("minor", minor)];
    let said = ask(k, hand, "tillAsk", &input);
    (id, said)
}
fn paid(k: &Kit, seller: &str, buyer: &str) -> String {
    let (sale, order) = (uuid(), uuid());
    let code = text(&till(k, seller, &sale, "45000").ok(), "code");
    let shop = scan(k, buyer, &code);
    let bill = Pay {
        id: &order,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    pay(k, buyer, &shop, &bill).ok();
    ask(k, OWNER, "tillSales", &[]).ok();
    sale
}
fn up_to(k: &Kit, hand: Hand<'_>, sale: &str) -> Option<String> {
    list(&ask(k, hand, "tillSales", &[]).ok(), "gives")
        .iter()
        .find(|one| text(one, "sale") == sale)
        .map(|one| text(one, "upTo"))
}
fn used(k: &Kit) -> String {
    let said = ask(k, OWNER, "tillSales", &[]).ok();
    text(said.get("limits").unwrap(), "used")
}
fn gone(k: &Kit) -> i64 {
    count(k, "SELECT count(*) FROM bank.till_cash WHERE kind='back'")
}

#[test]
fn a_limit_lowered_while_a_refund_waits_is_the_one_that_counts() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let id = start(&k, AYU, "Ayu", true);
    let in_cash = cash(&k, Hand(OTHER, &made), "30000");
    let with_code = paid(&k, OTHER, HOLDER);
    for sale in [&in_cash, &with_code] {
        allow(&k, "20000", "50000").ok();
        let mut db = k.db.client();
        let mut holds = db.transaction().unwrap();
        holds
            .execute(
                "UPDATE bank.till_shops SET most_refund=1000,most_day=1000 WHERE user_id=$1",
                &[&HOLDER],
            )
            .unwrap();
        let said = std::thread::scope(|s| {
            let call = s.spawn(|| back(&k, Hand(AYU, &id), &uuid(), sale, "15000"));
            let waits = "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'";
            assert!(
                (0..500).any(|_| {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                    count(&k, waits) > 0
                }),
                "it never waited"
            );
            holds.commit().unwrap();
            call.join().unwrap()
        });
        assert_eq!(said.code(), NO);
    }
    assert_eq!((gone(&k), count(&k, REFUNDS)), (0, 0));
}

#[test]
fn a_new_link_or_another_manager_begins_no_new_day() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let made = Hand(OTHER, &made);
    allow(&k, "20000", "20000").ok();
    let first = start(&k, AYU, "Ayu", true);
    let (one, two) = (cash(&k, made, "20000"), cash(&k, made, "20000"));
    back(&k, Hand(AYU, &first), &uuid(), &one, "20000").ok();
    ask(&k, OWNER, "tillFire", &[("id", &first)]).ok();
    let (ayu, wayan) = (start(&k, AYU, "Ayu", true), start(&k, WAYAN, "Wayan", true));
    for hand in [Hand(AYU, &ayu), Hand(WAYAN, &wayan)] {
        assert_eq!(up_to(&k, hand, &two), None);
        assert_eq!(back(&k, hand, &uuid(), &two, "1").code(), NO);
    }
    assert_eq!((used(&k).as_str(), gone(&k)), ("20000", 1));
    // To the millisecond: within the 24 hours it still counts.
    let moves = |by: i64| {
        k.db.client()
            .execute(
                "UPDATE bank.till_cash SET at_ms=at_ms-$1::int8 WHERE kind='back'",
                &[&by],
            )
            .unwrap();
    };
    moves(86_400_000 - 60_000);
    assert_eq!(back(&k, Hand(AYU, &ayu), &uuid(), &two, "1").code(), NO);
    moves(60_000);
    back(&k, Hand(AYU, &ayu), &uuid(), &two, "20000").ok();
}

#[test]
fn a_refund_whose_answer_got_lost_counts_once_and_goes_back_once() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let (ayu, wayan) = (start(&k, AYU, "Ayu", true), start(&k, WAYAN, "Wayan", true));
    let (ayu, wayan) = (Hand(AYU, &ayu), Hand(WAYAN, &wayan));
    allow(&k, "20000", "20000").ok();
    let sale = paid(&k, HOLDER, HOLDER);
    let id = uuid();
    bank.rehearse(&["lose", "refund", "1"]);
    let said = back(&k, ayu, &id, &sale, "15000").ok();
    assert_eq!(text(&said, "state"), "checking");
    assert_eq!(
        (has(&k, HOLDER).as_str(), used(&k).as_str()),
        ("37.57", "15000")
    );
    // While nobody knows, the rest of the day is all that is left, for the other manager too.
    assert_eq!(back(&k, wayan, &uuid(), &sale, "5001").code(), NO);
    assert_ne!(back(&k, wayan, &id, &sale, "5000").0, 200);
    // The owner takes the limits away. What is written down already still comes to its end, once.
    allow(&k, "0", "0").ok();
    assert!((0..5).any(|_| text(&back(&k, ayu, &id, &sale, "15000").ok(), "state") == "done"));
    for _ in 0..3 {
        tick(&k);
        back(&k, ayu, &id, &sale, "15000").ok();
    }
    assert_eq!((has(&k, HOLDER).as_str(), count(&k, REFUNDS)), ("38.38", 1));
    assert_eq!(back(&k, ayu, &uuid(), &sale, "1").code(), NO);
}

#[test]
fn many_parts_are_together_exactly_what_was_paid() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let id = start(&k, AYU, "Ayu", true);
    let ayu = Hand(AYU, &id);
    allow(&k, "45000", "45000").ok();
    let sale = paid(&k, HOLDER, HOLDER);
    assert_eq!(has(&k, HOLDER), "37.57");
    for part in ["1", "6999", "7000", "333", "12667", "17999"] {
        back(&k, ayu, &uuid(), &sale, part).ok();
    }
    assert_eq!(back(&k, ayu, &uuid(), &sale, "2").code(), NO);
    back(&k, ayu, &uuid(), &sale, "1").ok();
    assert_eq!(back(&k, ayu, &uuid(), &sale, "1").code(), NO);
    assert_eq!(back(&k, OWNER, &uuid(), &sale, "1").code(), NO);
    for _ in 0..3 {
        tick(&k);
    }
    assert_eq!(
        (has(&k, HOLDER).as_str(), used(&k).as_str()),
        ("40", "45000")
    );
}

#[test]
fn asking_giving_back_and_a_new_limit_at_once_all_get_an_answer() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let (ayu, wayan) = (start(&k, AYU, "Ayu", true), start(&k, WAYAN, "Wayan", true));
    allow(&k, "9000", "60000").ok();
    for round in 0..6 {
        let sale = if round % 2 == 0 {
            cash(&k, Hand(OTHER, &made), "10000")
        } else {
            paid(&k, OTHER, HOLDER)
        };
        let all = Barrier::new(5);
        let said = std::thread::scope(|s| {
            let wait = || all.wait();
            let calls = [
                s.spawn(|| (wait(), wants(&k, Hand(OTHER, &made), &sale, "6000").1).1),
                s.spawn(|| (wait(), back(&k, Hand(AYU, &ayu), &uuid(), &sale, "6000")).1),
                s.spawn(|| {
                    (
                        wait(),
                        back(&k, Hand(WAYAN, &wayan), &uuid(), &sale, "6000"),
                    )
                        .1
                }),
                s.spawn(|| (wait(), back(&k, OWNER, &uuid(), &sale, "1000")).1),
                s.spawn(|| (wait(), allow(&k, "9000", "60000")).1),
            ];
            calls.map(|one| one.join().unwrap())
        });
        for one in &said {
            assert!(
                one.0 == 200 || one.code() == NO,
                "{}: {}",
                one.0,
                one.code()
            );
        }
        let gave = said[1..3].iter().filter(|one| one.0 == 200).count();
        assert_eq!(gave, 1, "6,000 twice is more than 9,000");
    }
}

#[test]
fn what_the_owner_declined_stays_theirs_also_after_a_managers_no() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let id = start(&k, AYU, "Ayu", true);
    allow(&k, "20000", "50000").ok();
    let sale = cash(&k, Hand(OTHER, &made), "10000");
    let (asked, said) = wants(&k, Hand(OTHER, &made), &sale, "4000");
    said.ok();
    ask(&k, Hand(AYU, &id), "tillAskNo", &[("id", &asked)]).ok();
    ask(&k, OWNER, "tillAskNo", &[("id", &asked)]).ok();
    assert_eq!(up_to(&k, Hand(AYU, &id), &sale), None);
}

#[test]
fn what_they_paid_from_another_account_of_theirs_is_the_owners_too() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    // Under her old link Ayu has worked from both of her accounts.
    let old = start(&k, WAYAN, "Ayu", false);
    enters(&k, AYU, &old).ok();
    let id = start(&k, AYU, "Ayu", true);
    allow(&k, "20000", "50000").ok();
    let sale = paid(&k, HOLDER, WAYAN);
    assert_eq!(up_to(&k, Hand(AYU, &id), &sale), None);
}

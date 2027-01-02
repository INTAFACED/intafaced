#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "integration test"
)]
//! A manager gives back within the owner's two limits: once, never over the day, never for their own sale, and never after they were let go.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, HOLDER, Kit, OTHER, count, text, uuid};
use crate::shop_payments_db::{Pay, has, open_for, pay, scan, tick};
use crate::till_db::{joins, till};
use crate::till_manager_db::{
    AYU, Hand, OWNER, WAYAN, ask, cash, enters, list, opens, starts as start,
};
use service_kit::json::Json;
use std::sync::Barrier;

const NO: &str = "bank.shop_refund_refused";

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
fn wants(k: &Kit, hand: Hand<'_>, sale: &str, minor: &str) -> String {
    let id = uuid();
    let input = [("id", id.as_str()), ("sale", sale), ("minor", minor)];
    ask(k, hand, "tillAsk", &input).ok();
    id
}
/// A sale with a code that `buyer` has paid.
fn paid(k: &Kit, seller: &str, buyer: &str, minor: &str, debit: &str) -> String {
    let (sale, order) = (uuid(), uuid());
    let code = text(&till(k, seller, &sale, minor).ok(), "code");
    let shop = scan(k, buyer, &code);
    let bill = Pay {
        id: &order,
        code: &code,
        minor,
        debit,
    };
    pay(k, buyer, &shop, &bill).ok();
    ask(k, OWNER, "tillSales", &[]).ok();
    sale
}
/// What this manager reads that they can give back of one sale.
fn up_to(k: &Kit, hand: Hand<'_>, sale: &str) -> Option<String> {
    list(&ask(k, hand, "tillSales", &[]).ok(), "gives")
        .iter()
        .find(|one| text(one, "sale") == sale)
        .map(|one| text(one, "upTo"))
}
fn home(k: &Kit, hand: Hand<'_>) -> Vec<String> {
    list(&ask(k, Hand(hand.0, ""), "tillAsks", &[]).ok(), "asks")
        .iter()
        .map(|one| text(one, "id"))
        .collect()
}
fn told(k: &Kit, ask: &str) -> Vec<String> {
    let mut all: Vec<_> = k
        .bus
        .sent()
        .iter()
        .filter(|e| e.0 == "intafaced.bank.shop_refund.requested")
        .filter_map(|e| e.2.get("payload").cloned())
        .filter(|one| text(one, "askId") == ask)
        .map(|one| text(&one, "userId"))
        .collect();
    all.sort();
    all.dedup();
    all
}
fn gone(k: &Kit) -> i64 {
    count(k, "SELECT count(*) FROM bank.till_cash WHERE kind='back'")
}

// Catches: a manager who gives back before the owner said how much, over either limit, or for a sale they took, paid or asked about.
#[test]
fn a_manager_gives_back_only_what_the_owner_allows() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    // Ayu was a cashier here before, under another link.
    let before = start(&k, AYU, "Ayu", false);
    let old = cash(&k, Hand(AYU, &before), "30000");
    let ayu = start(&k, AYU, "Ayu", true);
    let (made, ayu) = (Hand(OTHER, &made), Hand(AYU, &ayu));
    let sale = cash(&k, made, "60000");
    let limits = |hand| {
        ask(&k, hand, "tillSales", &[])
            .ok()
            .get("limits")
            .cloned()
            .unwrap()
    };

    // Nothing until the owner says how much, and only they say it.
    assert_eq!(back(&k, ayu, &uuid(), &sale, "1000").code(), NO);
    assert_eq!((limits(ayu), up_to(&k, ayu, &sale)), (Json::Null, None));
    for hand in [made, ayu] {
        let input = [("one", "20000"), ("day", "50000")];
        assert_ne!(ask(&k, hand, "tillLimits", &input).0, 200);
    }
    for (one, day) in [("20000", "10000"), ("20000", "0"), ("0", "20000")] {
        assert_ne!(allow(&k, one, day).0, 200, "{one} {day}");
    }
    assert_eq!(limits(OWNER), Json::Null);
    allow(&k, "20000", "50000").ok();
    assert_eq!(
        (text(&limits(ayu), "one"), limits(made)),
        ("20000".into(), Json::Null)
    );

    // One sale: in two parts it is no more than in one. A cashier still only asks.
    assert_eq!(up_to(&k, ayu, &sale).as_deref(), Some("20000"));
    assert_ne!(back(&k, made, &uuid(), &sale, "1000").0, 200);
    assert_eq!(back(&k, ayu, &uuid(), &sale, "20001").code(), NO);
    let gave = back(&k, ayu, &uuid(), &sale, "15000").ok();
    assert_eq!(text(&gave, "by"), "Ayu");
    assert_eq!(back(&k, ayu, &uuid(), &sale, "5001").code(), NO);
    assert_eq!(up_to(&k, ayu, &sale).as_deref(), Some("5000"));

    // Their own goes to the owner, whoever asks: one they took today, one from under their old link, one they asked about, one they paid.
    let mine = cash(&k, ayu, "10000");
    let about = cash(&k, made, "10000");
    let first = wants(&k, ayu, &about, "4000");
    let theirs = paid(&k, OTHER, AYU, "45000", "243");
    for one in [&mine, &old, &about, &theirs] {
        assert_eq!(up_to(&k, ayu, one), None);
        assert_eq!(back(&k, ayu, &uuid(), one, "1000").code(), NO);
    }
    assert_eq!(back(&k, ayu, &first, &about, "4000").code(), NO);
    let of_hers = wants(&k, made, &theirs, "4000");
    assert_eq!(back(&k, ayu, &of_hers, &theirs, "4000").code(), NO);

    // What the owner declined stays theirs, and what was declined once is never given under that number.
    let asked = cash(&k, made, "10000");
    let no = wants(&k, made, &asked, "4000");
    ask(&k, OWNER, "tillAskNo", &[("id", &no)]).ok();
    assert_eq!(back(&k, ayu, &no, &asked, "4000").code(), NO);
    assert_eq!(back(&k, ayu, &uuid(), &asked, "4000").code(), NO);
    // A manager's own no stands for its number too, whoever presses yes a moment later.
    let fresh = cash(&k, made, "10000");
    let hers = wants(&k, made, &fresh, "4000");
    ask(&k, ayu, "tillAskNo", &[("id", &hers)]).ok();
    assert_eq!(up_to(&k, ayu, &fresh).as_deref(), Some("10000"));
    assert_eq!(back(&k, ayu, &hers, &fresh, "4000").code(), NO);
    assert_eq!(gone(&k), 1);

    // What the owner gives back counts for no limit. After 24 hours the day is free again, and that sale isn't.
    back(&k, OWNER, &uuid(), &sale, "30000").ok();
    assert_eq!(text(&limits(OWNER), "used"), "15000");
    k.db.client()
        .execute(
            "UPDATE bank.till_cash SET at_ms=at_ms-86400000 WHERE kind='back'",
            &[],
        )
        .unwrap();
    assert_eq!(text(&limits(OWNER), "used"), "0");
    assert_eq!(up_to(&k, ayu, &sale).as_deref(), Some("5000"));

    // With two zeros managers give nothing back any more.
    allow(&k, "0", "0").ok();
    assert_eq!(limits(OWNER), Json::Null);
    assert_eq!(back(&k, ayu, &uuid(), &sale, "1000").code(), NO);
}

// Catches: two managers who say yes to one ask at the same moment and give it back twice, in cash and with a code.
#[test]
fn two_managers_say_yes_at_once_and_it_goes_back_once() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let (ayu, wayan) = (start(&k, AYU, "Ayu", true), start(&k, WAYAN, "Wayan", true));
    allow(&k, "20000", "50000").ok();
    let in_cash = cash(&k, Hand(OTHER, &made), "30000");
    let with_code = paid(&k, OTHER, HOLDER, "45000", "243");
    for sale in [&in_cash, &with_code] {
        let id = wants(&k, Hand(OTHER, &made), sale, "15000");
        let both = Barrier::new(2);
        let yes = |hand| {
            both.wait();
            back(&k, hand, &id, sale, "15000").0
        };
        let said = std::thread::scope(|s| {
            let all = [Hand(AYU, &ayu), Hand(WAYAN, &wayan)].map(|hand| s.spawn(move || yes(hand)));
            all.map(|one| one.join().unwrap())
        });
        assert!(said.contains(&200), "{said:?}");
    }
    for _ in 0..5 {
        tick(&k);
    }
    assert_eq!(
        (
            gone(&k),
            count(&k, "SELECT count(*) FROM bank.shop_refunds")
        ),
        (1, 1)
    );
    // The book names who gave it and who asked.
    let gave = list(&ask(&k, OWNER, "tillDays", &[]).ok(), "gave");
    assert_eq!(gave.len(), 2);
    for one in &gave {
        assert!(["Ayu", "Wayan"].contains(&text(one, "by").as_str()));
        assert_eq!(text(one, "asked"), "Made");
    }
    // 2.43 was paid and a third of it is back.
    assert_eq!(has(&k, HOLDER), "38.38");
    let used = ask(&k, OWNER, "tillSales", &[]).ok();
    assert_eq!(text(used.get("limits").unwrap(), "used"), "30000");
}

// Catches: many refunds at the same moment that are each within the day and together over it.
#[test]
fn ten_refunds_at_once_stay_within_the_day() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let (ayu, wayan) = (start(&k, AYU, "Ayu", true), start(&k, WAYAN, "Wayan", true));
    allow(&k, "20000", "50000").ok();
    let mut sales: Vec<String> = (0..4)
        .map(|_| cash(&k, Hand(OTHER, &made), "20000"))
        .collect();
    sales.extend((0..6).map(|_| paid(&k, OTHER, HOLDER, "45000", "243")));
    let all = Barrier::new(sales.len());
    let gave = std::thread::scope(|s| {
        let calls: Vec<_> = sales
            .iter()
            .enumerate()
            .map(|(i, sale)| {
                let hand = if i % 2 == 0 {
                    Hand(AYU, &ayu)
                } else {
                    Hand(WAYAN, &wayan)
                };
                let (k, all) = (&k, &all);
                s.spawn(move || {
                    all.wait();
                    back(k, hand, &uuid(), sale, "15000").0
                })
            })
            .collect();
        calls
            .into_iter()
            .map(|one| one.join().unwrap())
            .filter(|status| *status == 200)
            .count()
    });
    assert_eq!(gave, 3, "three times 15,000 is all that fits into 50,000");
    let written = count(&k, "SELECT count(*) FROM bank.shop_refunds");
    assert_eq!(gone(&k) + written, 3);
}

// Catches: a refund that was pressed while the owner let the manager go, and goes through after that.
#[test]
fn a_manager_let_go_in_the_middle_gives_nothing_back() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    allow(&k, "20000", "50000").ok();
    let in_cash = cash(&k, Hand(OTHER, &made), "30000");
    let with_code = paid(&k, OTHER, HOLDER, "45000", "243");
    for (sale, leaves) in [
        (&in_cash, true),
        (&with_code, true),
        (&in_cash, false),
        (&with_code, false),
    ] {
        let id = start(&k, AYU, "Ayu", true);
        // Their call is let in and waits for the shop. Then the owner says so, and only then it goes on.
        let mut db = k.db.client();
        let mut holds = db.transaction().unwrap();
        holds
            .execute(
                "SELECT 1 FROM bank.till_shops WHERE user_id=$1 FOR UPDATE",
                &[&HOLDER],
            )
            .unwrap();
        let said = std::thread::scope(|s| {
            let call = s.spawn(|| back(&k, Hand(AYU, &id), &uuid(), sale, "1000"));
            let waits = || {
                count(
                    &k,
                    "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
                ) > 0
            };
            assert!(
                (0..500).any(|_| {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                    waits()
                }),
                "it never waited"
            );
            if leaves {
                ask(&k, OWNER, "tillFire", &[("id", &id)]).ok();
            } else {
                let role = [("id", id.as_str()), ("role", "cashier")];
                ask(&k, OWNER, "tillRole", &role).ok();
            }
            holds.commit().unwrap();
            call.join().unwrap()
        });
        assert_ne!(said.0, 200);
    }
    assert_eq!(
        (
            gone(&k),
            count(&k, "SELECT count(*) FROM bank.shop_refunds")
        ),
        (0, 0)
    );
}

// Catches: limits of one shop that open another, also the owner's second one.
#[test]
fn a_manager_gives_back_in_their_own_shop_alone() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let usd = ("till", "usd");
    ask(&k, OWNER, "tillShop", &[usd, ("name", "Corner")]).ok();
    joins(&k, WAYAN, "Kopi Dua", "Ubud").ok();
    let next_door = Hand(WAYAN, "");
    let input = [("one", "20000"), ("day", "50000")];
    allow(&k, "20000", "50000").ok();
    ask(&k, next_door, "tillLimits", &input).ok();
    ask(&k, OWNER, "tillLimits", &[usd, input[0], input[1]]).ok();
    let id = start(&k, AYU, "Ayu", true);
    let ayu = Hand(AYU, &id);

    let drawer = [("id", &*uuid()), ("counted", "100000")];
    ask(&k, next_door, "tillDrawer", &drawer).ok();
    let drawer = [usd, ("id", &*uuid()), ("counted", "100000")];
    ask(&k, OWNER, "tillDrawer", &drawer).ok();
    let (there, second) = (cash(&k, next_door, "9000"), uuid());
    let sold = [
        usd,
        ("id", second.as_str()),
        ("minor", "900"),
        ("what", ""),
        ("given", "900"),
    ];
    ask(&k, OWNER, "tillCash", &sold).ok();
    for (sale, more) in [(&there, None), (&second, None), (&second, Some(usd))] {
        let id = uuid();
        let mut input = vec![
            ("id", id.as_str()),
            ("sale", sale.as_str()),
            ("minor", "500"),
        ];
        input.extend(more);
        assert_ne!(ask(&k, ayu, "tillRefund", &input).0, 200);
        assert_eq!(up_to(&k, ayu, sale), None);
    }
    assert_eq!(gone(&k), 0);

    // In the shop in dollars its own manager gives back what was paid in cash.
    let putu = uuid();
    let hire = [
        usd,
        ("id", putu.as_str()),
        ("name", "Putu"),
        ("pin", "482913"),
    ];
    ask(&k, OWNER, "tillHire", &hire).ok();
    let role = [usd, ("id", putu.as_str()), ("role", "manager")];
    ask(&k, OWNER, "tillRole", &role).ok();
    enters(&k, AYU, &putu).ok();
    let id = uuid();
    let input = [usd, ("id", &id), ("sale", &second), ("minor", "500")];
    ask(&k, Hand(AYU, &putu), "tillRefund", &input).ok();
    assert_eq!(gone(&k), 1);
}

// Catches: an ask nobody hears of: what no manager can answer and the owner doesn't see, or what a manager leaves lying for good.
#[test]
fn the_owner_reads_at_once_what_only_they_can_answer_and_the_rest_after_ten_minutes() {
    let bank = PretendBank::start();
    let Some(k) = kit(&bank) else { return };
    let made = start(&k, OTHER, "Made", false);
    let id = start(&k, AYU, "Ayu", true);
    let (made, ayu) = (Hand(OTHER, &made), Hand(AYU, &id));
    let sell = || cash(&k, made, "60000");
    let (one, two, three) = (sell(), sell(), sell());

    // No limit yet: everything is the owner's.
    let first = wants(&k, made, &one, "15000");
    assert_eq!(
        (home(&k, OWNER), home(&k, ayu)),
        (vec![first.clone()], vec![])
    );
    assert_eq!(told(&k, &first), [HOLDER]);

    allow(&k, "20000", "50000").ok();
    let small = wants(&k, made, &two, "15000");
    let big = wants(&k, made, &three, "25000");
    assert_eq!(home(&k, OWNER), vec![big.clone()]);
    assert_eq!(home(&k, ayu), [first.clone(), small.clone()]);
    assert_eq!(
        (told(&k, &small), told(&k, &big)),
        (vec![AYU.to_owned()], vec![HOLDER.to_owned()])
    );
    assert!(home(&k, made).is_empty());
    tick(&k);
    assert_eq!(told(&k, &small), [AYU]);

    // Ten minutes later nobody has answered, so the owner hears of it, once.
    k.db.client()
        .execute(
            "UPDATE bank.till_refund_asks SET asked_ms=asked_ms-600000 WHERE id::text=$1",
            &[&small],
        )
        .unwrap();
    for _ in 0..2 {
        tick(&k);
    }
    assert_eq!(told(&k, &small), [HOLDER, AYU]);
    assert!(home(&k, OWNER).contains(&small));
    let untold = "SELECT count(*) FROM bank.till_refund_asks WHERE told_ms IS NULL";
    assert_eq!(count(&k, untold), 0);

    // The manager gives it back, and it is gone everywhere. Once their shift is over, the next one is the owner's at once.
    back(&k, ayu, &small, &two, "15000").ok();
    assert!(!home(&k, OWNER).contains(&small) && !home(&k, ayu).contains(&small));
    ask(&k, ayu, "tillLeave", &[]).ok();
    let last = wants(&k, made, &sell(), "15000");
    assert!(home(&k, OWNER).contains(&last) && home(&k, ayu).is_empty());
    assert_eq!(told(&k, &last), [HOLDER]);
}

#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! Somebody pays at a shop's till from the code it shows. The pretend partner runs for real, with the answers it loses.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, Opts, call, count, now, text, uuid, with_settings,
};
use crate::support::partner_of;
use service_kit::{json::Json, money::parse_amount};
use std::collections::BTreeMap;
use svc_bank::partner::Funding;
use svc_bank::transfers::{
    Wiring,
    ports::{LockState, MemoryIdentity},
};

pub fn identity(k: &Kit, frozen: bool) -> Wiring {
    let lock = MemoryIdentity::default();
    lock.locks.lock().unwrap().insert(
        HOLDER.into(),
        LockState {
            locked: false,
            self_frozen: frozen,
            unlocks_at: None,
        },
    );
    Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::new(lock),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    }
}
pub fn open(bank: &PretendBank) -> Option<Kit> {
    open_for(bank, &[HOLDER, OTHER])
}
/// Each of these people has $40 in Spending.
pub fn open_for(bank: &PretendBank, people: &[&str]) -> Option<Kit> {
    open_with(bank.settings(), people)
}
pub fn open_with(settings: BTreeMap<String, String>, people: &[&str]) -> Option<Kit> {
    let opts = Opts {
        lasts: true,
        partner: Some(partner_of(people)),
        ..Opts::default()
    };
    let mut k = with_settings(opts, settings)?;
    let wired = identity(&k, false);
    k.door = k.door.with_transfers(wired);
    // Through the book, as on the beta: a day's statement replays it.
    for user in people {
        let forty = Funding {
            fund_id: "start".into(),
            asset_id: "USDC".into(),
            amount: parse_amount("40").unwrap(),
        };
        k.money().0.lock().fund(user, &forty, now()).unwrap();
    }
    Some(k)
}
fn list(answer: Json) -> Vec<Json> {
    match answer {
        Json::Array(rows) => rows,
        _ => Vec::new(),
    }
}
/// The code that this pretend shop shows now.
pub fn code_of(k: &Kit, name: &str) -> String {
    let codes = list(call(k, HOLDER, CUSTOMER, "bankPay.shopCodes", &Json::Null).ok());
    text(
        codes.iter().find(|c| text(c, "name") == name).unwrap(),
        "code",
    )
}
pub fn scan(k: &Kit, user: &str, code: &str) -> Json {
    let said = call(
        k,
        user,
        CUSTOMER,
        "bankPay.shop",
        &Json::obj([("code", Json::str(code))]),
    )
    .ok();
    said.get("shop").unwrap().clone()
}
pub struct Pay<'a> {
    pub id: &'a str,
    pub code: &'a str,
    pub minor: &'a str,
    pub debit: &'a str,
}
pub fn pay(k: &Kit, user: &str, shop: &Json, p: &Pay<'_>) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(p.id)),
            ("payee", Json::str(text(shop, "payee"))),
            ("minor", Json::str(p.minor)),
            ("currency", Json::str("IDR")),
            ("debit", Json::str(p.debit)),
            ("fee", Json::str("0")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("new")),
            ("firstMs", Json::str("now")),
            ("shopCode", Json::str(p.code)),
        ]),
    )
}
pub fn tick(k: &Kit) {
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    k.door.run_bank_orders().unwrap();
}
pub fn has(k: &Kit, user: &str) -> String {
    k.money().holds(user, None, "USDC")
}

#[test]
fn a_shop_gets_its_rupiah_once_and_the_bill_is_never_paid_again() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let code = code_of(&k, "Kopi Satu");
    let shop = scan(&k, HOLDER, &code);
    assert_eq!(text(&shop, "minor"), "45000");
    assert_eq!(shop.get("paid"), Some(&Json::Null));
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    // What the phone says about the price, the amount or the code decides nothing.
    for wrong in [
        Pay {
            debit: "242",
            ..bill
        },
        Pay {
            minor: "18522",
            debit: "100",
            ..bill
        },
        Pay {
            code: &code.replace("45000", "95000"),
            ..bill
        },
    ] {
        assert_ne!(pay(&k, HOLDER, &shop, &wrong).0, 200);
    }
    // Somebody else's saved shop isn't theirs to pay from.
    assert_ne!(pay(&k, OTHER, &shop, &bill).0, 200);
    assert_eq!(has(&k, HOLDER), "40");

    let receipt = pay(&k, HOLDER, &shop, &bill).ok();
    assert_eq!(text(&receipt, "stage"), "arrived");
    assert_eq!(text(&receipt, "shop"), "Kopi Satu");
    assert_eq!(has(&k, HOLDER), "37.57");
    // The second press, and a worker that looks again.
    assert_eq!(text(&pay(&k, HOLDER, &shop, &bill).ok(), "id"), id);
    tick(&k);
    assert_eq!(has(&k, HOLDER), "37.57");
    // A second scan shows the first payment, and another number for the same bill goes nowhere, for anybody.
    assert_eq!(text(&scan(&k, HOLDER, &code), "paid"), id);
    let second = uuid();
    let again = Pay {
        id: &second,
        ..bill
    };
    assert_eq!(
        pay(&k, HOLDER, &shop, &again).code(),
        "bank.partner_move_conflict"
    );
    let theirs = scan(&k, OTHER, &code);
    assert_eq!(theirs.get("taken"), Some(&Json::Bool(true)));
    assert_eq!(theirs.get("paid"), Some(&Json::Null));
    assert_eq!(
        pay(&k, OTHER, &theirs, &again).code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(
        (has(&k, HOLDER), has(&k, OTHER)),
        ("37.57".into(), "40".into())
    );
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_payments"), 1);
    // A shop is no payee for a later bill.
    let home = call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("payees"), Some(&Json::Array(Vec::new())));
}

fn quote(k: &Kit, user: &str, shop: &Json, minor: &str) -> Answer {
    call(
        k,
        user,
        CUSTOMER,
        "bankPay.quote",
        &Json::obj([
            ("payee", Json::str(text(shop, "payee"))),
            ("minor", Json::str(minor)),
        ]),
    )
}

#[test]
fn somebody_new_reads_the_bill_and_what_is_missing_and_pays_it_once_the_dollars_came() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let new = uuid();
    let code = code_of(&k, "Kopi Satu");
    let open = call(&k, &new, CUSTOMER, "bankPay.shopsOpen", &Json::Null).ok();
    assert_eq!(open.get("open"), Some(&Json::Bool(true)));
    let shop = scan(&k, &new, &code);
    assert_eq!(text(&shop, "minor"), "45000");
    let price = quote(&k, &new, &shop, "45000").ok();
    assert_eq!(text(&price, "debit"), "243");
    let preview = price.get("preview").unwrap();
    assert_eq!(text(preview, "missing"), "243");
    assert_eq!(text(preview, "nowLeft"), "1000");
    // A code that was only read is no bank payment of theirs, so their empty list stays an answer.
    let home = call(&k, &new, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("orders"), Some(&Json::Array(Vec::new())));
    // Somebody else's scan isn't theirs to ask about.
    assert_ne!(quote(&k, &uuid(), &shop, "45000").0, 200);
    // Reading opens no account, and nothing goes out without one.
    assert!(
        k.money()
            .0
            .lock()
            .book
            .holding(&svc_bank::partner::AccountRef::main(&new, "USDC"))
            .is_none()
    );
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    assert_ne!(pay(&k, &new, &shop, &bill).0, 200);
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_payments"), 0);
    // A part of it came, then all of it: the same code is still good.
    k.money().fund(&new, None, "USDC", "1");
    crate::support::switch(k.money().0, &new, |s| "off".clone_into(&mut s.custody));
    let price = quote(&k, &new, &shop, "45000").ok();
    assert_eq!(text(price.get("preview").unwrap(), "missing"), "143");
    k.money().fund(&new, None, "USDC", "1.43");
    let price = quote(&k, &new, &shop, "45000").ok();
    assert_eq!(price.get("preview").unwrap().get("missing"), None);
    assert_eq!(text(&pay(&k, &new, &shop, &bill).ok(), "stage"), "arrived");
    assert_eq!(has(&k, &new), "0");
}

#[test]
fn an_account_that_is_switched_off_is_no_new_one() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let code = code_of(&k, "Kopi Satu");
    let shop = scan(&k, HOLDER, &code);
    crate::support::switch(k.money().0, HOLDER, |s| "on".clone_into(&mut s.custody));
    assert_ne!(quote(&k, HOLDER, &shop, "45000").0, 200);
}

#[test]
fn a_lost_answer_is_looked_up_and_dollars_for_a_closed_shop_come_back_once() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let code = code_of(&k, "Toko Tiga");
    let shop = scan(&k, HOLDER, &code);
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "30000",
        debit: "162",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "submitting"
    );
    let second = uuid();
    let again = Pay {
        id: &second,
        ..bill
    };
    assert_eq!(
        pay(&k, HOLDER, &shop, &again).code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(text(&scan(&k, HOLDER, &code), "paid"), id);
    tick(&k);
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    assert_eq!(has(&k, HOLDER), "38.38");

    let closed = code_of(&k, "Toko Empat");
    let shop = scan(&k, HOLDER, &closed);
    let refused = uuid();
    let bill = Pay {
        id: &refused,
        code: &closed,
        minor: "25000",
        debit: "135",
    };
    for _ in 0..2 {
        assert_eq!(
            text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
            "stopped"
        );
        tick(&k);
        assert_eq!(has(&k, HOLDER), "38.38");
    }
    // It went nowhere, so the bill is still theirs to pay.
    assert_eq!(scan(&k, HOLDER, &closed).get("paid"), Some(&Json::Null));
}

#[test]
fn a_frozen_account_pays_no_shop_and_what_waited_never_leaves_later() {
    let bank = PretendBank::start();
    let Some(mut k) = open(&bank) else { return };
    let code = code_of(&k, "Warung Dua");
    let shop = scan(&k, HOLDER, &code);
    assert_eq!(shop.get("minor"), Some(&Json::Null));
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "18522",
        debit: "100",
    };
    let frozen = identity(&k, true);
    k.door = k.door.with_transfers(frozen);
    assert_ne!(pay(&k, HOLDER, &shop, &bill).0, 200);
    assert_eq!(has(&k, HOLDER), "40");
    let free = identity(&k, false);
    k.door = k.door.with_transfers(free);
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    assert_eq!(has(&k, HOLDER), "39");
    // One that was written down and held up: by the time it could go, nobody stands at the till any more.
    let late = uuid();
    let now = k.door.now().0;
    for sql in [
        "INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,cadence,times,first_ms,source)
            SELECT $1::text::uuid,user_id,payee,minor,debit,cadence,times,first_ms,source FROM bank.bank_plans WHERE $2::int8>0",
        "INSERT INTO bank.shop_payments(plan,user_id,code,once)
            SELECT $1::text::uuid,user_id,code,once FROM bank.shop_payments WHERE $2::int8>0",
        "INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at)
            SELECT $1::text::uuid,user_id,label,amount,timestamptz 'epoch'+($2::int8-121000)*interval '1 millisecond','waiting',now(),true,payee,
            timestamptz 'epoch'+($2::int8-121000)*interval '1 millisecond' FROM bank.dated_bills",
        "INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms)
            VALUES($1::text::uuid,$1::text::uuid,0,$2::int8-121000,0)",
    ] {
        k.db.client().execute(sql, &[&late, &now]).unwrap();
    }
    tick(&k);
    assert_eq!(text(&pay_stage(&k, &late), "stage"), "cancelled");
    assert_eq!(has(&k, HOLDER), "39");
}
fn pay_stage(k: &Kit, id: &str) -> Json {
    let orders = list(call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok());
    orders.into_iter().find(|o| text(o, "id") == id).unwrap()
}

pub fn alarms(k: &Kit) -> Vec<Json> {
    list(call(k, HOLDER, &["admin:read"], "ops.shopAlarms", &Json::Null).ok())
}

#[test]
fn when_rupiah_run_low_one_of_two_is_paid_and_the_other_is_told_before_any_dollars_move() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let code = code_of(&k, "Warung Dua");
    let shops = [HOLDER, OTHER].map(|user| (user, scan(&k, user, &code), uuid()));
    let bill = |id| Pay {
        id,
        code: &code,
        minor: "150000",
        debit: "810",
    };
    let rail = || call(&k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    assert_eq!(rail().get("free"), Some(&Json::Null));
    tick(&k);
    assert_eq!(text(&rail(), "free"), "50000000");
    assert!(alarms(&k).is_empty());

    // The alarm comes before anybody is refused, and once.
    bank.rehearse(&["leave", "200000"]);
    for _ in 0..2 {
        tick(&k);
        let raised = alarms(&k);
        assert_eq!(raised.len(), 1);
        assert_eq!(text(&raised[0], "kind"), "rupiah_low");
        assert!(text(&raised[0], "says").starts_with("Rp 200,000 left"));
    }

    let answers = std::thread::scope(|s| {
        let both: Vec<_> = shops
            .iter()
            .map(|(user, shop, id)| {
                let (k, bill) = (&k, &bill);
                s.spawn(move || (*user, pay(k, user, shop, &bill(id))))
            })
            .collect();
        both.into_iter()
            .map(|t| t.join().unwrap())
            .collect::<Vec<_>>()
    });
    let paid: Vec<&str> = answers
        .iter()
        .filter(|(_, a)| a.0 == 200)
        .map(|(user, _)| *user)
        .collect();
    assert_eq!(paid.len(), 1);
    for (user, answer) in &answers {
        if *user == paid[0] {
            assert_eq!(has(&k, user), "31.9");
        } else {
            assert_eq!(answer.code(), "bank.shop_not_now");
            assert_eq!(has(&k, user), "40");
        }
    }
    // Nothing of the refused one was written down, so nothing of it can leave later.
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_payments"), 1);
    assert_eq!(count(&k, "SELECT count(*) FROM bank.bank_orders"), 1);
    tick(&k);
    assert_eq!(text(&rail(), "balance"), "50000");
    // The price says it before the hold, and a smaller bill still goes.
    let (user, shop, _) = shops.iter().find(|(u, ..)| *u != paid[0]).unwrap();
    for (minor, not_now) in [("50001", Some(&Json::Bool(true))), ("50000", None)] {
        let price = call(
            &k,
            user,
            CUSTOMER,
            "bankPay.quote",
            &Json::obj([
                ("payee", Json::str(text(shop, "payee"))),
                ("minor", Json::str(minor)),
            ]),
        )
        .ok();
        assert_eq!(price.get("preview").unwrap().get("notNow"), not_now);
    }
    // Filled up again, both alarms are over.
    assert_eq!(
        alarms(&k)
            .iter()
            .filter(|a| a.get("endedAt") == Some(&Json::Null))
            .count(),
        2
    );
    bank.rehearse(&["leave", "50000000"]);
    tick(&k);
    assert!(
        alarms(&k)
            .iter()
            .all(|a| a.get("endedAt") != Some(&Json::Null))
    );
}

#[test]
fn what_the_shop_adds_is_in_the_price_and_a_tip_comes_only_where_the_code_asks() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let tries = |name: &str, sums: &[(&str, &str, bool)]| {
        let code = code_of(&k, name);
        let shop = scan(&k, HOLDER, &code);
        for (minor, debit, goes) in sums {
            let id = uuid();
            let bill = Pay {
                id: &id,
                code: &code,
                minor,
                debit,
            };
            assert_eq!(pay(&k, HOLDER, &shop, &bill).0 == 200, *goes, "{minor}");
        }
        shop
    };
    // The till adds 10%: nobody pays the bill without it, and nobody more.
    let service = tries(
        "Restoran Enam",
        &[
            ("200000", "1080", false),
            ("240000", "1296", false),
            ("220000", "1188", true),
        ],
    );
    assert_eq!(text(&service, "minor"), "220000");
    assert_eq!(text(&service, "charge"), "20000");
    assert_eq!(has(&k, HOLDER), "28.12");
    // It asks for a tip: the bill or more, and never less.
    let tip = tries(
        "Kedai Tujuh",
        &[("45000", "243", false), ("55000", "297", true)],
    );
    assert_eq!(tip.get("asksTip"), Some(&Json::Bool(true)));
    assert_eq!(tip.get("charge"), Some(&Json::Null));
    assert_eq!(has(&k, HOLDER), "25.15");
    // A bill that asks for nothing is paid exactly.
    tries("Kopi Satu", &[("50000", "270", false)]);
    assert_eq!(has(&k, HOLDER), "25.15");
}

const DAY: i64 = 86_400_000;
fn landlord(k: &Kit) -> String {
    let id = uuid();
    call(
        k,
        HOLDER,
        CUSTOMER,
        "bankPay.save",
        &Json::obj([
            ("id", Json::str(&id)),
            ("country", Json::str("GB")),
            ("name", Json::str("Test Return")),
            ("account", Json::str("00000002")),
            ("bank", Json::str("00-00-00")),
        ]),
    )
    .ok();
    id
}
/// A transfer to the landlord: how it stands after it was asked for.
fn transfer(k: &Kit, to: &str, id: &str, (minor, debit): (&str, &str), due: i64) -> String {
    let said = call(
        k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(id)),
            ("payee", Json::str(to)),
            ("minor", Json::str(minor)),
            ("currency", Json::str("GBP")),
            ("debit", Json::str(debit)),
            ("fee", Json::str("0")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("new")),
            ("firstMs", Json::str(due.to_string())),
        ]),
    );
    text(&said.ok(), "stage")
}
fn stage_of(k: &Kit, id: &str) -> String {
    k.db.client()
        .query_one(
            "SELECT stage FROM bank.bank_orders WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap()
        .get(0)
}
/// Changes what the partner has in its own book.
fn at_the_partner(bank: &PretendBank, sql: &str) {
    let settings = bank.settings();
    let key = settings.get("RAIL_BANK_SECRET_FILE").unwrap();
    let book = std::path::Path::new(key).with_file_name("book.sqlite");
    let done = std::process::Command::new("node")
        .args([
            "-e",
            "new (require('node:sqlite').DatabaseSync)(process.argv[1]).exec(process.argv[2])",
        ])
        .arg(book)
        .arg(sql)
        .status()
        .unwrap();
    assert!(done.success());
}

// Catches: a transfer that stays unsent, or came back unnoticed, because shop bills that were paid long ago are asked about first.
#[test]
fn old_shop_bills_hold_up_no_transfer_and_hide_none_that_came_back() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let round = || k.door.run_bank_orders().unwrap();
    let sql = |what: &str| k.db.client().batch_execute(what).unwrap();
    k.money().fund(HOLDER, None, "USDC", "100");
    let code = code_of(&k, "Warung Dua");
    let shop = scan(&k, HOLDER, &code);
    for n in 0..60 {
        let id = uuid();
        let minor = (10_000 + n * 100).to_string();
        let price = quote(&k, HOLDER, &shop, &minor).ok();
        let bill = Pay {
            id: &id,
            code: &code,
            minor: &minor,
            debit: &text(&price, "debit"),
        };
        let paid = pay(&k, HOLDER, &shop, &bill).ok();
        assert_eq!(text(&paid, "stage"), "arrived");
    }
    let spending = || parse_amount(&has(&k, HOLDER)).unwrap().scaled() / 10_i128.pow(16);
    let start = spending();

    let to = landlord(&k);
    let now = k.door.now().0;
    let [today, stuck, gone] = [(); 3].map(|()| uuid());
    // Its day has come.
    assert_eq!(
        transfer(&k, &to, &today, ("1001", "1252"), now + DAY),
        "reserved"
    );
    sql(&format!(
        "UPDATE bank.bank_orders SET due_ms={now}-1000,retry_ms=2 WHERE id='{today}';
         UPDATE bank.dated_bills SET due_at=now()-interval '1 second' WHERE id='{today}'"
    ));
    // It has left Spending, and the request never reached the partner.
    assert_eq!(transfer(&k, &to, &stuck, ("801", "1002"), now), "accepted");
    at_the_partner(
        &bank,
        &format!("DELETE FROM journal WHERE ref='{stuck}'; DELETE FROM orders WHERE ref='{stuck}'"),
    );
    sql(&format!(
        "UPDATE bank.bank_orders SET stage='submitting',attempted=false,retry_ms=1 WHERE id='{stuck}';
         UPDATE bank.bank_orders SET retry_ms=0,due_ms=due_ms-{DAY},arrived_ms=arrived_ms-{DAY} WHERE stage='arrived'"
    ));
    assert_eq!(spending(), start - 1252 - 1002);
    round();
    for id in [&today, &stuck] {
        assert_eq!(stage_of(&k, id), "accepted");
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:pay")).len(), 1);
    }
    assert_eq!(spending(), start - 1252 - 1002);

    // One that arrived comes back while more is under way than one round takes.
    assert_eq!(transfer(&k, &to, &gone, ("401", "502"), now), "accepted");
    at_the_partner(&bank, "UPDATE clock SET offset=60000");
    tick(&k);
    sql(&format!(
        "UPDATE bank.bank_orders SET retry_ms=0 WHERE id='{gone}'"
    ));
    round();
    assert_eq!(stage_of(&k, &gone), "arrived");
    at_the_partner(
        &bank,
        &format!(
            "UPDATE orders SET started=started-{} WHERE ref='{gone}'",
            4 * DAY
        ),
    );
    let later = i64::MAX;
    sql(&format!(
        "UPDATE bank.bank_orders SET retry_ms={later};
         UPDATE bank.bank_orders SET retry_ms=1 WHERE id='{gone}';
         UPDATE bank.bank_orders SET retry_ms=0,stage='submitting' WHERE id IN
            (SELECT o.id FROM bank.bank_orders o JOIN bank.shop_payments s ON s.plan=o.plan ORDER BY o.id LIMIT 55)"
    ));
    round();
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.bank_orders WHERE stage='submitting'"
        ),
        7
    );
    assert_eq!(stage_of(&k, &gone), "returned");
    assert_eq!(spending(), start - 1252 - 1002);
    tick(&k);
    assert_eq!(spending(), start - 1252 - 1002);
}

// Catches: a paid bill that is asked about for ever, or one that isn't asked about while it can still come back.
#[test]
fn a_paid_bill_is_asked_about_less_often_as_it_gets_older_and_then_no_more() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let code = code_of(&k, "Kopi Satu");
    let shop = scan(&k, HOLDER, &code);
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill).ok(), "stage"),
        "arrived"
    );
    let after = |days: i64| {
        let now = k.door.now().0;
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET retry_ms=0,arrived_ms=$1",
                &[&(now - days * DAY)],
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage_of(&k, &id), "arrived");
        let next: i64 =
            k.db.client()
                .query_one("SELECT retry_ms FROM bank.bank_orders", &[])
                .unwrap()
                .get(0);
        if next == i64::MAX {
            None
        } else {
            Some((next - now + 1_800_000) / 3_600_000)
        }
    };
    for (days, hours) in [
        (0, Some(1)),
        (1, Some(1)),
        (12, Some(12)),
        (24, Some(24)),
        (89, Some(24)),
        (90, None),
    ] {
        assert_eq!(after(days), hours, "after {days} days");
    }
    // No answer says nothing about it, so it is asked again soon, however old it is.
    drop(bank);
    assert_eq!(after(89), Some(1));
    assert_eq!(after(90), Some(1));
}

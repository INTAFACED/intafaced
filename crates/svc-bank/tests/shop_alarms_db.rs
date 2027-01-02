#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! What rings the founders' phones about paying shops, and who ends it. They ring while `rings` names it: the alarm asks the same question.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{Answer, CUSTOMER, HOLDER, Kit, OTHER, call, text, uuid};
use crate::shop_payments_db::{Pay, alarms, code_of, open, pay, scan, tick};
use crate::shop_sure_ends_db::waited;
use service_kit::json::Json;
use std::collections::BTreeMap;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};

/// Somebody of the staff, who isn't the customer.
const STAFF: &str = "55555555-5555-4555-8555-555555555555";
const SAYS: &[&str] = &["admin:read", "admin:write"];
const WHY: &str = "The shop gave it back in cash.";

/// Number and kind of everything that rings, the oldest first.
pub fn rings(k: &Kit) -> Vec<(String, String)> {
    k.db.client()
        .query(
            "SELECT id::text,kind FROM bank.shop_alarms WHERE ended_ms IS NULL ORDER BY bank.shop_alarms.id",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
}
pub fn kinds(k: &Kit) -> Vec<String> {
    rings(k).into_iter().map(|one| one.1).collect()
}
pub fn says(k: &Kit, scopes: &[&str], id: &str, settled: bool, why: &str) -> Answer {
    let said = Json::obj([
        ("id", Json::str(id)),
        ("settled", Json::Bool(settled)),
        ("reason", Json::str(why)),
    ]);
    call(k, STAFF, scopes, "ops.settleShopAlarm", &said)
}
pub fn settles(k: &Kit, id: &str) -> Json {
    says(k, SAYS, id, true, WHY).ok()
}
fn one(k: &Kit, id: &str) -> Json {
    alarms(k).into_iter().find(|a| text(a, "id") == id).unwrap()
}
/// What the staff reads about the money of shops, in the payments and in the days beside the partner's statement.
pub fn books(k: &Kit) -> String {
    ["ops.shopMoney", "ops.shopDays"]
        .map(|path| call(k, HOLDER, &["admin:read"], path, &Json::Null).ok())
        .map(|said| match said {
            // When it was looked at last changes with each look.
            Json::Array(rows) => rows
                .iter()
                .map(|r| {
                    ["id", "day", "state", "unexplained", "asked", "ours"]
                        .iter()
                        .map(|n| r.get(n).map_or_else(String::new, Json::compact))
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .collect::<Vec<_>>()
                .join("; "),
            _ => String::new(),
        })
        .join(" | ")
}
fn pays(k: &Kit, minor: &str, debit: &str) -> String {
    let code = code_of(k, "Warung Dua");
    let (shop, id) = (scan(k, HOLDER, &code), uuid());
    let bill = Pay {
        id: &id,
        code: &code,
        minor,
        debit,
    };
    let _unsure = pay(k, HOLDER, &shop, &bill);
    id
}
fn elsewhere(k: &Kit, id: &str) {
    let said = Json::obj([("id", Json::str(id))]);
    call(k, HOLDER, CUSTOMER, "bankPay.shopElsewhere", &said).ok();
}
/// The shop got its rupiah, and its customer had paid another way by then.
fn twice(k: &Kit, bank: &PretendBank, minor: &str, debit: &str) -> String {
    bank.rehearse(&["lose", "submit", "1"]);
    let id = pays(k, minor, debit);
    waited(k, &id);
    elsewhere(k, &id);
    id
}
fn is_open(k: &Kit) -> bool {
    let said = call(k, OTHER, CUSTOMER, "bankPay.shopsOpen", &Json::Null).ok();
    said.get("open") == Some(&Json::Bool(true))
}

/// Catches: a settled alarm that rings on, because each later look at the payment raises it anew; and one that is settled along with another.
#[test]
fn a_double_payment_that_somebody_settled_is_quiet_and_every_other_one_still_rings() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let first = twice(&k, &bank, "50000", "270");
    let second = twice(&k, &bank, "60000", "324");
    assert_eq!(kinds(&k), ["paid_twice", "paid_twice"]);
    let ids: Vec<String> = rings(&k).into_iter().map(|one| one.0).collect();
    // The first look at the partner's statement writes today down. What is compared stands after it.
    tick(&k);
    let before = books(&k);
    assert!(before.contains("running"), "{before}");

    // Whoever may only read, or gives no reason, ends nothing.
    assert_eq!(says(&k, &["admin:read"], &ids[0], true, WHY).0, 403);
    assert_eq!(says(&k, SAYS, &ids[0], true, "  paid  ").0, 400);
    assert_eq!(
        says(&k, SAYS, "999999", true, WHY).code(),
        "bank.shop_alarm_not_found"
    );
    assert_eq!(rings(&k).len(), 2);

    // It is found by its shop, its amounts and its time. The number stands beside that.
    let one_says = one(&k, &ids[0]);
    let says_it = text(&one_says, "says");
    assert!(
        says_it.starts_with("The payment of Rp 50,000 ($2.70) to Warung Dua on "),
        "{says_it}"
    );
    assert!(says_it.ends_with(" UTC reached its shop after the customer had paid another way. They have their dollars back."), "{says_it}");
    assert!(!says_it.contains(&first) && !text(&one_says, "payment").is_empty());
    assert!(text(&one_says, "todo").contains("Settled"));

    let said = settles(&k, &ids[0]);
    assert_eq!(
        ["settledBy", "settledWhy", "ends"].map(|n| text(&said, n)),
        [STAFF, WHY, "open"]
    );
    assert_ne!(said.get("endedAt"), Some(&Json::Null));
    assert_eq!(said.get("todo"), Some(&Json::Null));
    assert_eq!(text(&said, "settledByName"), "the-staff");
    for _ in 0..3 {
        elsewhere(&k, &first);
        elsewhere(&k, &second);
        tick(&k);
        assert_eq!(rings(&k), [(ids[1].clone(), "paid_twice".to_owned())]);
    }
    // A second press changes nothing, and the first word stays.
    let again = says(&k, SAYS, &ids[0], true, "Somebody else said this.").ok();
    assert_eq!(again, said);
    // It says who still owes what, as before.
    assert_eq!(books(&k), before);
}

/// Catches: a matter that was settled too early and never rings again.
#[test]
fn what_isnt_sorted_out_after_all_rings_again_until_it_is_settled_anew() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    let payment = twice(&k, &bank, "50000", "270");
    let first = rings(&k)[0].0.clone();
    // Nothing has been settled yet, so there is nothing to take back.
    says(&k, SAYS, &first, false, "The cash never came.").ok();
    assert_eq!(rings(&k).len(), 1);
    settles(&k, &first);
    assert!(rings(&k).is_empty());
    for _ in 0..2 {
        let said = says(&k, SAYS, &first, false, "The cash never came.").ok();
        assert_eq!(text(&said, "againWhy"), "The cash never came.");
        assert_eq!(text(&said, "ends"), "settle");
        elsewhere(&k, &payment);
        tick(&k);
        let now = rings(&k);
        assert_eq!(now.len(), 1);
        assert_ne!(now[0].0, first, "a new number, so that phones ring for it");
    }
    assert_eq!(text(&one(&k, &first), "settledWhy"), WHY);
    let second = rings(&k)[0].0.clone();
    settles(&k, &second);
    elsewhere(&k, &payment);
    tick(&k);
    assert!(rings(&k).is_empty());
}

fn another_door(k: &Kit, settings: &[(&str, &str)]) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .chain(settings)
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: "a-secret-of-a-door-without-shops-long-enough".to_owned(),
        services: ServiceAuth::unwired(),
        env,
        now: door::system_now,
        store: k.db.store(),
    })
    .unwrap()
}

/// Catches: phones that ring all night for shops that are switched off; and a partner that is only broken, and falls silent with them.
#[test]
fn shops_that_are_switched_off_ring_for_nobody_and_open_again_only_when_it_is_over() {
    let bank = PretendBank::start();
    let Some(k) = open(&bank) else { return };
    twice(&k, &bank, "50000", "270");
    bank.rehearse(&["lose", "submit", "1"]);
    pays(&k, "60000", "324");
    bank.rehearse(&["deaf", "submit", "1"]);
    pays(&k, "70000", "378");
    assert_eq!(kinds(&k), ["paid_twice", "silence"]);
    let silence = rings(&k)[1].0.clone();
    // By hand it would let people pay into it.
    assert_eq!(
        says(&k, SAYS, &silence, true, WHY).code(),
        "bank.shop_alarm_ends_itself"
    );

    let broken = another_door(&k, &[("RAIL_BANK_STATUS", "unavailable")]);
    broken.end_alarms_of_closed_shops().unwrap();
    k.door.end_alarms_of_closed_shops().unwrap();
    assert_eq!(kinds(&k), ["paid_twice", "silence"]);

    let off = another_door(&k, &[]);
    for _ in 0..2 {
        off.end_alarms_of_closed_shops().unwrap();
        // The shop still has rupiah that it owes.
        assert_eq!(kinds(&k), ["paid_twice"]);
    }

    // On again, with a partner that lost its book: what was open then has no end, so nobody pays, and phones hear it again.
    assert!(!is_open(&k));
    bank.rehearse(&["forget"]);
    tick(&k);
    assert_eq!(kinds(&k), ["paid_twice", "silence"]);
    assert!(!is_open(&k));

    // Off and on once more, and each has its end now: it opens, and nothing is left to ring.
    off.end_alarms_of_closed_shops().unwrap();
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='stopped' WHERE stage='review'",
            &[],
        )
        .unwrap();
    tick(&k);
    assert!(is_open(&k));
    assert_eq!(kinds(&k), ["paid_twice"]);
}

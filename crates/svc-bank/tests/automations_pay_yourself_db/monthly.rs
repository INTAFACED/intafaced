//! A person's original calendar and consent survive repeats, pauses and retries.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, OTHER, Opts, call, text, uuid, with_clock};
use service_kit::{
    json::Json,
    time::{Instant, zod_datetime},
};
use std::cell::Cell;
use svc_bank::transfers::{
    Wiring,
    ports::{LockState, MemoryIdentity, Pauses},
};

#[path = "availability.rs"]
mod availability;
#[path = "due_time.rs"]
mod due_time;
#[path = "set_aside.rs"]
mod set_aside;

thread_local! { static CLOCK: Cell<i64> = const {Cell::new(0)}; }
fn at(date: &str) -> i64 {
    zod_datetime(date, false).unwrap().0
}
fn clock() -> Instant {
    Instant(CLOCK.get())
}
fn identity(mut k: Kit, pauses: Vec<(i64, Option<i64>)>, frozen: bool) -> Kit {
    let lock = MemoryIdentity::default();
    lock.set_lock(
        HOLDER,
        LockState {
            self_frozen: frozen,
            ..LockState::default()
        },
    );
    lock.pauses.lock().unwrap().insert(
        HOLDER.into(),
        Pauses {
            observed: clock().0,
            periods: pauses,
        },
    );
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::new(lock),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    k
}
fn setup(bank: &PretendBank, enabled: bool) -> Option<(Kit, String)> {
    CLOCK.set(at("2027-01-01T00:00:00Z"));
    let mut env = bank.settings();
    if enabled {
        env.insert("BANK_MONTHLY_BILLS".into(), "on".into());
    }
    let mut k = with_clock(Opts::default(), env, clock)?;
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    let payee = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.save",
        &Json::obj([
            ("id", Json::str(&payee)),
            ("country", Json::str("US")),
            ("name", Json::str("Test Apartment")),
            ("account", Json::str("0000000001")),
            ("bank", Json::str("000000000")),
        ]),
    )
    .ok();
    Some((k, payee))
}
fn rent(id: &str, payee: &str, amount: &str) -> Json {
    Json::obj([
        ("id", Json::str(id)),
        ("payee", Json::str(payee)),
        ("minor", Json::str(amount)),
        ("debit", Json::str(amount)),
        ("currency", Json::str("USD")),
        ("fee", Json::str("0")),
        ("cadence", Json::str("monthly")),
        ("times", Json::str("ongoing")),
        ("source", Json::str("bill")),
        ("billLabel", Json::str("Rent")),
        ("timeZone", Json::str("Europe/Berlin")),
        ("firstMs", Json::str(at("2027-01-30T23:10:00Z").to_string())),
        ("nextMs", Json::str(at("2027-02-27T23:10:00Z").to_string())),
    ])
}
fn change(j: &Json, key: &str, value: &str) -> Json {
    let mut j = j.clone();
    if let Json::Object(fields) = &mut j {
        fields.retain(|(name, _)| name != key);
        fields.push((key.to_owned(), Json::str(value)));
    }
    j
}
fn orders(k: &Kit) -> Vec<Json> {
    let Json::Array(rows) = call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok() else {
        panic!()
    };
    rows
}
fn run(k: &Kit, date: &str) {
    CLOCK.set(at(date));
    k.door.run_bank_orders().unwrap();
}

#[test]
fn a_skipped_month_leaves_the_money_free_until_the_next_turn() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "200");
    let plan = uuid();
    let instruction = rent(&plan, &payee, "4900");
    call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &instruction).ok();
    let skip = Json::obj([
        ("monthlyPlan", Json::str(&plan)),
        ("skip", Json::str(&plan)),
    ]);
    call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &skip).ok();
    let rows = orders(&k);
    let wait = rows[0].get("wait").unwrap();
    assert_eq!(text(wait, "reason"), "turn");
    assert_eq!(text(wait, "fromMs"), text(&instruction, "firstMs"));
    assert_eq!(rows[0].get("missing"), None);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "200");
    run(&k, "2027-01-30T23:10:00Z");
    let rows = orders(&k);
    assert_eq!(text(&rows[0], "stage"), "reserved");
    assert_eq!(rows[0].get("wait"), None);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "151");
}

#[test]
fn one_approved_rent_returns_to_the_31st_and_a_retried_skip_never_skips_march() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "3000");
    let plan = uuid();
    let instruction = rent(&plan, &payee, "120001");
    for _ in 0..2 {
        let first = call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &instruction).ok();
        assert_eq!(text(&first, "stage"), "reserved");
        assert_eq!(text(&first, "times"), "ongoing");
        let monthly = first.get("monthly").unwrap();
        assert_eq!(text(monthly, "day"), "31");
        assert_eq!(text(monthly, "nextMs"), text(&instruction, "nextMs"));
    }
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "1799.99");
    for changed in [
        rent(&plan, &payee, "120002"),
        change(&instruction, "id", &uuid()),
        change(&instruction, "timeZone", "Europe/Paris"),
        change(&instruction, "payee", &uuid()),
        change(
            &instruction,
            "firstMs",
            &at("2027-01-29T23:10:00Z").to_string(),
        ),
    ] {
        assert_ne!(
            call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &changed).0,
            200
        );
    }
    run(&k, "2027-01-30T23:10:00Z");
    // Restart after the bank recorded the transfer but its reply was lost.
    // The owner already sees February. The clock moves backwards first.
    let february = text(&orders(&k)[0], "id");
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='submitting',retry_ms=0 WHERE id=$1::text::uuid",
            &[&plan],
        )
        .unwrap();
    run(&k, "2027-01-30T23:09:59Z");
    run(&k, "2027-01-30T23:10:01Z");
    let rows = orders(&k);
    assert_eq!(rows.len(), 2);
    assert_eq!(text(&rows[1], "stage"), "accepted");
    assert_eq!(text(&rows[0], "dueMs"), text(&instruction, "nextMs"));
    let feb = text(&rows[0], "id");
    assert_eq!(feb, february);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "599.98");
    let skip = Json::obj([("monthlyPlan", Json::str(&plan)), ("skip", Json::str(&feb))]);
    assert_ne!(call(&k, OTHER, CUSTOMER, "bankPay.cancel", &skip).0, 200);
    assert_ne!(
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &change(&skip, "skip", &plan)
        )
        .0,
        200
    );
    drop(bank);
    let k = identity(k, vec![], true);
    let home = call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("monthlyBills"), Some(&Json::Bool(false)));
    for _ in 0..2 {
        call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &skip).ok();
    }
    let rows = orders(&k);
    assert_eq!(rows.len(), 3);
    assert_eq!(
        text(&rows[0], "dueMs"),
        at("2027-03-30T22:10:00Z").to_string()
    );
    assert_eq!(text(&rows[0], "debit"), "120001");
    assert_eq!(text(&rows[0], "stage"), "waiting");
    for _ in 0..2 {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(&plan))]),
        )
        .ok();
    }
    for row in orders(&k) {
        let monthly = row.get("monthly").unwrap();
        assert_eq!(monthly.get("stopped"), Some(&Json::Bool(true)));
        assert_eq!(monthly.get("nextMs"), Some(&Json::Null));
    }
    run(&k, "2027-04-30T22:10:00Z");
    assert_eq!(orders(&k).len(), 3);
}

#[test]
fn several_months_frozen_never_catch_up_and_a_later_month_can_still_pay() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "60");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&uuid(), &payee, "1001"),
    )
    .ok();
    let begin = at("2027-01-15T00:00:00Z");
    let end = at("2027-03-01T00:00:00Z");
    let k = identity(k, vec![(begin, Some(end))], false);
    for _ in 0..3 {
        run(&k, "2027-03-01T00:01:00Z");
    }
    let rows = orders(&k);
    assert_eq!(rows.len(), 3);
    for missed in &rows[1..] {
        assert_eq!(text(missed, "pause"), end.to_string());
        assert!(missed.get("leftMs").is_none());
    }
    run(&k, "2027-03-30T22:10:01Z");
    let rows = orders(&k);
    assert_eq!(rows.len(), 4);
    assert_eq!(text(&rows[1], "stage"), "accepted");
    for missed in &rows[2..] {
        assert!(missed.get("leftMs").is_none());
    }
}

#[test]
fn a_short_month_does_not_end_the_plan_and_a_different_preview_never_starts_one() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    let id = uuid();
    let good = rent(&id, &payee, "120001");
    for wrong in [
        change(&good, "nextMs", "1"),
        change(&good, "timeZone", "BAD/ZONE"),
        change(&good, "source", "new"),
        change(&good, "cadence", "once"),
        change(&good, "currency", "GBP"),
        change(&good, "minor", "120002"),
        change(&good, "times", "1"),
        rent(&id, &payee, "500001"),
        change(
            &change(&good, "reference", "RENT-1"),
            "previousInvoice",
            "first",
        ),
    ] {
        assert_ne!(
            call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &wrong).0,
            200
        );
    }
    CLOCK.set(at("2027-01-30T12:00:00Z"));
    assert_eq!(
        call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &good).code(),
        "bank.personal_transfer_daily_limit_exceeded"
    );
    assert!(orders(&k).is_empty());
    CLOCK.set(at("2027-01-01T00:00:00Z"));
    assert_eq!(
        text(
            &call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &good).ok(),
            "stage"
        ),
        "waiting"
    );
    run(&k, "2027-01-30T23:10:01Z");
    let rows = orders(&k);
    assert_eq!(text(&rows[1], "stage"), "cancelled");
    assert_eq!(text(&rows[0], "stage"), "waiting");
    k.money().fund(HOLDER, None, "USDC", "1200.01");
    run(&k, "2027-02-27T23:10:01Z");
    assert_eq!(text(&orders(&k)[1], "stage"), "accepted");
}

#[test]
fn monthly_is_opt_in_and_the_calendar_keeps_its_local_time_across_clock_changes() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, false) else {
        return;
    };
    assert_ne!(
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.schedule",
            &rent(&uuid(), &payee, "101")
        )
        .0,
        200
    );
    assert!(orders(&k).is_empty());
    for (local, n, utc) in [
        ("2028-01-31 00:10", 1, "2028-02-28T23:10:00Z"),
        ("2027-02-28 02:30", 1, "2027-03-28T01:30:00Z"),
        ("2027-08-31 02:30", 2, "2027-10-31T01:30:00Z"),
        ("2027-10-01 00:10", 1, "2027-10-31T23:10:00Z"),
    ] {
        let due: i64 =
            k.db.client()
                .query_one(
                    "SELECT bank.monthly_due($1::text::timestamp,'Europe/Berlin',$2)",
                    &[&local, &n],
                )
                .unwrap()
                .get(0);
        assert_eq!(due, at(utc));
    }
}

#[test]
fn a_locked_calendar_cannot_be_skipped_or_stopped() {
    let bank = PretendBank::start();
    let Some((mut k, payee)) = setup(&bank, true) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "200");
    let id = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&id, &payee, "4900"),
    )
    .ok();
    let lock = MemoryIdentity::default();
    lock.set_lock(
        HOLDER,
        LockState {
            locked: true,
            ..LockState::default()
        },
    );
    k.door = k.door.with_transfers(Wiring {
        lock: Box::new(lock),
        recipients: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    let before = orders(&k);
    for request in [
        Json::obj([("monthlyPlan", Json::str(&id)), ("skip", Json::str(&id))]),
        Json::obj([("id", Json::str(&id))]),
    ] {
        assert_ne!(
            call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &request).0,
            200
        );
        assert_eq!(orders(&k), before);
    }
}

#[test]
fn stopping_rent_preserves_the_month_already_sent() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "200");
    let id = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&id, &payee, "4900"),
    )
    .ok();
    run(&k, "2027-01-30T23:10:00Z");
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='review' WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
    drop(bank);
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&id))]),
    )
    .ok();
    let rows = orders(&k);
    assert_eq!(text(&rows[1], "stage"), "review");
    assert_eq!(text(&rows[0], "stage"), "cancelled");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "151");
}

#[test]
fn arrival_receipts_are_local_while_the_calendar_is_offline() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    let details = call(&k, HOLDER, CUSTOMER, "bankPay.receive", &Json::Null).ok();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&uuid(), &payee, "4900"),
    )
    .ok();
    drop(bank);
    let home = call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("receiving"), Some(&details));
}

#[test]
fn a_stopped_plan_confirms_an_unsubmitted_month_before_returning_it() {
    use svc_bank::partner::{MoveRequest, payouts_account};
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "200");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&id, &payee, "4900"),
    )
    .ok();
    CLOCK.set(at("2027-01-30T23:10:00Z"));
    let reserve = k
        .money()
        .moves(&format!("dated-bill:{id}:reserve"))
        .remove(0);
    k.money()
        .0
        .lock()
        .move_raw(
            &MoveRequest {
                key: format!("dated-bill:{id}:pay"),
                from: reserve.to,
                to: payouts_account("USDC"),
                amount: reserve.amount,
                payees: None,
            },
            clock(),
        )
        .unwrap();
    let mut db = k.db.client();
    db.execute(
        "UPDATE bank.bank_orders SET stage='submitting',retry_ms=0 WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    db.execute(
        "UPDATE bank.dated_bills SET sent_at=due_at WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&id))]),
    )
    .ok();
    assert_eq!(text(&orders(&k)[0], "stage"), "submitting");
    for _ in 0..2 {
        k.door.run_bank_orders().unwrap();
        assert_eq!(text(&orders(&k)[0], "stage"), "cancelled");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "200");
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:return")).len(), 1);
    }
}

/// The month went to the handoff while the bank was away: it left Spending here, and no submission ever reached the bank.
fn handed_over(k: &Kit, id: &str) {
    use svc_bank::partner::{MoveRequest, payouts_account};
    let reserve = k
        .money()
        .moves(&format!("dated-bill:{id}:reserve"))
        .remove(0);
    k.money()
        .0
        .lock()
        .move_raw(
            &MoveRequest {
                key: format!("dated-bill:{id}:pay"),
                from: reserve.to,
                to: payouts_account("USDC"),
                amount: reserve.amount,
                payees: None,
            },
            clock(),
        )
        .unwrap();
    let mut db = k.db.client();
    db.execute(
        "UPDATE bank.bank_orders SET stage='submitting',retry_ms=0 WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    db.execute(
        "UPDATE bank.dated_bills SET sent_at=due_at WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
}
fn set_aside(k: &Kit, payee: &str) -> String {
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "49");
    call(
        k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&id, payee, "4900"),
    )
    .ok();
    id
}
/// Every notice that a bill didn't go out: its key and whose it is.
fn missed(k: &Kit) -> Vec<(String, String)> {
    k.bus
        .sent()
        .into_iter()
        .filter(|(subject, _, _)| subject == "intafaced.bank.bill.expired")
        .map(|(_, key, envelope)| (key, text(envelope.get("payload").unwrap(), "userId")))
        .collect()
}
fn order(k: &Kit, id: &str) -> Json {
    orders(k).into_iter().find(|o| text(o, "id") == id).unwrap()
}

// Catches: a rent that the bank was away for and nobody heard of, one told while the money may still have left, and one told twice.
#[test]
fn an_expired_month_is_told_once_to_its_owner_when_nothing_can_have_left() {
    for sent in [false, true] {
        let bank = PretendBank::start();
        let Some((k, payee)) = setup(&bank, true) else {
            return;
        };
        let id = set_aside(&k, &payee);
        if sent {
            CLOCK.set(at("2027-01-30T23:10:00Z"));
            handed_over(&k, &id);
        }
        assert_eq!(missed(&k), vec![]);
        // The inbox can't be reached at first. The money is back all the same, and the notice waits.
        k.bus.down(true);
        CLOCK.set(at("2027-02-01T00:00:00Z"));
        for _ in 0..2 {
            let _unsent = k.door.run_bank_orders();
        }
        let rent = order(&k, &id);
        assert_eq!(text(&rent, "stage"), "cancelled");
        assert_eq!(rent.get("expired"), Some(&Json::Bool(true)));
        assert_eq!(missed(&k), vec![]);
        k.bus.down(false);
        for _ in 0..2 {
            k.door.run_bank_orders().unwrap();
        }
        let told = (format!("bank.bill_expired:{id}"), HOLDER.to_owned());
        assert_eq!(missed(&k), vec![told.clone()]);
        // The service stopped after sending and before writing that down: the same notice again, under the same key.
        k.db.client()
            .execute("UPDATE bank.bank_orders SET expiry_told=false", &[])
            .unwrap();
        k.door.run_bank_orders().unwrap();
        assert_eq!(missed(&k), vec![told.clone(), told]);
        // The next month stands, and its money is there for it.
        let next = orders(&k)
            .into_iter()
            .find(|o| text(o, "id") != id)
            .unwrap();
        assert!(matches!(
            text(&next, "stage").as_str(),
            "waiting" | "reserved"
        ));
        assert_eq!(next.get("expired"), None);
        let back = if sent { "return" } else { "cancel" };
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:{back}")).len(), 1);
        let others = call(&k, OTHER, CUSTOMER, "bankPay.orders", &Json::Null).ok();
        assert_eq!(others, Json::Array(vec![]));
    }
}

// Catches: an expiry that is forgotten when the service stops between writing it down and giving the money back.
#[test]
fn an_expiry_survives_a_stop_before_the_money_is_back() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    let id = set_aside(&k, &payee);
    CLOCK.set(at("2027-02-01T00:00:00Z"));
    let mut db = k.db.client();
    db.execute("UPDATE bank.bank_orders SET stage='cancelling',retry_ms=0,expired_ms=$2 WHERE id=$1::text::uuid", &[&id, &clock().0]).unwrap();
    db.execute(
        "UPDATE bank.dated_bills SET stage='cancelling' WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    assert_eq!(order(&k, &id).get("expired"), None);
    k.door.run_bank_orders().unwrap();
    assert_eq!(text(&order(&k, &id), "stage"), "cancelled");
    assert_eq!(missed(&k).len(), 1);
}

// Catches: "didn't go out" for a month somebody skipped or stopped, and for one that may have left.
#[test]
fn a_skip_a_stop_and_a_payment_in_doubt_never_say_that_a_bill_expired() {
    for end in ["skip", "stop", "stop after it went", "doubt"] {
        let bank = PretendBank::start();
        let Some((k, payee)) = setup(&bank, true) else {
            return;
        };
        let id = set_aside(&k, &payee);
        let stop = Json::obj([("id", Json::str(&id))]);
        match end {
            "skip" => {
                let skip = Json::obj([("monthlyPlan", Json::str(&id)), ("skip", Json::str(&id))]);
                call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &skip).ok();
            }
            "stop" => {
                call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &stop).ok();
            }
            _ => {
                CLOCK.set(at("2027-01-30T23:10:00Z"));
                handed_over(&k, &id);
                if end == "doubt" {
                    k.db.client()
                        .execute(
                            "UPDATE bank.bank_orders SET attempted=true WHERE id=$1::text::uuid",
                            &[&id],
                        )
                        .unwrap();
                } else {
                    call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &stop).ok();
                }
            }
        }
        CLOCK.set(at("2027-02-01T00:00:00Z"));
        for _ in 0..2 {
            k.door.run_bank_orders().unwrap();
        }
        let rent = order(&k, &id);
        let stage = if end == "doubt" {
            "review"
        } else {
            "cancelled"
        };
        assert_eq!(text(&rent, "stage"), stage, "{end}");
        assert_eq!(rent.get("expired"), None, "{end}");
        assert_eq!(missed(&k), vec![], "{end}");
    }
}

/// A monthly rent has one notice for all of its months. What svc-notify says of it holds for each of them.
#[test]
fn a_monthly_rent_waits_until_its_owner_had_a_day_and_every_later_month_goes_on_its_own() {
    let bank = PretendBank::start();
    let Some((mut k, payee)) = setup(&bank, true) else {
        return;
    };
    let notify = super::heard::Notify::default();
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        hears: Some(Box::new(notify.clone())),
        ..Wiring::none()
    });
    k.money().fund(HOLDER, None, "USDC", "5000");
    CLOCK.set(at("2027-01-29T12:00:00Z"));
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&uuid(), &payee, "120000"),
    )
    .ok();
    let told = |k: &Kit| {
        k.bus
            .sent()
            .iter()
            .filter(|e| e.0 == "intafaced.bank.new_payee_bill.created")
            .count()
    };
    let sent = |k: &Kit| -> i64 {
        k.db.client()
            .query_one(
                "SELECT count(*) FROM bank.dated_bills WHERE sent_at IS NOT NULL",
                &[],
            )
            .unwrap()
            .get(0)
    };
    assert_eq!((told(&k), sent(&k)), (1, 0));
    // Nobody heard of it. So its day runs anew, with a notice of its own.
    notify.says(Ok(None));
    run(&k, "2027-01-30T12:00:00Z");
    assert_eq!((told(&k), sent(&k)), (2, 0));
    // Its due time comes before that day is over.
    run(&k, "2027-01-30T23:10:00Z");
    run(&k, "2027-01-31T11:59:00Z");
    assert_eq!((told(&k), sent(&k)), (2, 0));
    notify.says(Ok(Some("2027-01-30T12:00:01Z")));
    run(&k, "2027-01-31T12:00:00Z");
    assert_eq!((told(&k), sent(&k)), (2, 1));
    notify.says(Err("nobody has to be asked a second time"));
    run(&k, "2027-02-27T23:10:00Z");
    run(&k, "2027-02-27T23:11:00Z");
    assert_eq!((told(&k), sent(&k)), (2, 2));
}

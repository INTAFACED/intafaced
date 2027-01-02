//! A dated bill and a transfer share a reservation and one bank reference.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, Opts, call, text, uuid, with_settings};
use service_kit::json::Json;
use std::process::Command;
use svc_bank::transfers::{Wiring, ports::MemoryIdentity};

const DAY: i64 = 86_400_000;
fn setup(bank: &PretendBank) -> Option<(Kit, String)> {
    setup_with(bank, Opts::default())
}
fn lasting(bank: &PretendBank) -> Option<(Kit, String)> {
    setup_with(
        bank,
        Opts {
            lasts: true,
            ..Opts::default()
        },
    )
}
fn setup_with(bank: &PretendBank, opts: Opts) -> Option<(Kit, String)> {
    let mut k = with_settings(opts, bank.settings())?;
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        approvals: Box::new(k.desk.clone()),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    let payee = uuid();
    let saved = call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.save",
        &Json::obj([
            ("id", Json::str(&payee)),
            ("country", Json::str("GB")),
            ("name", Json::str("Test Return")),
            ("account", Json::str("00000002")),
            ("bank", Json::str("00-00-00")),
        ]),
    )
    .ok();
    assert_eq!(text(&saved, "id"), payee);
    Some((k, payee))
}

fn schedule(k: &Kit, payee: &str, id: &str, due: i64, source: &str) -> String {
    let answer = call(
        k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(id)),
            ("payee", Json::str(payee)),
            ("minor", Json::str("1001")),
            ("currency", Json::str("GBP")),
            ("fee", Json::str("0")),
            ("debit", Json::str("1252")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str(source)),
            ("firstMs", Json::str(due.to_string())),
        ]),
    )
    .ok();
    text(&answer, "stage")
}

fn stage(k: &Kit, id: &str) -> String {
    k.db.client()
        .query_one(
            "SELECT stage FROM bank.bank_orders WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap()
        .get(0)
}

#[test]
fn a_payee_becomes_known_only_after_a_day_of_unfrozen_time() {
    use svc_bank::transfers::ports::Pauses;
    let bank = PretendBank::start();
    let Some((mut k, payee)) = setup(&bank) else {
        return;
    };
    let now = k.door.now().0;
    let hour = 3_600_000;
    let earlier = uuid();
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,receipt,sent_at,payee,waited) VALUES ($1::text::uuid,$2,'Earlier',1200,now(),'paid',now(),'earlier',timestamptz 'epoch'+$3::bigint*interval '1 millisecond','returned',true)",&[&earlier,&HOLDER,&(now-25*hour)]).unwrap();
    let price = |k: &Kit| {
        call(
            k,
            HOLDER,
            CUSTOMER,
            "bankPay.quote",
            &Json::obj([("payee", Json::str(&payee)), ("minor", Json::str("96000"))]),
        )
        .ok()
    };
    assert!(price(&k).get("preview").unwrap().get("leavesMs").is_none());
    let lock = MemoryIdentity::default();
    lock.pauses.lock().unwrap().insert(
        HOLDER.into(),
        Pauses {
            observed: now,
            periods: vec![(now - 9 * hour, Some(now - 5 * hour))],
        },
    );
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::new(lock),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    assert!(price(&k).get("preview").unwrap().get("leavesMs").is_some());
    k.money().fund(HOLDER, None, "USDC", "2000");
    let id = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(&id)),
            ("payee", Json::str(&payee)),
            ("minor", Json::str("96000")),
            ("currency", Json::str("GBP")),
            ("fee", Json::str("0")),
            ("debit", Json::str("120000")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("new")),
            ("firstMs", Json::str((now + 2 * DAY).to_string())),
        ]),
    )
    .ok();
    assert!(
        k.bus
            .sent()
            .iter()
            .any(|e| e.0 == "intafaced.bank.new_payee_bill.created")
    );
    k.db.client().execute("UPDATE bank.dated_bills SET sent_at=sent_at-interval '4 hours' WHERE id=$1::text::uuid",&[&earlier]).unwrap();
    assert!(price(&k).get("preview").unwrap().get("leavesMs").is_none());
}

#[test]
fn a_recovered_move_keeps_its_original_early_allowance() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let id = uuid();
    let now = k.door.now().0;
    k.money().fund(HOLDER, None, "USDC", "40");
    assert_eq!(schedule(&k, &payee, &id, now, "new"), "accepted");
    let early = || {
        k.db.client()
            .query_one(
                "SELECT early FROM bank.dated_bills WHERE id=$1::text::uuid",
                &[&id],
            )
            .unwrap()
            .get::<_, bool>(0)
    };
    assert!(early());
    k.db.client()
        .execute(
            "UPDATE bank.dated_bills SET sent_at=NULL,early=false WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='submitting',retry_ms=0 WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
    k.door.run_bank_orders().unwrap();
    assert!(early());
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
}

#[test]
fn a_restored_payday_reservation_goes_back_once_on_cancellation() {
    restored(false);
}
#[test]
fn an_older_repeating_plan_keeps_its_restored_first_reservation() {
    restored(true);
}
fn restored(repeating: bool) {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let id = uuid();
    let due = k.door.now().0 + DAY / 2;
    let pocket = format!("bill:{id}");
    // The restored balance and dated bill predate the partner's move history.
    k.money().fund(HOLDER, None, "USDC", "27.48");
    k.money().fund(HOLDER, Some(&pocket), "USDC", "12.52");
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at) VALUES ($1::text::uuid,$2,'Rent',12.52,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','reserved',now())",&[&id,&HOLDER,&due]).unwrap();
    assert_eq!(schedule(&k, &payee, &id, due, "bill"), "reserved");
    if repeating {
        // Before first occurrences used the transfer allowance, a monthly
        // plan kept its first reservation in this same bill pocket.
        k.db.client().execute("UPDATE bank.bank_plans SET source='new',cadence='monthly',times=2 WHERE id=$1::text::uuid", &[&id]).unwrap();
    }
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    for _ in 0..2 {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(&id))]),
        )
        .ok();
        assert_eq!(stage(&k, &id), "cancelled");
        assert_eq!(k.money().holds(HOLDER, Some(&pocket), "USDC"), "0");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    }
}

fn advance(bank: &PretendBank, ms: i64) {
    let settings = bank.settings();
    let book =
        std::path::Path::new(&settings["RAIL_BANK_SECRET_FILE"]).with_file_name("book.sqlite");

    assert!(Command::new("node").arg("-e").arg("new (require('node:sqlite').DatabaseSync)(process.argv[1]).prepare('UPDATE clock SET offset=?').run(Number(process.argv[2]))").arg(&book).arg(ms.to_string()).status().unwrap().success());
}

#[test]
fn a_return_waiting_at_the_bank_is_read_even_after_a_long_break() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    let now = k.door.now().0;
    assert_eq!(schedule(&k, &payee, &id, now, "new"), "accepted");
    let resume = || {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET retry_ms=0 WHERE id=$1::text::uuid",
                &[&id],
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
    };
    advance(&bank, 60_000);
    resume();
    assert_eq!(stage(&k, &id), "arrived");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    // The return was recorded in the first week, before our next read.
    advance(&bank, 92 * DAY);
    k.db.client().execute("UPDATE bank.bank_orders SET due_ms=due_ms-$2,arrived_ms=arrived_ms-$2 WHERE id=$1::text::uuid",&[&id,&(92*DAY)]).unwrap();
    for attempt in 0..2 {
        if attempt == 1 {
            // The return has a receipt, but the bank stopped before recording its answer.
            k.db.client()
                .execute(
                    "UPDATE bank.bank_orders SET stage='arrived' WHERE id=$1::text::uuid",
                    &[&id],
                )
                .unwrap();
        }
        resume();
        assert_eq!(stage(&k, &id), "returned");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    }
}

#[test]
fn the_bank_can_already_have_an_answer_when_the_service_recovers_the_question() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    let now = k.door.now().0;
    assert_eq!(schedule(&k, &payee, &id, now, "new"), "accepted");
    // The first answer was lost. The bank has already recorded the return.
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='submitting',retry_ms=0 WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
    advance(&bank, 4 * DAY);
    k.door.run_bank_orders().unwrap();
    assert_eq!(stage(&k, &id), "returned");
    assert_eq!(schedule(&k, &payee, &id, now, "new"), "returned");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
}

#[test]
fn an_expired_bank_order_without_a_dispatch_finishes_releasing_its_reservation() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    let now = k.door.now().0;
    assert_eq!(schedule(&k, &payee, &id, now + 2 * DAY, "new"), "reserved");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    // The handoff was saved, but the dispatch never happened. The due
    // date has since passed without a payment or a bank answer.
    k.db.client().execute("UPDATE bank.bank_orders SET stage='submitting',retry_ms=0,due_ms=$2 WHERE id=$1::text::uuid", &[&id,&(now-3*DAY)]).unwrap();
    k.db.client().execute("UPDATE bank.dated_bills SET due_at=now()-interval '3 days',set_up_at=now()-interval '5 days' WHERE id=$1::text::uuid", &[&id]).unwrap();
    for attempt in 0..2 {
        if attempt == 1 {
            // The release succeeded before the last status was saved.
            k.db.client().execute("UPDATE bank.bank_orders SET stage='cancelling',retry_ms=0 WHERE id=$1::text::uuid", &[&id]).unwrap();
        }
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage(&k, &id), "cancelled");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    }
}

fn closed_bank() -> Option<(Kit, String, String)> {
    let settings = [
        ("BANK_TEST_PARTNER".to_owned(), "test".to_owned()),
        ("RAIL_BANK_STATUS".to_owned(), "unavailable".to_owned()),
    ]
    .into_iter()
    .collect();
    let k = with_settings(Opts::default(), settings)?;
    let mut db = k.db.client();
    let payee = uuid();
    db.execute("INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency) VALUES($1::text::uuid,$2,'gb','Test Cottage','GB','0001','GBP')",&[&payee,&HOLDER]).unwrap();
    let now = k.door.now().0;
    let cancelling = uuid();
    let waiting = uuid();
    for (id, status) in [(&cancelling, "cancelling"), (&waiting, "waiting")] {
        db.execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee) VALUES($1::text::uuid,$2,'Rent',12.52,now(),$3,now(),true,'gb')",&[&id,&HOLDER,&status]).unwrap();
        db.execute("INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,source,cadence,times,first_ms) VALUES($1::text::uuid,$2,$3::text::uuid,1001,1252,'bill','once',1,$4)",&[&id,&HOLDER,&payee,&now]).unwrap();
        db.execute("INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,stage) VALUES($1::text::uuid,$1::text::uuid,0,$2,0,$3)", &[&id,&now,&status]).unwrap();
    }
    let pocket = format!("bill:{cancelling}");
    k.money().fund(HOLDER, None, "USDC", "27.48");
    k.money().fund(HOLDER, Some(&pocket), "USDC", "12.52");
    Some((k, cancelling, waiting))
}

#[test]
fn a_closed_test_bank_finishes_a_saved_cancellation_but_never_starts_a_payment() {
    let Some((k, cancelling, waiting)) = closed_bank() else {
        return;
    };
    let pocket = format!("bill:{cancelling}");
    for _ in 0..2 {
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage(&k, &cancelling), "cancelled");
        assert_eq!(stage(&k, &waiting), "waiting");
        assert_eq!(k.money().holds(HOLDER, Some(&pocket), "USDC"), "0");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    }
}

fn local_receipts(k: &Kit, id: &str) {
    let home = call(k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("unavailable"), Some(&Json::Bool(true)));
    assert_eq!(home.get("directory"), Some(&Json::Array(vec![])));
    let list = call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok();
    assert_eq!(home.get("orders"), Some(&list));
    let Json::Array(rows) = list else {
        panic!("expected orders")
    };
    assert!(rows.iter().any(|o| text(o, "id") == id));
    let other = call(
        k,
        crate::card_ops_kit::OTHER,
        CUSTOMER,
        "bankPay.orders",
        &Json::Null,
    )
    .ok();
    assert_eq!(other, Json::Array(vec![]));
}
fn cancel_locally(k: &Kit, id: &str) {
    for _ in 0..2 {
        call(
            k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(id))]),
        )
        .ok();
        assert_eq!(stage(k, id), "cancelled");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:cancel")).len(), 1);
        assert!(k.money().moves(&format!("dated-bill:{id}:pay")).is_empty());
    }
}
#[test]
fn bank_receipts_survive_an_unavailable_start() {
    let Some((k, id, _)) = closed_bank() else {
        return;
    };
    local_receipts(&k, &id);
}
#[test]
fn an_unsent_reservation_can_be_cancelled_without_a_transfer_bank() {
    let Some((k, id, _)) = closed_bank() else {
        return;
    };
    let mut db = k.db.client();
    db.execute("UPDATE bank.dated_bills SET stage='reserved', due_at=now()+interval '1 day' WHERE id=$1::text::uuid",&[&id]).unwrap();
    db.execute("UPDATE bank.bank_orders SET stage='reserved',due_ms=due_ms+86400000 WHERE id=$1::text::uuid",&[&id]).unwrap();
    cancel_locally(&k, &id);
    local_receipts(&k, &id);
}
#[test]
fn a_stopped_bank_keeps_local_history_and_cancellation() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "40");
    assert_eq!(
        schedule(&k, &payee, &id, k.door.now().0 + 60000, "new"),
        "reserved"
    );
    drop(bank);
    local_receipts(&k, &id);
    cancel_locally(&k, &id);
}

#[test]
fn a_cancel_before_bank_acceptance_recovers_the_outgoing_move_once() {
    use svc_bank::partner::{MoveRequest, payouts_account};
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let now = k.door.now();
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    assert_eq!(
        schedule(&k, &payee, &id, now.0 + DAY / 2, "new"),
        "reserved"
    );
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
            now,
        )
        .unwrap();
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='submitting',due_ms=$2 WHERE id=$1::text::uuid",
            &[&id, &now.0],
        )
        .unwrap();
    let cancel = |plan: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(plan))]),
        )
    };
    for _ in 0..2 {
        cancel(&id).ok();
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage(&k, &id), "cancelled");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:return")).len(), 1);
    }
    let paid = uuid();
    assert_eq!(schedule(&k, &payee, &paid, now.0, "new"), "accepted");
    assert_eq!(cancel(&paid).0, 409);
    assert_eq!(stage(&k, &paid), "accepted");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
}

#[test]
fn a_retry_on_one_plan_leaves_the_rest_of_the_batch_running() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let now = k.door.now().0;
    let first = uuid();
    let next = uuid();
    for (id, days) in [(&first, 2), (&next, 3)] {
        assert_eq!(
            schedule(&k, &payee, id, now + days * DAY, "new"),
            "reserved"
        );
        k.db.client().execute("UPDATE bank.bank_orders SET stage='cancelling',retry_ms=$2 WHERE id=$1::text::uuid", &[id,&days]).unwrap();
    }
    // This plan cannot save its new stage yet. It can still schedule a retry.
    k.db.client().batch_execute(&format!("ALTER TABLE bank.bank_orders ADD CONSTRAINT defer_stage CHECK (id <> '{first}' OR stage='cancelling')")).unwrap();
    k.door.run_bank_orders().unwrap();
    assert_eq!(stage(&k, &next), "cancelled");
    assert_eq!(stage(&k, &first), "cancelling");
    let retry: i64 =
        k.db.client()
            .query_one(
                "SELECT retry_ms FROM bank.bank_orders WHERE id=$1::text::uuid",
                &[&first],
            )
            .unwrap()
            .get(0);
    assert!(retry > now);
    k.db.client()
        .batch_execute("ALTER TABLE bank.bank_orders DROP CONSTRAINT defer_stage")
        .unwrap();
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET retry_ms=0 WHERE id=$1::text::uuid",
            &[&first],
        )
        .unwrap();
    k.door.run_bank_orders().unwrap();
    assert_eq!(stage(&k, &first), "cancelled");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
}

#[test]
fn paying_a_missed_transfer_takes_its_room_before_the_worker_asks_the_bank() {
    missed_transfer(false);
}
#[test]
fn a_missed_transfer_stays_reserved_while_the_bank_is_away() {
    missed_transfer(true);
}
fn missed_transfer(stopped: bool) {
    use std::sync::{Arc, Mutex};
    use svc_bank::transfers::ports::Pauses;
    let bank = PretendBank::start();
    let Some((mut k, payee)) = setup(&bank) else {
        return;
    };
    let mut wiring = super::AutomationsWiring::none();
    wiring.pay_yourself.realised = Some(Box::new(super::Trade(
        Arc::new(Mutex::new((
            super::Read::Unread("bank.realised_unread".into()),
            Vec::new(),
        ))),
        Arc::new(Mutex::new(None)),
    )));
    k.door = k.door.with_automations(wiring);
    let now = k.door.now().0;
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "40");
    assert_eq!(schedule(&k, &payee, &id, now + 60_000, "new"), "reserved");
    let due = now - 120_000;
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET due_ms=$2 WHERE id=$1::text::uuid",
            &[&id, &due],
        )
        .unwrap();
    k.db.client().execute("UPDATE bank.dated_bills SET due_at=timestamptz 'epoch'+$2::bigint * interval '1 millisecond',set_up_at=timestamptz 'epoch'+($2::bigint-1000) * interval '1 millisecond' WHERE id=$1::text::uuid",&[&id,&due]).unwrap();
    let lock = MemoryIdentity::default();
    lock.pauses.lock().unwrap().insert(
        HOLDER.into(),
        Pauses {
            observed: now,
            periods: vec![(due + 1, Some(due + 2))],
        },
    );
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::new(lock),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    let request = Json::obj([
        ("id", Json::str(&id)),
        ("action", Json::str("resume")),
        ("account", Json::str(&payee)),
        ("pause", Json::str((due + 2).to_string())),
        ("name", Json::str("Test Return")),
        ("amount", Json::str("12.52")),
        ("dueAt", Json::str(service_kit::time::Instant(due).iso())),
    ]);
    if stopped {
        drop(bank);
        assert_ne!(
            call(&k, HOLDER, CUSTOMER, "payYourself.bill", &request).0,
            200
        );
        assert_eq!(stage(&k, &id), "reserved");
        assert!(k.money().moves(&format!("dated-bill:{id}:pay")).is_empty());
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
        cancel_locally(&k, &id);
        return;
    }
    let reply = call(&k, HOLDER, CUSTOMER, "payYourself.bill", &request).ok();
    assert_eq!(text(&reply, "stage"), "checking");
    assert_eq!(stage(&k, &id), "submitting");
    let paid = || k.money().moves(&format!("dated-bill:{id}:pay")).len();
    assert_eq!(paid(), 1);
    assert_ne!(
        call(&k, HOLDER, CUSTOMER, "payYourself.bill", &request).0,
        200
    );
    k.door.run_bank_orders().unwrap();
    assert_eq!(stage(&k, &id), "accepted");
    assert_eq!(paid(), 1);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
}

#[test]
fn a_third_payment_near_either_one_needs_its_own_confirmation() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "100");
    let due = k.door.now().0 + 2 * DAY;
    let ask = |id: &str, at: i64, previous: Option<&str>| {
        let mut request = Json::obj([
            ("id", Json::str(id)),
            ("payee", Json::str(&payee)),
            ("minor", Json::str("1001")),
            ("currency", Json::str("GBP")),
            ("fee", Json::str("0")),
            ("debit", Json::str("1252")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("new")),
            ("firstMs", Json::str(at.to_string())),
        ]);
        if let (Json::Object(fields), Some(prior)) = (&mut request, previous) {
            fields.push(("previousPayment".into(), Json::str(prior)));
        }
        call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &request)
    };
    let first = uuid();
    let second = uuid();
    ask(&first, due, None).ok();
    ask(&second, due + 60_000, Some(&first)).ok();
    for at in [due + 120_000, due - 60_000] {
        assert_eq!(ask(&uuid(), at, None).code(), "bank.partner_move_conflict");
    }
    let third = uuid();
    ask(&third, due - 60_000, Some(&second)).ok();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "62.44");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&second))]),
    )
    .ok();
    assert_eq!(ask(&uuid(), due, None).code(), "bank.partner_move_conflict");
    ask(&uuid(), due, Some(&first)).ok();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "62.44");
}

#[test]
fn an_unavailable_account_read_during_submission_retries_the_original_receipt() {
    use svc_bank::partner::{MoveRequest, payouts_account};
    use svc_bank::transfers::ports::RecipientUnavailable;
    let bank = PretendBank::start();
    let Some((mut k, payee)) = setup(&bank) else {
        return;
    };
    let now = k.door.now();
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "40");
    assert_eq!(
        schedule(&k, &payee, &id, now.0 + DAY / 2, "new"),
        "reserved"
    );
    let reserve = k
        .money()
        .moves(&format!("dated-bill:{id}:reserve"))
        .remove(0);
    let key = format!("dated-bill:{id}:pay");
    k.money()
        .0
        .lock()
        .move_raw(
            &MoveRequest {
                key: key.clone(),
                from: reserve.to,
                to: payouts_account("USDC"),
                amount: reserve.amount,
                payees: None,
            },
            now,
        )
        .unwrap();
    k.db.client().execute("UPDATE bank.bank_orders SET stage='submitting',due_ms=$2,retry_ms=0 WHERE id=$1::text::uuid",&[&id,&now.0]).unwrap();
    let configure = |down: bool| {
        let reader = MemoryIdentity::default();
        if down {
            *reader.recipient_failure.lock().unwrap() = Some(RecipientUnavailable {
                unset: false,
                message: "Try again".to_owned(),
            });
        }
        Wiring {
            recipients: Box::new(reader),
            lock: Box::<MemoryIdentity>::default(),
            extras: Box::<MemoryIdentity>::default(),
            ..Wiring::none()
        }
    };
    k.door = k.door.with_transfers(configure(true));
    let _retry = k.door.run_bank_orders();
    assert_eq!(stage(&k, &id), "submitting");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    k.door = k.door.with_transfers(configure(false));
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    k.door.run_bank_orders().unwrap();
    assert_eq!(stage(&k, &id), "accepted");
    assert_eq!(k.money().moves(&key).len(), 1);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
}

#[test]
fn routing_an_old_bill_today_counts_with_a_card_payment_and_starts_the_new_payee_clock() {
    use crate::card_ops_kit::{CardAsk, authorize, issue};
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "40");
    k.money().fund(HOLDER, None, "USDT", "1100");
    let card = issue(&k, CardAsk::default());
    let now = k.door.now().0;
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,set_up_at) VALUES ($1::text::uuid,$2,'Old water bill',12.52,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','waiting',now(),now()-interval '3 days')",&[&id,&HOLDER,&now]).unwrap();
    assert_eq!(schedule(&k, &payee, &id, now, "bill"), "accepted");
    let early: bool = k.db.client().query_one("SELECT early AND set_up_at >= timestamptz 'epoch'+$2::bigint * interval '1 millisecond' FROM bank.dated_bills WHERE id=$1::text::uuid", &[&id, &now]).unwrap().get(0);
    assert!(early);
    let buy = |amount| text(&authorize(&k, &card, amount, amount).ok(), "decision");
    assert_eq!(buy("987.49"), "declined");
    assert_eq!(buy("987.48"), "approved");
}

#[test]
fn a_late_reservation_needs_an_open_order_in_the_same_book() {
    use svc_bank::partner::{AccountRef, MoveRequest};
    let bank = PretendBank::start();
    let Some((k, payee)) = lasting(&bank) else {
        return;
    };
    let id = uuid();
    let now = k.door.now();
    assert_eq!(schedule(&k, &payee, &id, now.0 + DAY * 3, "new"), "waiting");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&id))]),
    )
    .ok();
    assert_eq!(stage(&k, &id), "cancelled");
    k.money().fund(HOLDER, None, "USDC", "40");
    let main = AccountRef::main(HOLDER, "USDC");
    let stale = MoveRequest {
        key: format!("dated-bill:{id}:reserve"),
        from: main.clone(),
        to: AccountRef {
            space_id: Some(format!("bill:{id}")),
            ..main
        },
        amount: crate::card_ops_kit::amt("12.52"),
        payees: None,
    };
    assert!(k.money().0.lock().move_raw(&stale, now).is_err());
    assert!(k.money().moves(&stale.key).is_empty());
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
}

#[test]
fn a_saved_cancellation_also_recovers_its_reservation_once() {
    let bank = PretendBank::start();
    let Some((k, payee)) = lasting(&bank) else {
        return;
    };
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "40");
    assert_eq!(
        schedule(&k, &payee, &id, k.door.now().0 + 60000, "new"),
        "reserved"
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET stage='cancelled' WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
    for _ in 0..2 {
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage(&k, &id), "cancelled");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:cancel")).len(), 1);
    }
}

fn edit_book(bank: &PretendBank, sql: &str) {
    let settings = bank.settings();
    let book =
        std::path::Path::new(&settings["RAIL_BANK_SECRET_FILE"]).with_file_name("book.sqlite");
    assert!(
        Command::new("node")
            .arg("-e")
            .arg("new (require('node:sqlite').DatabaseSync)(process.argv[1]).exec(process.argv[2])")
            .arg(book)
            .arg(sql)
            .status()
            .unwrap()
            .success()
    );
}

#[test]
fn an_earlier_statement_requires_review_until_the_bank_confirms() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    assert_eq!(schedule(&k, &payee, &id, k.door.now().0, "new"), "accepted");
    edit_book(&bank, "DELETE FROM orders; DELETE FROM journal");
    for step in ["accepted", "on_way", "arrived", "review", "review"] {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET stage=$1,retry_ms=0 WHERE id=$2::text::uuid",
                &[&step, &id],
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage(&k, &id), "review");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    }
}

#[test]
fn the_arrival_cursor_never_advances_on_a_different_or_shorter_statement() {
    let bank = PretendBank::start();
    let Some((k, _)) = setup(&bank) else { return };
    call(&k, HOLDER, CUSTOMER, "bankPay.receive", &Json::Null).ok();
    let set = |n: i64| {
        k.db.client()
            .execute(
                "UPDATE bank.receiving_accounts SET retry_ms=0,last_seq=$1",
                &[&n],
            )
            .unwrap();
    };
    set(0);
    k.door.run_bank_orders().unwrap();
    set(10);
    assert!(k.door.run_bank_orders().is_err());
    set(0);
    edit_book(
        &bank,
        "UPDATE bank_identity SET book_id='e2801541-0159-4477-99a0-bb00da6928f3'",
    );
    assert!(k.door.run_bank_orders().is_err());
}

#[test]
fn cancelling_a_dispatched_payment_keeps_its_original_receipt() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    assert_eq!(schedule(&k, &payee, &id, k.door.now().0, "new"), "accepted");
    drop(bank);
    for state in ["submitting", "review"] {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET stage=$1 WHERE id=$2::text::uuid",
                &[&state, &id],
            )
            .unwrap();
        assert_eq!(
            call(
                &k,
                HOLDER,
                CUSTOMER,
                "bankPay.cancel",
                &Json::obj([("id", Json::str(&id))])
            )
            .code(),
            "bank.partner_unavailable"
        );
        assert_eq!(stage(&k, &id), state);
    }
}

#[test]
fn an_unavailable_bank_leaves_the_dispatched_receipt_for_reconciliation() {
    let Some((k, _, id)) = closed_bank() else {
        return;
    };
    let mut db = k.db.client();
    db.execute(
        "UPDATE bank.dated_bills SET stage='reserved', sent_at=now() WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    for status in ["submitting", "review"] {
        db.execute(
            "UPDATE bank.bank_orders SET stage=$2 WHERE id=$1::text::uuid",
            &[&id, &status],
        )
        .unwrap();
        let request = Json::obj([("id", Json::str(&id))]);
        assert_eq!(
            call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &request).code(),
            "bank.partner_unavailable"
        );
        assert_eq!(stage(&k, &id), status);
        let bill: String = db
            .query_one(
                "SELECT stage FROM bank.dated_bills WHERE id=$1::text::uuid",
                &[&id],
            )
            .unwrap()
            .get(0);
        assert_eq!(bill, "reserved");
        assert!(
            k.money()
                .moves(&format!("dated-bill:{id}:return"))
                .is_empty()
        );
        assert!(
            k.money()
                .moves(&format!("dated-bill:{id}:cancel"))
                .is_empty()
        );
    }
}

#[test]
fn account_history_remains_after_the_bank_is_unconfigured_only_for_its_owner() {
    let Some(k) = with_settings(Opts::default(), std::collections::BTreeMap::new()) else {
        return;
    };
    assert_ne!(
        call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).0,
        200
    );
    k.db.client().execute(
        "INSERT INTO bank.receiving_accounts(user_id,owner,account,reference) VALUES($1,$2::text::uuid,'TEST-LOCAL','IN-LOCAL')",
        &[&HOLDER,&uuid()]).unwrap();
    let home = call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("unavailable"), Some(&Json::Bool(true)));
    assert_eq!(
        text(home.get("receiving").unwrap(), "account"),
        "TEST-LOCAL"
    );
    assert_ne!(
        call(
            &k,
            crate::card_ops_kit::OTHER,
            CUSTOMER,
            "bankPay.home",
            &Json::Null
        )
        .0,
        200
    );
}

#[test]
fn the_last_arrival_must_still_belong_to_this_statement_when_its_length_matches() {
    use crate::card_ops_kit::OTHER;
    let bank = PretendBank::start();
    let Some((k, _)) = setup(&bank) else { return };
    let open = |user| call(&k, user, CUSTOMER, "bankPay.receive", &Json::Null).ok();
    let a = open(HOLDER);
    let b = open(OTHER);
    let page = |branch: &str, second: &Json| {
        let file = std::path::Path::new(&bank.settings()["RAIL_BANK_SECRET_FILE"])
            .with_file_name("book.sqlite");
        assert!(Command::new("node").arg("--input-type=module").arg("-e").arg(r#"
            import {DatabaseSync} from 'node:sqlite';
            import {bankBook} from '../../packages/pretend-rails/src/bank-book.mjs';
            const [,file,branch,first,second] = process.argv;
            const db = new DatabaseSync(file);
            const book = bankBook(db, Date.now);
            // The earlier book already had both accounts, but neither arrival.
            db.exec('BEGIN; DELETE FROM arrivals; DELETE FROM deposits; COMMIT');
            const deposit = (account,ref,cents) => {
              if (!book.incoming({...JSON.parse(account), kind:'deposit',ref,cents})) throw Error('deposit');
            };
            deposit(first, branch, branch === 'original' ? '100' : '50000');
            deposit(second, 'second', '1000');
        "#).current_dir(env!("CARGO_MANIFEST_DIR")).arg(file).arg(branch).arg(a.compact()).arg(second.compact()).status().unwrap().success());
        k.db.client().execute("UPDATE bank.receiving_accounts SET retry_ms=CASE WHEN user_id=$1 THEN 0 ELSE 9223372036854775807 END", &[&HOLDER]).unwrap();
        k.door.run_bank_orders()
    };
    page("original", &a).unwrap();
    let first = open(HOLDER);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "11");
    assert!(page("other-account", &b).is_err());
    assert!(page("same-account", &a).is_err());
    assert_eq!(open(HOLDER), first);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "11");
}

#[test]
fn a_handoff_waits_for_its_receipt_when_the_same_bank_reopens_an_earlier_book() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    assert_eq!(schedule(&k, &payee, &id, k.door.now().0, "new"), "accepted");
    edit_book(
        &bank,
        "BEGIN; CREATE TABLE saved_orders AS SELECT * FROM orders; CREATE TABLE saved_history AS SELECT * FROM journal; DELETE FROM orders; DELETE FROM journal; COMMIT",
    );
    for phase in ["submitting", "cancelling"] {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET stage=$1,retry_ms=0 WHERE id=$2::text::uuid",
                &[&phase, &id],
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
        assert_eq!(stage(&k, &id), "review");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
        assert!(
            k.money()
                .moves(&format!("dated-bill:{id}:return"))
                .is_empty()
        );
    }
    edit_book(
        &bank,
        "BEGIN; INSERT INTO orders SELECT * FROM saved_orders; INSERT INTO journal SELECT * FROM saved_history; COMMIT",
    );
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    k.door.run_bank_orders().unwrap();
    assert!(matches!(
        stage(&k, &id).as_str(),
        "accepted" | "on_way" | "arrived"
    ));
    assert_eq!(k.money().moves(&format!("dated-bill:{id}:pay")).len(), 1);
}

#[test]
fn a_pause_after_an_unanswered_lookup_retries_only_the_unconfirmed_stop() {
    use svc_bank::transfers::ports::Pauses;
    let bank = PretendBank::start();
    let Some((mut k, payee)) = setup(&bank) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "40");
    let id = uuid();
    // The directory still answers but the first lookup cannot complete.
    edit_book(&bank, "ALTER TABLE orders RENAME TO earlier_orders");
    assert_eq!(
        schedule(&k, &payee, &id, k.door.now().0, "new"),
        "submitting"
    );
    let now = k.door.now().0;
    let lock = MemoryIdentity::default();
    lock.pauses.lock().unwrap().insert(
        HOLDER.into(),
        Pauses {
            observed: now,
            periods: vec![(now, None)],
        },
    );
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::new(lock),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    edit_book(&bank,"ALTER TABLE earlier_orders RENAME TO orders;
        CREATE TRIGGER unavailable BEFORE INSERT ON cancelled BEGIN SELECT RAISE(ABORT,'not yet'); END;");
    let retry = || {
        k.db.client()
            .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
            .unwrap();
        k.door.run_bank_orders().unwrap();
    };
    retry();
    assert_eq!(stage(&k, &id), "cancelling");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    edit_book(&bank, "DROP TRIGGER unavailable");
    for _ in 0..2 {
        retry();
        assert_eq!(stage(&k, &id), "cancelled");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert_eq!(k.money().moves(&format!("dated-bill:{id}:return")).len(), 1);
    }
    let attempted: bool =
        k.db.client()
            .query_one(
                "SELECT attempted FROM bank.bank_orders WHERE id=$1::text::uuid",
                &[&id],
            )
            .unwrap()
            .get(0);
    assert!(!attempted);
}

/// A book nobody can read.
#[derive(Debug)]
struct Unread;
impl svc_bank::partner::journal::Journal for Unread {
    fn write(
        &mut self,
        _: i64,
        _: &[svc_bank::partner::journal::Entry],
    ) -> Result<(), svc_bank::partner::journal::Unwritten> {
        Err(svc_bank::partner::journal::Unwritten::No)
    }
    fn from(&mut self, _: i64) -> Result<Vec<svc_bank::partner::journal::Entry>, String> {
        Err("no answer".to_owned())
    }
}

// Catches: "no Spending" told as a bank that is away, and a bank that is away told as "no payments".
#[test]
fn somebody_without_spending_has_no_bank_payments_and_a_bank_that_is_away_still_says_so() {
    const AWAY: &str = "bank.partner_unavailable";
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let new = uuid();
    let home = |k: &Kit, user: &str| call(k, user, CUSTOMER, "bankPay.home", &Json::Null);
    let none = Json::obj([
        ("directory", Json::Array(vec![])),
        ("payees", Json::Array(vec![])),
        ("invoices", Json::Array(vec![])),
        ("orders", Json::Array(vec![])),
        ("receiving", Json::Null),
    ]);
    assert_eq!(home(&k, &new).ok(), none);

    // What moves money refuses as before.
    let price = [("payee", Json::str(&payee)), ("minor", Json::str("1001"))];
    let details = [
        ("id", Json::str(uuid())),
        ("country", Json::str("GB")),
        ("name", Json::str("Test Return")),
        ("account", Json::str("00000002")),
        ("bank", Json::str("00-00-00")),
    ];
    for (path, input) in [
        ("bankPay.quote", Json::obj(price)),
        ("bankPay.save", Json::obj(details)),
        ("bankPay.receive", Json::Null),
    ] {
        assert_eq!(
            call(&k, &new, CUSTOMER, path, &input).code(),
            AWAY,
            "{path}"
        );
    }

    // Whoever has something stored is never told that there is nothing.
    let (saved, receives) = (uuid(), uuid());
    let mut db = k.db.client();
    db.execute("INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency) VALUES($1::text::uuid,$2,'gb','Test Cottage','GB','0001','GBP')",&[&uuid(),&saved]).unwrap();
    db.execute("INSERT INTO bank.receiving_accounts(user_id,owner,account,reference) VALUES($1,$2::text::uuid,'TEST-LOCAL','IN-LOCAL')",&[&receives,&uuid()]).unwrap();
    for user in [&saved, &receives] {
        assert_eq!(home(&k, user).code(), AWAY);
    }

    // The bank stops: its customer reads that it is away, and somebody without Spending still has nothing there.
    drop(bank);
    let held = home(&k, HOLDER).ok();
    assert_eq!(held.get("unavailable"), Some(&Json::Bool(true)));
    assert_eq!(home(&k, &new).ok(), none);

    // Nobody can say who has Spending while its book can't be read.
    let bank = PretendBank::start();
    let partner = crate::support::partner_of(&[]).with_journal(Box::new(Unread));
    let opts = Opts {
        partner: Some(partner),
        ..Opts::default()
    };
    let k = with_settings(opts, bank.settings()).unwrap();
    assert_eq!(home(&k, &new).code(), AWAY);
}

fn told_of(k: &Kit) -> Vec<(String, String)> {
    let mut all: Vec<_> = k
        .bus
        .sent()
        .iter()
        .filter(|e| e.0 == "intafaced.bank.new_payee_bill.created")
        .filter_map(|e| e.2.get("payload").cloned())
        .map(|one| (text(&one, "billId"), text(&one, "amount")))
        .collect();
    all.sort();
    all.dedup();
    all
}
// Catches: a bill whose owner was never told its sum, because another one was set up at the same moment.
#[test]
fn two_bills_set_up_at_the_same_moment_are_each_told_with_their_own_sum() {
    let bank = PretendBank::start();
    let Some((k, _)) = setup(&bank) else { return };
    let now = k.door.now().0;
    let (small, large) = (uuid(), uuid());
    for (id, amount, days) in [(&small, "1", 2), (&large, "4000", 3)] {
        k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at) VALUES ($1::text::uuid,$2,'Rent',$3::text::numeric,timestamptz 'epoch'+$4::bigint*interval '1 millisecond','waiting',now(),true,'somebody',timestamptz 'epoch'+$5::bigint*interval '1 millisecond')",&[id,&HOLDER,&amount,&(now+days*DAY),&now]).unwrap();
    }
    for _ in 0..3 {
        k.door.run_bank_orders().unwrap();
    }
    let told = told_of(&k);
    assert!(told.iter().any(|(id, _)| *id == large), "{told:?}");
    assert_eq!(told.len(), 2);
}
#[test]
fn a_plan_with_several_dates_is_told_once() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let id = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(&id)),
            ("payee", Json::str(&payee)),
            ("minor", Json::str("96000")),
            ("currency", Json::str("GBP")),
            ("fee", Json::str("0")),
            ("debit", Json::str("120000")),
            ("cadence", Json::str("monthly")),
            ("times", Json::str("3")),
            ("source", Json::str("new")),
            ("firstMs", Json::str((k.door.now().0 + 2 * DAY).to_string())),
        ]),
    )
    .ok();
    for _ in 0..3 {
        k.door.run_bank_orders().unwrap();
    }
    assert_eq!(told_of(&k).len(), 1);
    let rows: i64 =
        k.db.client()
            .query_one(
                "SELECT count(*) FROM bank.dated_bills WHERE told AND rang",
                &[],
            )
            .unwrap()
            .get(0);
    assert_eq!(rows, 3);
}

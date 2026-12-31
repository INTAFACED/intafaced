//! A dated bill and a transfer share a reservation and one bank reference.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, Opts, call, text, uuid, with_settings};
use service_kit::json::Json;
use std::process::Command;
use svc_bank::transfers::{Wiring, ports::MemoryIdentity};

const DAY: i64 = 86_400_000;
fn setup(bank: &PretendBank) -> Option<(Kit, String)> {
    let mut k = with_settings(Opts::default(), bank.settings())?;
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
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
fn a_restored_payday_reservation_goes_back_once_on_cancellation() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank) else {
        return;
    };
    let id = uuid();
    let due = k.door.now().0 + DAY;
    let pocket = format!("bill:{id}");
    // The restored balance and dated bill predate the partner's move history.
    k.money().fund(HOLDER, None, "USDC", "27.48");
    k.money().fund(HOLDER, Some(&pocket), "USDC", "12.52");
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at) VALUES ($1::text::uuid,$2,'Rent',12.52,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','reserved',now())",&[&id,&HOLDER,&due]).unwrap();
    assert_eq!(schedule(&k, &payee, &id, due, "bill"), "reserved");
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
    let settings = bank.settings();
    let book =
        std::path::Path::new(&settings["RAIL_BANK_SECRET_FILE"]).with_file_name("book.sqlite");
    let advance = |ms: i64| {
        assert!(Command::new("node").arg("-e").arg("new (require('node:sqlite').DatabaseSync)(process.argv[1]).prepare('UPDATE clock SET offset=?').run(Number(process.argv[2]))").arg(&book).arg(ms.to_string()).status().unwrap().success());
    };
    let resume = || {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET retry_ms=0 WHERE id=$1::text::uuid",
                &[&id],
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
    };
    advance(60_000);
    resume();
    assert_eq!(stage(&k, &id), "arrived");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    // The return was recorded in the first week, before our next read.
    advance(92 * DAY);
    k.db.client().execute("UPDATE bank.bank_orders SET due_ms=due_ms-$2,arrived_ms=arrived_ms-$2 WHERE id=$1::text::uuid",&[&id,&(92*DAY)]).unwrap();
    for _ in 0..2 {
        resume();
        assert_eq!(stage(&k, &id), "returned");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    }
}

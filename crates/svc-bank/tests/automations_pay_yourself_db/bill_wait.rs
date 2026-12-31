use super::*;
use svc_bank::transfers::ports::{MemoryIdentity, Pauses};

#[test]
fn rent_explains_the_shared_day_while_the_first_day_is_still_running() {
    let Some(db) = db() else { return };
    set_now("2026-11-19T00:02:09Z");
    let mut b = bill_bank(&db);
    bill_funds(&b, "1300");
    let rent_ask = RENT.replace("\"50\"", "\"800\"");
    let held = call(&b, ADA, "payYourself.bill", &rent_ask).ok();
    assert_eq!(field(&held, "stage"), Json::str("reserved"));
    assert_eq!(held.get("wait"), None);
    set_now("2026-11-19T00:09:17Z");
    b.door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .move_raw(
            &svc_bank::partner::MoveRequest {
                key: "dinner".into(),
                from: AccountRef::main(ADA, "USDC"),
                to: AccountRef::main(BOB, "USDC"),
                amount: amt("500"),
                payees: None,
            },
            clock(),
        )
        .unwrap();
    let history = MemoryIdentity::default();
    history.pauses.lock().unwrap().insert(
        ADA.into(),
        Pauses {
            observed: 0,
            periods: vec![(
                at("2026-11-19T00:15:27Z").0,
                Some(at("2026-11-19T00:18:19Z").0),
            )],
        },
    );
    b.door = b.door.with_transfers(svc_bank::transfers::Wiring {
        recipients: Box::new(BillAccount(RecipientStatus::Active)),
        kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
        lock: Box::new(history),
        extras: Box::new(MemoryIdentity::default()),
        ..svc_bank::transfers::Wiring::none()
    });
    set_now("2026-11-20T00:03:06Z");
    tick_bills(&b);
    let pending = rent(&b);
    assert_eq!(field(&pending, "stage"), Json::str("reserved"));
    assert_eq!(field(&pending, "receipt"), Json::Null);
    let wait = field(&pending, "wait");
    assert_eq!(field(&wait, "reason"), Json::str("day"));
    assert_eq!(field(&wait, "limit"), Json::str("1000"));
    assert_eq!(
        field(&wait, "fromMs"),
        Json::str(at("2026-11-20T00:05:01Z").0.to_string())
    );
    set_now("2026-11-20T00:05:02Z");
    tick_bills(&b);
    let paid = rent(&b);
    assert_eq!(field(&paid, "stage"), Json::str("paid"));
    assert_eq!(paid.get("wait"), None);
    assert_eq!(rent(&b), paid);
}

#[test]
fn review_counts_earlier_rent_but_does_not_create_or_reserve_the_next_bill() {
    let Some(db) = db() else { return };
    set_now("2026-11-19T12:00:00Z");
    let b = bill_bank(&db);
    bill_funds(&b, "1500");
    let ask = RENT.replace("\"50\"", "\"600\"");
    let preview = ask
        .replace("reserve", "preview")
        .replace("Rent", "Water")
        .replace("11000000", "12000000");
    let check = || call(&b, ADA, "payYourself.bill", &preview).ok();
    assert!(check().get("wait").is_none());
    assert_eq!(db.count("SELECT count(*) FROM bank.dated_bills"), 0);
    call(&b, ADA, "payYourself.bill", &ask).ok();
    let wait = field(&check(), "wait");
    assert_eq!(field(&wait, "reason"), Json::str("firstDay"));
    assert_eq!(
        field(&wait, "fromMs"),
        Json::str(at("2026-11-20T12:00:00Z").0.to_string())
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.dated_bills"), 1);
    assert_eq!(
        b.door
            .partner()
            .partner
            .as_ref()
            .unwrap()
            .lock()
            .card_available(ADA, "USDC", clock()),
        Some(amt("900"))
    );
}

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

/// Whether a known recipient's bill waits is asked of its own amount, not of what others take beside it. Catches: a rent said to be late that isn't.
#[test]
fn review_of_a_known_recipient_is_untouched_by_a_bill_to_somebody_new() {
    let Some(db) = db() else { return };
    let b = bill_bank(&db);
    bill_funds(&b, "9000");
    let set_up = |id: &str, name: &str, amount: &str, due: &str| {
        let ask = RENT
            .replace("11000000", id)
            .replace("Rent", name)
            .replace("\"50\"", &format!("\"{amount}\""))
            .replace("2026-11-20", due);
        call(&b, ADA, "payYourself.bill", &ask).ok()
    };
    set_now("2026-11-10T10:00:00Z");
    set_up("11000000", "Rent", "1200", "2026-11-11");
    set_now("2026-11-11T10:01:00Z");
    tick_bills(&b);
    assert_eq!(field(&rent(&b), "stage"), Json::str("paid"));

    set_now("2026-11-19T12:00:00Z");
    set_up("12000000", "Dentist", "300", "2026-11-20");
    let leaves = |amount: &str| {
        let preview = RENT
            .replace("reserve", "preview")
            .replace("11000000", "13000000")
            .replace("\"50\"", &format!("\"{amount}\""));
        call(&b, ADA, "payYourself.bill", &preview)
            .ok()
            .get("leavesAt")
            .cloned()
    };
    assert_eq!(leaves("1200"), None);
    assert_eq!(leaves("1320"), None);
    assert_eq!(leaves("1321"), Some(Json::str("2026-11-20T12:00:00.000Z")));
}

// The card's room opens first. The wallet frees the rest only at 06:00.
struct Shared;
impl Fetch for Shared {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let body = if req.url.ends_with("/day/read") {
            r#"{"day":{"limited":true,"left":"100","frees":[{"from":"2026-11-20T01:00:00.000Z","amount":"300"},{"from":"2026-11-20T06:00:00.000Z","amount":"600"}]}}"#
        } else {
            r#"{"ok":true}"#
        };
        Ok(HttpResponse {
            status: 200,
            body: body.into(),
        })
    }
}
fn shared_bank(db: &TestDb) -> Bank {
    let money = svc_bank::partner::day::MoneyHttp::new(
        "http://money",
        s2s::CallSigner::new(
            "svc-bank",
            "svc-money",
            "TEST-secret-of-at-least-32-characters",
            None,
        ),
        Box::new(Shared),
    );
    bill_bank_with(db, TestPartner::new().unwrap().asking(money))
}

#[test]
fn a_reserved_bill_needs_the_wallet_too_even_when_the_bank_has_room_by_midnight() {
    let Some(db) = db() else { return };
    set_now("2026-11-19T00:00:00Z");
    let b = shared_bank(&db);
    bill_funds(&b, "2000");
    b.door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .move_raw(
            &svc_bank::partner::MoveRequest {
                key: "card".into(),
                from: AccountRef::main(ADA, "USDC"),
                to: AccountRef::main(BOB, "USDC"),
                amount: amt("300"),
                payees: None,
            },
            clock(),
        )
        .unwrap();
    set_now("2026-11-19T12:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("\"50\"", "\"800\""),
    )
    .ok();
    let row = rent(&b);
    assert_eq!(field(&row, "stage"), Json::str("reserved"));
    let wait = field(&row, "wait");
    assert_eq!(field(&wait, "limit"), Json::str("1000"));
    assert_eq!(
        field(&wait, "fromMs"),
        Json::str(at("2026-11-20T06:00:00Z").0.to_string())
    );
}

#[test]
fn review_uses_the_last_of_the_set_aside_shared_day_and_new_recipient_waits() {
    let Some(db) = db() else { return };
    set_now("2026-11-19T02:00:00Z");
    let b = shared_bank(&db);
    bill_funds(&b, "8000");
    let earlier = RENT.replace("\"50\"", "\"4500\"").replace("11-20", "11-25");
    assert_eq!(
        field(&call(&b, ADA, "payYourself.bill", &earlier).ok(), "stage"),
        Json::str("reserved")
    );
    set_now("2026-11-19T12:00:00Z");
    let check = |amount: &str| {
        let preview = RENT
            .replace("reserve", "preview")
            .replace("Rent", "School")
            .replace("11000000", "12000000")
            .replace("\"50\"", &format!("\"{amount}\""));
        call(&b, ADA, "payYourself.bill", &preview).ok()
    };
    let small = field(&check("800"), "wait");
    assert_eq!(field(&small, "limit"), Json::str("1000"));
    assert_eq!(
        field(&small, "fromMs"),
        Json::str(at("2026-11-20T06:00:00Z").0.to_string())
    );
    let large = check("1100");
    let wait = field(&large, "wait");
    assert_eq!(field(&wait, "reason"), Json::str("firstDay"));
    let noon = at("2026-11-20T12:00:00Z");
    assert_eq!(field(&wait, "fromMs"), Json::str(noon.0.to_string()));
    assert_eq!(field(&large, "leavesAt"), Json::str(noon.iso()));
    assert_eq!(db.count("SELECT count(*) FROM bank.dated_bills"), 1);
}

#[test]
fn room_to_reserve_in_ten_hours_is_enough_when_the_card_day_opens_in_twelve_and_rent_is_due_in_twenty()
 {
    let Some(db) = db() else { return };
    set_now("2026-11-18T14:00:00Z");
    let b = bill_bank(&db);
    bill_funds(&b, "8000");
    let earlier = RENT.replace("\"50\"", "\"4500\"").replace("11-20", "11-25");
    call(&b, ADA, "payYourself.bill", &earlier).ok();
    set_now("2026-11-18T16:00:00Z");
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
                amount: amt("300"),
                payees: None,
            },
            clock(),
        )
        .unwrap();
    set_now("2026-11-19T04:00:00Z");
    let ask = RENT
        .replace("Rent", "School")
        .replace("11000000", "12000000")
        .replace("\"50\"", "\"800\"");
    for request in [ask.replace("reserve", "preview"), ask] {
        let view = call(&b, ADA, "payYourself.bill", &request).ok();
        let wait = field(&view, "wait");
        assert_eq!(field(&wait, "limit"), Json::str("5000"));
        assert_eq!(
            field(&wait, "fromMs"),
            Json::str(at("2026-11-19T14:00:00Z").0.to_string())
        );
    }
}

use super::*;

pub(super) const FAILED: &str = "44444444-4444-4444-8444-444444444444";

#[test]
fn a_complete_empty_friday_moves_on_without_choosing_a_wallet() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    call(
        &b,
        ADA,
        "payYourself.setRule",
        r#"{"weekday":"friday","cap":"25","earnings":"share"}"#,
    )
    .ok();
    assert_eq!(
        set_rule(&b, ADA, "friday", "20").code(),
        "bank.validation_failed"
    );
    set_now("2026-11-20T00:00:01Z");
    b.trade.answers(realised("5", &[]));
    assert_eq!(field(&summary(&b, ADA), "paydayUnread"), Json::Bool(true));
    b.trade.answers(realised("0", &[]));
    assert_eq!(field(&summary(&b, ADA), "paydayUnread"), Json::Bool(false));
    assert_eq!(
        run_due(&b, Some("svc-bank"), r#"{"limit":25}"#).1,
        json::parse(r#"{"prepared":0,"nothing":1,"unread":0}"#).unwrap()
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.pay_yourself_rules WHERE next_run_at='2026-11-27T00:00:00Z' AND earning_owner IS NULL AND earnings='share'"),1);
    assert!(moves(&db, ADA).is_empty());
    set_now("2026-11-27T00:00:01Z");
    b.trade.answers(realised("100", &[(OWNER, "100")]));
    assert_eq!(run_due(&b, Some("svc-bank"), r#"{"limit":25}"#).0, 200);
    assert_eq!(moves(&db, ADA)[0].3, "26.00");
}

#[test]
fn a_full_batch_retries_after_the_next_person_and_one_error_stays_local() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2026-11-17T10:00:00Z");
    for n in 0..25 {
        set_rule(
            &b,
            &format!("10000000-1111-4111-8111-{n:012}"),
            "wednesday",
            "25",
        )
        .ok();
    }
    set_rule(&b, FAILED, "thursday", "25").ok();
    set_rule(&b, ADA, "friday", "25").ok();
    set_now("2026-11-20T00:00:00Z");
    let turn = || run_due(&b, Some("svc-bank"), r#"{"limit":25}"#).1;
    assert_eq!(
        turn(),
        json::parse(r#"{"prepared":0,"nothing":0,"unread":25}"#).unwrap()
    );
    b.trade.answers(realised("100", &[(OWNER, "100")]));
    assert_eq!(
        turn(),
        json::parse(r#"{"prepared":1,"nothing":0,"unread":1}"#).unwrap()
    );
    assert_eq!(moves(&db, ADA).len(), 1);
    assert_eq!(
        turn(),
        json::parse(r#"{"prepared":0,"nothing":0,"unread":0}"#).unwrap()
    );
    set_now("2026-11-20T00:00:30Z");
    b.trade.answers(realised("0", &[]));
    assert_eq!(
        turn(),
        json::parse(r#"{"prepared":0,"nothing":25,"unread":0}"#).unwrap()
    );
    assert!(moves(&db, FAILED).is_empty());
}

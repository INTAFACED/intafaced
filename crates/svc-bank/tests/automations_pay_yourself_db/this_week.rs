use super::*;

const FIXED: &str = r#"{"weekday":"friday","cap":"50","earnings":"fixed"}"#;
const SHARE: &str = r#"{"weekday":"friday","cap":"25","earnings":"share"}"#;
const NOW: &str = r#"{"weekday":"friday","cap":"50","earnings":"fixed","now":"week"}"#;

fn rule(b: &Bank, input: &str) -> Answer {
    call(b, ADA, "payYourself.setRule", input)
}
fn early(b: &Bank) -> Json {
    field(&summary(b, ADA), "early")
}
fn of(amount: &str) -> Json {
    Json::obj([("amount", Json::str(amount))])
}
fn friday(b: &Bank, day: &str) {
    set_now(day);
    assert_eq!(run_due(b, Some("svc-bank"), r#"{"limit":10}"#).0, 200);
}

/// Catches: a second payday for the same week, by setting up again or by changing what it pays, and a
/// Friday that pays once more for the wins this week was paid for already.
#[test]
fn this_week_pays_once_before_its_day_and_friday_pays_only_what_is_new() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2027-01-02T01:00:00Z");
    rule(&b, FIXED).ok();
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    assert_eq!(early(&b), of("51"));
    assert_eq!(
        b.trade.asked().last().unwrap().1,
        at("2026-12-26T01:00:00Z"),
        "whoever has just chosen a day is paid for the seven days before"
    );
    assert!(moves(&db, ADA).is_empty(), "a look prepares nothing");

    let after = rule(&b, NOW).ok();
    assert_eq!(
        field(&after, "nextRunAt"),
        Json::str("2027-01-08T00:00:00.000Z")
    );
    let first = moves(&db, ADA);
    assert_eq!(first.len(), 1);
    assert_eq!(
        (first[0].2.as_str(), first[0].3.as_str()),
        ("prepared", "51.00")
    );
    assert_eq!(early(&b), Json::Null);

    // Pressed again, set up again, another amount, paused and back: the same one, and no other.
    b.trade.answers(realised("900", &[(OWNER, "900")]));
    rule(&b, NOW).ok();
    settled(&b, &first[0].0, "1", "51");
    record(&b, ADA, &first[0].0, OWNER, "1", "51").ok();
    rule(&b, NOW).ok();
    rule(&b, SHARE).ok();
    assert_eq!(early(&b), Json::Null);
    rule(
        &b,
        r#"{"weekday":"friday","cap":"25","earnings":"share","now":"week"}"#,
    )
    .ok();
    rule(&b, r#"{"weekday":"friday","cap":"25","earnings":"paused"}"#).ok();
    rule(&b, SHARE).ok();
    assert_eq!(moves(&db, ADA).len(), 1);

    b.trade.answers(realised("240", &[(OWNER, "240")]));
    friday(&b, "2027-01-08T00:00:01Z");
    let all = moves(&db, ADA);
    assert_eq!(all.len(), 2);
    assert_eq!(
        all[1].3, "11.00",
        "a quarter of the 40 won since, and the fee"
    );
    assert!(moves(&db, BOB).is_empty());
}

/// Catches: two phones pressing in the same moment, each with a payday of its own.
#[test]
fn two_presses_at_once_prepare_one_payday() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2027-01-02T01:00:00Z");
    rule(&b, FIXED).ok();
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    let gate = std::sync::Barrier::new(4);
    std::thread::scope(|scope| {
        for n in 0..4 {
            let (b, gate) = (&b, &gate);
            scope.spawn(move || {
                set_now(&format!("2027-01-02T01:00:0{n}Z"));
                gate.wait();
                rule(b, NOW).ok();
            });
        }
    });
    assert_eq!(moves(&db, ADA).len(), 1);
}

/// Catches: a week without wins that prepares something, or that uses up the regular day.
#[test]
fn a_week_that_made_nothing_says_so_and_leaves_friday_as_it_was() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2027-01-02T01:00:00Z");
    assert_eq!(early(&b), Json::Null);
    rule(&b, FIXED).ok();
    for nothing in [
        realised("0", &[]),
        realised("-30", &[(OWNER, "-30")]),
        // No more than the fee.
        realised("1", &[(OWNER, "1")]),
    ] {
        b.trade.answers(nothing);
        assert_eq!(early(&b), of("0"));
        assert_eq!(rule(&b, NOW).code(), "bank.validation_failed");
    }
    // It can't be read: nothing is offered, and nothing is called zero.
    b.trade
        .answers(Read::Unread("bank.realised_unread".to_owned()));
    assert_eq!(early(&b), Json::Null);
    assert_eq!(rule(&b, NOW).code(), "bank.validation_failed");
    assert!(moves(&db, ADA).is_empty());

    b.trade.answers(realised("40", &[(OWNER, "40")]));
    friday(&b, "2027-01-08T00:00:01Z");
    assert_eq!(moves(&db, ADA)[0].3, "40.00");
}

/// Catches: an older page that prepares a payday under a rule its owner has changed since.
#[test]
fn a_press_names_the_payday_it_saw() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2027-01-02T01:00:00Z");
    assert_eq!(rule(&b, NOW).code(), "bank.pay_in_unset");
    rule(&b, SHARE).ok();
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    assert_eq!(rule(&b, NOW).code(), "bank.validation_failed");
    rule(&b, r#"{"weekday":"friday","cap":"25","earnings":"paused"}"#).ok();
    assert_eq!(early(&b), Json::Null);
    assert_eq!(
        rule(
            &b,
            r#"{"weekday":"friday","cap":"25","earnings":"paused","now":"week"}"#
        )
        .code(),
        "bank.validation_failed"
    );
    assert!(moves(&db, ADA).is_empty());
}

/// Catches: a win they have paid themselves from by hand this week, paid out a second time.
#[test]
fn what_they_took_by_hand_this_week_counts_as_paid() {
    let Some(db) = db() else { return };
    let b = bank(&db, true);
    set_now("2027-01-01T09:00:00Z");
    settled(&b, "pay-yourself:manual:one", "1", "180");
    record(&b, ADA, "pay-yourself:manual:one", OWNER, "1", "180").ok();
    set_now("2027-01-02T01:00:00Z");
    rule(&b, FIXED).ok();
    b.trade.answers(realised("200", &[(OWNER, "200")]));
    assert_eq!(early(&b), of("20"));
    rule(&b, NOW).ok();
    assert_eq!(moves(&db, ADA)[1].3, "20.00");
}

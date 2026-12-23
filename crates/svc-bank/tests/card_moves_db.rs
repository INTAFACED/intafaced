#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_kit::{
    CardAsk, HOLDER, Kit, Opts, authorize, capture, count, issue, kit, reverse, row, set_status,
    text,
};

use service_kit::json::Json;

fn plain() -> Option<Kit> {
    kit(Opts::default())
}

fn card(k: &Kit) -> String {
    issue(k, CardAsk::default())
}

fn id(a: &Json) -> String {
    text(a, "authorizationId")
}

fn auth_row(k: &Kit, card: &str, reference: &str) -> Vec<Option<String>> {
    row(
        k,
        &format!(
            "SELECT decision::text, status::text, partner_hold_ref, amount::text, id::text FROM bank.card_authorizations \
              WHERE card_id = '{card}' AND authorization_ref = '{reference}'"
        ),
    )
}

fn cashback_row(k: &Kit, auth: &str) -> Vec<Option<String>> {
    row(
        k,
        &format!(
            "SELECT status::text, rejection_code, amount::text, ledger_tx_id, rate_bps::text FROM bank.card_cashback \
              WHERE authorization_id = '{auth}'"
        ),
    )
}

#[test]
fn declines_on_a_frozen_card_and_the_freeze_is_what_a_user_reaches_for_first() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    set_status(&k, &c, "frozen");
    let a = authorize(&k, &c, "auth-1", "10").ok();
    assert_eq!(text(&a, "decision"), "declined");
    assert_eq!(text(&a, "declineCode"), "bank.card_not_active");
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "500");
}

#[test]
fn declines_above_the_per_authorisation_ceiling() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "5000");
    let c = issue(
        &k,
        CardAsk {
            limit: Some("200"),
            ..CardAsk::default()
        },
    );
    let over = authorize(&k, &c, "auth-1", "200.000000000000000001").ok();
    assert_eq!(text(&over, "declineCode"), "bank.card_limit_exceeded");
    let on_the_line = authorize(&k, &c, "auth-2", "200").ok();
    assert_eq!(text(&on_the_line, "decision"), "approved");
}

#[test]
fn returns_a_declined_authorisation_on_redelivery_and_does_not_hold() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "50");
    let c = card(&k);
    let first = authorize(&k, &c, "auth-1", "120").ok();
    let again = authorize(&k, &c, "auth-1", "1").ok();
    assert_eq!(id(&again), id(&first));
    assert_eq!(text(&again, "decision"), "declined");
    assert_eq!(
        text(&again, "declineCode"),
        "bank.card_partner_insufficient_funds"
    );
    assert_eq!(auth_row(&k, &c, "auth-1")[1].as_deref(), Some("rejected"));
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "50");
    assert_eq!(k.held("USDT"), "0");
}

#[test]
fn refuses_to_capture_an_authorisation_that_was_already_settled_and_to_settle_one_twice() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    authorize(&k, &c, "auth-1", "120").ok();
    capture(&k, &c, "auth-1", "120").ok();
    assert_eq!(
        capture(&k, &c, "auth-1", "120").code(),
        "bank.card_authorization_closed"
    );
    assert_eq!(
        reverse(&k, &c, "auth-1").code(),
        "bank.card_authorization_closed"
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "380");
    assert_eq!(k.money().total("USDT"), "500");
}

#[test]
fn refuses_a_settlement_that_disagrees_with_the_amount_its_row_was_claimed_for() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let auth = id(&authorize(&k, &c, "auth-1", "100").ok());
    k.posting.freeze(true);
    assert_eq!(
        capture(&k, &c, "auth-1", "40").code(),
        "bank.posting_frozen"
    );
    assert_eq!(
        reverse(&k, &c, "auth-1").code(),
        "bank.card_settlement_kind_conflict"
    );
    k.posting.freeze(false);
    assert_eq!(
        capture(&k, &c, "auth-1", "100").code(),
        "bank.card_settlement_amount_conflict"
    );
    assert_eq!(k.held("USDT"), "100");
    assert_eq!(
        count(
            &k,
            &format!("SELECT count(*) FROM bank.card_cashback WHERE authorization_id = '{auth}'")
        ),
        0
    );
    let r = capture(&k, &c, "auth-1", "40").ok();
    assert_eq!(text(&r, "captured"), "40");
    assert_eq!(text(&r, "returned"), "60");
    assert_eq!(k.held("USDT"), "0");
}

#[test]
fn refuses_to_capture_against_a_declined_authorisation_which_holds_nothing() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "10");
    let c = card(&k);
    assert_eq!(
        text(&authorize(&k, &c, "auth-1", "120").ok(), "decision"),
        "declined"
    );
    assert_eq!(
        capture(&k, &c, "auth-1", "120").code(),
        "bank.card_authorization_declined"
    );
}

#[test]
fn conserves_value_across_issue_authorise_decline_partial_capture_and_reversal() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "1000");
    let c = card(&k);
    authorize(&k, &c, "auth-1", "300").ok();
    capture(&k, &c, "auth-1", "180").ok();
    authorize(&k, &c, "auth-2", "90").ok();
    reverse(&k, &c, "auth-2").ok();
    let declined = authorize(&k, &c, "auth-3", "5000").ok();
    assert_eq!(text(&declined, "decision"), "declined");
    assert_eq!(k.money().total("USDT"), "1000");
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "820");
    assert_eq!(k.held("USDT"), "0");
}

#[test]
fn refuses_an_authorisation_reference_this_card_has_never_seen() {
    let Some(k) = plain() else { return };
    let c = card(&k);
    assert_eq!(
        capture(&k, &c, "never", "1").code(),
        "bank.card_authorization_not_found"
    );
}

#[test]
fn a_capture_earns_no_cashback_and_records_none() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let auth = id(&authorize(&k, &c, "auth-1", "200").ok());
    let r = capture(&k, &c, "auth-1", "200").ok();
    assert_eq!(text(&r, "captured"), "200");
    assert!(cashback_row(&k, &auth).is_empty());
}

fn converting(k: &Kit, limit: &'static str) -> String {
    issue(
        k,
        CardAsk {
            asset: Some("BTC"),
            limit: Some(limit),
            ..CardAsk::default()
        },
    )
}

#[test]
fn declines_a_card_that_settles_in_another_asset_and_converts_nothing() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "BTC", "1");
    let c = converting(&k, "1");
    k.db.client()
        .execute("UPDATE bank.cards SET settlement_asset_id = 'USDT'", &[])
        .unwrap();
    let a = authorize(&k, &c, "auth-1", "0.5").ok();
    assert_eq!(text(&a, "decision"), "declined");
    assert_eq!(text(&a, "declineCode"), "bank.card_not_active");
    assert_eq!(count(&k, "SELECT count(*) FROM bank.card_conversions"), 0);
    assert_eq!(k.money().holds(HOLDER, None, "BTC"), "1");
}

#[test]
fn a_card_move_without_its_founders_approval_moves_nothing() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let bare = crate::card_ops_kit::call(
        &k,
        crate::card_ops_kit::OPERATOR,
        crate::card_ops_kit::DESK,
        "ops.cardAuthorize",
        &Json::obj([
            ("cardId", Json::str(c.clone())),
            ("authorizationRef", Json::str("auth-1")),
            ("amount", Json::str("10")),
        ]),
    );
    assert_eq!(bare.code(), "action_approval.missing");
    let wrong = k.desk.issue(
        "bank.card_authorize",
        &[
            ("cardId".to_owned(), c.clone()),
            ("authorizationRef".to_owned(), "auth-1".to_owned()),
            ("amount".to_owned(), "10".to_owned()),
        ],
    );
    let mut fields = vec![
        ("cardId".to_owned(), Json::str(c.clone())),
        ("authorizationRef".to_owned(), Json::str("auth-1")),
        ("amount".to_owned(), Json::str("11")),
    ];
    fields.extend(wrong.into_iter().map(|(k2, v)| (k2.to_owned(), v)));
    let refused = crate::card_ops_kit::call(
        &k,
        crate::card_ops_kit::OPERATOR,
        crate::card_ops_kit::DESK,
        "ops.cardAuthorize",
        &Json::Object(fields),
    );
    assert_eq!(refused.code(), "action_approval.consume_failed");
    assert_eq!(
        count(&k, "SELECT count(*) FROM bank.card_authorizations"),
        0
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "500");
}

#[test]
fn every_other_staff_door_for_card_money_wants_a_second_person_and_moves_nothing_without_one() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let _auth = id(&authorize(&k, &c, "auth-1", "100").ok());
    let journal = k.money().posts();
    let on = || ("cardId", Json::str(c.clone()));
    let held = || ("authorizationRef", Json::str("auth-1"));
    let amount = || ("amount", Json::str("3"));
    let doors = [
        ("ops.cardCapture", Json::obj([on(), held(), amount()])),
        ("ops.cardReverse", Json::obj([on(), held()])),
        ("ops.cardResumeSettlement", Json::obj([on(), held()])),
    ];
    for (path, input) in doors {
        let a = crate::card_ops_kit::call(
            &k,
            crate::card_ops_kit::OPERATOR,
            crate::card_ops_kit::DESK,
            path,
            &input,
        );
        assert_eq!(a.code(), "action_approval.missing", "{path}");
    }
    assert_eq!(k.desk.consumed(), 1);
    assert_eq!(k.money().posts(), journal);
    assert_eq!(k.held("USDT"), "100");
}

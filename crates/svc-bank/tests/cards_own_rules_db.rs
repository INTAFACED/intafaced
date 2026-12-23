#![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

fn funded() -> Option<(Kit, String)> {
    let k = kit(Opts::default())?;
    k.ledger.fund(HOLDER, "USDT", "100");
    let card = issue(&k, CardAsk::default());
    Some((k, card))
}

fn sql(k: &Kit, statement: &str) {
    k.db.client().batch_execute(statement).unwrap();
}

// What a person set on their own card stops a purchase, and their money stays where it was.
use crate::card_ops_kit::{CardAsk, HOLDER, Kit, Opts, authorize, issue, kit, text, uuid};

use crate::card_ops_kit::capture;
use crate::card_ops_kit::op;
use crate::card_ops_kit::resume;
use crate::card_ops_kit::reverse;
use service_kit::json::Json;

fn said(k: &Kit, card: &str, amount: &str) -> (String, String) {
    let a = authorize(k, card, &uuid(), amount).ok();
    (text(&a, "decision"), text(&a, "declineCode"))
}

fn declined(code: &str) -> (String, String) {
    ("declined".to_owned(), code.to_owned())
}

#[test]
fn a_card_with_a_live_block_a_programme_rule_a_challenge_policy_or_another_asset_first_is_declined()
{
    let Some((k, card)) = funded() else { return };
    let rules = [
        (
            format!(
                "INSERT INTO bank.card_controls (card_id, kind, value) VALUES ('{card}', 'category', 'gambling')"
            ),
            "UPDATE bank.card_controls SET lifted_at = now()",
        ),
        (
            "INSERT INTO bank.card_programme_rules (id, rule_key, version, name, kind, params, state, shadow_evaluated, \
               shadow_would_decline, shadow_at, created_by) VALUES (gen_random_uuid(), 'TEST-rule', 1, 'TEST rule', \
               'amount_above', '{\"amount\":\"5\"}', 'active', 0, 0, now(), 'TEST')"
                .to_owned(),
            "UPDATE bank.card_programme_rules SET state = 'retired'",
        ),
        (
            "INSERT INTO bank.card_programme_settings (key, value, version, updated_by) VALUES ('threeds', '{}', 1, 'TEST')"
                .to_owned(),
            "DELETE FROM bank.card_programme_settings",
        ),
        (
            format!(
                "INSERT INTO bank.card_pay_from_orders (user_id, asset_ids) VALUES ('{HOLDER}', ARRAY['BTC','USDT'])"
            ),
            "DELETE FROM bank.card_pay_from_orders",
        ),
    ];
    for (set, lift) in rules {
        sql(&k, &set);
        assert_eq!(
            said(&k, &card, "10"),
            declined("bank.card_not_active"),
            "{set}"
        );
        sql(&k, lift);
    }
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "100");
    assert_eq!(said(&k, &card, "10").0, "approved");
}

#[test]
fn a_hold_that_was_converted_is_not_settled_here() {
    let Some((k, card)) = funded() else { return };
    let auth = text(
        &authorize(&k, &card, "auth-1", "10").ok(),
        "authorizationId",
    );
    sql(
        &k,
        &format!(
            "INSERT INTO bank.card_conversions (authorization_id, settlement_asset_id, settlement_amount, funding_asset_id, \
               funding_amount, rate, rate_quality, rate_as_of) VALUES ('{auth}', 'USDC', 10, 'USDT', 10, 1, 'mid', now())"
        ),
    );
    let journal = k.ledger.journal_len();
    for refused in [
        capture(&k, &card, "auth-1", "10"),
        reverse(&k, &card, "auth-1"),
        resume(&k, &card, "auth-1"),
    ] {
        assert_eq!(refused.code(), "bank.card_not_active");
    }
    assert_eq!(k.ledger.journal_len(), journal);
    assert_eq!(k.ledger.held(&auth, HOLDER, "USDT"), "10");
}

#[test]
fn a_payment_sent_with_a_pin_is_refused_because_nothing_here_checks_one() {
    let Some((k, card)) = funded() else { return };
    let sent = op(
        &k,
        "ops.cardAuthorize",
        &[
            ("cardId", Json::str(card)),
            ("authorizationRef", Json::str("auth-1")),
            ("amount", Json::str("10")),
            ("pin", Json::str("0000")),
        ],
    );
    assert_eq!(sent.code(), "BAD_REQUEST");
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "100");
}

#[test]
fn a_purchase_past_the_daily_limit_is_declined() {
    let Some((k, card)) = funded() else { return };
    sql(&k, "UPDATE bank.cards SET daily_limit = 30");
    assert_eq!(said(&k, &card, "15").0, "approved");
    assert_eq!(
        said(&k, &card, "15.000000000000000001"),
        declined("bank.card_daily_limit_exceeded")
    );
    assert_eq!(said(&k, &card, "15").0, "approved");
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "70");
}

#[test]
fn each_other_limit_and_switch_a_person_set_declines_and_moves_nothing() {
    let Some((k, card)) = funded() else { return };
    for (set, lift, channel, code) in [
        (
            "monthly_limit = 5",
            "monthly_limit = NULL",
            "card-present",
            "bank.card_monthly_limit_exceeded",
        ),
        (
            "channel_atm = true, cash_limit = 5",
            "cash_limit = NULL",
            "atm",
            "bank.card_cash_limit_exceeded",
        ),
        (
            "channel_online = false",
            "channel_online = true",
            "online",
            "bank.card_channel_off",
        ),
        (
            "channel_contactless = false",
            "channel_contactless = true",
            "contactless",
            "bank.card_channel_off",
        ),
        (
            "channel_atm = false",
            "channel_atm = true",
            "atm",
            "bank.card_channel_off",
        ),
        (
            "channel_abroad = false",
            "channel_abroad = true",
            "foreign",
            "bank.card_channel_off",
        ),
    ] {
        sql(&k, &format!("UPDATE bank.cards SET {set}"));
        let asked = op(
            &k,
            "ops.cardAuthorize",
            &[
                ("cardId", Json::str(card.clone())),
                ("authorizationRef", Json::str(uuid())),
                ("amount", Json::str("10")),
                ("channel", Json::str(channel)),
            ],
        )
        .ok();
        assert_eq!(
            (text(&asked, "decision"), text(&asked, "declineCode")),
            declined(code),
            "{set}"
        );
        sql(&k, &format!("UPDATE bank.cards SET {lift}"));
    }
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "100");
}

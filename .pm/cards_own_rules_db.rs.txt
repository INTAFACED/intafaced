#![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

// What a person set on their own card stops a purchase, and their money stays where it was.
use crate::card_ops_kit::{
    CUSTOMER, CardAsk, HOLDER, Kit, Opts, authorize, authorize_with, call, issue, kit, text, uuid,
};

use service_kit::json::Json;
use svc_bank::cards::Settings;
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::PartnerTerms;

fn said(k: &Kit, card: &str, amount: &str, extra: &[(&str, Json)]) -> (String, String) {
    let a = authorize_with(k, card, &uuid(), amount, extra).ok();
    (text(&a, "decision"), text(&a, "declineCode"))
}

fn declined(code: &str) -> (String, String) {
    ("declined".to_owned(), code.to_owned())
}

#[test]
fn a_blocked_kind_of_shop_a_blocked_shop_and_a_blocked_country_are_declined_by_name() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "100");
    let card = issue(&k, CardAsk::default());
    for (kind, value) in [
        ("category", "gambling"),
        ("merchant", "TEST Casino Shop"),
        ("country", "us"),
    ] {
        let block = Json::obj([
            ("cardId", Json::str(card.clone())),
            ("kind", Json::str(kind)),
            ("value", Json::str(value)),
        ]);
        call(&k, HOLDER, CUSTOMER, "cards.controls.block", &block).ok();
    }
    for (field, value, code) in [
        ("merchantCategory", "gambling", "bank.card_category_blocked"),
        ("merchant", "test casino shop", "bank.card_merchant_blocked"),
        ("merchantCountry", "US", "bank.card_country_blocked"),
    ] {
        let got = said(&k, &card, "10", &[(field, Json::str(value))]);
        assert_eq!(got, declined(code), "{field}");
    }
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "100");
}

#[test]
fn a_purchase_past_the_daily_limit_and_a_second_use_of_a_one_time_card_are_declined() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "100");
    let card = issue(&k, CardAsk::default());
    let limit = Json::obj([
        ("cardId", Json::str(card.clone())),
        ("commandId", Json::str(uuid())),
        ("perAuthorizationLimit", Json::str("30")),
        ("dailyLimit", Json::str("30")),
        ("monthlyLimit", Json::str("200")),
        ("cashLimit", Json::str("30")),
    ]);
    call(&k, HOLDER, CUSTOMER, "cards.setLimits", &limit).ok();
    authorize(&k, &card, &uuid(), "20").ok();
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "80");
    assert_eq!(
        said(&k, &card, "11", &[]),
        declined("bank.card_daily_limit_exceeded")
    );

    let once = issue(
        &k,
        CardAsk {
            uses: Some(1),
            ..CardAsk::default()
        },
    );
    authorize(&k, &once, &uuid(), "5").ok();
    assert_eq!(
        said(&k, &once, "5", &[]),
        declined("bank.card_use_limit_reached")
    );
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "75");
}

#[test]
fn a_wrong_pin_is_declined_and_too_many_block_even_the_right_one() {
    let Some(k) = kit(Opts {
        issuer: Issuer::sim(PartnerTerms {
            test_secrets: true,
            ..PartnerTerms::nothing_reported()
        }),
        settings: Settings {
            pin_try_limit: Some(2),
            ..Settings::default()
        },
        ..Opts::default()
    }) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "100");
    let card = issue(&k, CardAsk::default());
    k.door.cards().issuer.set_pin(&card, "4321").unwrap();
    let pin = |p: &str| said(&k, &card, "10", &[("pin", Json::str(p))]);
    assert_eq!(pin("0000"), declined("bank.card_pin_wrong"));
    assert_eq!(pin("0000"), declined("bank.card_pin_blocked"));
    assert_eq!(pin("4321"), declined("bank.card_pin_blocked"));
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "100");
}

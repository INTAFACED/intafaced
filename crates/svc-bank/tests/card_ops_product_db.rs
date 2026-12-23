#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_kit::{
    CUSTOMER, CardAsk, Fail, HOLDER, Kit, Opts, authorize, authorize_with, call, capture, count,
    fund_pot, issue, kit, now, partner_set, resume, row, text, uuid,
};

use service_kit::json::Json;
use svc_bank::cards::Settings;
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::moves::partner::key;
use svc_bank::cards::moves::partner_book::book;
use svc_bank::cards::terms::{PartnerTerms, parse_cashback_rates, sim_partner_for};

fn id(a: &Json) -> String {
    text(a, "authorizationId")
}

fn spend(k: &Kit, value: &str) -> (String, String, Json) {
    let c = issue(
        k,
        CardAsk {
            asset: Some("IFC"),
            limit: Some("50"),
            ..CardAsk::default()
        },
    );
    let reference = uuid();
    authorize(k, &c, &reference, value).ok();
    let captured = capture(k, &c, &reference, value).ok();
    (c, reference, captured)
}

fn pay_from() -> Option<(Kit, String)> {
    let terms: PartnerTerms = sim_partner_for(
        Some(
            r#"{"custodyMode":"partner_holds","spendFrom":["USDC","BTC","USD"],"lossLiability":null,"reserve":null,"funder":null,"balances":{"USDC":"30","BTC":"0.01","USD":"50"},"programmeFigures":null,"figuresAsOf":null,"fundingAssetId":null,"fundingOffers":null,"rates":{"in":"USDC","perUnit":{"BTC":"50000","USD":"1"}}}"#,
        ),
        Some("test"),
        Some("test"),
    )
    .unwrap();
    let k = kit(Opts {
        partner: true,
        issuer: Issuer::sim(terms),
        settings: Settings {
            spend_assets: Some(vec!["USDC".to_owned(), "BTC".to_owned(), "USD".to_owned()]),
            ..Settings::default()
        },
        ..Opts::default()
    })?;
    partner_set(&k, HOLDER, &[("custody", "off")]);
    let c = issue(
        &k,
        CardAsk {
            asset: Some("USDT"),
            ..CardAsk::default()
        },
    );
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "cards.setPayFromOrder",
        &Json::obj([(
            "assetIds",
            Json::Array(vec![Json::str("USDC"), Json::str("BTC"), Json::str("USD")]),
        )]),
    )
    .ok();
    Some((k, c))
}

fn pay(k: &Kit, c: &str, amount: &str) -> (Json, String) {
    let reference = format!("jb29-{}", uuid());
    (authorize(k, c, &reference, amount).ok(), reference)
}

fn figures(k: &Kit, asset: &str) -> (String, String) {
    let f = k
        .door
        .cards_deps(now(), |d| book(d).unwrap().figures(HOLDER, asset))
        .unwrap()
        .json();
    (text(&f, "available"), text(&f, "held"))
}

fn pair(a: &str, b: &str) -> (String, String) {
    (a.to_owned(), b.to_owned())
}

fn order_row(k: &Kit, auth: &str) -> Vec<Option<String>> {
    row(
        k,
        &format!(
            "SELECT array_to_string(pay_from_order, ','), status::text, money_book FROM bank.card_authorizations \
              WHERE id = '{auth}'"
        ),
    )
}

#[test]
fn n3_a_charge_of_25_is_held_from_usdc_the_first_asset_at_the_partners_rate_and_time_usdc_available_falls_by_exactly_that()
 {
    let Some((k, c)) = pay_from() else { return };
    let (paid, _) = pay(&k, &c, "25");
    assert_eq!(text(&paid, "decision"), "approved");
    assert_eq!(text(&paid, "amount"), "25");
    let r = order_row(&k, &id(&paid));
    assert_eq!(
        (r[0].as_deref(), r[1].as_deref(), r[2].as_deref()),
        (Some("USDC,BTC,USD"), Some("settled"), Some("partner"))
    );
    let conv = paid.get("conversion").unwrap();
    for (field, want) in [
        ("settlementAssetId", "USDC"),
        ("settlementAmount", "25"),
        ("rate", "1"),
        ("rateQuality", "partner"),
    ] {
        assert_eq!(text(conv, field), want, "{field}");
    }
    assert_eq!(figures(&k, "USDC"), pair("5", "25"));
    let report = k
        .door
        .cards_deps(now(), |d| {
            book(d).unwrap().hold_state(&key("hold", &id(&paid)))
        })
        .unwrap()
        .unwrap()
        .json();
    assert_eq!(
        (text(&report, "assetId"), text(&report, "amount")),
        pair("USDC", "25")
    );
    assert_eq!(text(report.get("conversion").unwrap(), "rate"), "1");
    assert_eq!(
        text(report.get("conversion").unwrap(), "rateAsOf"),
        text(conv, "rateAsOf")
    );
    assert_eq!(k.ledger.journal_len(), 0);
}

#[test]
fn n4_a_charge_of_40_more_than_the_usdc_left_is_one_btc_hold_at_50000_usdc_is_unchanged() {
    let Some((k, c)) = pay_from() else { return };
    pay(&k, &c, "25");
    let (btc, reference) = pay(&k, &c, "40");
    assert_eq!(text(&btc, "decision"), "approved");
    let conv = btc.get("conversion").unwrap();
    assert_eq!(
        (text(conv, "rate"), text(conv, "rateQuality")),
        ("50000".to_owned(), "partner".to_owned())
    );
    assert_eq!(text(&btc, "amount"), "0.0008");
    let funding = row(
        &k,
        &format!(
            "SELECT funding_asset_id, funding_amount::text FROM bank.card_conversions WHERE authorization_id = '{}'",
            id(&btc)
        ),
    );
    assert_eq!(funding[0].as_deref(), Some("BTC"));
    assert_eq!(
        crate::card_ops_kit::amount_text(funding[1].clone()),
        "0.0008"
    );
    assert_eq!(figures(&k, "USDC"), pair("5", "25"));
    assert_eq!(figures(&k, "BTC"), pair("0.0092", "0.0008"));
    assert_eq!(figures(&k, "USD"), pair("50", "0"));
    let again = authorize(&k, &c, &reference, "40").ok();
    assert_eq!(id(&again), id(&btc));
    assert_eq!(figures(&k, "BTC"), pair("0.0092", "0.0008"));
}

#[test]
fn n5_a_charge_no_one_asset_covers_is_the_partners_decline_bank_card_insufficient_funds_naming_the_order_nothing_held()
 {
    let Some((k, c)) = pay_from() else { return };
    pay(&k, &c, "25");
    pay(&k, &c, "40");
    let before: Vec<_> = ["USDC", "BTC", "USD"]
        .iter()
        .map(|a| figures(&k, a))
        .collect();
    let (declined, _) = pay(&k, &c, "500");
    assert_eq!(text(&declined, "decision"), "declined");
    assert_eq!(
        text(&declined, "declineCode"),
        "bank.card_insufficient_funds"
    );
    assert_eq!(declined.get("conversion"), Some(&Json::Null));
    let r = order_row(&k, &id(&declined));
    assert_eq!(
        (r[0].as_deref(), r[1].as_deref()),
        (Some("USDC,BTC,USD"), Some("rejected"))
    );
    let after: Vec<_> = ["USDC", "BTC", "USD"]
        .iter()
        .map(|a| figures(&k, a))
        .collect();
    assert_eq!(after, before);
    assert_eq!(k.ledger.journal_len(), 0);
}

#[test]
fn carries_a_named_insufficient_funds_decline_through_the_public_door_and_moves_nothing() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "10");
    let c = issue(
        &k,
        CardAsk {
            limit: Some("250"),
            ..CardAsk::default()
        },
    );
    let declined = authorize(&k, &c, &format!("auth-{}", uuid()), "80").ok();
    assert_eq!(text(&declined, "decision"), "declined");
    assert_eq!(text(&declined, "declineCode"), "ledger.insufficient_funds");
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "10");
    assert_eq!(k.ledger.total("USDT"), "10");
}

#[test]
fn refuses_user_sessions_on_the_authorisation_ops_door() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "500");
    let c = issue(&k, CardAsk::default());
    let a = call(
        &k,
        HOLDER,
        CUSTOMER,
        "ops.cardAuthorize",
        &Json::obj([
            ("cardId", Json::str(c)),
            ("authorizationRef", Json::str(format!("auth-{}", uuid()))),
            ("amount", Json::str("10")),
        ]),
    );
    assert_eq!(a.0, 403, "{}", a.1.compact());
    assert_eq!(
        a.1.get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("code")),
        Some(&Json::str("FORBIDDEN"))
    );
    assert_eq!(
        count(&k, "SELECT count(*) FROM bank.card_authorizations"),
        0
    );
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "500");
}

#[test]
fn declines_a_typed_pin_by_name_while_the_owner_has_not_set_the_try_limit() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "10");
    let c = issue(&k, CardAsk::default());
    let tapped = authorize_with(&k, &c, "auth-no-limit", "1", &[("pin", Json::str("4321"))]).ok();
    assert_eq!(text(&tapped, "decision"), "declined");
    assert_eq!(
        text(&tapped, "declineCode"),
        "bank.card_pin_try_limit_unset"
    );
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "10");
}

#[test]
fn declines_a_typed_pin_by_name_when_no_partner_keeps_pins() {
    let Some(k) = kit(Opts {
        settings: Settings {
            ..Settings::default()
        },
        ..Opts::default()
    }) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "10");
    let c = issue(&k, CardAsk::default());
    let tapped = authorize_with(&k, &c, "auth-no-pins", "1", &[("pin", Json::str("4321"))]).ok();
    assert_eq!(text(&tapped, "declineCode"), "bank.card_pin_issuer_unset");
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "10");
}

#[test]
fn declines_a_typed_pin_by_name_on_a_card_with_no_pin_set() {
    let Some(k) = kit(Opts {
        issuer: Issuer::sim(PartnerTerms {
            ..PartnerTerms::nothing_reported()
        }),
        settings: Settings {
            ..Settings::default()
        },
        ..Opts::default()
    }) else {
        return;
    };
    k.ledger.fund(HOLDER, "USDT", "10");
    let c = issue(&k, CardAsk::default());
    let tapped = authorize_with(&k, &c, "auth-no-pin", "1", &[("pin", Json::str("4321"))]).ok();
    assert_eq!(text(&tapped, "declineCode"), "bank.card_pin_not_set");
    assert_eq!(k.ledger.available(HOLDER, "USDT"), "10");
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_kit::{
    CUSTOMER, CardAsk, HOLDER, Opts, authorize, call, count, issue, kit, text, uuid,
};

use service_kit::json::Json;

#[test]
fn carries_a_named_insufficient_funds_decline_through_the_public_door_and_moves_nothing() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDT", "10");
    let c = issue(
        &k,
        CardAsk {
            limit: Some("250"),
            ..CardAsk::default()
        },
    );
    let declined = authorize(&k, &c, &format!("auth-{}", uuid()), "80").ok();
    assert_eq!(text(&declined, "decision"), "declined");
    assert_eq!(
        text(&declined, "declineCode"),
        "bank.card_partner_insufficient_funds"
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "10");
    assert_eq!(k.money().total("USDT"), "10");
}

#[test]
fn refuses_user_sessions_on_the_authorisation_ops_door() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDT", "500");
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
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "500");
}

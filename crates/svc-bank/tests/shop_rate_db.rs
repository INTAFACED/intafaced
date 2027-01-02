#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! No payment at a shop starts while nobody can say what a dollar is worth, or while the partner's price is too far from it.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, call, count, text, uuid};
use crate::shop_payments_db::{Pay, alarms, code_of, has, open_with, pay, scan, tick};
use service_kit::json::Json;

/// A market that never answers, so that only what stands in the book was heard.
fn by_the_market(bank: &PretendBank) -> Option<Kit> {
    let mut settings = bank.settings();
    settings.insert(
        "BANK_SHOP_RATE_SOURCE".into(),
        "https://127.0.0.1:9/rate".into(),
    );
    open_with(settings, &[HOLDER])
}
/// The market said this so long ago.
fn said(k: &Kit, rupiah: i64, ago: i64) {
    let asked = k.door.now().0 - ago;
    k.db.client()
        .execute(
            "INSERT INTO bank.shop_rates(asked_ms,traded_ms,bid,ask,steady) VALUES($1,$1,$2,$2,$2)",
            &[&asked, &(rupiah * 100)],
        )
        .unwrap();
}
fn forget(k: &Kit) {
    k.db.client()
        .execute("DELETE FROM bank.shop_rates", &[])
        .unwrap();
}
fn not_now(k: &Kit, shop: &Json, minor: &str) -> bool {
    let input = Json::obj([
        ("payee", Json::str(text(shop, "payee"))),
        ("minor", Json::str(minor)),
    ]);
    let said = call(k, HOLDER, CUSTOMER, "bankPay.quote", &input).ok();
    let preview = said.get("preview").unwrap();
    let refused = preview.get("notNow") == Some(&Json::Bool(true));
    // Whoever reads the price reads the reason with it.
    let why = preview.get("why").map(|_| text(preview, "why"));
    assert_eq!(why.as_deref(), refused.then_some("rate"));
    refused
}
/// What still holds.
fn rings(k: &Kit) -> Vec<String> {
    alarms(k)
        .iter()
        .filter(|one| one.get("endedAt") == Some(&Json::Null))
        .map(|one| text(one, "kind"))
        .collect()
}

#[test]
fn without_a_fresh_rate_that_agrees_nothing_leaves_anybody() {
    let bank = PretendBank::start();
    let Some(k) = by_the_market(&bank) else {
        return;
    };
    let code = code_of(&k, "Warung Dua");
    let shop = scan(&k, HOLDER, &code);
    let bill = |id| Pay {
        id,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    let never = uuid();
    let refused = |why: &str| {
        assert!(not_now(&k, &shop, "45000"), "{why}");
        let said = pay(&k, HOLDER, &shop, &bill(&never));
        assert_eq!(said.code(), "bank.shop_not_now", "{why}");
        assert_eq!(rings(&k), [why]);
        assert_eq!(has(&k, HOLDER), "40", "{why}");
        assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_payments"), 0);
    };
    refused("rate_unknown");
    said(&k, 18_522, 61_000);
    refused("rate_unknown");
    // Half a percent and one rupiah away.
    forget(&k);
    said(&k, 18_616, 0);
    refused("rate_apart");
    // It was two percent away five minutes ago.
    forget(&k);
    said(&k, 18_150, 300_000);
    said(&k, 18_522, 0);
    refused("rate_jumped");

    forget(&k);
    said(&k, 18_530, 1_000);
    assert!(!not_now(&k, &shop, "45000"));
    let id = uuid();
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill(&id)).ok(), "stage"),
        "arrived"
    );
    assert!(rings(&k).is_empty());
    assert_eq!(has(&k, HOLDER), "37.57");
    // What it was held against stays with it, and staff see the market beside the partner's rupiah.
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.shop_payments WHERE market=1853000 AND market_ms IS NOT NULL"
        ),
        1
    );
    let rail = call(&k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    assert_eq!(text(&rail, "marketBid"), "18530.00");

    // The rate is gone again. What has started is finished all the same, and the same call says how it stands.
    forget(&k);
    tick(&k);
    assert_eq!(
        text(&pay(&k, HOLDER, &shop, &bill(&id)).ok(), "stage"),
        "arrived"
    );
    assert_eq!(rings(&k), ["rate_unknown"]);
    assert_eq!(has(&k, HOLDER), "37.57");
}

#[test]
fn a_partner_that_hides_a_margin_is_found_out() {
    let bank = PretendBank::start();
    let Some(k) = by_the_market(&bank) else {
        return;
    };
    let code = code_of(&k, "Warung Dua");
    let shop = scan(&k, HOLDER, &code);
    said(&k, 18_522, 0);
    assert!(!not_now(&k, &shop, "45000"));
    bank.rehearse(&["hides", "60"]);
    assert!(not_now(&k, &shop, "45000"));
    let bill = Pay {
        id: &uuid(),
        code: &code,
        minor: "45000",
        debit: "245",
    };
    assert_eq!(pay(&k, HOLDER, &shop, &bill).code(), "bank.shop_not_now");
    assert_eq!(rings(&k), ["rate_apart"]);
    assert_eq!(has(&k, HOLDER), "40");
    bank.rehearse(&["over"]);
    assert!(!not_now(&k, &shop, "45000"));
}

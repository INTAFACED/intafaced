#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! What somebody pays at a shop's till, all in. The shop and its partner get the same whoever pays, and the rest is ours.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::shop_payments_db::{Pay, code_of, has, open, pay, scan, tick};
use crate::till_db::{joins, sales, till};
use service_kit::json::Json;
use service_kit::time::Instant;
use std::sync::{Arc, Mutex};
use svc_bank::automations::{
    Wiring as AutomationsWiring,
    pay_yourself::{self, realised::*},
};
use svc_bank::errors::Refusal;

/// What the trading service says about everybody. Nothing: it doesn't answer.
#[derive(Clone)]
pub struct Trades(Arc<Mutex<Option<bool>>>);
impl Trades {
    pub fn say(trades: bool) -> Trades {
        Trades(Arc::new(Mutex::new(Some(trades))))
    }
}
impl RealisedSource for Trades {
    fn trades(&self, _user: &str, _since: Instant) -> Option<bool> {
        *self.0.lock().unwrap()
    }
    fn realised(
        &self,
        _user: &str,
        _asset: &str,
        _since: Instant,
        _until: Option<Instant>,
    ) -> Result<Read, Refusal> {
        Ok(Read::Unread(REALISED_UNREAD.to_owned()))
    }
}
pub fn with_trades(bank: &PretendBank, trades: Option<bool>) -> Option<(Kit, Trades)> {
    open(bank).map(|k| says_trades(k, trades))
}
pub fn says_trades(mut k: Kit, trades: Option<bool>) -> (Kit, Trades) {
    let says = Trades(Arc::new(Mutex::new(trades)));
    let mut wiring = AutomationsWiring::none();
    wiring.pay_yourself = pay_yourself::Wiring {
        realised: Some(Box::new(says.clone())),
        to_wallet: false,
    };
    k.door = k.door.with_automations(wiring);
    (k, says)
}
/// The whole price, our part of it, and what is left of the month without it.
fn price(k: &Kit, shop: &Json, minor: &str) -> (String, String, Option<String>) {
    let input = Json::obj([
        ("payee", Json::str(text(shop, "payee"))),
        ("minor", Json::str(minor)),
    ]);
    let said = call(k, HOLDER, CUSTOMER, "bankPay.quote", &input).ok();
    assert_eq!(text(&said, "fee"), "0");
    let preview = said.get("preview").unwrap();
    let free = preview.get("free").map(|_| text(preview, "free"));
    (text(&said, "debit"), text(preview, "ours"), free)
}
fn asks_again(k: &Kit) {
    k.db.client()
        .execute("UPDATE bank.shop_guests SET asked_ms=0", &[])
        .unwrap();
}

#[test]
fn a_guest_pays_two_percent_at_most_and_the_partner_is_sent_its_own_price() {
    let bank = PretendBank::start();
    let Some((k, says)) = with_trades(&bank, Some(false)) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let sale = uuid();
    let code = text(&till(&k, OTHER, &sale, "45000").ok(), "code");
    let shop = scan(&k, HOLDER, &code);
    // Rp 45,000 cost the partner's $2.43. All in it may be $2.478…, and no cent more.
    assert_eq!(price(&k, &shop, "45000"), ("247".into(), "4".into(), None));
    assert_eq!(price(&k, &shop, "5000"), ("27".into(), "0".into(), None));
    // A partner that doesn't say that we may keep a part: the guest pays what it asks, and nothing of ours.
    bank.rehearse(&["quiet"]);
    assert_eq!(price(&k, &shop, "45000"), ("243".into(), "0".into(), None));
    bank.rehearse(&["over"]);
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "45000",
        debit: "247",
    };
    for other in ["243", "248"] {
        let wrong = Pay {
            debit: other,
            ..bill
        };
        assert_ne!(pay(&k, HOLDER, &shop, &wrong).0, 200);
    }
    let paid = pay(&k, HOLDER, &shop, &bill).ok();
    assert_eq!(text(&paid, "stage"), "arrived");
    assert_eq!(
        (text(&paid, "debit"), text(&paid, "ours")),
        ("247".into(), "4".into())
    );
    assert_eq!(has(&k, HOLDER), "37.53");
    assert_eq!(text(sales(&k, OTHER).1.first().unwrap(), "minor"), "45000");

    // They trade from now on. What they have paid keeps its price, whoever asks for it again.
    *says.0.lock().unwrap() = Some(true);
    asks_again(&k);
    scan(&k, HOLDER, &code);
    assert_eq!(text(&pay(&k, HOLDER, &shop, &bill).ok(), "debit"), "247");
    tick(&k);
    assert_eq!(has(&k, HOLDER), "37.53");
    assert_eq!(count(&k, "SELECT count(*) FROM bank.shop_payments"), 1);

    // Their list of payments says so too.
    let listed = call(&k, HOLDER, CUSTOMER, "spending.list", &Json::Null).ok();
    let Some(Json::Array(rows)) = listed.get("rows") else {
        panic!("no rows");
    };
    let row = rows.first().unwrap();
    assert_eq!(
        (text(row, "cents"), text(row, "ours")),
        ("247".into(), "4".into())
    );

    // Given back whole, it is their own dollars with our part in them.
    let back = Json::obj([
        ("id", Json::str(uuid())),
        ("sale", Json::str(&sale)),
        ("minor", Json::str("45000")),
    ]);
    call(&k, OTHER, CUSTOMER, "bankPay.tillRefund", &back).ok();
    assert_eq!(has(&k, HOLDER), "40");
}

#[test]
fn who_trades_pays_nothing_to_us_on_the_first_300_dollars_of_a_month() {
    let bank = PretendBank::start();
    let Some((k, says)) = with_trades(&bank, Some(true)) else {
        return;
    };
    let code = code_of(&k, "Kopi Satu");
    let shop = scan(&k, HOLDER, &code);
    let whole = Some("30000".to_owned());
    assert_eq!(price(&k, &shop, "45000"), ("243".into(), "0".into(), whole));
    let id = uuid();
    let bill = Pay {
        id: &id,
        code: &code,
        minor: "45000",
        debit: "243",
    };
    let paid = pay(&k, HOLDER, &shop, &bill).ok();
    assert_eq!(text(&paid, "stage"), "arrived");
    assert_eq!(paid.get("ours"), None);
    let left = |cents: &str| Some(cents.to_owned());
    assert_eq!(
        price(&k, &shop, "45000"),
        ("243".into(), "0".into(), left("29757"))
    );

    // As if that one had been $291.55: of the next $24.30 only $15.85 have our part, 31 cents and not 48.
    let as_if = |cents: i64| {
        k.db.client()
            .execute("UPDATE bank.bank_plans SET debit=$1", &[&cents])
            .unwrap();
    };
    as_if(29_155);
    assert_eq!(
        price(&k, &shop, "450000"),
        ("2461".into(), "31".into(), left("845"))
    );
    as_if(30_000);
    assert_eq!(
        price(&k, &shop, "450000"),
        ("2478".into(), "48".into(), left("0"))
    );
    // The next month begins anew, and what came back was never spent.
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET due_ms=due_ms-32*86400000::bigint",
            &[],
        )
        .unwrap();
    assert_eq!(
        price(&k, &shop, "450000"),
        ("2430".into(), "0".into(), left("30000"))
    );

    // The trading service is away: what it said last stands.
    *says.0.lock().unwrap() = None;
    asks_again(&k);
    scan(&k, HOLDER, &code);
    assert_eq!(price(&k, &shop, "45000").2, left("30000"));
    // And about somebody it never said anything of, nobody can say: they pay us nothing.
    k.db.client()
        .execute("DELETE FROM bank.shop_guests", &[])
        .unwrap();
    assert_eq!(price(&k, &shop, "45000"), ("243".into(), "0".into(), None));
}

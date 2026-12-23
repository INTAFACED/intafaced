#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;
use service_kit::json::Json;
use service_kit::s2s::Mode;
use support::TestDb;
use support::door::{DIRECT, Kit, Setup, fx, migrated};
use svc_ledger::errors::{
    CALLER_FORBIDDEN, CUSTODY_LAYER_OFF, FROZEN, IDEMPOTENCY_CONFLICT, INSUFFICIENT_FUNDS,
};
use svc_ledger::freeze;

const USER: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OPERATOR: &str = "11111111-1111-4111-8111-111111111111";
const CHECKER: &str = "22222222-2222-4222-8222-222222222222";

fn key() -> String {
    format!("academy:purchase:perps-101:{USER}:1")
}

fn refund_key() -> String {
    format!("academy:refund:perps-101:{USER}:1")
}

fn s(v: &Json, k: &str) -> String {
    match v.get(k) {
        Some(Json::String(t)) => t.clone(),
        other => panic!("{k}: {other:?} in {}", v.compact()),
    }
}

fn list(v: &Json, k: &str) -> Vec<Json> {
    match v.get(k) {
        Some(Json::Array(items)) => items.clone(),
        other => panic!("{k}: {other:?} in {}", v.compact()),
    }
}

fn code(v: &Json) -> Option<String> {
    match v.get("code") {
        Some(Json::String(c)) => Some(c.clone()),
        _ => None,
    }
}

fn pr(name: &str) -> Json {
    fx(&["postRecipe", name])
}

/// No service may post the academy recipes, so these tests book them through a door without service keys.
fn door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: None,
            services: &[],
            custody_on: false,
        },
    );
    Some((db, k))
}

fn post_recipe(k: &Kit, call: &Json) -> (u16, Json) {
    k.shared(DIRECT, "/trpc/postRecipe", call)
}

fn booked((status, body): (u16, Json)) -> Json {
    assert_eq!(status, 200, "{}", body.compact());
    body
}

fn revenue(k: &Kit) -> String {
    k.bal(&pr("revenue"))
}

#[test]
fn pg_crash_after_the_ledger_committed_but_before_the_caller_heard_the_retry_is_the_same_key_and_books_nothing_twice()
 {
    let Some((_db, k)) = door() else { return };
    let lost = booked(post_recipe(&k, &pr("purchase")));
    let tx = booked(post_recipe(&k, &pr("purchase")));
    assert_eq!(s(&tx, "txId"), s(&lost, "txId"));
    assert_eq!(k.rows(&key()), 1);
    assert_eq!(k.tx(&key()).unwrap().0, s(&tx, "txId"));
    assert_eq!(
        s(&booked(post_recipe(&k, &pr("purchase"))), "txId"),
        s(&tx, "txId")
    );
    assert_eq!(k.rows(&key()), 1);
    assert_eq!(revenue(&k), "2.5");
}

#[test]
fn pg_the_same_key_with_a_different_body_is_refused_409_idempotency_conflict_the_first_booking_stands()
 {
    let Some((_db, k)) = door() else { return };
    let tx = booked(post_recipe(&k, &pr("purchase")));
    let (status, err) = post_recipe(&k, &pr("purchaseOther"));
    assert_eq!(code(&err).as_deref(), Some(IDEMPOTENCY_CONFLICT));
    assert_eq!(status, 409);
    assert_eq!(k.rows(&key()), 1);
    assert_eq!(k.tx(&key()).unwrap().0, s(&tx, "txId"));
    assert_eq!(revenue(&k), "2.5");
}

#[test]
fn pg_frozen_refused_412_a_definite_refusal_nothing_booked_after_the_thaw_the_same_call_books_once()
{
    let Some((_db, k)) = door() else { return };
    freeze::write(
        &k.store,
        freeze::Command::Freeze {
            reason: "postRecipe freeze test",
            actor: OPERATOR,
        },
    )
    .unwrap();
    let (status, err) = post_recipe(&k, &pr("purchase"));
    assert_eq!(code(&err).as_deref(), Some(FROZEN));
    assert_eq!(status, 412);
    assert_eq!(k.rows(&key()), 0);

    freeze::write(
        &k.store,
        freeze::Command::Thaw {
            actor: OPERATOR,
            confirm_operator_id: Some(CHECKER),
        },
    )
    .unwrap();
    let tx = booked(post_recipe(&k, &pr("purchase")));
    assert_eq!(s(&tx, "idempotencyKey"), key());
    assert_eq!(k.rows(&key()), 1);
}

fn call(recipe: &str, input: Json) -> Json {
    Json::obj([("recipe", Json::str(recipe)), ("input", input)])
}

fn usdc(owner_type: &str, owner_id: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str("USDC")),
        ("kind", Json::str("available")),
    ])
}

const CAMPAIGN: &str = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

fn campaigns_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-campaigns", "svc-agents"],
            custody_on: false,
        },
    );
    k.engine(&Json::obj([
        ("idempotencyKey", Json::str("deposit:test:rewards-engine")),
        ("module", Json::str("ledger")),
        ("reason", Json::str("deposit")),
        (
            "entries",
            Json::Array(vec![
                Json::obj([
                    ("account", usdc("treasury", "rail:crypto-native")),
                    ("direction", Json::str("credit")),
                    ("amount", Json::str("100")),
                ]),
                Json::obj([
                    ("account", usdc("house", "rewards-engine")),
                    ("direction", Json::str("debit")),
                    ("amount", Json::str("100")),
                ]),
            ]),
        ),
    ]));
    Some((db, k))
}

fn campaigns(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-campaigns", "/trpc/postRecipe", body)
}

fn reward_id() -> String {
    format!("campaign:{CAMPAIGN}:task-{CAMPAIGN}-{USER}-once")
}

fn owe(ceiling: Json) -> Json {
    call(
        "rewardOwe",
        Json::obj([
            ("campaignId", Json::str(CAMPAIGN)),
            ("rewardId", Json::str(reward_id())),
            ("userId", Json::str(USER)),
            ("kind", Json::str("reward")),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str("5")),
            ("ceiling", ceiling),
            (
                "owedSoFar",
                Json::obj([("campaign", Json::str("0")), ("total", Json::str("0"))]),
            ),
        ]),
    )
}

fn lock(recipe: &str, reward_key: &str) -> Json {
    call(
        recipe,
        Json::obj([
            ("rewardKey", Json::str(reward_key)),
            ("userId", Json::str(USER)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str("3")),
        ]),
    )
}

#[test]
fn campaigns_a_forfeit_with_no_posted_lock_the_unset_ceiling_and_another_service_are_refused_before_the_book()
 {
    let Some((_db, k)) = campaigns_door() else {
        return;
    };
    let unbound = format!("task:{CAMPAIGN}:{USER}:never-locked");
    let (status, body) = campaigns(&k, &lock("campaignRewardForfeit", &unbound));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.campaign_lock_unbound")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("campaigns:forfeit:{unbound}")), 0);
    let unset = Json::obj([("perCampaign", Json::Null), ("total", Json::str("1000"))]);
    let (status, body) = campaigns(&k, &owe(unset));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.reward_ceiling_unset")),
        "{}",
        body.compact()
    );
    let past = Json::obj([
        ("perCampaign", Json::str("4.99")),
        ("total", Json::str("1000")),
    ]);
    let (status, body) = campaigns(&k, &owe(past));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.reward_ceiling_exceeded")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("campaigns:owe:{}", reward_id())), 0);
    let (status, body) = k.keyed(
        "svc-agents",
        "/trpc/postRecipe",
        &lock("campaignRewardLock", &unbound),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("campaigns:lock:{unbound}")), 0);
}

fn usdt(owner_type: &str, owner_id: &str, purpose: &str) -> Json {
    let mut fields = vec![
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str("USDT")),
        (
            "kind",
            Json::str(if purpose.is_empty() {
                "available"
            } else {
                "escrow"
            }),
        ),
    ];
    if !purpose.is_empty() {
        fields.push(("purpose", Json::str(purpose)));
    }
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

fn agents(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-agents", "/trpc/postRecipe", body)
}

const TRADE_USER: &str = "11111111-1111-4111-8111-111111111111";

fn trade_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-trade", "svc-agents"],
            custody_on: false,
        },
    );
    Some((db, k))
}

fn trade(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-trade", "/trpc/postRecipe", body)
}

fn owe_share(fill: &str, fee: &str, bps: Option<f64>, amount: &str) -> Json {
    call(
        "feeShareOwe",
        Json::obj([
            ("venueId", Json::str("test-venue-sim")),
            (
                "venueAccount",
                Json::str("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
            ),
            ("fillId", Json::str(fill)),
            (
                "recipient",
                Json::obj([
                    ("kind", Json::str("lead-trader")),
                    ("userId", Json::str(TRADE_USER)),
                ]),
            ),
            ("assetId", Json::str("USDT")),
            ("feeEarned", Json::str(fee)),
            (
                "rate",
                Json::obj([("bps", bps.map_or(Json::Null, Json::Number))]),
            ),
            ("amount", Json::str(amount)),
            ("sharedSoFarOnFill", Json::str("0")),
        ]),
    )
}

#[test]
fn trade_a_copy_fee_share_set_aside_and_owed_books_once_each_and_refuses_with_its_own_codes() {
    let Some((_db, k)) = trade_door() else {
        return;
    };
    let house = usdt("house", "fees:builder", "");
    let budget = usdt("module", "trade:fee-share-budget:test-venue-sim", "");
    let owed = usdt(
        "module",
        &format!("trade:fee-share-owed:lead-trader.{TRADE_USER}"),
        "",
    );
    booked(trade(
        &k,
        &call(
            "builderFeeEarn",
            Json::obj([
                ("venueId", Json::str("test-venue-sim")),
                (
                    "venueAccount",
                    Json::str("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
                ),
                ("fillId", Json::str("9001")),
                ("assetId", Json::str("USDT")),
                ("amount", Json::str("10.25")),
                ("userId", Json::str(TRADE_USER)),
            ]),
        ),
    ));
    let fund = |amount: &str| {
        call(
            "feeShareBudgetFund",
            Json::obj([
                ("venueId", Json::str("test-venue-sim")),
                ("claimId", Json::str("claim-1")),
                ("assetId", Json::str("USDT")),
                ("claimAmount", Json::str("10.25")),
                ("amount", Json::str(amount)),
            ]),
        )
    };
    let fund_key = "fee-share:budget-fund:test-venue-sim:claim-1";
    let (status, body) = trade(&k, &fund("10.250000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.fee_share_over_claim")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(fund_key), 0);
    let first = booked(trade(&k, &fund("2.05")));
    let again = booked(trade(&k, &fund("2.05")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(fund_key), 1);
    assert_eq!(
        (k.bal(&house), k.bal(&budget)),
        ("8.2".to_owned(), "2.05".to_owned())
    );
    let owe_key = format!(
        "fee-share:builder-fee:test-venue-sim:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:9001:lead-trader:{TRADE_USER}"
    );
    let (status, body) = trade(&k, &owe_share("9001", "10.25", None, "2.05"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.fee_share_rate_unset")),
        "{}",
        body.compact()
    );
    let (status, body) = trade(
        &k,
        &owe_share("9001", "10.25", Some(2000.0), "2.050000000000000001"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.fee_share_exceeded")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&owe_key), 0);
    let first = booked(trade(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")));
    let again = booked(trade(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&owe_key), 1);
    assert_eq!(
        (k.bal(&budget), k.bal(&owed)),
        ("0".to_owned(), "2.05".to_owned())
    );
    let (status, body) = trade(&k, &owe_share("9002", "10.25", Some(2000.0), "1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(
        k.rows(&format!(
            "fee-share:builder-fee:test-venue-sim:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:9002:lead-trader:{TRADE_USER}"
        )),
        0
    );
    let (status, body) = agents(&k, &fund("2.05"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

fn quote_account(owner_type: &str, owner_id: &str, asset_id: &str, order: &str) -> Json {
    let mut fields = vec![
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str(asset_id)),
        (
            "kind",
            Json::str(if order.is_empty() {
                "available"
            } else {
                "hold"
            }),
        ),
    ];
    if !order.is_empty() {
        fields.push(("purpose", Json::str(format!("order:{order}"))));
    }
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

fn seed_quote(k: &Kit, key: &str, to: Json, asset_id: &str, amount: &str) {
    k.engine(&Json::obj([
        ("idempotencyKey", Json::str(key)),
        ("module", Json::str("ledger")),
        ("reason", Json::str("deposit")),
        (
            "entries",
            Json::Array(vec![
                Json::obj([
                    (
                        "account",
                        quote_account("treasury", "rail:crypto-native", asset_id, ""),
                    ),
                    ("direction", Json::str("credit")),
                    ("amount", Json::str(amount)),
                ]),
                Json::obj([
                    ("account", to),
                    ("direction", Json::str("debit")),
                    ("amount", Json::str(amount)),
                ]),
            ]),
        ),
    ]));
}

const PAY_USER: &str = "44444444-4444-4444-8444-444444444444";
/// No service may post most payment recipes, so these tests book them with the shared secret, which names no service.
fn pay_door(custody_on: bool) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Dual),
            services: &["svc-bank"],
            custody_on,
        },
    );
    Some((db, k))
}

fn pay(k: &Kit, body: &Json) -> (u16, Json) {
    k.shared(DIRECT, "/trpc/postRecipe", body)
}

fn usdc_account(owner_type: &str, owner_id: &str, kind: &str, purpose: Option<&str>) -> Json {
    let mut fields = vec![
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str("USDC")),
        ("kind", Json::str(kind)),
    ];
    if let Some(p) = purpose {
        fields.push(("purpose", Json::str(p)));
    }
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

const PAY_MERCHANT: &str = "66666666-6666-4666-8666-666666666666";

fn pay_chargeback(recipe: &str, dispute: &str, clearing: &str, settled: &str) -> Json {
    call(
        recipe,
        Json::obj([
            ("disputeId", Json::str(dispute)),
            ("paymentId", Json::str("pay-cb-1")),
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("merchantUserId", Json::str(PAY_USER)),
            ("assetId", Json::str("USDC")),
            ("rail", Json::str("card-sandbox")),
            ("fromClearing", Json::str(clearing)),
            ("fromMerchantBalance", Json::str(settled)),
        ]),
    )
}

fn pay_shortfall(recipe: &str, dispute: &str, amount: &str) -> Json {
    call(
        recipe,
        Json::obj([
            ("disputeId", Json::str(dispute)),
            ("paymentId", Json::str("pay-cb-1")),
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("assetId", Json::str("USDC")),
            ("rail", Json::str("card-sandbox")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn pay_a_chargeback_moves_a_merchants_pot_so_the_custody_layer_off_refuses_it_and_the_funds_cover_still_books()
 {
    let Some((_db, k)) = pay_door(false) else {
        return;
    };
    let fund = usdc_account("house", "insurance-fund", "available", None);
    seed_quote(
        &k,
        "deposit:test:insurance-fund",
        fund.clone(),
        "USDC",
        "10",
    );
    for body in [
        pay_chargeback("chargebackOpen", "dsp_1", "30", "5"),
        pay_chargeback("chargebackWon", "dsp_1", "30", "5"),
    ] {
        let (status, reply) = pay(&k, &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            reply.compact()
        );
    }
    assert_eq!(k.rows("pay.chargeback.open:dsp_1"), 0);
    booked(pay(
        &k,
        &pay_shortfall("chargebackShortfall", "dsp_1", "10"),
    ));
    assert_eq!(k.bal(&fund), "0");
}

#[test]
fn pg_frozen_after_it_booked_the_retry_of_a_committed_post_still_answers_the_original_transaction()
{
    let Some((_db, k)) = door() else { return };
    let tx = booked(post_recipe(&k, &pr("purchase")));
    freeze::write(
        &k.store,
        freeze::Command::Freeze {
            reason: "postRecipe freeze after commit",
            actor: OPERATOR,
        },
    )
    .unwrap();
    assert_eq!(
        s(&booked(post_recipe(&k, &pr("purchase"))), "txId"),
        s(&tx, "txId")
    );
    assert_eq!(k.rows(&key()), 1);
}

#[test]
fn pg_post_recipe_and_post_land_on_the_same_key_one_booking_whichever_door_the_retry_takes() {
    let Some((_db, k)) = door() else { return };
    let tx = booked(post_recipe(&k, &pr("purchase")));
    let via_post = booked(k.shared(DIRECT, "/trpc/post", &pr("viaPost")));
    assert_eq!(s(&via_post, "txId"), s(&tx, "txId"));
    let triple = |r: &Json| {
        list(r, "entries")
            .iter()
            .map(|e| (s(e, "accountId"), s(e, "direction"), s(e, "amount")))
            .collect::<Vec<_>>()
    };
    assert_eq!(triple(&via_post), triple(&tx));
    assert_eq!(s(&pr("viaPost"), "idempotencyKey"), key());
    assert_eq!(k.rows(&key()), 1);
}

#[test]
fn books_a_refund_above_the_revenue_on_the_book_is_refused_by_the_ledger_400_insufficient_funds_nothing_booked()
 {
    let Some((_db, k)) = door() else { return };
    let (status, res) = post_recipe(&k, &pr("refund"));
    assert_eq!(status, 400, "{}", res.compact());
    assert_eq!(code(&res).as_deref(), Some(INSUFFICIENT_FUNDS));
    assert!(k.tx(&refund_key()).is_none());
}

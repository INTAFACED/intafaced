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
use svc_ledger::db::with_client;
use svc_ledger::errors::{CALLER_FORBIDDEN, FROZEN, IDEMPOTENCY_CONFLICT, INSUFFICIENT_FUNDS};
use svc_ledger::freeze;
use svc_ledger::status::read_freeze;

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

    let of = with_client(k.store.pool().unwrap(), read_freeze)
        .unwrap()
        .changed_at_precise;
    freeze::write(
        &k.store,
        freeze::Command::Thaw {
            actor: OPERATOR,
            confirm_operator_id: Some(CHECKER),
            of: &of,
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

/// No service may post the campaign recipes (project-state decision PR #5314), so these tests book them with the shared
/// secret, which names no service, and verify that both `svc-campaigns` and `svc-agents` are refused.
fn campaigns_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Dual),
            services: &["svc-campaigns", "svc-agents"],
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
    k.shared(DIRECT, "/trpc/postRecipe", body)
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
    for caller in ["svc-campaigns", "svc-agents"] {
        let (status, body) = k.keyed(
            caller,
            "/trpc/postRecipe",
            &lock("campaignRewardLock", &unbound),
        );
        assert_eq!(
            (status, code(&body).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{caller}: {}",
            body.compact()
        );
    }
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

fn share_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Dual),
            services: &["svc-trade", "svc-agents"],
        },
    );
    Some((db, k))
}

fn trade(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-trade", "/trpc/postRecipe", body)
}

// Historical charges still have to replay exactly once. Only the test harness posts them without a service name.
const BUSINESS: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EARN_KEY: &str = "charge:earned:agents:cccccccc-cccc-4ccc-8ccc-cccccccccccc.w1";
const COLLECT_KEY: &str = "charge:collected:partner-reserve:reserve-a:USDC:pay_1";

fn earn_call() -> Json {
    call(
        "chargeEarn",
        Json::obj([
            ("module", Json::str("agents")),
            (
                "saleId",
                Json::str("cccccccc-cccc-4ccc-8ccc-cccccccccccc.w1"),
            ),
            ("userId", Json::str(BUSINESS)),
            ("memberUserId", Json::str(USER)),
            ("assetId", Json::str("USDC")),
            ("price", Json::obj([("perUnit", Json::str("0.25"))])),
            ("units", Json::str("1")),
        ]),
    )
}

fn collect_call(amount: &str) -> Json {
    call(
        "chargeCollect",
        Json::obj([
            ("module", Json::str("agents")),
            ("userId", Json::str(BUSINESS)),
            (
                "to",
                Json::obj([
                    ("kind", Json::str("partner-reserve")),
                    ("partnerId", Json::str("reserve-a")),
                ]),
            ),
            ("paymentId", Json::str("pay_1")),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn a_window_earned_then_collected_gets_the_ledgers_receipt_for_each_once_under_its_own_key() {
    let Some((_db, k)) = share_door() else {
        return;
    };
    let earn = earn_call();
    let collect = collect_call("0.25");
    let earned = s(&booked(post_recipe(&k, &earn)), "txId");
    assert_eq!(k.tx(EARN_KEY).unwrap().0, earned);
    let collected = s(&booked(post_recipe(&k, &collect)), "txId");
    assert_eq!(k.tx(COLLECT_KEY).unwrap().0, collected);
    assert_eq!(s(&booked(post_recipe(&k, &earn)), "txId"), earned);
    assert_eq!(s(&booked(post_recipe(&k, &collect)), "txId"), collected);
    let changed = collect_call("0.20");
    let (status, error) = post_recipe(&k, &changed);
    assert_eq!(
        (status, code(&error).as_deref()),
        (409, Some(IDEMPOTENCY_CONFLICT))
    );
    assert_eq!(k.rows(EARN_KEY), 1);
    assert_eq!(k.rows(COLLECT_KEY), 1);
    assert_eq!(k.bal(&usdc("house", "fees:agents")), "0.25");
    assert_eq!(
        k.bal(&usdc(
            "treasury",
            &format!("charge-receivable:agents.{BUSINESS}")
        )),
        "0"
    );
    assert_eq!(
        k.bal(&usdc("treasury", "partner-reserve:reserve-a")),
        "-0.25"
    );
    let (_, meta) = k.tx(EARN_KEY).unwrap();
    assert_eq!(meta.get("memberUserId"), Some(&Json::str(USER)));
}

#[test]
fn a_collect_before_the_earn_is_refused_insufficient_funds_and_nothing_is_booked() {
    let Some((_db, k)) = share_door() else {
        return;
    };
    let (status, body) = post_recipe(&k, &collect_call("0.25"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(COLLECT_KEY), 0);
}

#[test]
fn svc_agents_is_refused_at_post_recipe_for_charge_recipes_and_nothing_is_booked() {
    let Some((_db, k)) = share_door() else {
        return;
    };
    for body in [earn_call(), collect_call("0.25")] {
        let (status, res) = agents(&k, &body);
        assert_eq!(
            (status, code(&res).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            res.compact()
        );
    }
    assert_eq!(k.rows(EARN_KEY), 0);
    assert_eq!(k.rows(COLLECT_KEY), 0);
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

/// No service may post the two fee-share recipes, so they are booked with the shared secret, which names no service.
#[test]
fn a_fee_share_set_aside_and_owed_books_once_each_and_refuses_with_its_own_codes() {
    let Some((_db, k)) = share_door() else {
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
    let (status, body) = pay(&k, &fund("10.250000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.fee_share_over_claim")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(fund_key), 0);
    let first = booked(pay(&k, &fund("2.05")));
    let again = booked(pay(&k, &fund("2.05")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(fund_key), 1);
    assert_eq!(
        (k.bal(&house), k.bal(&budget)),
        ("8.2".to_owned(), "2.05".to_owned())
    );
    let owe_key = format!(
        "fee-share:builder-fee:test-venue-sim:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:9001:lead-trader:{TRADE_USER}"
    );
    let (status, body) = pay(&k, &owe_share("9001", "10.25", None, "2.05"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.fee_share_rate_unset")),
        "{}",
        body.compact()
    );
    let (status, body) = pay(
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
    let first = booked(pay(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")));
    let again = booked(pay(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&owe_key), 1);
    assert_eq!(
        (k.bal(&budget), k.bal(&owed)),
        ("0".to_owned(), "2.05".to_owned())
    );
    let (status, body) = pay(&k, &owe_share("9002", "10.25", Some(2000.0), "1"));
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
    for refused in [
        agents(&k, &fund("2.05")),
        trade(&k, &fund("2.05")),
        trade(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")),
    ] {
        let (status, body) = refused;
        assert_eq!(
            (status, code(&body).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            body.compact()
        );
    }
}

/// No service may post most payment recipes, so these tests book them with the shared secret, which names no service.
fn pay_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Dual),
            services: &["svc-agents"],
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

const PAY_PAYMENT_ID: &str = "99999999-9999-4999-8999-999999999999";

fn pay_merchant_fee(module: &str, payment_id: &str, gross: &str, bps: Option<i64>) -> Json {
    call(
        "merchantFeeEarn",
        Json::obj([
            ("module", Json::str(module)),
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("paymentId", Json::str(payment_id)),
            ("assetId", Json::str("USDC")),
            ("grossAmount", Json::str(gross)),
            (
                "rate",
                Json::obj([("bps", bps.map_or(Json::Null, Json::int))]),
            ),
        ]),
    )
}

fn pay_partner_fee(
    partner_id: &str,
    module: &str,
    payment_id: &str,
    gross: &str,
    bps: Option<i64>,
) -> Json {
    call(
        "partnerFeeEarn",
        Json::obj([
            ("partnerId", Json::str(partner_id)),
            ("module", Json::str(module)),
            ("paymentId", Json::str(payment_id)),
            ("assetId", Json::str("USDC")),
            ("grossAmount", Json::str(gross)),
            (
                "rate",
                Json::obj([("bps", bps.map_or(Json::Null, Json::int))]),
            ),
        ]),
    )
}

#[test]
fn pay_outside_custody_fees_book_once_each_and_a_blank_rate_and_a_wrong_caller_are_refused() {
    let Some((_db, k)) = pay_door() else {
        return;
    };
    let fees = usdc_account("house", "fees:pay", "available", None);
    let merchant_recv = usdc_account(
        "treasury",
        &format!("charge-receivable:pay.{PAY_MERCHANT}"),
        "available",
        None,
    );
    let partner_recv = usdc_account(
        "treasury",
        "partner-fee-receivable:card-sandbox",
        "available",
        None,
    );
    let mfee = pay_merchant_fee("pay", PAY_PAYMENT_ID, "100", Some(100));
    let m1 = booked(pay(&k, &mfee));
    let m2 = booked(pay(&k, &mfee));
    assert_eq!(s(&m1, "txId"), s(&m2, "txId"));
    assert_eq!(
        k.rows(&format!("merchant-fee:earned:pay:{PAY_PAYMENT_ID}")),
        1
    );
    assert_eq!(
        (k.bal(&fees), k.bal(&merchant_recv)),
        ("1".to_owned(), "-1".to_owned())
    );
    let (status, body) = pay(&k, &pay_merchant_fee("pay", "pay-blank-1", "100", None));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.merchant_fee_unset")),
        "{}",
        body.compact()
    );
    let wrong_module = pay_merchant_fee("trade", "pay-mod-1", "100", Some(100));
    let (status, body) = pay(&k, &wrong_module);
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.recipe_required")),
        "{}",
        body.compact()
    );
    let (status, body) = k.keyed("svc-agents", "/trpc/postRecipe", &wrong_module);
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
    let pfee = pay_partner_fee("card-sandbox", "pay", PAY_PAYMENT_ID, "100", Some(250));
    booked(pay(&k, &pfee));
    booked(pay(&k, &pfee));
    assert_eq!(
        k.rows(&format!("partner-fee:earned:card-sandbox:{PAY_PAYMENT_ID}")),
        1
    );
    assert_eq!(
        (k.bal(&fees), k.bal(&partner_recv)),
        ("3.5".to_owned(), "-2.5".to_owned())
    );
    let (status, body) = pay(
        &k,
        &pay_partner_fee("card-sandbox", "pay", "pay-blank-2", "100", None),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.partner_fee_rate_unset")),
        "{}",
        body.compact()
    );
    let (status, body) = k.keyed(
        "svc-agents",
        "/trpc/postRecipe",
        &pay_partner_fee("card-sandbox", "pay", "pay-unauth", "1", Some(250)),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

/// Our part of what a shop was paid: earned once in the currency it lies in, and given back never further than it was earned.
#[test]
fn our_part_of_a_payment_is_booked_once_and_never_goes_back_further_than_it_came() {
    let Some(db) = migrated() else { return };
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-bank", "svc-trade"],
        },
    );
    let part = |asset: &str, amount: &str, refund: Option<&str>| {
        let mut input = vec![
            ("partnerId", Json::str("shop-partner")),
            ("module", Json::str("bank")),
            ("paymentId", Json::str("sale-1")),
            ("assetId", Json::str(asset)),
            ("amount", Json::str(amount)),
        ];
        input.extend(refund.map(|id| ("refundId", Json::str(id))));
        let name = refund.map_or("partnerShareEarn", |_| "partnerShareReturn");
        let fields = input.into_iter().map(|(k, v)| (k.to_owned(), v));
        call(name, Json::Object(fields.collect()))
    };
    let post = |body: &Json| k.keyed("svc-bank", "/trpc/postRecipe", body);
    let at = |asset: &str| {
        ["house", "treasury"].map(|owner| {
            k.bal(&Json::obj([
                ("ownerType", Json::str(owner)),
                (
                    "ownerId",
                    Json::str(match owner {
                        "house" => "fees:bank",
                        _ => "partner-fee-receivable:shop-partner",
                    }),
                ),
                ("assetId", Json::str(asset)),
                ("kind", Json::str("available")),
            ]))
        })
    };
    let refused = |answer: (u16, Json), want: (u16, &str)| {
        assert_eq!(
            (answer.0, code(&answer.1).as_deref()),
            (want.0, Some(want.1)),
            "{}",
            answer.1.compact()
        );
    };
    refused(
        post(&part("USDC", "0.11", Some("back-1"))),
        (400, "ledger.insufficient_funds"),
    );
    let first = booked(post(&part("USDC", "0.32", None)));
    let again = booked(post(&part("USDC", "0.32", None)));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    refused(
        post(&part("USDC", "0.33", None)),
        (409, "ledger.idempotency_conflict"),
    );
    for _ in 0..2 {
        booked(post(&part("USDC", "0.11", Some("back-1"))));
    }
    assert_eq!(at("USDC"), ["0.21", "-0.21"]);
    refused(
        post(&part("USDC", "0.22", Some("back-2"))),
        (400, "ledger.insufficient_funds"),
    );
    // Another currency is another part, and lies there as it came.
    booked(post(&call(
        "partnerShareEarn",
        Json::obj([
            ("partnerId", Json::str("shop-partner")),
            ("module", Json::str("bank")),
            ("paymentId", Json::str("first-bill-1")),
            ("assetId", Json::str("IDR")),
            ("amount", Json::str("15000")),
        ]),
    )));
    assert_eq!(at("IDR"), ["15000", "-15000"]);
    assert_eq!(at("USDC"), ["0.21", "-0.21"]);
    refused(
        k.keyed("svc-trade", "/trpc/postRecipe", &part("USDC", "0.32", None)),
        (403, CALLER_FORBIDDEN),
    );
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

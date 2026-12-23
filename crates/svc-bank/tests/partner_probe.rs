#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::Amount;
use service_kit::s2s::legacy_headers;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::door::{BankDoor, DoorConfig, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::cash_leg::{CashLegs, Payout, VenueAccount, parse_rates};
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring;

use support::TestDb;

const SECRET: &str = "placeholder-bank-partner-probe-edge-secret-0000";
const INTERNAL: &str = "placeholder-bank-partner-probe-internal-secret-0";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const BIZ_ADA: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INVITE: &str = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const BASE_MS: i64 = 1_795_341_600_000;

fn now() -> Instant {
    Instant(BASE_MS)
}

struct World {
    posting: bool,
    cause: Option<String>,
    venue_fails: bool,
    paid: Vec<Json>,
}

impl World {
    fn open() -> Arc<Mutex<Self>> {
        Arc::new(Mutex::new(Self {
            posting: true,
            cause: None,
            venue_fails: false,
            paid: Vec::new(),
        }))
    }
}

struct StoryFreeze(Arc<Mutex<World>>);
impl Freeze for StoryFreeze {
    fn read(&self) -> Result<FreezeReading, String> {
        let w = self.0.lock().unwrap();
        Ok(FreezeReading {
            posting_enabled: w.posting,
            cause: if w.posting { None } else { w.cause.clone() },
        })
    }
}

struct StoryVenue(Arc<Mutex<World>>);
impl Payout for StoryVenue {
    fn pay(
        &self,
        reference: &str,
        venue: &VenueAccount,
        coin: &str,
        amount: Amount,
    ) -> Result<(), String> {
        let mut w = self.0.lock().unwrap();
        if w.venue_fails {
            return Err("the TEST venue answered 503".to_owned());
        }
        w.paid.push(Json::obj([
            ("ref", Json::str(reference)),
            ("owner", Json::str(&venue.owner)),
            ("coin", Json::str(coin)),
            ("amount", Json::str(amount.scaled().to_string())),
        ]));
        Ok(())
    }
}

fn mk_door(db: &TestDb, world: &Arc<Mutex<World>>) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(Wiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(StoryFreeze(Arc::clone(world))),
        cash_legs: Some(CashLegs::new(
            parse_rates(Some("EUR:USDC:1.08,USD:USDC:1"))
                .unwrap()
                .unwrap(),
            Box::new(StoryVenue(Arc::clone(world))),
        )),
        pay_in: None,
    })
    .with_test_age(true)
}

fn user_headers(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(vec![Json::str("bank:read"), Json::str("bank:write")]),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("33333333-3333-4333-8333-333333333333")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "GB").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "GB".to_owned()),
        ("content-type".to_owned(), "application/json".to_owned()),
    ]
}

fn s2s_headers(service: &str, body: &str) -> Vec<(String, String)> {
    let mut h = legacy_headers(service, INTERNAL, body, BASE_MS / 1000).unwrap();
    h.push(("content-type".to_owned(), "application/json".to_owned()));
    h
}

fn call(
    bank: &BankDoor,
    method: &str,
    url: &str,
    headers: &[(String, String)],
    body: &str,
) -> (u16, Json) {
    let r = bank.handle_from(
        &Request {
            method,
            url,
            headers,
            body,
        },
        "probe-req",
        "127.0.0.1",
    );
    (r.status, json::parse(&r.body).unwrap())
}

fn set_stops(db: &TestDb, stopped: &[&str]) {
    let mut c = db.client();
    c.execute("DELETE FROM bank.partner_stops", &[]).unwrap();
    if !stopped.is_empty() {
        let kinds: Vec<String> = stopped.iter().map(|s| (*s).to_owned()).collect();
        c.execute(
            "INSERT INTO bank.partner_stops (partner_id, stopped_kinds, revision, reason, approved_by) \
             VALUES ('test-partner', $1, 1, 'probe', 'probe-op')",
            &[&kinds],
        )
        .unwrap();
    }
}

#[test]
fn partner_spend_funding_lost_reply_freeze_stop_and_down_refusals() {
    let Some(db) = TestDb::new() else { return };
    db.migrated();
    let world = World::open();
    let bank = mk_door(&db, &world);
    let ada = user_headers(ADA);

    // Unheld spend refused, then turn custody on and fund idempotently with conflict check.
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0001","assetId":"EUR","amount":"1","kind":"payment"}"#
        )
        .0,
        412
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"custody":"off","holderName":"TEST Ada"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.fund",
            &ada,
            r#"{"fundId":"fund-00001","assetId":"EUR","amount":"100"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.fund",
            &ada,
            r#"{"fundId":"fund-00001","assetId":"EUR","amount":"100"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.fund",
            &ada,
            r#"{"fundId":"fund-00001","assetId":"EUR","amount":"99"}"#
        )
        .0,
        409
    );

    // Spend idempotency, conflict, insufficient, zero, lost-reply retry.
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0001","assetId":"EUR","amount":"30","kind":"payment"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0001","assetId":"EUR","amount":"30","kind":"payment"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0001","assetId":"EUR","amount":"31","kind":"payment"}"#
        )
        .0,
        409
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0002","assetId":"EUR","amount":"1000","kind":"payment"}"#
        )
        .0,
        409
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0003","assetId":"EUR","amount":"0","kind":"payment"}"#
        )
        .0,
        400
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"nextReply":"lost"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0004","assetId":"EUR","amount":"5","kind":"payment"}"#
        )
        .0,
        503
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0004","assetId":"EUR","amount":"5","kind":"payment"}"#
        )
        .0,
        200
    );

    // Freeze (mismatch + unreadable cause) and operator partner stop record refusal counts; down refuses spend AND fund.
    {
        let mut w = world.lock().unwrap();
        w.posting = false;
        w.cause = Some("mismatch".to_owned());
    }
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0005","assetId":"EUR","amount":"1","kind":"payment"}"#
        )
        .0,
        503
    );
    {
        world.lock().unwrap().cause = None;
    }
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0005","assetId":"EUR","amount":"1","kind":"payment"}"#
        )
        .0,
        503
    );
    {
        world.lock().unwrap().posting = true;
    }
    set_stops(&db, &["bank_move"]);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0005","assetId":"EUR","amount":"1","kind":"payment"}"#
        )
        .0,
        503
    );
    set_stops(&db, &["card_hold"]);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0005","assetId":"EUR","amount":"1","kind":"payment"}"#
        )
        .0,
        200
    );
    set_stops(&db, &[]);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"down":true}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.spend",
            &ada,
            r#"{"spendId":"spend-0006","assetId":"EUR","amount":"1","kind":"payment"}"#
        )
        .0,
        503
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.fund",
            &ada,
            r#"{"fundId":"fund-00002","assetId":"EUR","amount":"1"}"#
        )
        .0,
        503
    );

    let mut counts = BTreeMap::new();
    for row in db
        .client()
        .query(
            "SELECT refused_by || '|' || cause || '|' || kind, sum(count)::bigint FROM bank.partner_refusal_counts GROUP BY 1",
            &[],
        )
        .unwrap()
    {
        counts.insert(row.get::<_, String>(0), row.get::<_, i64>(1));
    }
    assert_eq!(counts.get("posting_freeze|mismatch|bank_move"), Some(&1));
    assert_eq!(
        counts.get("posting_freeze|not_reported|bank_move"),
        Some(&1)
    );
    assert_eq!(counts.get("partner_stop|stopped|bank_move"), Some(&1));
}

#[test]
fn convert_cash_offers_and_carry_handle_down_off_slippage_and_venue_retry() {
    let Some(db) = TestDb::new() else { return };
    db.migrated();
    let world = World::open();
    let bank = mk_door(&db, &world);
    let ada = user_headers(ADA);
    let carry = |q: &str, spend: &str, least: &str| {
        format!(
            r#"{{"legKey":"convert-cash:1111111111111111111111111111111111111111:{q}","cash":"EUR","coin":"USDC","spend":"{spend}","least":"{least}","venue":{{"venueId":"test-venue","owner":"0x1111111111111111111111111111111111111111"}}}}"#
        )
    };

    // Unheld -> empty offers. Fund -> down -> empty offers with reason; off -> empty offers & 412 carry; on -> live offer.
    let (st, body) = call(&bank, "GET", "/trpc/convertCash.offers", &ada, "");
    assert_eq!(st, 200);
    assert!(body.compact().contains(r#""offers":[]"#));
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"custody":"off"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.fund",
            &ada,
            r#"{"fundId":"fund-cf001","assetId":"EUR","amount":"60"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"down":true}"#
        )
        .0,
        200
    );
    let (st, body) = call(&bank, "GET", "/trpc/convertCash.offers", &ada, "");
    assert_eq!(st, 200);
    assert!(body.compact().contains("not answering"), "{body:?}");
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"down":false,"notOffered":["cash_leg"]}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &ada,
            &carry("quote_0001", "20", "21.6")
        )
        .0,
        412
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"notOffered":[]}"#
        )
        .0,
        200
    );
    let (st, body) = call(&bank, "GET", "/trpc/convertCash.offers", &ada, "");
    assert_eq!(st, 200);
    assert!(
        body.compact().contains(r#""rate":"1.08""#)
            && body.compact().contains(r#""available":"60""#),
        "{body:?}"
    );

    // Rate moved (409) leaves balance untouched (60 EUR), valid carry (200) debits exactly 20 -> 40 EUR.
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &ada,
            &carry("quote_0002", "20", "21.61")
        )
        .0,
        409
    );
    let (st, body) = call(&bank, "GET", "/trpc/convertCash.offers", &ada, "");
    assert_eq!(st, 200);
    assert!(body.compact().contains(r#""available":"60""#), "{body:?}");

    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &ada,
            &carry("quote_0001", "20", "21.6")
        )
        .0,
        200
    );
    let (st, body) = call(&bank, "GET", "/trpc/convertCash.offers", &ada, "");
    assert_eq!(st, 200);
    assert!(body.compact().contains(r#""available":"40""#), "{body:?}");

    // Idempotency conflict: different spend or different user under quote_0001 both refuse 409.
    let bob = user_headers(BOB);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &ada,
            &carry("quote_0001", "21", "21.6")
        )
        .0,
        409
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &bob,
            &carry("quote_0001", "20", "21.6")
        )
        .0,
        409
    );

    // Ownership isolation on convertCash.leg: Ada reads her leg, Bob reads null.
    let leg_url = "/trpc/convertCash.leg?input=%7B%22legKey%22%3A%22convert-cash%3A1111111111111111111111111111111111111111%3Aquote_0001%22%7D";
    let (st, body) = call(&bank, "GET", leg_url, &ada, "");
    assert_eq!(st, 200);
    assert!(
        body.compact().contains(r#""paid":"20""#)
            && body.compact().contains(r#""delivered":"21.6""#),
        "{body:?}"
    );
    let (st, body) = call(&bank, "GET", leg_url, &bob, "");
    assert_eq!(st, 200);
    assert!(body.compact().contains(r#""leg":null"#), "{body:?}");

    // Venue 503 leaves leg sending and retry pays once, debiting exactly 10.333333 -> 29.666667 EUR.
    {
        world.lock().unwrap().venue_fails = true;
    }
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &ada,
            &carry("quote_0004", "10.333333", "1")
        )
        .0,
        503
    );
    {
        world.lock().unwrap().venue_fails = false;
    }
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/convertCash.carry",
            &ada,
            &carry("quote_0004", "10.333333", "1")
        )
        .0,
        200
    );
    let (st, body) = call(&bank, "GET", "/trpc/convertCash.offers", &ada, "");
    assert_eq!(st, 200);
    assert!(
        body.compact().contains(r#""available":"29.666667""#),
        "{body:?}"
    );
    let paid = world.lock().unwrap().paid.clone();
    assert_eq!(paid.len(), 2);
    assert!(paid[0].compact().contains("21600000000000000000"));
    assert!(paid[1].compact().contains("11159999000000000000"));
}

#[test]
fn usage_payment_partner_reads_and_test_age_door() {
    let Some(db) = TestDb::new() else { return };
    db.migrated();
    let world = World::open();
    {
        let mut c = db.client();
        c.execute("INSERT INTO bank.business_accounts (id, name, asset_id, spend_threshold, status, owner_user_id) VALUES ($1::text::uuid, 'TEST Ada Ltd', 'EUR', 1000, 'active', $2)", &[&BIZ_ADA, &ADA]).unwrap();
        c.execute("INSERT INTO bank.business_members (account_id, user_id, role) VALUES ($1::text::uuid, $2, 'admin')", &[&BIZ_ADA, &ADA]).unwrap();
        c.execute("INSERT INTO bank.business_invites (id, account_id, kind, token_hash, role, invited_by, status, created_at, expires_at) VALUES ($1::text::uuid, $2::text::uuid, 'link', 'probe-hash', 'admin', $3, 'open', '2026-11-22T10:00:00.000Z', '2026-11-29T10:00:00.000Z')", &[&INVITE, &BIZ_ADA, &ADA]).unwrap();
    }
    let bank = mk_door(&db, &world);
    let ada = user_headers(ADA);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.set",
            &ada,
            r#"{"custody":"off"}"#
        )
        .0,
        200
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/trpc/testPartner.fund",
            &ada,
            r#"{"fundId":"fund-uf001","assetId":"EUR","amount":"25"}"#
        )
        .0,
        200
    );

    let usage = |body: &str| {
        call(
            &bank,
            "POST",
            "/internal/agents/usage-payment",
            &s2s_headers("svc-agents", body),
            body,
        )
    };
    // Unheld read -> {"heldBy":"none"}; Bob with Ada's uppercase businessId resolves owner Ada.
    let (st, body) = usage(&format!(
        r#"{{"action":"read","userId":"{BOB}","assetId":"EUR"}}"#
    ));
    assert_eq!(
        (st, body.compact()),
        (200, r#"{"heldBy":"none"}"#.to_owned())
    );
    let (st, body) = usage(&format!(
        r#"{{"action":"read","userId":"{BOB}","assetId":"EUR","businessId":"{}"}}"#,
        BIZ_ADA.to_uppercase()
    ));
    assert_eq!(st, 200);
    assert!(
        body.compact().contains(r#""heldBy":"partner""#)
            && body.compact().contains(r#""available":"25""#),
        "{body:?}"
    );

    // Collect once, replay while frozen returns original (#10063), new collect while frozen/stopped/unheld/zero refused.
    let c1 = format!(
        r#"{{"action":"collect","userId":"{ADA}","assetId":"EUR","amount":"2.5","chargeKey":"agent.usage:w1"}}"#
    );
    let (st, first) = usage(&c1);
    assert_eq!(st, 200);
    assert_eq!(first.get("ok"), Some(&Json::Bool(true)));
    {
        let mut w = world.lock().unwrap();
        w.posting = false;
        w.cause = Some("person".to_owned());
    }
    let (st, replay) = usage(&c1);
    assert_eq!((st, replay.get("paymentId")), (200, first.get("paymentId")));
    let (st, frozen) = usage(&format!(
        r#"{{"action":"collect","userId":"{ADA}","assetId":"EUR","amount":"1","chargeKey":"agent.usage:w2"}}"#
    ));
    assert_eq!(
        (st, frozen.get("reason")),
        (200, Some(&Json::str("posting_frozen")))
    );
    {
        world.lock().unwrap().posting = true;
    }
    set_stops(&db, &["bank_move"]);
    assert_eq!(
        usage(&format!(r#"{{"action":"collect","userId":"{ADA}","assetId":"EUR","amount":"1","chargeKey":"agent.usage:w2"}}"#))
            .1
            .get("reason"),
        Some(&Json::str("partner_stopped"))
    );
    set_stops(&db, &[]);
    assert_eq!(usage(&format!(r#"{{"action":"collect","userId":"{ADA}","assetId":"EUR","amount":"0","chargeKey":"agent.usage:w3"}}"#)).0, 503);
    assert_eq!(
        usage(&format!(r#"{{"action":"collect","userId":"{BOB}","assetId":"EUR","amount":"1","chargeKey":"agent.usage:w4"}}"#))
            .1
            .get("reason"),
        Some(&Json::str("not_partner_held"))
    );

    // /test-partner/* validation and /internal/test/age auth & subject bounds.
    assert_eq!(call(&bank, "GET", "/test-partner/venue", &[], "").0, 200);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/test-partner/balances",
            &[("content-type".to_owned(), "application/json".to_owned())],
            &format!(r#"{{"account":{{"venueId":"other","owner":"{ADA}","subAccount":null}}}}"#)
        )
        .0,
        400
    );
    let age_body = format!(r#"{{"subject":"business-invite","id":"{INVITE}","ms":1500}}"#);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/internal/test/age",
            &[("content-type".to_owned(), "application/json".to_owned())],
            &age_body
        )
        .0,
        401
    );
    assert_eq!(
        call(
            &bank,
            "POST",
            "/internal/test/age",
            &s2s_headers("svc-bank", &age_body),
            &age_body
        )
        .0,
        200
    );
    let bad_age = format!(r#"{{"subject":"loan","id":"{INVITE}","ms":1000}}"#);
    assert_eq!(
        call(
            &bank,
            "POST",
            "/internal/test/age",
            &s2s_headers("svc-bank", &bad_age),
            &bad_age
        )
        .0,
        400
    );
}

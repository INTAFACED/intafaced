#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;

use service_kit::json::{self, Json};
use service_kit::money::parse_amount;
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::db::Store;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::partner::switches::Switches;
use svc_bank::partner::{Funding, TestPartner};
use svc_bank::partner_account::{Wiring, closure};

use support::TestDb;
use svc_bank::partner_account::ledger::AccountRef;
use svc_bank::partner_account::ledger::Balance;
use svc_bank::partner_account::ledger::Ledger;

const SECRET: &str = "a-bank-closure-check-edge-secret-long-0";
const INTERNAL: &str = "bank-closure-check-secret-at-least-32-characters";
const USER: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "22222222-2222-4222-8222-222222222222";
const SUB: &str = "33333333-3333-4333-8333-333333333333";
const SUB_UNLISTED: &str = "55555555-5555-4555-8555-555555555555";

type Row = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    Option<&'static str>,
    &'static str,
);

struct Balances(Option<Vec<Row>>);

impl Ledger for Balances {
    fn balances(&self, owner_type: &str, owner_id: &str) -> Result<Vec<Balance>, String> {
        let rows = self.0.as_ref().ok_or_else(|| "ledger down".to_owned())?;
        Ok(rows
            .iter()
            .filter(|r| r.0 == owner_type && r.1 == owner_id)
            .map(|r| Balance {
                account: AccountRef {
                    owner_type: r.0.into(),
                    owner_id: r.1.into(),
                    asset_id: r.2.into(),
                    kind: r.3.into(),
                    purpose: r.4.map(str::to_owned),
                },
                amount: parse_amount(r.5).unwrap(),
            })
            .collect())
    }
}

fn env() -> BTreeMap<String, String> {
    [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

fn door_on(store: Store, ledger: Balances) -> BankDoor {
    let mut wiring = Wiring::from_env(&env()).unwrap();
    wiring.closure = closure::Wiring {
        ledger: Box::new(ledger),
    };
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env: env(),
        now: door::system_now,
        store,
    })
    .unwrap()
    .with_partner_account(wiring)
}

fn door_with(db: &TestDb, ledger: Balances) -> BankDoor {
    door_on(db.store(), ledger)
}

fn empty() -> Balances {
    Balances(Some(Vec::new()))
}

fn post_raw(b: &BankDoor, raw: &str, signer: Option<(&str, &str)>) -> (u16, Json) {
    let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
    if let Some((service, secret)) = signer {
        headers.extend(s2s::legacy_headers(service, secret, raw, system_seconds()).unwrap());
    }
    let res = b.handle_from(
        &Request {
            method: "POST",
            url: "/internal/closure-check",
            headers: &headers,
            body: raw,
        },
        "req-closure-check",
        "127.0.0.1",
    );
    (res.status, json::parse(&res.body).unwrap_or(Json::Null))
}

fn post(b: &BankDoor, body: &str) -> (u16, Json) {
    post_raw(b, body, Some(("svc-identity", INTERNAL)))
}

fn body(user: &str, subs: &[&str], scope: Option<&str>) -> String {
    let mut f = vec![
        ("userId".to_owned(), Json::str(user)),
        (
            "subAccountIds".to_owned(),
            Json::Array(subs.iter().map(|s| Json::str(*s)).collect()),
        ),
    ];
    if let Some(s) = scope {
        f.push(("scope".to_owned(), Json::str(s)));
    }
    Json::Object(f).compact()
}

fn codes(b: &BankDoor, user: &str, subs: &[&str]) -> Json {
    let answer = post(b, &body(user, subs, None));
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer.1
}

fn blockers(answer: &Json) -> String {
    answer.get("blockers").unwrap().compact()
}

fn blocker_codes(answer: &Json) -> Vec<String> {
    let Some(Json::Array(rows)) = answer.get("blockers") else {
        panic!("no blockers: {}", answer.compact())
    };
    rows.iter()
        .map(|r| match r.get("code") {
            Some(Json::String(c)) => c.clone(),
            _ => panic!(),
        })
        .collect()
}

fn db() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

fn loan_product(db: &TestDb, name: &str) -> String {
    db.client()
        .query_one(
            "INSERT INTO bank.loan_products (name, debt_asset_id, collateral_asset_id, quote_asset_id, apr_bps, \
               max_ltv_bps, margin_call_ltv_bps, liquidation_ltv_bps, insolvency_ltv_bps, target_ltv_bps, \
               penalty_bps, max_tranche_bps, grace_seconds) \
             VALUES ($1, 'USDT', 'BTC', 'USDT', 100, 5000, 6000, 7000, 8000, 4000, 100, 1000, 60) RETURNING id::text",
            &[&name],
        )
        .unwrap()
        .get(0)
}

fn loan(db: &TestDb, product: &str, user: &str) -> String {
    db.client()
        .query_one(
            "INSERT INTO bank.loans (product_id, user_id, debt_asset_id, collateral_asset_id, quote_asset_id, apr_bps, principal) \
             VALUES ($1::text::uuid, $2, 'USDT', 'BTC', 'USDT', 100, '1') RETURNING id::text",
            &[&product, &user],
        )
        .unwrap()
        .get(0)
}

fn card(db: &TestDb, owner: &str, reference: &str) -> String {
    db.client()
        .query_one(
            "INSERT INTO bank.cards (user_id, asset_id, settlement_asset_id, issuer, issuer_ref, pan_tail, per_authorization_limit) \
             VALUES ($1, 'USDT', 'USDT', 'card-sim', $2, '4242', '10') RETURNING id::text",
            &[&owner, &reference],
        )
        .unwrap()
        .get(0)
}

fn exec(db: &TestDb, sql: &str, id: &str) {
    db.client().execute(sql, &[&id]).unwrap();
}

#[test]
fn blocks_on_a_dust_balance_and_on_a_sub_account_hold_and_ignores_another_user() {
    let Some(db) = db() else { return };
    let dust = door_with(
        &db,
        Balances(Some(vec![
            (
                "user",
                USER,
                "USDT",
                "available",
                None,
                "0.000000000000000001",
            ),
            ("user", OTHER, "BTC", "available", None, "2"),
        ])),
    );
    let answer = codes(&dust, USER, &[]);
    assert_eq!(
        blockers(&answer),
        r#"[{"code":"balance_remaining","count":1}]"#
    );
    assert_eq!(
        answer.get("balances").unwrap().compact(),
        r#"[{"assetId":"USDT","amount":"0.000000000000000001"}]"#
    );

    let hold = door_with(
        &db,
        Balances(Some(vec![(
            "subaccount",
            SUB,
            "ETH",
            "hold",
            Some("order:1"),
            "0.000000000000000001",
        )])),
    );
    let answer = codes(&hold, USER, &[SUB]);
    assert_eq!(
        blockers(&answer),
        r#"[{"code":"balance_remaining","count":1}]"#
    );
    assert_eq!(
        answer.get("balances").unwrap().compact(),
        r#"[{"assetId":"ETH","amount":"0.000000000000000001"}]"#
    );
}

#[test]
fn detects_each_bank_blocker_and_clears_it_when_the_row_closes() {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty());
    let has = |code: &str| blocker_codes(&codes(&b, USER, &[])).contains(&code.to_owned());

    let product = loan_product(&db, "closure");
    let l = loan(&db, &product, USER);
    assert!(has("open_loan"));
    exec(
        &db,
        "UPDATE bank.loans SET status = 'repaid' WHERE id = $1::text::uuid",
        &l,
    );
    assert!(!has("open_loan"));

    let c = card(&db, USER, "ref-1");
    assert!(has("active_card"));
    exec(
        &db,
        "UPDATE bank.cards SET status = 'closed' WHERE id = $1::text::uuid",
        &c,
    );
    assert!(!has("active_card"));

    let mut client = db.client();
    let space = |name: &str| -> String {
        db.client()
            .query_one(
                "INSERT INTO bank.spaces (user_id, asset_id, name) VALUES ($1, 'USDT', $2) RETURNING id::text",
                &[&USER, &name],
            )
            .unwrap()
            .get(0)
    };
    let (from, to) = (space("from"), space("to"));
    let schedule: String = client
        .query_one(
            "INSERT INTO bank.scheduled_transfers (user_id, asset_id, from_space_id, to_space_id, amount, cadence, starts_at, next_run_at) \
             VALUES ($1, 'USDT', $2::text::uuid, $3::text::uuid, '1', 'daily', now(), now()) RETURNING id::text",
            &[&USER, &from, &to],
        )
        .unwrap()
        .get(0);
    assert!(has("active_schedule"));
    exec(
        &db,
        "UPDATE bank.scheduled_transfers SET status = 'cancelled' WHERE id = $1::text::uuid",
        &schedule,
    );
    assert!(!has("active_schedule"));

    let ramp: String = client
        .query_one(
            "INSERT INTO bank.ramp_onramps (user_id, asset_id, amount, rail, rail_ref, credited_by) \
             VALUES ($1, 'USDT', '1', 'test', 'rail-1', 'test') RETURNING id::text",
            &[&USER],
        )
        .unwrap()
        .get(0);
    assert!(has("pending_ramp"));
    exec(
        &db,
        "UPDATE bank.ramp_onramps SET status = 'settled', ledger_tx_id = 'tx-closure' WHERE id = $1::text::uuid",
        &ramp,
    );
    assert!(!has("pending_ramp"));

    let pool: String = client
        .query_one(
            "INSERT INTO bank.earn_pools (asset_id, kind, name, apr_bps) VALUES ('USDT', 'flexible', 'closure', 100) RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    let position: String = client
        .query_one(
            "INSERT INTO bank.earn_positions (pool_id, user_id, asset_id, principal, status) \
             VALUES ($1::text::uuid, $2, 'USDT', '1', 'active') RETURNING id::text",
            &[&pool, &USER],
        )
        .unwrap()
        .get(0);
    assert!(has("earn_position"));
    exec(
        &db,
        "UPDATE bank.earn_positions SET status = 'closed' WHERE id = $1::text::uuid",
        &position,
    );
    assert!(!has("earn_position"));
}

// Catches: an account closed over dollars that lie in Spending, a bill that still pays, or money on its way back to its owner.
#[test]
fn what_lies_in_spending_still_pays_or_is_on_its_way_keeps_the_account_open() {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty()).with_partner(PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        ..PartnerWiring::none()
    });
    let partner = || b.partner().partner.as_ref().unwrap();
    for (who, name, much) in [(USER, "one", "2499.999999"), (OTHER, "two", "7")] {
        let funding = Funding {
            fund_id: name.to_owned(),
            asset_id: "USDC".to_owned(),
            amount: parse_amount(much).unwrap(),
        };
        partner()
            .lock()
            .fund(who, &funding, door::system_now())
            .unwrap();
    }
    let held = codes(&b, USER, &[]);
    assert_eq!(blocker_codes(&held), ["balance_remaining"]);
    assert_eq!(
        held.get("balances").unwrap().compact(),
        r#"[{"assetId":"USDC","amount":"2499.999999"}]"#
    );
    // A bank that says nothing is no empty one.
    let down = |down: bool| {
        let mut state = partner().lock();
        let was = state.board.get(USER);
        state.board.set(USER, Switches { down, ..was });
    };
    down(true);
    assert_eq!(post(&b, &body(USER, &[], None)).0, 503);
    down(false);

    let b = door_with(&db, empty());
    let free = || blocker_codes(&codes(&b, USER, &[])).is_empty();
    assert!(free());
    let mut c = db.client();
    let mut run = |sql: &str| c.execute(sql, &[]).unwrap();
    let (bill, shop) = (format!("'{SUB}'"), format!("'{SUB_UNLISTED}'"));
    run(&format!(
        "INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at) VALUES({bill},'{USER}','Rent',5,now(),'waiting',now())"
    ));
    assert_eq!(blocker_codes(&codes(&b, USER, &[])), ["active_schedule"]);
    run("UPDATE bank.dated_bills SET stage='paid',receipt='r'");
    assert!(free());

    run(&format!(
        "INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency) VALUES({bill},'{USER}','t','Shop','ID','1','IDR')"
    ));
    run(&format!(
        "INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,source,cadence,times,first_ms) VALUES({bill},'{USER}',{bill},100,100,'new','once',1,0)"
    ));
    run(&format!(
        "INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,stage) VALUES({bill},{bill},0,0,0,'on_way')"
    ));
    for stage in [
        "submitting",
        "accepted",
        "on_way",
        "review",
        "returning",
        "kept",
    ] {
        run(&format!("UPDATE bank.bank_orders SET stage='{stage}'"));
        assert_eq!(
            blocker_codes(&codes(&b, USER, &[])),
            ["pending_ramp"],
            "{stage}"
        );
    }
    for stage in ["arrived", "returned", "stopped", "cancelled"] {
        run(&format!("UPDATE bank.bank_orders SET stage='{stage}'"));
        assert!(free(), "{stage}");
    }

    run(&format!(
        "INSERT INTO bank.till_shops(user_id,owner) VALUES('{OTHER}',{shop})"
    ));
    run(&format!(
        "INSERT INTO bank.till_sales(id,user_id,bill,minor,what,name,made_ms) VALUES({shop},'{OTHER}','b',100,'w','n',0)"
    ));
    run(&format!(
        "INSERT INTO bank.shop_refunds(user_id,id,sale,ref,paid,minor,cents,made_ms,retry_ms) VALUES('{OTHER}',{shop},{shop},{shop},{bill},1,1,0,0)"
    ));
    for who in [USER, OTHER] {
        assert_eq!(blocker_codes(&codes(&b, who, &[])), ["pending_ramp"]);
    }
    run("UPDATE bank.shop_refunds SET gave_ms=1,back_ms=2");
    assert!(free());
}

// Catches: an account that can never be closed once somebody paid in, or one closed while a shop still holds money of theirs.
#[test]
fn a_payment_in_keeps_it_open_until_it_is_over_and_a_shop_until_it_lets_go() {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty());
    let says = || blocker_codes(&codes(&b, USER, &[]));
    let mut c = db.client();
    let mut run = |sql: &str| c.execute(sql, &[]).unwrap();
    let id = format!("'{SUB}'");
    run(&format!(
        "INSERT INTO bank.ramp_onramp_quotes(id,user_id,asset_id,amount,method,country,pay_amount,fee,rate,pay_currency,expires_at) \
         VALUES({id},'{USER}','USDC',5,'card','NL',6,1,1,'EUR',now()+interval '1 hour')"
    ));
    run(&format!(
        "INSERT INTO bank.customer_onramps(id,user_id,quote_id,method,asset_id,amount,pay_amount,fee,rate,pay_currency,partner_rail,hosted_url) \
         VALUES({id},'{USER}',{id},'card','USDC',5,6,1,1,'EUR','TEST','https://pay.test')"
    ));
    run(&format!(
        "INSERT INTO bank.add_money_requests(id,user_id,asset_id,amount,method,country,rail,status,quote_id,onramp_id,opened_at) \
         VALUES({id},'{USER}','USDC',5,'card','NL','rail.card','opened',{id},{id},now())"
    ));
    assert_eq!(says(), ["pending_ramp"]);
    // Nobody paid it, and nobody can any more.
    run("UPDATE bank.ramp_onramp_quotes SET expires_at=now()-interval '1 second'");
    assert!(says().is_empty());
    run("UPDATE bank.add_money_requests SET status='pending',pending_at=now()");
    assert_eq!(says(), ["pending_ramp"]);
    run(
        "UPDATE bank.add_money_requests SET status='credited',credited_at=now(),credited_amount=5,partner_pay_in_ref='r'",
    );
    assert!(says().is_empty());

    let of = card(&db, USER, "closed-with-a-hold");
    run("UPDATE bank.cards SET status='closed'");
    assert!(says().is_empty());
    for (seq, held, want) in [(1, 10_000, vec!["pending_ramp"]), (2, 0, vec![])] {
        run(&format!(
            "INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed,done) \
             VALUES('e{seq}','{of}','p','{{}}','ask',1,10000,0,0,0,0,{held},0,0,0,0,0,false,true)"
        ));
        assert_eq!(says(), want);
    }
}

#[test]
fn answers_503_when_the_ledger_or_the_database_fails_never_an_empty_list() {
    let Some(db) = db() else { return };
    let raw = body(USER, &[], None);
    let ledger_down = post(&door_with(&db, Balances(None)), &raw);
    assert_eq!(ledger_down.0, 503);
    assert!(ledger_down.1.get("blockers").is_none());
    assert_eq!(
        ledger_down.1.compact(),
        r#"{"error":"closure check unavailable","code":"bank.closure_check_unavailable"}"#
    );

    let db_down = post(
        &door_on(Store::Down("TEST the database is down".to_owned()), empty()),
        &raw,
    );
    assert_eq!(db_down.0, 503);
    assert!(db_down.1.get("blockers").is_none());
}

#[test]
fn refuses_a_malformed_body_with_400_and_never_an_empty_blocker_list() {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty());
    let user = format!("\"{USER}\"");
    for raw in [
        "null".to_owned(),
        "[]".to_owned(),
        "{}".to_owned(),
        format!(r#"{{"userId":{user}}}"#),
        r#"{"subAccountIds":[]}"#.to_owned(),
        r#"{"userId":"not-a-uuid","subAccountIds":[]}"#.to_owned(),
        format!(r#"{{"userId":{user},"subAccountIds":"nope"}}"#),
        format!(r#"{{"userId":{user},"subAccountIds":["not-a-uuid"]}}"#),
        format!(r#"{{"userId":{user},"subAccountIds":[42]}}"#),
        r#"{"userId":42,"subAccountIds":[]}"#.to_owned(),
    ] {
        let answer = post(&b, &raw);
        assert_eq!(answer.0, 400, "{raw}");
        assert_eq!(
            answer.1.get("code"),
            Some(&Json::str("bank.closure_check_input")),
            "{raw}"
        );
        assert!(answer.1.get("blockers").is_none(), "{raw}");
    }
}

#[test]
fn counts_rows_on_a_listed_sub_account_and_ignores_an_unlisted_one() {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty());
    card(&db, SUB_UNLISTED, "ref-unlisted");
    assert_eq!(blockers(&codes(&b, USER, &[SUB])), "[]");
    card(&db, SUB, "ref-listed");
    assert_eq!(
        blockers(&codes(&b, USER, &[SUB])),
        r#"[{"code":"active_card","count":1}]"#
    );
    assert_eq!(blockers(&codes(&b, USER, &[])), "[]");
}

#[test]
fn scope_sub_accounts_ignores_a_main_account_card_and_counts_the_named_sub_account_card() {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty());
    card(&db, USER, "ref-main");
    let sub = || {
        let answer = post(&b, &body(USER, &[SUB], Some("sub_accounts")));
        assert_eq!(answer.0, 200, "{}", answer.1.compact());
        blockers(&answer.1)
    };
    assert_eq!(sub(), "[]");
    card(&db, SUB, "ref-sub");
    assert_eq!(sub(), r#"[{"code":"active_card","count":1}]"#);
    assert_eq!(
        blockers(&codes(&b, USER, &[SUB])),
        r#"[{"code":"active_card","count":2}]"#
    );
}

#[test]
fn scope_sub_accounts_does_not_read_the_main_account_balance() {
    let Some(db) = db() else { return };
    let b = door_with(
        &db,
        Balances(Some(vec![("user", USER, "BTC", "available", None, "1")])),
    );
    let answer = post(&b, &body(USER, &[SUB], Some("sub_accounts")));
    assert_eq!(answer.0, 200);
    assert_eq!(blockers(&answer.1), "[]");
    assert_eq!(answer.1.get("balances").unwrap().compact(), "[]");
}

#[test]
fn scope_sub_accounts_refuses_a_sub_account_question_that_names_no_sub_account_and_an_unknown_scope()
 {
    let Some(db) = db() else { return };
    let b = door_with(&db, empty());
    for raw in [
        body(USER, &[], Some("sub_accounts")),
        body(USER, &[USER], Some("sub_accounts")),
        body(USER, &[SUB], Some("everything")),
    ] {
        let answer = post(&b, &raw);
        assert_eq!(answer.0, 400, "{raw}");
        assert!(answer.1.get("blockers").is_none(), "{raw}");
    }
}

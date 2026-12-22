#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::sync::Arc;

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::json::Json;
use service_kit::s2s::{CallSigner, Mode};
use service_kit::server::Request;
use support::TestDb;
use support::door::{Kit, Setup, migrated};
use svc_bank::spaces::ports::{Ledger, LedgerAccount, LedgerHttp, LedgerTx, PostFailure};
use svc_bank::transfers::moves::bank_transfer_key;
use svc_ledger::door::Outcome;
use svc_ledger::errors::{CALLER_FORBIDDEN, CUSTODY_LAYER_OFF, INSUFFICIENT_FUNDS};

const BASE: &str = "http://svc-ledger.test";
const USER: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PAYEE: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TRANSFER: &str = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CAPTURED: &str = "11111111-2222-4333-8444-555555555555";
const AUTHORIZATION: &str = "66666666-7777-4888-8999-aaaaaaaaaaaa";

struct DoorFetch(Arc<Kit>);

impl Fetch for DoorFetch {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let path = req
            .url
            .strip_prefix(BASE)
            .expect("the client calls the ledger's base url");
        let headers: Vec<(String, String)> = req
            .headers
            .iter()
            .map(|(k, v)| (k.to_ascii_lowercase(), v.clone()))
            .collect();
        match self.0.door.decide(&Request {
            method: &req.method,
            url: path,
            headers: &headers,
            body: req.body.as_deref().unwrap_or(""),
        }) {
            Outcome::Answer(r) => Ok(HttpResponse {
                status: r.status,
                body: r.body,
            }),
            Outcome::Owed(s) => panic!("{path} is still owed by {}", s.name()),
        }
    }
}

fn wired(custody_on: bool) -> Option<(TestDb, Arc<Kit>, LedgerHttp)> {
    let db = migrated()?;
    let kit = Arc::new(Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-bank", "svc-academy"],
            custody_on,
        },
    ));
    let signer = CallSigner::new(
        "svc-bank",
        "svc-ledger",
        "unused-shared-secret-in-keypair-mode",
        Some((kit.signer("svc-bank"), Mode::Keypair)),
    );
    let ledger = LedgerHttp::new(BASE, signer, Box::new(DoorFetch(kit.clone())));
    Some((db, kit, ledger))
}

fn s(v: &str) -> Json {
    Json::str(v)
}

fn seed(k: &Kit, account: &LedgerAccount, amount: &str) {
    let rail = LedgerAccount {
        owner_type: "treasury",
        owner_id: "rail:test-seed".to_owned(),
        asset_id: account.asset_id.clone(),
        kind: "available",
        purpose: None,
    };
    k.engine(&Json::obj([
        (
            "idempotencyKey",
            Json::str(format!(
                "deposit:test-seed:{}:{}:{}",
                account.owner_type, account.owner_id, account.asset_id
            )),
        ),
        ("module", s("ledger")),
        ("reason", s("deposit")),
        (
            "entries",
            Json::Array(vec![
                Json::obj([
                    ("account", rail.json()),
                    ("direction", s("credit")),
                    ("amount", s(amount)),
                ]),
                Json::obj([
                    ("account", account.json()),
                    ("direction", s("debit")),
                    ("amount", s(amount)),
                ]),
            ]),
        ),
    ]));
}

fn bal(k: &Kit, account: &LedgerAccount) -> String {
    k.bal(&account.json())
}

fn posts(k: &Kit, ledger: &LedgerHttp, recipe: &str, input: &Json, key: &str) -> LedgerTx {
    let tx = ledger
        .post_recipe(recipe, input, key)
        .unwrap_or_else(|f| panic!("{recipe}: {f:?}"));
    assert_eq!(tx.key, key, "{recipe}");
    assert_eq!(k.tx(key).unwrap().0, tx.id, "{recipe}");
    assert_eq!(
        ledger.post_recipe(recipe, input, key).unwrap().id,
        tx.id,
        "{recipe} retried"
    );
    assert_eq!(k.rows(key), 1, "{recipe}");
    tx
}

fn refused(ledger: &LedgerHttp, recipe: &str, input: &Json, key: &str) -> PostFailure {
    ledger
        .post_recipe(recipe, input, key)
        .expect_err("the door refuses it")
}

fn transfer_input(amount: &str) -> Json {
    Json::obj([
        ("transferId", s(TRANSFER)),
        ("occurrence", Json::int(0)),
        ("from", LedgerAccount::user_available(USER, "USDC").json()),
        ("to", LedgerAccount::user_available(PAYEE, "USDC").json()),
        ("amount", s(amount)),
        ("kind", s("manual")),
        ("keySpace", s("p2p")),
    ])
}

fn transfer_key() -> String {
    bank_transfer_key("p2p", TRANSFER, 0)
}

fn withdrawal(id: &str, amount: &str) -> Json {
    Json::obj([
        ("userId", s(USER)),
        ("assetId", s("USDC")),
        ("amount", s(amount)),
        ("rail", s("card-sim")),
        ("withdrawalId", s(id)),
    ])
}

#[test]
fn deposits_transfers_and_card_holds_book_each_once_under_svc_banks_keys() {
    let Some((_db, k, ledger)) = wired(true) else {
        return;
    };
    let primary = LedgerAccount::user_available(USER, "USDC");
    let payee = LedgerAccount::user_available(PAYEE, "USDC");

    let deposit = Json::obj([
        ("userId", s(USER)),
        ("assetId", s("USDC")),
        ("amount", s("200")),
        ("rail", s("bank-crypto-ledger")),
        ("railRef", s("0xabc")),
    ]);
    posts(
        &k,
        &ledger,
        "deposit",
        &deposit,
        "deposit:bank-crypto-ledger:0xabc",
    );
    assert_eq!(bal(&k, &primary), "200");

    posts(
        &k,
        &ledger,
        "bankTransfer",
        &transfer_input("12.5"),
        &transfer_key(),
    );
    assert_eq!(bal(&k, &primary), "187.5");
    assert_eq!(bal(&k, &payee), "12.5");

    let settled = withdrawal(CAPTURED, "20");
    for step in ["Hold", "Settle"] {
        posts(
            &k,
            &ledger,
            &format!("withdraw{step}"),
            &settled,
            &format!("withdraw.{}:{CAPTURED}", step.to_lowercase()),
        );
    }
    assert_eq!(bal(&k, &primary), "167.5");
    let released = withdrawal(AUTHORIZATION, "15");
    posts(
        &k,
        &ledger,
        "withdrawHold",
        &released,
        &format!("withdraw.hold:{AUTHORIZATION}"),
    );
    assert_eq!(bal(&k, &primary), "152.5");
    posts(
        &k,
        &ledger,
        "withdrawReverse",
        &released,
        &format!("withdraw.reverse:{AUTHORIZATION}"),
    );
    assert_eq!(bal(&k, &primary), "167.5");
}

#[test]
fn a_transfer_the_balance_cannot_cover_is_refused_insufficient_funds_and_nothing_is_booked() {
    let Some((_db, k, ledger)) = wired(true) else {
        return;
    };
    seed(&k, &LedgerAccount::user_available(USER, "USDC"), "10");
    let err = refused(
        &ledger,
        "bankTransfer",
        &transfer_input("12.5"),
        &transfer_key(),
    );
    assert_eq!(err.code(), Some(INSUFFICIENT_FUNDS), "{err:?}");
    assert!(err.insufficient(), "{err:?}");
    assert_eq!(k.rows(&transfer_key()), 0);
    assert_eq!(bal(&k, &LedgerAccount::user_available(USER, "USDC")), "10");
}

#[test]
fn with_the_custody_layer_off_no_customer_balance_moves_412() {
    let Some((_db, k, ledger)) = wired(false) else {
        return;
    };
    for (recipe, input, key) in [
        ("bankTransfer", transfer_input("12.5"), transfer_key()),
        (
            "withdrawHold",
            withdrawal(AUTHORIZATION, "15"),
            format!("withdraw.hold:{AUTHORIZATION}"),
        ),
    ] {
        let err = refused(&ledger, recipe, &input, &key);
        assert_eq!(err.code(), Some(CUSTODY_LAYER_OFF), "{recipe}: {err:?}");
        assert_eq!(k.rows(&key), 0, "{recipe}");
    }
}

#[test]
fn an_input_a_recipe_refuses_another_services_call_and_a_recipe_the_bank_may_not_post_book_nothing()
{
    let Some((_db, k, ledger)) = wired(true) else {
        return;
    };
    seed(&k, &LedgerAccount::user_available(USER, "USDC"), "100");
    let zero = refused(
        &ledger,
        "bankTransfer",
        &transfer_input("0"),
        &transfer_key(),
    );
    assert_eq!(
        zero.code(),
        Some(svc_ledger::errors::POST_RECIPE_INPUT_INVALID),
        "{zero:?}"
    );
    let body = Json::obj([
        ("recipe", s("bankTransfer")),
        ("input", transfer_input("12.5")),
    ]);
    let (status, reply) = k.keyed("svc-academy", "/trpc/postRecipe", &body);
    assert_eq!(status, 403, "{}", reply.compact());
    assert_eq!(k.rows(&transfer_key()), 0);

    let draw = Json::obj([
        ("loanId", s(CAPTURED)),
        ("userId", s(USER)),
        ("debtAssetId", s("USDT")),
        ("principal", s("600")),
    ]);
    let key = format!("bank.loan.draw:{CAPTURED}");
    let ungranted = refused(&ledger, "loanDraw", &draw, &key);
    assert_eq!(ungranted.code(), Some(CALLER_FORBIDDEN), "{ungranted:?}");
    assert_eq!(k.rows(&key), 0);
    assert_eq!(bal(&k, &LedgerAccount::user_available(USER, "USDC")), "100");
}

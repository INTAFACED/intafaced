//! `/trpc/postRecipe` on a real Postgres, through the Rust door, each case in its own throwaway database (`support`).
//! Without a URL it skips; with `REQUIRE_POSTGRES=1` it fails.
//!
//! The door runs as the TypeScript tests mount it: per-service keys in `keypair` mode, the body bound, `svc-academy`'s
//! own key, the conflict mode `refuse`, and the custody layer off (as at launch). Case for case:
//! - `post-recipe-door.pg.test.ts`, all 8 cases (`pg_*`), which ran on the Rust binary only through
//!   `tests/conformance` (project `post-recipe-pg`);
//! - `post-recipe-door.test.ts`, its booking cases (`books_*`: under its key, a retry, a different body's 409, a refund
//!   over revenue, the refund after the purchase), there over an in-memory book and here over the real one, and its
//!   property "postRecipe books exactly what post(recipes[name](input)) books" (`property_*`), its runs the ones
//!   fast-check draws for the test's own seed (3343, 60 runs), recorded with the post `recipes[name](input)` builds.
//!   Its who-may-call and body refusals are `post_recipe_parity.rs` and `wire_replay.rs`.
//!
//! The calls and posts are the TypeScript's own, recorded by `scripts/record-door-books.mjs`.
//!
//! svc-bank's recipes (`bank_*`), under svc-bank's own key: one of each booked on the real book with the custody layer
//! on (each moves a customer's balance), a retry booking nothing twice, the custody layer off refusing them, and a
//! service other than svc-bank refused before anything is read. Their bodies are `post_recipe_parity.rs`'s. Its earn
//! recipes (`bank_earn_*`): a pool funded from the bank's fee revenue, a position opened, a day's interest paid once (a
//! retry the same transaction, a different payout list 409, a day the reserve cannot cover refused), the position
//! closed; the recipe's refusals (a day the calendar lacks, no payouts, a zero payout, a zero amount) before the book;
//! with the layer off the pool still funded and every customer move refused 412; another service refused 403.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use service_kit::json::Json;
use service_kit::money::{format_amount, parse_amount};
use service_kit::s2s::Mode;
use support::TestDb;
use support::door::{Kit, Setup, fx, fx_list, migrated};
use svc_ledger::errors::{
    CALLER_FORBIDDEN, CUSTODY_LAYER_OFF, FROZEN, IDEMPOTENCY_CONFLICT, INSUFFICIENT_FUNDS,
    POST_RECIPE_INPUT_INVALID,
};
use svc_ledger::freeze;
use svc_ledger::posting::bindings::{REBATE_UNBOUND, WITHDRAW_FEE_UNBOUND};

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

/// The door as the tests mount it (above), over a fresh book.
fn door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-academy"],
            custody_on: false,
        },
    );
    Some((db, k))
}

/// `poster().postRecipe(call)`: signed by svc-academy's key, a fresh signature each attempt.
fn post_recipe(k: &Kit, call: &Json) -> (u16, Json) {
    k.keyed("svc-academy", "/trpc/postRecipe", call)
}

fn booked((status, body): (u16, Json)) -> Json {
    assert_eq!(status, 200, "{}", body.compact());
    body
}

/// `[direction, amount]` of each booked entry.
fn legs(reply: &Json) -> Vec<(String, String)> {
    list(reply, "entries")
        .iter()
        .map(|e| (s(e, "direction"), s(e, "amount")))
        .collect()
}

/// `ledger.balance(houseFees('academy', 'USDC')).amount`.
fn revenue(k: &Kit) -> String {
    k.bal(&pr("revenue"))
}

// ── post-recipe-door.pg.test.ts ──────────────────────────────────────────────────────────────────────────────────

#[test]
fn pg_books_the_purchase_once_with_custody_off_under_the_business_key_the_receipt_is_the_booked_entries()
 {
    let Some((_db, k)) = door() else { return };
    let tx = booked(post_recipe(&k, &pr("purchase")));
    assert_eq!(s(&tx, "idempotencyKey"), key());
    assert_eq!(s(&tx, "module"), "academy");
    assert_eq!(
        legs(&tx),
        [
            ("debit".to_owned(), "2.5".to_owned()),
            ("credit".to_owned(), "2.5".to_owned())
        ]
    );
    assert_eq!(k.rows(&key()), 1);
    assert_eq!(k.tx(&key()).unwrap().0, s(&tx, "txId"));
}

#[test]
fn pg_crash_after_the_ledger_committed_but_before_the_caller_heard_the_retry_is_the_same_key_and_books_nothing_twice()
 {
    let Some((_db, k)) = door() else { return };
    // The first attempt commits and its answer is lost on the way back; the client retries the same bytes, signed anew.
    let lost = booked(post_recipe(&k, &pr("purchase")));
    let tx = booked(post_recipe(&k, &pr("purchase")));
    assert_eq!(s(&tx, "txId"), s(&lost, "txId"));
    assert_eq!(k.rows(&key()), 1);
    assert_eq!(k.tx(&key()).unwrap().0, s(&tx, "txId"));
    // And the caller asking again later (a restart) still gets the same transaction.
    assert_eq!(
        s(&booked(post_recipe(&k, &pr("purchase"))), "txId"),
        s(&tx, "txId")
    );
    assert_eq!(k.rows(&key()), 1);
    assert_eq!(revenue(&k), "2.5");
}

#[test]
fn pg_post_recipe_and_post_land_on_the_same_key_one_booking_whichever_door_the_retry_takes() {
    let Some((_db, k)) = door() else { return };
    let tx = booked(post_recipe(&k, &pr("purchase")));
    let via_post = booked(k.keyed("svc-academy", "/trpc/post", &pr("viaPost")));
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
fn pg_the_same_key_with_a_different_body_is_refused_409_idempotency_conflict_the_first_booking_stands()
 {
    let Some((_db, k)) = door() else { return };
    let tx = booked(post_recipe(&k, &pr("purchase")));
    let (status, err) = post_recipe(&k, &pr("purchaseOther"));
    assert_eq!(code(&err).as_deref(), Some(IDEMPOTENCY_CONFLICT));
    // Never read as a refusal: `classifyPostOutcome` reads a 409 as 'unknown' (the key is taken).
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
    // `classifyPostOutcome` reads a 412 as 'refused'.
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
fn pg_the_refund_reverses_the_purchase_on_the_book_and_cannot_be_booked_twice() {
    let Some((_db, k)) = door() else { return };
    booked(post_recipe(&k, &pr("purchase")));
    let tx = booked(post_recipe(&k, &pr("refund")));
    assert_eq!(s(&tx, "idempotencyKey"), refund_key());
    assert_eq!(
        s(&booked(post_recipe(&k, &pr("refund"))), "txId"),
        s(&tx, "txId")
    );
    assert_eq!(revenue(&k), "0");
}

#[test]
fn pg_a_body_the_door_refuses_never_reaches_the_book_sent_raw_over_the_port() {
    let Some((_db, k)) = door() else { return };
    let (status, err) = post_recipe(&k, &pr("purchaseNumber"));
    assert_eq!(status, 400);
    assert_eq!(code(&err).as_deref(), Some(POST_RECIPE_INPUT_INVALID));
    assert_eq!(k.rows(&key()), 0);
}

// ── post-recipe-door.test.ts: what it books ──────────────────────────────────────────────────────────────────────

#[test]
fn books_the_purchase_under_its_business_key_and_answers_the_booked_entries_as_decimal_strings() {
    let Some((_db, k)) = door() else { return };
    // The door itself checks its reply against the record's output (`postRecipeReply`) before it answers.
    let reply = booked(post_recipe(&k, &pr("purchase")));
    assert_eq!(s(&reply, "idempotencyKey"), key());
    assert_eq!(s(&reply, "module"), "academy");
    assert_eq!(s(&reply, "reason"), "academy.purchase.posted");
    assert_eq!(
        legs(&reply),
        [
            ("debit".to_owned(), "2.5".to_owned()),
            ("credit".to_owned(), "2.5".to_owned())
        ]
    );
    assert_eq!(
        k.tx(&s(&reply, "idempotencyKey")).unwrap().0,
        s(&reply, "txId")
    );
}

#[test]
fn books_a_retry_of_the_same_call_the_first_answer_was_lost_returns_the_same_transaction_and_books_nothing_twice()
 {
    let Some((_db, k)) = door() else { return };
    let first = booked(post_recipe(&k, &pr("purchase")));
    let again = booked(post_recipe(&k, &pr("purchase")));
    assert_eq!(s(&again, "txId"), s(&first, "txId"));
    assert_eq!(s(&again, "hash"), s(&first, "hash"));
    // Both calls reached the book under the one key, which holds one transaction.
    assert_eq!(k.rows(&s(&first, "idempotencyKey")), 1);
    assert_eq!(revenue(&k), "2.5");
}

#[test]
fn books_the_same_key_with_a_different_body_is_refused_409_and_the_first_booking_stands() {
    let Some((_db, k)) = door() else { return };
    let first = booked(post_recipe(&k, &pr("purchase")));
    let (status, other) = post_recipe(&k, &pr("purchaseOther"));
    assert_eq!(status, 409);
    assert_eq!(code(&other).as_deref(), Some(IDEMPOTENCY_CONFLICT));
    assert_eq!(
        k.tx(&s(&first, "idempotencyKey")).unwrap().0,
        s(&first, "txId")
    );
    assert_eq!(revenue(&k), "2.5");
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

#[test]
fn books_the_refund_after_the_purchase_revenue_back_to_zero_the_wallet_back_to_zero() {
    let Some((_db, k)) = door() else { return };
    booked(post_recipe(&k, &pr("purchase")));
    let res = booked(post_recipe(&k, &pr("refund")));
    assert_eq!(s(&res, "idempotencyKey"), refund_key());
    assert_eq!(s(&res, "reason"), "academy.purchase.refunded");
    assert_eq!(revenue(&k), "0");
}

// ── post-recipe-door.test.ts: the property ───────────────────────────────────────────────────────────────────────

/// What a book holds under a key, with the per-book ids taken out (the test's `shape`).
fn shape(k: &Kit, key: &str) -> Option<String> {
    let (_, meta) = k.tx(key)?;
    let mut c = postgres::Client::connect(&k_url(k), postgres::NoTls).unwrap();
    let head = c
        .query_one(
            "SELECT module, reason FROM ledger.ledger_tx WHERE idempotency_key = $1",
            &[&key],
        )
        .unwrap();
    let entries: Vec<String> = c
        .query(
            "SELECT e.asset_id, e.direction::text, e.amount::text, e.balance_after::text
               FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id
              WHERE t.idempotency_key = $1 ORDER BY e.id",
            &[&key],
        )
        .unwrap()
        .iter()
        .map(|r| {
            let n = |i: usize| format_amount(parse_amount(&r.get::<_, String>(i)).unwrap());
            format!(
                "{} {} {} {}",
                r.get::<_, String>(0),
                r.get::<_, String>(1),
                n(2),
                n(3)
            )
        })
        .collect();
    Some(format!(
        "{key} {} {} {} [{}]",
        head.get::<_, String>(0),
        head.get::<_, String>(1),
        meta.compact(),
        entries.join(", ")
    ))
}

fn k_url(k: &Kit) -> String {
    k.url()
}

/// A reply's `[assetId, direction, amount, balanceAfter]` per entry (the test's `strip`).
fn strip(reply: &Json) -> Vec<[String; 4]> {
    list(reply, "entries")
        .iter()
        .map(|e| {
            [
                s(e, "assetId"),
                s(e, "direction"),
                s(e, "amount"),
                s(e, "balanceAfter"),
            ]
        })
        .collect()
}

/// One run: its purchase and refund through `postRecipe` on one book, and the posts `recipes[name](input)` builds
/// through `post` on another; whether the purchase booked.
fn run(n: usize, call: &Json) -> bool {
    let (Some((_a, via_recipe)), Some((_b, via_post))) = (door(), door()) else {
        panic!("run {n}: no book")
    };
    let get = |k: &str| call.get(k).unwrap().clone();
    let a1 = post_recipe(&via_recipe, &get("purchase"));
    let a2 = post_recipe(&via_recipe, &get("refund"));
    let (p1, p2) = (get("purchasePost"), get("refundPost"));
    let b1 = via_post.keyed("svc-academy", "/trpc/post", &p1);
    let b2 = via_post.keyed("svc-academy", "/trpc/post", &p2);
    // The same answer on both doors, refusals included (a purchase into a partner reserve is refused by the book on
    // both: a reserve never shows less than nothing of ours).
    assert_eq!(
        [a1.0, a2.0],
        [b1.0, b2.0],
        "run {n}: {} / {}",
        a1.1.compact(),
        b1.1.compact()
    );
    assert_eq!(
        [code(&a1.1), code(&a2.1)],
        [code(&b1.1), code(&b2.1)],
        "run {n}"
    );
    for p in [&p1, &p2] {
        let key = s(p, "idempotencyKey");
        assert_eq!(
            shape(&via_recipe, &key),
            shape(&via_post, &key),
            "run {n}: {key}"
        );
    }
    if a1.0 != 200 {
        return false;
    }
    assert_eq!(
        s(&a1.1, "idempotencyKey"),
        s(&p1, "idempotencyKey"),
        "run {n}"
    );
    assert_eq!(a2.0, 200, "run {n}: {}", a2.1.compact());
    assert_eq!(
        s(&a2.1, "idempotencyKey"),
        s(&p2, "idempotencyKey"),
        "run {n}"
    );
    // Same reply on both doors, ids aside.
    assert_eq!(strip(&a1.1), strip(&b1.1), "run {n}");
    assert_eq!(strip(&a2.1), strip(&b2.1), "run {n}");
    assert_eq!(
        s(&list(&a1.1, "entries")[0], "amount"),
        s(call, "amount"),
        "run {n}"
    );
    true
}

#[test]
fn property_for_random_valid_purchases_and_their_refunds_the_two_doors_leave_the_same_book() {
    if support::admin_url().is_none() {
        return;
    }
    let calls = fx_list(&["property"]);
    assert_eq!(calls.len(), 60, "the test's own 60 runs");
    let workers = std::env::var("INTAFACED_LOCAL_JOBS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(4)
        .clamp(1, 8);
    let booked: usize = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..workers)
            .map(|w| {
                let calls = &calls;
                scope.spawn(move || {
                    calls
                        .iter()
                        .enumerate()
                        .filter(|(n, _)| n % workers == w)
                        .filter(|(n, c)| run(*n, c))
                        .count()
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).sum()
    });
    // Most runs book (a treasury wallet may go below zero): the property is not only refusals agreeing.
    assert!(booked > 20, "only {booked} of 60 runs booked");
    println!("postRecipe property: 60 runs, {booked} booked on both doors");
}

// ── svc-bank's recipes ───────────────────────────────────────────────────────────────────────────────────────────

const PAYER: &str = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PAYEE: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TRANSFER: &str = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const HOLD: &str = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const SECOND_HOLD: &str = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

fn account(owner_id: &str, kind: &str, purpose: Option<&str>) -> Json {
    let mut fields = vec![
        ("ownerType", Json::str("user")),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str("USDC")),
        ("kind", Json::str(kind)),
    ];
    if let Some(p) = purpose {
        fields.push(("purpose", Json::str(p)));
    }
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

fn available(owner_id: &str) -> Json {
    account(owner_id, "available", None)
}

fn pot(owner_id: &str, hold_id: &str) -> Json {
    account(owner_id, "hold", Some(&format!("pay:recv:{hold_id}")))
}

fn call(recipe: &str, input: Json) -> Json {
    Json::obj([("recipe", Json::str(recipe)), ("input", input)])
}

/// svc-bank's p2p transfer of 12.5 USDC from PAYER to PAYEE.
fn transfer() -> Json {
    call(
        "bankTransfer",
        Json::obj([
            ("transferId", Json::str(TRANSFER)),
            ("occurrence", Json::int(0)),
            ("from", available(PAYER)),
            ("to", available(PAYEE)),
            ("amount", Json::str("12.5")),
            ("kind", Json::str("manual")),
            ("keySpace", Json::str("p2p")),
        ]),
    )
}

/// A hold, release or return of 12.5 USDC PAYEE received (`extra` adds the outcome's own fields).
fn received(recipe: &str, hold_id: &str, extra: &[(&str, Json)]) -> Json {
    let mut fields = vec![
        ("holdId", Json::str(hold_id)),
        ("userId", Json::str(PAYEE)),
        ("assetId", Json::str("USDC")),
        ("amount", Json::str("12.5")),
    ];
    fields.extend(extra.iter().cloned());
    call(
        recipe,
        Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

/// The door with svc-bank's and svc-academy's keys, over a book where PAYER holds 100 USDC.
fn bank_door(custody_on: bool) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-bank", "svc-academy"],
            custody_on,
        },
    );
    if custody_on {
        k.engine(&Json::obj([
            ("idempotencyKey", Json::str("deposit:test:post-recipe-bank")),
            ("module", Json::str("ledger")),
            ("reason", Json::str("deposit")),
            (
                "entries",
                Json::Array(vec![
                    Json::obj([
                        (
                            "account",
                            Json::obj([
                                ("ownerType", Json::str("treasury")),
                                ("ownerId", Json::str("rail:crypto-native")),
                                ("assetId", Json::str("USDC")),
                                ("kind", Json::str("available")),
                            ]),
                        ),
                        ("direction", Json::str("credit")),
                        ("amount", Json::str("100")),
                    ]),
                    Json::obj([
                        ("account", available(PAYER)),
                        ("direction", Json::str("debit")),
                        ("amount", Json::str("100")),
                    ]),
                ]),
            ),
        ]));
    }
    Some((db, k))
}

fn bank(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-bank", "/trpc/postRecipe", body)
}

#[test]
fn bank_books_one_of_each_recipe_once_under_its_business_key_and_the_balances_move_as_the_recipes_say()
 {
    let Some((_db, k)) = bank_door(true) else {
        return;
    };
    let key = format!("bank.transfer.p2p:{TRANSFER}:0");
    let tx = booked(bank(&k, &transfer()));
    assert_eq!(s(&tx, "idempotencyKey"), key);
    assert_eq!(s(&tx, "module"), "bank");
    assert_eq!(s(&tx, "reason"), "bank.transfer.manual");
    assert_eq!(
        legs(&tx),
        [
            ("credit".to_owned(), "12.5".to_owned()),
            ("debit".to_owned(), "12.5".to_owned())
        ]
    );
    // A retry after a lost reply is the same key and body: the same transaction, nothing booked twice.
    assert_eq!(s(&booked(bank(&k, &transfer())), "txId"), s(&tx, "txId"));
    assert_eq!(k.rows(&key), 1);
    assert_eq!(k.bal(&available(PAYER)), "87.5");
    assert_eq!(k.bal(&available(PAYEE)), "12.5");

    // Held, then released whole: the pot fills and empties, the recipient's available comes back.
    let held = booked(bank(&k, &received("payReceivedHold", HOLD, &[])));
    assert_eq!(s(&held, "idempotencyKey"), format!("pay.recv.hold:{HOLD}"));
    assert_eq!(k.bal(&available(PAYEE)), "0");
    assert_eq!(k.bal(&pot(PAYEE, HOLD)), "12.5");
    let whole = [("heldAmount", Json::str("12.5"))];
    let released = booked(bank(&k, &received("payReceivedRelease", HOLD, &whole)));
    assert_eq!(
        s(&released, "idempotencyKey"),
        format!("pay.recv.release:{HOLD}")
    );
    assert_eq!(k.bal(&pot(PAYEE, HOLD)), "0");
    assert_eq!(k.bal(&available(PAYEE)), "12.5");
    // One outcome per hold: a return after the release finds the pot empty.
    let returned = [
        ("heldAmount", Json::str("12.5")),
        ("payerUserId", Json::str(PAYER)),
    ];
    let (status, refused) = bank(&k, &received("payReceivedReturn", HOLD, &returned));
    assert_eq!(
        (status, code(&refused).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS))
    );
    assert_eq!(k.rows(&format!("pay.recv.return:{HOLD}")), 0);

    // A second hold, returned to the payer by a ruling.
    booked(bank(&k, &received("payReceivedHold", SECOND_HOLD, &[])));
    let back = booked(bank(
        &k,
        &received("payReceivedReturn", SECOND_HOLD, &returned),
    ));
    assert_eq!(
        s(&back, "idempotencyKey"),
        format!("pay.recv.return:{SECOND_HOLD}")
    );
    assert_eq!(k.bal(&pot(PAYEE, SECOND_HOLD)), "0");
    assert_eq!(k.bal(&available(PAYEE)), "0");
    assert_eq!(k.bal(&available(PAYER)), "100");
}

#[test]
fn bank_a_partial_release_is_refused_before_the_book_and_nothing_is_booked() {
    let Some((_db, k)) = bank_door(true) else {
        return;
    };
    booked(bank(&k, &transfer()));
    booked(bank(&k, &received("payReceivedHold", HOLD, &[])));
    let part = received(
        "payReceivedRelease",
        HOLD,
        &[("heldAmount", Json::str("20"))],
    );
    let (status, refused) = bank(&k, &part);
    assert_eq!(
        (status, code(&refused).as_deref()),
        (400, Some(POST_RECIPE_INPUT_INVALID))
    );
    assert_eq!(k.rows(&format!("pay.recv.release:{HOLD}")), 0);
    assert_eq!(k.bal(&pot(PAYEE, HOLD)), "12.5");
}

#[test]
fn bank_with_the_custody_layer_off_a_transfer_between_customers_is_refused_412_and_nothing_is_booked()
 {
    let Some((_db, k)) = bank_door(false) else {
        return;
    };
    let (status, refused) = bank(&k, &transfer());
    assert_eq!(
        (status, code(&refused).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF))
    );
    assert_eq!(k.rows(&format!("bank.transfer.p2p:{TRANSFER}:0")), 0);
}

#[test]
fn bank_a_service_other_than_svc_bank_may_not_post_svc_banks_recipes_403_nothing_booked() {
    let Some((_db, k)) = bank_door(true) else {
        return;
    };
    for body in [transfer(), received("payReceivedHold", HOLD, &[])] {
        let (status, refused) = k.keyed("svc-academy", "/trpc/postRecipe", &body);
        assert_eq!(
            (status, code(&refused).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            refused.compact()
        );
    }
    assert_eq!(k.rows(&format!("bank.transfer.p2p:{TRANSFER}:0")), 0);
    assert_eq!(k.rows(&format!("pay.recv.hold:{HOLD}")), 0);
    assert_eq!(k.bal(&available(PAYER)), "100");
}

// ── svc-bank's earn pools ────────────────────────────────────────────────────────────────────────────────────────

const POOL: &str = "99999999-9999-4999-8999-999999999999";
const POSITION: &str = "aaaaaaaa-1111-4aaa-8aaa-aaaaaaaaaaaa";

fn usdc(owner_type: &str, owner_id: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str("USDC")),
        ("kind", Json::str("available")),
    ])
}

/// `earnPoolReserve(POOL, 'USDC')`.
fn reserve() -> Json {
    usdc("module", &format!("bank:earn:{POOL}"))
}

/// `houseFees('bank', 'USDC')`.
fn bank_fees() -> Json {
    usdc("house", "fees:bank")
}

/// `earnStakeAccount(PAYER, 'USDC', POSITION)`.
fn stake() -> Json {
    account(PAYER, "stake", Some(&format!("bank:earn:{POSITION}")))
}

/// The bank's own fee revenue holds `amount` USDC (no customer balance moves, so it books with the layer off too).
fn seed_bank_fees(k: &Kit, amount: &str) {
    k.engine(&Json::obj([
        ("idempotencyKey", Json::str("deposit:test:bank-fees")),
        ("module", Json::str("ledger")),
        ("reason", Json::str("deposit")),
        (
            "entries",
            Json::Array(vec![
                Json::obj([
                    ("account", usdc("treasury", "rail:crypto-native")),
                    ("direction", Json::str("credit")),
                    ("amount", Json::str(amount)),
                ]),
                Json::obj([
                    ("account", bank_fees()),
                    ("direction", Json::str("debit")),
                    ("amount", Json::str(amount)),
                ]),
            ]),
        ),
    ]));
}

fn position(recipe: &str, amount: &str) -> Json {
    call(
        recipe,
        Json::obj([
            ("positionId", Json::str(POSITION)),
            ("poolId", Json::str(POOL)),
            ("userId", Json::str(PAYER)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
        ]),
    )
}

fn fund(funding_id: &str, amount: &str) -> Json {
    call(
        "earnPoolFund",
        Json::obj([
            ("poolId", Json::str(POOL)),
            ("fundingId", Json::str(funding_id)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
        ]),
    )
}

fn interest(date: &str, payouts: &[(&str, &str)]) -> Json {
    call(
        "earnInterest",
        Json::obj([
            ("poolId", Json::str(POOL)),
            ("date", Json::str(date)),
            ("assetId", Json::str("USDC")),
            (
                "payouts",
                Json::Array(
                    payouts
                        .iter()
                        .map(|(user, amount)| {
                            Json::obj([
                                ("userId", Json::str(*user)),
                                ("amount", Json::str(*amount)),
                            ])
                        })
                        .collect(),
                ),
            ),
        ]),
    )
}

#[test]
fn bank_earn_funds_a_pool_opens_a_position_pays_a_day_and_closes_it_each_once_under_its_business_key()
 {
    let Some((_db, k)) = bank_door(true) else {
        return;
    };
    seed_bank_fees(&k, "10");

    // The pool's reserve is funded from the bank's own fee revenue; a retry is the same transaction.
    let fund_key = format!("bank.earn.fund:{POOL}:treasury-2026-11");
    let funded = booked(bank(&k, &fund("treasury-2026-11", "10")));
    assert_eq!(s(&funded, "idempotencyKey"), fund_key);
    assert_eq!(s(&funded, "reason"), "bank.earn.pool.funded");
    assert_eq!(
        s(&booked(bank(&k, &fund("treasury-2026-11", "10"))), "txId"),
        s(&funded, "txId")
    );
    assert_eq!(k.rows(&fund_key), 1);
    assert_eq!(k.bal(&bank_fees()), "0");
    assert_eq!(k.bal(&reserve()), "10");

    // A position: PAYER's available into PAYER's own stake pot for it.
    let deposit = booked(bank(&k, &position("earnDeposit", "40")));
    assert_eq!(
        s(&deposit, "idempotencyKey"),
        format!("bank.earn.deposit:{POSITION}")
    );
    assert_eq!(
        legs(&deposit),
        [
            ("credit".to_owned(), "40".to_owned()),
            ("debit".to_owned(), "40".to_owned())
        ]
    );
    assert_eq!(k.bal(&available(PAYER)), "60");
    assert_eq!(k.bal(&stake()), "40");

    // One day's interest for the pool: the reserve down by the total, each person up by theirs; once per pool and day.
    let day = interest("2026-11-22", &[(PAYER, "0.5"), (PAYEE, "0.25")]);
    let day_key = format!("bank.interest:{POOL}:2026-11-22");
    let paid = booked(bank(&k, &day));
    assert_eq!(s(&paid, "idempotencyKey"), day_key);
    assert_eq!(s(&paid, "reason"), "bank.earn.interest");
    assert_eq!(
        legs(&paid),
        [
            ("credit".to_owned(), "0.75".to_owned()),
            ("debit".to_owned(), "0.5".to_owned()),
            ("debit".to_owned(), "0.25".to_owned())
        ]
    );
    assert_eq!(s(&booked(bank(&k, &day)), "txId"), s(&paid, "txId"));
    assert_eq!(k.rows(&day_key), 1);
    // The same day paid differently is refused: the first accrual stands.
    let (status, refused) = bank(&k, &interest("2026-11-22", &[(PAYER, "1")]));
    assert_eq!(
        (status, code(&refused).as_deref()),
        (409, Some(IDEMPOTENCY_CONFLICT))
    );
    assert_eq!(k.bal(&reserve()), "9.25");
    assert_eq!(k.bal(&available(PAYER)), "60.5");
    assert_eq!(k.bal(&available(PAYEE)), "0.25");

    // A day the reserve cannot cover is refused by the book: interest is never minted.
    let (status, refused) = bank(&k, &interest("2026-11-23", &[(PAYER, "9.26")]));
    assert_eq!(
        (status, code(&refused).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS))
    );
    assert_eq!(k.rows(&format!("bank.interest:{POOL}:2026-11-23")), 0);
    assert_eq!(k.bal(&reserve()), "9.25");

    // The position closes: the principal back to available, the pot empty.
    let withdraw = booked(bank(&k, &position("earnWithdraw", "40")));
    assert_eq!(
        s(&withdraw, "idempotencyKey"),
        format!("bank.earn.withdraw:{POSITION}")
    );
    assert_eq!(k.bal(&stake()), "0");
    assert_eq!(k.bal(&available(PAYER)), "100.5");
}

#[test]
fn bank_earn_inputs_the_recipe_refuses_are_refused_before_the_book_and_nothing_is_booked() {
    let Some((_db, k)) = bank_door(true) else {
        return;
    };
    seed_bank_fees(&k, "10");
    booked(bank(&k, &fund("treasury-2026-11", "10")));
    for (body, key) in [
        (
            interest("2026-02-31", &[(PAYER, "1")]),
            format!("bank.interest:{POOL}:2026-02-31"),
        ),
        (
            interest("2026-11-22", &[]),
            format!("bank.interest:{POOL}:2026-11-22"),
        ),
        (
            interest("2026-11-22", &[(PAYER, "1"), (PAYEE, "0")]),
            format!("bank.interest:{POOL}:2026-11-22"),
        ),
        (
            position("earnDeposit", "0"),
            format!("bank.earn.deposit:{POSITION}"),
        ),
        (
            fund("treasury-2026-12", "0"),
            format!("bank.earn.fund:{POOL}:treasury-2026-12"),
        ),
    ] {
        let (status, refused) = bank(&k, &body);
        assert_eq!(
            (status, code(&refused).as_deref()),
            (400, Some(POST_RECIPE_INPUT_INVALID)),
            "{}",
            body.compact()
        );
        assert_eq!(k.rows(&key), 0);
    }
    assert_eq!(k.bal(&reserve()), "10");
    assert_eq!(k.bal(&available(PAYER)), "100");
}

#[test]
fn bank_earn_with_the_custody_layer_off_a_pool_is_funded_but_no_customer_balance_moves_412() {
    let Some((_db, k)) = bank_door(false) else {
        return;
    };
    seed_bank_fees(&k, "10");
    // The bank's own money moving into its own reserve touches no customer: it books at launch.
    booked(bank(&k, &fund("treasury-2026-11", "10")));
    assert_eq!(k.bal(&reserve()), "10");
    for (body, key) in [
        (
            position("earnDeposit", "1"),
            format!("bank.earn.deposit:{POSITION}"),
        ),
        (
            interest("2026-11-22", &[(PAYER, "1")]),
            format!("bank.interest:{POOL}:2026-11-22"),
        ),
    ] {
        let (status, refused) = bank(&k, &body);
        assert_eq!(
            (status, code(&refused).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            body.compact()
        );
        assert_eq!(k.rows(&key), 0);
    }
    assert_eq!(k.bal(&reserve()), "10");
}

#[test]
fn bank_earn_a_service_other_than_svc_bank_may_not_post_the_earn_recipes_403_nothing_booked() {
    let Some((_db, k)) = bank_door(true) else {
        return;
    };
    seed_bank_fees(&k, "10");
    for body in [
        fund("treasury-2026-11", "10"),
        position("earnDeposit", "1"),
        position("earnWithdraw", "1"),
        interest("2026-11-22", &[(PAYER, "1")]),
    ] {
        let (status, refused) = k.keyed("svc-academy", "/trpc/postRecipe", &body);
        assert_eq!(
            (status, code(&refused).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            refused.compact()
        );
    }
    assert_eq!(
        k.rows(&format!("bank.earn.fund:{POOL}:treasury-2026-11")),
        0
    );
    assert_eq!(k.bal(&bank_fees()), "10");
    assert_eq!(k.bal(&available(PAYER)), "100");
}

// ── svc-campaigns' rewards on the door ───────────────────────────────────────────────────────────────────────────

const CAMPAIGN: &str = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/// The door with svc-campaigns' own key, the custody layer off (as at launch), and the rewards engine holding `100` USDC.
fn campaigns_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-campaigns", "svc-academy"],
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
fn campaigns_funds_owes_and_reclaims_a_reward_and_locks_and_forfeits_another_each_once_with_the_custody_layer_off()
 {
    let Some((_db, k)) = campaigns_door() else {
        return;
    };
    let engine = usdc("house", "rewards-engine");
    let budget = usdc("module", &format!("campaigns:budget:{CAMPAIGN}"));
    let owed = usdc(
        "module",
        &format!("campaigns:owed:{}", reward_id().replace(':', ".")),
    );
    let fund = call(
        "campaignBudgetFund",
        Json::obj([
            ("campaignId", Json::str(CAMPAIGN)),
            ("decisionId", Json::str("claim-task-1")),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str("5")),
        ]),
    );
    let ceiling = Json::obj([
        ("perCampaign", Json::str("100")),
        ("total", Json::str("1000")),
    ]);
    booked(campaigns(&k, &fund));
    let first = booked(campaigns(&k, &owe(ceiling.clone())));
    // A retry of the same call is the same transaction.
    let again = booked(campaigns(&k, &owe(ceiling)));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("campaigns:owe:{}", reward_id())), 1);
    assert_eq!(
        (k.bal(&budget), k.bal(&owed)),
        ("0".to_owned(), "5".to_owned())
    );
    let reclaim = call(
        "rewardReclaim",
        Json::obj([
            ("campaignId", Json::str(CAMPAIGN)),
            ("rewardId", Json::str(reward_id())),
            ("caseId", Json::str(format!("risk-{USER}"))),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str("5")),
        ]),
    );
    booked(campaigns(&k, &reclaim));
    assert_eq!(
        (k.bal(&owed), k.bal(&engine)),
        ("0".to_owned(), "100".to_owned())
    );

    let key = format!("task:{CAMPAIGN}:{USER}:once");
    booked(campaigns(&k, &lock("campaignRewardLock", &key)));
    let pot = usdc(
        "module",
        &format!("campaigns:lock:{}", key.replace(':', ".")),
    );
    assert_eq!(k.bal(&pot), "3");
    booked(campaigns(&k, &lock("campaignRewardForfeit", &key)));
    assert_eq!(
        (k.bal(&pot), k.bal(&engine)),
        ("0".to_owned(), "100".to_owned())
    );
}

#[test]
fn campaigns_an_unlock_with_no_posted_lock_the_unset_ceiling_and_another_service_are_refused_before_the_book()
 {
    let Some((_db, k)) = campaigns_door() else {
        return;
    };
    // The lock binding reads the book on this door too: an outcome with no lock behind it books nothing.
    let unbound = format!("task:{CAMPAIGN}:{USER}:never-locked");
    let (status, body) = campaigns(&k, &lock("campaignRewardUnlock", &unbound));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.campaign_lock_unbound")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("campaigns:unlock:{unbound}")), 0);
    // An unset ceiling refuses with its own code, and nothing is owed.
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
    // svc-academy holds no grant for svc-campaigns' recipes.
    let (status, body) = k.keyed(
        "svc-academy",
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

// ── svc-p2p's escrow ─────────────────────────────────────────────────────────────────────────────────────────────

const TRADE: &str = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const P2P_SELLER: &str = "11111111-1111-4111-8111-111111111111";
const P2P_BUYER: &str = "33333333-3333-4333-8333-333333333333";

/// The door with svc-p2p's own key; with the custody layer on, the seller holds `40` USDT.
fn p2p_door(custody_on: bool) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-p2p", "svc-academy"],
            custody_on,
        },
    );
    if custody_on {
        k.engine(&Json::obj([
            ("idempotencyKey", Json::str("deposit:test:post-recipe-p2p")),
            ("module", Json::str("ledger")),
            ("reason", Json::str("deposit")),
            (
                "entries",
                Json::Array(vec![
                    Json::obj([
                        ("account", usdt("treasury", "rail:crypto-native", "")),
                        ("direction", Json::str("credit")),
                        ("amount", Json::str("40")),
                    ]),
                    Json::obj([
                        ("account", usdt("user", P2P_SELLER, "")),
                        ("direction", Json::str("debit")),
                        ("amount", Json::str("40")),
                    ]),
                ]),
            ),
        ]));
    }
    Some((db, k))
}

/// A USDT account: `available`, or the trade's own `escrow` pot when `purpose` names it.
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

fn escrow(recipe: &str, amount: &str, extra: Option<(&str, Json)>) -> Json {
    let mut input = vec![
        ("tradeId", Json::str(TRADE)),
        ("sellerId", Json::str(P2P_SELLER)),
        ("buyerId", Json::str(P2P_BUYER)),
        ("assetId", Json::str("USDT")),
        ("amount", Json::str(amount)),
    ];
    input.extend(extra);
    call(
        recipe,
        Json::Object(input.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

fn p2p(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-p2p", "/trpc/postRecipe", body)
}

#[test]
fn p2p_locks_and_releases_a_trade_once_with_the_fee_and_refuses_a_lock_short_of_funds_with_the_body_svc_p2p_reads()
 {
    let Some((_db, k)) = p2p_door(true) else {
        return;
    };
    let pot = usdt("user", P2P_SELLER, &format!("trade:{TRADE}"));
    // A lock above what the seller holds: a definite funds refusal, with every field svc-p2p's client checks before it
    // voids the trade (`definitiveFundsRefusal`), and nothing booked.
    let (status, body) = p2p(&k, &escrow("escrowLock", "100", None));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    for field in [
        "message",
        "accountId",
        "assetId",
        "requested",
        "availableBalance",
    ] {
        assert!(
            matches!(body.get(field), Some(Json::String(_))),
            "{field} in {}",
            body.compact()
        );
    }
    assert_eq!(
        (s(&body, "requested"), s(&body, "availableBalance")),
        ("100".to_owned(), "40".to_owned())
    );
    assert_eq!(k.rows(&format!("p2p.escrow.lock:{TRADE}")), 0);
    // The lock the seller can cover books once; a retry is the same transaction.
    let lock = escrow("escrowLock", "40", None);
    let first = booked(p2p(&k, &lock));
    let again = booked(p2p(&k, &lock));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("p2p.escrow.lock:{TRADE}")), 1);
    assert_eq!(k.bal(&pot), "40");
    // The release pays the buyer the pot less 30 bps, rounded up for the house.
    let release = escrow("escrowRelease", "40", Some(("feeBps", Json::int(30))));
    booked(p2p(&k, &release));
    booked(p2p(&k, &release));
    assert_eq!(k.rows(&format!("p2p.escrow.release:{TRADE}")), 1);
    assert_eq!(
        (
            k.bal(&pot),
            k.bal(&usdt("user", P2P_BUYER, "")),
            k.bal(&usdt("house", "fees:p2p", "")),
            k.bal(&usdt("user", P2P_SELLER, "")),
        ),
        (
            "0".to_owned(),
            "39.88".to_owned(),
            "0.12".to_owned(),
            "0".to_owned()
        )
    );
    // A machine refund reason is refused before the book.
    let (status, body) = p2p(
        &k,
        &escrow(
            "escrowRefund",
            "40",
            Some(("resolution", Json::str("system:p2p-backstop"))),
        ),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(POST_RECIPE_INPUT_INVALID)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("p2p.escrow.refund:{TRADE}")), 0);
    // svc-academy holds no grant for svc-p2p's escrow.
    let (status, body) = k.keyed(
        "svc-academy",
        "/trpc/postRecipe",
        &escrow("escrowRefund", "40", Some(("resolution", Json::str("x")))),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn p2p_escrow_moves_a_customer_balance_so_the_custody_layer_off_refuses_it_and_nothing_is_booked() {
    let Some((_db, k)) = p2p_door(false) else {
        return;
    };
    let (status, body) = p2p(&k, &escrow("escrowLock", "40", None));
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("p2p.escrow.lock:{TRADE}")), 0);
}

// ── svc-market's purchases ───────────────────────────────────────────────────────────────────────────────────────

const PURCHASE: &str = "12121212-1212-4212-8212-121212121212";
const HELD_PURCHASE: &str = "56565656-5656-4656-8656-565656565656";
const LISTING: &str = "34343434-3434-4434-8434-343434343434";
const MARKET_BUYER: &str = "11111111-1111-4111-8111-111111111111";
const MARKET_SELLER: &str = "33333333-3333-4333-8333-333333333333";

/// The door with svc-market's own key; with the custody layer on, the buyer holds `40` USDT.
fn market_door(custody_on: bool) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-market", "svc-p2p"],
            custody_on,
        },
    );
    if custody_on {
        k.engine(&Json::obj([
            (
                "idempotencyKey",
                Json::str("deposit:test:post-recipe-market"),
            ),
            ("module", Json::str("ledger")),
            ("reason", Json::str("deposit")),
            (
                "entries",
                Json::Array(vec![
                    Json::obj([
                        ("account", usdt("treasury", "rail:crypto-native", "")),
                        ("direction", Json::str("credit")),
                        ("amount", Json::str("40")),
                    ]),
                    Json::obj([
                        ("account", usdt("user", MARKET_BUYER, "")),
                        ("direction", Json::str("debit")),
                        ("amount", Json::str("40")),
                    ]),
                ]),
            ),
        ]));
    }
    Some((db, k))
}

/// A market recipe's call for one purchase of the listing by the buyer, in USDT, with the recipe's own fields.
fn market_call(recipe: &str, purchase: &str, fields: &[(&str, Json)]) -> Json {
    let mut input = vec![
        ("purchaseId", Json::str(purchase)),
        ("listingId", Json::str(LISTING)),
        ("buyerId", Json::str(MARKET_BUYER)),
        ("assetId", Json::str("USDT")),
    ];
    input.extend(fields.iter().cloned());
    call(
        recipe,
        Json::Object(input.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

fn market(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-market", "/trpc/postRecipe", body)
}

#[test]
fn market_a_sale_and_a_held_purchase_book_once_with_the_commission_rounded_down_and_a_release_leaving_a_remainder_is_refused()
 {
    let Some((_db, k)) = market_door(true) else {
        return;
    };
    let buyer = usdt("user", MARKET_BUYER, "");
    let seller = usdt("user", MARKET_SELLER, "");
    let house = usdt("house", "fees:market", "");
    // A sale above what the buyer holds is refused for funds, and nothing is booked.
    let sale = |price: &str| {
        market_call(
            "marketPurchase",
            PURCHASE,
            &[
                ("vendorUserId", Json::str(MARKET_SELLER)),
                ("price", Json::str(price)),
                ("commissionBps", Json::int(333)),
            ],
        )
    };
    let (status, body) = market(&k, &sale("100"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("market.purchase:{PURCHASE}")), 0);
    // 15 at 333 bps: the commission 0.4995 goes to the house, 14.5005 to the seller; a retry is the same transaction.
    let first = booked(market(&k, &sale("15")));
    let again = booked(market(&k, &sale("15")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("market.purchase:{PURCHASE}")), 1);
    assert_eq!(
        (k.bal(&buyer), k.bal(&seller), k.bal(&house)),
        ("25".to_owned(), "14.5005".to_owned(), "0.4995".to_owned())
    );
    // A held purchase: 25 into its own pot, once.
    let pot = usdt(
        "user",
        MARKET_BUYER,
        &format!("market:purchase:{HELD_PURCHASE}"),
    );
    let hold = market_call(
        "marketPurchaseHold",
        HELD_PURCHASE,
        &[("amount", Json::str("25"))],
    );
    booked(market(&k, &hold));
    booked(market(&k, &hold));
    assert_eq!(k.rows(&format!("market:hold:{HELD_PURCHASE}")), 1);
    assert_eq!(
        (k.bal(&buyer), k.bal(&pot)),
        ("0".to_owned(), "25".to_owned())
    );
    // A release that would leave part of the pot behind is refused before the book.
    let release = |amount: &str| {
        market_call(
            "marketPurchaseRelease",
            HELD_PURCHASE,
            &[
                ("amount", Json::str(amount)),
                ("heldAmount", Json::str("25")),
                ("refundedAmount", Json::str("0")),
                ("vendorUserId", Json::str(MARKET_SELLER)),
                ("commissionBps", Json::int(500)),
            ],
        )
    };
    let (status, body) = market(&k, &release("24"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(POST_RECIPE_INPUT_INVALID)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("market:release:{HELD_PURCHASE}")), 0);
    // The whole pot: 1.25 to the house at 500 bps, 23.75 to the seller, once.
    booked(market(&k, &release("25")));
    booked(market(&k, &release("25")));
    assert_eq!(k.rows(&format!("market:release:{HELD_PURCHASE}")), 1);
    assert_eq!(
        (k.bal(&pot), k.bal(&seller), k.bal(&house)),
        ("0".to_owned(), "38.2505".to_owned(), "1.7495".to_owned())
    );
    // A refund of an emptied pot is refused by the book; svc-p2p holds no grant for svc-market's purchases.
    let refund = market_call(
        "marketPurchaseRefund",
        HELD_PURCHASE,
        &[("amount", Json::str("25")), ("refundNo", Json::int(1))],
    );
    let (status, body) = market(&k, &refund);
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("market:refund:{HELD_PURCHASE}:1")), 0);
    let (status, body) = k.keyed("svc-p2p", "/trpc/postRecipe", &refund);
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn market_a_held_purchase_refunded_inside_its_window_goes_back_to_the_buyer_once() {
    let Some((_db, k)) = market_door(true) else {
        return;
    };
    let pot = usdt(
        "user",
        MARKET_BUYER,
        &format!("market:purchase:{HELD_PURCHASE}"),
    );
    booked(market(
        &k,
        &market_call(
            "marketPurchaseHold",
            HELD_PURCHASE,
            &[("amount", Json::str("25"))],
        ),
    ));
    let refund = market_call(
        "marketPurchaseRefund",
        HELD_PURCHASE,
        &[("amount", Json::str("25")), ("refundNo", Json::int(1))],
    );
    let first = booked(market(&k, &refund));
    let again = booked(market(&k, &refund));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("market:refund:{HELD_PURCHASE}:1")), 1);
    assert_eq!(
        (k.bal(&pot), k.bal(&usdt("user", MARKET_BUYER, ""))),
        ("0".to_owned(), "40".to_owned())
    );
}

#[test]
fn market_a_purchase_moves_a_customer_balance_so_the_custody_layer_off_refuses_it_and_nothing_is_booked()
 {
    let Some((_db, k)) = market_door(false) else {
        return;
    };
    let (status, body) = market(
        &k,
        &market_call(
            "marketPurchaseHold",
            HELD_PURCHASE,
            &[("amount", Json::str("25"))],
        ),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("market:hold:{HELD_PURCHASE}")), 0);
}

// ── svc-trade's builder fees and own-funds sweep ─────────────────────────────────────────────────────────────────────

const TRADE_USER: &str = "11111111-1111-4111-8111-111111111111";
const SWEEP_TX: &str = "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd";

/// The door with svc-trade's own key, the custody layer off: these recipes move only our own money.
fn trade_door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-trade", "svc-market"],
            custody_on: false,
        },
    );
    Some((db, k))
}

fn trade(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-trade", "/trpc/postRecipe", body)
}

/// One `ownFundsMove` from our builder account at the venue to our wallet, of `arrived`, with the venue's fee `fee`.
fn sweep(arrived: &str, fee: &str) -> Json {
    call(
        "ownFundsMove",
        Json::obj([
            (
                "from",
                Json::obj([
                    ("kind", Json::str("venue-builder-account")),
                    ("venueId", Json::str("test-venue-sim")),
                ]),
            ),
            (
                "to",
                Json::obj([
                    ("kind", Json::str("treasury-wallet")),
                    ("walletId", Json::str("arbitrum:ops")),
                ]),
            ),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(arrived)),
            ("reference", Json::str(SWEEP_TX)),
            (
                "costs",
                Json::Array(vec![Json::obj([
                    ("kind", Json::str("venue-withdrawal-fee")),
                    ("paidTo", Json::str("test-venue-sim")),
                    ("amount", Json::str(fee)),
                ])]),
            ),
        ]),
    )
}

#[test]
fn trade_a_builder_fee_earned_collected_and_swept_books_once_each_with_the_custody_layer_off() {
    let Some((_db, k)) = trade_door() else {
        return;
    };
    let house = usdt("house", "fees:builder", "");
    let owed = usdt("treasury", "venue-builder-fee:test-venue-sim", "");
    let builder = usdt("treasury", "venue-builder-account:test-venue-sim", "");
    let wallet = usdt("treasury", "treasury-wallet:arbitrum:ops", "");
    let fee_paid = usdt(
        "treasury",
        "own-funds-cost:venue-withdrawal-fee:test-venue-sim",
        "",
    );
    // Earned on one venue fill: house builder-fee revenue up, what the venue owes us down; a retry is the same transaction.
    let earn = call(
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
    );
    let first = booked(trade(&k, &earn));
    let again = booked(trade(&k, &earn));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    let earn_key = "builder-fee:test-venue-sim:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:9001";
    assert_eq!(k.rows(earn_key), 1);
    assert_eq!(
        (k.bal(&house), k.bal(&owed)),
        ("10.25".to_owned(), "-10.25".to_owned())
    );
    // Collected: one claim the venue paid us; the receivable is back to zero and our builder account holds it.
    let claim = call(
        "builderFeeReceive",
        Json::obj([
            ("venueId", Json::str("test-venue-sim")),
            ("claimId", Json::str("claim-1")),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str("10.25")),
        ]),
    );
    booked(trade(&k, &claim));
    booked(trade(&k, &claim));
    assert_eq!(k.rows("builder-fee-payout:test-venue-sim:claim-1"), 1);
    assert_eq!(
        (k.bal(&owed), k.bal(&builder)),
        ("0".to_owned(), "-10.25".to_owned())
    );
    // A sweep of more than the builder account holds is refused by the book, and nothing is booked.
    let key = format!("own-funds-move:venue-builder-account:test-venue-sim:USDT:{SWEEP_TX}");
    let (status, body) = trade(&k, &sweep("10", "1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&key), 0);
    // The sweep as the venue paid it: 10 arrived and 0.25 was the venue's fee; the builder account is empty, once.
    let first = booked(trade(&k, &sweep("10", "0.25")));
    let again = booked(trade(&k, &sweep("10", "0.25")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&key), 1);
    assert_eq!(
        (k.bal(&builder), k.bal(&wallet), k.bal(&fee_paid)),
        ("0".to_owned(), "-10".to_owned(), "-0.25".to_owned())
    );
    // svc-market holds no grant for svc-trade's builder fees.
    let (status, body) = k.keyed("svc-market", "/trpc/postRecipe", &claim);
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

/// `feeShareOwe` of `amount` on venue fill `fill` for the lead, at `bps` (`None`: the owner's rate unset), of a builder fee of
/// `fee`.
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
    // Our builder fee of 10.25 on a copied fill, earned and collected (as `trade_a_builder_fee_...` books it).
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
    // More than the claim collected is refused with the fee share's own code, and nothing is booked.
    let (status, body) = trade(&k, &fund("10.250000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.fee_share_over_claim")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(fund_key), 0);
    // The claim's set-aside for the lead's share books once: revenue down, the venue's budget up; a retry is the same transaction.
    let first = booked(trade(&k, &fund("2.05")));
    let again = booked(trade(&k, &fund("2.05")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(fund_key), 1);
    assert_eq!(
        (k.bal(&house), k.bal(&budget)),
        ("8.2".to_owned(), "2.05".to_owned())
    );
    // While the owner's rate is unset nothing is owed, with its own code.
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
    // One unit past the rate's share of the fee is refused with its own code.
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
    // The share at the rate exactly books once: the budget back to zero, what we owe the lead up.
    let first = booked(trade(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")));
    let again = booked(trade(&k, &owe_share("9001", "10.25", Some(2000.0), "2.05")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&owe_key), 1);
    assert_eq!(
        (k.bal(&budget), k.bal(&owed)),
        ("0".to_owned(), "2.05".to_owned())
    );
    // A share the budget cannot cover is refused by the book, and nothing is booked.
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
    // svc-market holds no grant for svc-trade's fee shares.
    let (status, body) = k.keyed("svc-market", "/trpc/postRecipe", &fund("2.05"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

// ── svc-trade's house-maker quotes (OTC and the market maker's seed book) ───────────────────────────────────────────

const QUOTE_TAKER: &str = "22222222-2222-4222-8222-222222222222";
const TAKER_ORDER: &str = "0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";
const MM_ORDER: &str = "1a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";
const MM_ORDER_2: &str = "3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";
const QUOTE_FILL: &str = "2a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";

/// An account in any asset: `available`, or a `hold` for one order when `order` names it.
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

/// Money into `to` from a rail, booked on the engine as the test's own setup.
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

/// The door with svc-trade's own key and the custody layer as given.
fn quote_door(custody_on: bool) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-trade", "svc-market"],
            custody_on,
        },
    );
    Some((db, k))
}

fn mm_hold(order: &str, amount: &str) -> Json {
    call(
        "marketMakerOrderHold",
        Json::obj([
            ("orderId", Json::str(order)),
            ("assetId", Json::str("BTC")),
            ("amount", Json::str(amount)),
        ]),
    )
}

fn customer_hold(amount: &str) -> Json {
    call(
        "orderHold",
        Json::obj([
            ("orderId", Json::str(TAKER_ORDER)),
            ("userId", Json::str(QUOTE_TAKER)),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn trade_a_house_maker_quote_holds_both_sides_fills_once_and_a_seed_hold_is_released_once() {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let taker_usdt = quote_account("user", QUOTE_TAKER, "USDT", "");
    let taker_btc = quote_account("user", QUOTE_TAKER, "BTC", "");
    let taker_hold = quote_account("user", QUOTE_TAKER, "USDT", TAKER_ORDER);
    let mm_btc = quote_account("house", "market-maker", "BTC", "");
    let mm_usdt = quote_account("house", "market-maker", "USDT", "");
    let mm_hold_1 = quote_account("house", "market-maker", "BTC", MM_ORDER);
    let mm_hold_2 = quote_account("house", "market-maker", "BTC", MM_ORDER_2);
    seed_quote(
        &k,
        "deposit:test:quote-taker",
        taker_usdt.clone(),
        "USDT",
        "100",
    );
    seed_quote(
        &k,
        "deposit:test:quote-house",
        mm_btc.clone(),
        "BTC",
        "0.002",
    );
    // The house holds its side first (OTC's order): once, a retry the same transaction.
    let first = booked(trade(&k, &mm_hold(MM_ORDER, "0.001")));
    let again = booked(trade(&k, &mm_hold(MM_ORDER, "0.001")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("order.hold.mm:{MM_ORDER}")), 1);
    assert_eq!(
        (k.bal(&mm_btc), k.bal(&mm_hold_1)),
        ("0.001".to_owned(), "0.001".to_owned())
    );
    // A customer hold past what they hold is refused by the book, and nothing is booked.
    let (status, body) = trade(&k, &customer_hold("100.000000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("order.hold:{TAKER_ORDER}")), 0);
    // The customer's side books once.
    booked(trade(&k, &customer_hold("100")));
    assert_eq!(
        (k.bal(&taker_usdt), k.bal(&taker_hold)),
        ("0".to_owned(), "100".to_owned())
    );
    // The fill: both holds emptied, the customer's BTC and the house's USDT up, no fee legs at zero bps; a retry books
    // nothing twice.
    let fill = call(
        "marketMakerMakerFill",
        Json::obj([
            ("fillId", Json::str(QUOTE_FILL)),
            ("takerId", Json::str(QUOTE_TAKER)),
            ("makerOrderId", Json::str(MM_ORDER)),
            ("takerOrderId", Json::str(TAKER_ORDER)),
            ("baseAsset", Json::str("BTC")),
            ("quoteAsset", Json::str("USDT")),
            ("qty", Json::str("0.001")),
            ("quoteAmount", Json::str("100")),
            ("takerSide", Json::str("buy")),
            ("makerFeeBps", Json::Number(0.0)),
            ("takerFeeBps", Json::Number(0.0)),
        ]),
    );
    let first = booked(trade(&k, &fill));
    let again = booked(trade(&k, &fill));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(legs(&first).len(), 4);
    assert_eq!(k.rows(&format!("trade.fill.mm-maker:{QUOTE_FILL}")), 1);
    assert_eq!(
        (
            k.bal(&taker_hold),
            k.bal(&mm_hold_1),
            k.bal(&taker_btc),
            k.bal(&mm_usdt)
        ),
        (
            "0".to_owned(),
            "0".to_owned(),
            "0.001".to_owned(),
            "100".to_owned()
        )
    );
    // A seed hold past the house's inventory is refused, and nothing is booked.
    let (status, body) = trade(&k, &mm_hold(MM_ORDER_2, "0.002"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("order.hold.mm:{MM_ORDER_2}")), 0);
    // A seed hold the engine rejected is released once, under its sequence.
    booked(trade(&k, &mm_hold(MM_ORDER_2, "0.001")));
    let release = call(
        "marketMakerOrderHoldRelease",
        Json::obj([
            ("orderId", Json::str(MM_ORDER_2)),
            ("assetId", Json::str("BTC")),
            ("amount", Json::str("0.001")),
            ("sequence", Json::Number(0.0)),
        ]),
    );
    let first = booked(trade(&k, &release));
    let again = booked(trade(&k, &release));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("order.release.mm:{MM_ORDER_2}:0")), 1);
    assert_eq!(
        (k.bal(&mm_btc), k.bal(&mm_hold_2)),
        ("0.001".to_owned(), "0".to_owned())
    );
    // svc-market holds no grant for svc-trade's quotes.
    let (status, body) = k.keyed(
        "svc-market",
        "/trpc/postRecipe",
        &mm_hold(MM_ORDER_2, "0.001"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn trade_a_house_maker_quote_with_the_custody_layer_off_holds_the_house_side_and_refuses_the_customer_side()
 {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    seed_quote(
        &k,
        "deposit:test:quote-house",
        quote_account("house", "market-maker", "BTC", ""),
        "BTC",
        "0.001",
    );
    // The house's own inventory moves with the layer off.
    booked(trade(&k, &mm_hold(MM_ORDER, "0.001")));
    // The customer's hold moves a customer balance: refused 412, nothing booked.
    let (status, body) = trade(&k, &customer_hold("100"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("order.hold:{TAKER_ORDER}")), 0);
}

fn customer_hold_release(amount: &str) -> Json {
    call(
        "orderHoldRelease",
        Json::obj([
            ("orderId", Json::str(TAKER_ORDER)),
            ("userId", Json::str(QUOTE_TAKER)),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(amount)),
            ("sequence", Json::Number(0.0)),
        ]),
    )
}

#[test]
fn trade_a_convert_the_house_cannot_cover_releases_the_customer_hold_once() {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let taker_usdt = quote_account("user", QUOTE_TAKER, "USDT", "");
    let taker_hold = quote_account("user", QUOTE_TAKER, "USDT", TAKER_ORDER);
    seed_quote(
        &k,
        "deposit:test:quote-taker",
        taker_usdt.clone(),
        "USDT",
        "100",
    );
    // Convert holds the customer's side first, then the house's: the house holds no BTC, so its hold is refused.
    booked(trade(&k, &customer_hold("100")));
    let (status, body) = trade(&k, &mm_hold(MM_ORDER, "0.001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("order.hold.mm:{MM_ORDER}")), 0);
    // A release past what the hold holds is refused, and nothing is booked.
    let (status, body) = trade(&k, &customer_hold_release("100.000000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("order.release:{TAKER_ORDER}:0")), 0);
    // The customer's hold goes back once; a retry is the same transaction.
    let first = booked(trade(&k, &customer_hold_release("100")));
    let again = booked(trade(&k, &customer_hold_release("100")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("order.release:{TAKER_ORDER}:0")), 1);
    assert_eq!(
        (k.bal(&taker_usdt), k.bal(&taker_hold)),
        ("100".to_owned(), "0".to_owned())
    );
    // svc-market holds no grant for Convert's release.
    let (status, body) = k.keyed(
        "svc-market",
        "/trpc/postRecipe",
        &customer_hold_release("100"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn trade_a_convert_release_with_the_custody_layer_off_is_refused() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    // The release moves a customer balance: refused 412, nothing booked.
    let (status, body) = trade(&k, &customer_hold_release("100"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("order.release:{TAKER_ORDER}:0")), 0);
}

/// `futuresInsuranceTopup` of `amount` USDT under the operator's request id `topup-1`.
fn insurance_topup(amount: &str) -> Json {
    call(
        "futuresInsuranceTopup",
        Json::obj([
            ("topupId", Json::str("topup-1")),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn trade_a_insurance_topup_books_once_from_trade_fees_with_the_custody_layer_off_and_a_short_pot_is_refused()
 {
    let Some((_db, k)) = trade_door() else {
        return;
    };
    let fees = usdt("house", "fees:trade", "");
    let fund = usdt("house", "insurance-fund", "");
    seed_quote(&k, "deposit:test:trade-fees", fees.clone(), "USDT", "200");
    let key = "futures.insurance.topup:topup-1";
    // More than the trade fee pot holds is refused by the book, and nothing is booked.
    let (status, body) = trade(&k, &insurance_topup("200.000000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(key), 0);
    // Our own money only, so it books with the custody layer off: once, a retry the same transaction.
    let first = booked(trade(&k, &insurance_topup("80")));
    let again = booked(trade(&k, &insurance_topup("80")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(key), 1);
    assert_eq!(
        (k.bal(&fees), k.bal(&fund)),
        ("120".to_owned(), "80".to_owned())
    );
    // svc-market holds no grant for it.
    let (status, body) = market(&k, &insurance_topup("1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

const PROFIT_ID: &str = "close-7f3c:profit";

/// `futuresRealizeProfit` of `amount` USDT to `TRADE_USER` under the profit id `close-7f3c:profit`.
fn futures_profit(amount: &str) -> Json {
    call(
        "futuresRealizeProfit",
        Json::obj([
            ("profitId", Json::str(PROFIT_ID)),
            (
                "positionId",
                Json::str("3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d"),
            ),
            ("userId", Json::str(TRADE_USER)),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn trade_a_futures_profit_is_paid_from_the_clearing_pot_once_and_a_short_pot_is_refused() {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let pot = usdt("house", "futures-loss", "");
    let winner = usdt("user", TRADE_USER, "");
    seed_quote(&k, "deposit:test:futures-loss", pot.clone(), "USDT", "50");
    let key = format!("futures.profit:{PROFIT_ID}");
    // More than the clearing pot holds is refused by the book, and nothing is booked: svc-trade owes it instead.
    let (status, body) = trade(&k, &futures_profit("50.000000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&key), 0);
    // The payout books once; the payout tick's retry under the same key is the same transaction.
    let first = booked(trade(&k, &futures_profit("42.5")));
    let again = booked(trade(&k, &futures_profit("42.5")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&key), 1);
    assert_eq!(
        (k.bal(&pot), k.bal(&winner)),
        ("7.5".to_owned(), "42.5".to_owned())
    );
    // svc-market holds no grant for it.
    let (status, body) = market(&k, &futures_profit("1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn trade_a_futures_profit_with_the_custody_layer_off_is_refused() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    // The payout moves a customer balance: refused 412, nothing booked.
    let (status, body) = trade(&k, &futures_profit("1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("futures.profit:{PROFIT_ID}")), 0);
}

const CLOSE_POSITION: &str = "3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";
const CLOSE_ROOT: &str = "fill:BTC-PERP:7:3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";

/// `TRADE_USER`'s margin pot for `CLOSE_POSITION`: `collateral`, purpose `position:<id>`.
fn position_pot() -> Json {
    Json::obj([
        ("ownerType", Json::str("user")),
        ("ownerId", Json::str(TRADE_USER)),
        ("assetId", Json::str("USDT")),
        ("kind", Json::str("collateral")),
        ("purpose", Json::str(format!("position:{CLOSE_POSITION}"))),
    ])
}

/// `futuresRealizeLoss` of `fromMargin` and `fromInsurance` USDT on `CLOSE_POSITION`, under `<CLOSE_ROOT>:loss`.
fn futures_loss(from_margin: &str, from_insurance: &str) -> Json {
    call(
        "futuresRealizeLoss",
        Json::obj([
            ("lossId", Json::str(format!("{CLOSE_ROOT}:loss"))),
            ("positionId", Json::str(CLOSE_POSITION)),
            ("userId", Json::str(TRADE_USER)),
            ("assetId", Json::str("USDT")),
            ("fromMargin", Json::str(from_margin)),
            ("fromInsurance", Json::str(from_insurance)),
        ]),
    )
}

/// `futuresMarginRelease` of `amount` USDT with the closing fee `fee` on `CLOSE_POSITION`, under `<CLOSE_ROOT>:release`.
fn futures_release(amount: &str, fee: &str) -> Json {
    call(
        "futuresMarginRelease",
        Json::obj([
            ("releaseId", Json::str(format!("{CLOSE_ROOT}:release"))),
            ("positionId", Json::str(CLOSE_POSITION)),
            ("userId", Json::str(TRADE_USER)),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(amount)),
            ("fee", Json::str(fee)),
        ]),
    )
}

#[test]
fn trade_a_futures_close_legs_book_once_and_a_short_pot_or_fund_is_refused() {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let pot = position_pot();
    let fund = usdt("house", "insurance-fund", "");
    let clearing = usdt("house", "futures-loss", "");
    let owner = usdt("user", TRADE_USER, "");
    let fees = usdt("house", "fees:trade", "");
    // The owner's 100 locked into the position's pot, as `futuresMarginLock` books it.
    seed_quote(
        &k,
        "deposit:test:position-owner",
        owner.clone(),
        "USDT",
        "100",
    );
    k.engine(&Json::obj([
        ("idempotencyKey", Json::str("futures.margin.lock:test")),
        ("module", Json::str("trade")),
        ("reason", Json::str("futures.margin.lock")),
        (
            "entries",
            Json::Array(vec![
                Json::obj([
                    ("account", owner.clone()),
                    ("direction", Json::str("credit")),
                    ("amount", Json::str("100")),
                ]),
                Json::obj([
                    ("account", pot.clone()),
                    ("direction", Json::str("debit")),
                    ("amount", Json::str("100")),
                ]),
            ]),
        ),
    ]));
    seed_quote(&k, "deposit:test:insurance-fund", fund.clone(), "USDT", "5");
    let loss_key = format!("futures.loss:{CLOSE_ROOT}:loss");
    let release_key = format!("futures.margin.release:{CLOSE_POSITION}:{CLOSE_ROOT}:release");
    // A draw past what the insurance fund holds is refused by the book, and nothing is booked.
    let (status, body) = trade(&k, &futures_loss("60", "10"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&loss_key), 0);
    // The loss books once; the retry under the same key is the same transaction.
    let first = booked(trade(&k, &futures_loss("60", "2.5")));
    let again = booked(trade(&k, &futures_loss("60", "2.5")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&loss_key), 1);
    // A release past what the margin pot still holds is refused, and nothing is booked.
    let (status, body) = trade(&k, &futures_release("39.75", "0.250000000000000001"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&release_key), 0);
    // The rest of the pot goes back to its owner and the closing fee to `trade`'s fee pot, once.
    let first = booked(trade(&k, &futures_release("39.75", "0.25")));
    let again = booked(trade(&k, &futures_release("39.75", "0.25")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&release_key), 1);
    assert_eq!(
        (
            k.bal(&pot),
            k.bal(&fund),
            k.bal(&clearing),
            k.bal(&owner),
            k.bal(&fees)
        ),
        (
            "0".to_owned(),
            "2.5".to_owned(),
            "62.5".to_owned(),
            "39.75".to_owned(),
            "0.25".to_owned()
        )
    );
    // svc-market holds no grant for either.
    for body in [futures_loss("1", "0"), futures_release("1", "0")] {
        let (status, body) = market(&k, &body);
        assert_eq!(
            (status, code(&body).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            body.compact()
        );
    }
}

#[test]
fn trade_a_futures_close_legs_with_the_custody_layer_off_are_refused() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    // Both move a customer's margin pot: refused 412, nothing booked.
    for (body, key) in [
        (
            futures_loss("1", "0"),
            format!("futures.loss:{CLOSE_ROOT}:loss"),
        ),
        (
            futures_release("1", "0"),
            format!("futures.margin.release:{CLOSE_POSITION}:{CLOSE_ROOT}:release"),
        ),
    ] {
        let (status, body) = trade(&k, &body);
        assert_eq!(
            (status, code(&body).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            body.compact()
        );
        assert_eq!(k.rows(&key), 0);
    }
}

const MARGIN_ORDER: &str = "4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";
const MARGIN_FILL: &str =
    "4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d:7:3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";

/// `TRADE_USER`'s hold for `MARGIN_ORDER`: `hold`, purpose `futures-order:<id>`.
fn order_margin_pot() -> Json {
    Json::obj([
        ("ownerType", Json::str("user")),
        ("ownerId", Json::str(TRADE_USER)),
        ("assetId", Json::str("USDT")),
        ("kind", Json::str("hold")),
        (
            "purpose",
            Json::str(format!("futures-order:{MARGIN_ORDER}")),
        ),
    ])
}

/// `futuresOrderMarginHold` (no sequence) or `futuresOrderMarginRelease` (`sequence`) of `amount` USDT on `MARGIN_ORDER`.
fn futures_order_margin(recipe: &str, amount: &str, sequence: Option<f64>) -> Json {
    let mut input = vec![
        ("orderId", Json::str(MARGIN_ORDER)),
        ("userId", Json::str(TRADE_USER)),
        ("assetId", Json::str("USDT")),
        ("amount", Json::str(amount)),
    ];
    if let Some(n) = sequence {
        input.push(("sequence", Json::Number(n)));
    }
    call(
        recipe,
        Json::Object(input.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

/// `futuresOrderMarginApply` of `amount` USDT into `CLOSE_POSITION`'s pot, with the fill's fee `fee`, under `MARGIN_FILL`.
fn futures_apply(amount: &str, fee: &str) -> Json {
    call(
        "futuresOrderMarginApply",
        Json::obj([
            ("orderId", Json::str(MARGIN_ORDER)),
            ("userId", Json::str(TRADE_USER)),
            ("assetId", Json::str("USDT")),
            ("positionId", Json::str(CLOSE_POSITION)),
            ("fillId", Json::str(MARGIN_FILL)),
            ("amount", Json::str(amount)),
            ("fee", Json::str(fee)),
        ]),
    )
}

/// `futuresMarginLock` (no sequence) or `futuresMarginAdd` (`sequence`) of `amount` USDT into `CLOSE_POSITION`'s pot.
fn futures_position_margin(recipe: &str, amount: &str, sequence: Option<f64>) -> Json {
    let mut input = vec![
        ("positionId", Json::str(CLOSE_POSITION)),
        ("userId", Json::str(TRADE_USER)),
        ("assetId", Json::str("USDT")),
        ("amount", Json::str(amount)),
    ];
    if let Some(n) = sequence {
        input.push(("sequence", Json::Number(n)));
    }
    call(
        recipe,
        Json::Object(input.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

#[test]
fn trade_a_futures_margin_books_once_and_a_short_balance_or_hold_is_refused() {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let owner = usdt("user", TRADE_USER, "");
    let hold = order_margin_pot();
    let pot = position_pot();
    let fees = usdt("house", "fees:trade", "");
    seed_quote(
        &k,
        "deposit:test:margin-owner",
        owner.clone(),
        "USDT",
        "100",
    );
    let refused = |body: &Json, key: &str| {
        let (status, reply) = trade(&k, body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (400, Some(INSUFFICIENT_FUNDS)),
            "{}",
            reply.compact()
        );
        assert_eq!(k.rows(key), 0);
    };
    let once = |body: &Json, key: &str| {
        let first = booked(trade(&k, body));
        let again = booked(trade(&k, body));
        assert_eq!(s(&first, "txId"), s(&again, "txId"));
        assert_eq!(k.rows(key), 1);
    };
    let hold_key = format!("futures.order.margin.hold:{MARGIN_ORDER}");
    let fill_key = format!("futures.fill:{MARGIN_FILL}");
    let release_key = format!("futures.order.margin.release:{MARGIN_ORDER}:0");
    let lock_key = format!("futures.margin.lock:{CLOSE_POSITION}");
    let add_key = format!("futures.margin.add:{CLOSE_POSITION}:2");
    // An order's hold past what its owner has is refused; within it, it books once.
    refused(
        &futures_order_margin("futuresOrderMarginHold", "100.000000000000000001", None),
        &hold_key,
    );
    once(
        &futures_order_margin("futuresOrderMarginHold", "41", None),
        &hold_key,
    );
    // A fill drawing past the hold is refused; the fill's margin into the position's pot and its fee book once.
    refused(&futures_apply("40.75", "0.250000000000000001"), &fill_key);
    once(&futures_apply("40", "0.25"), &fill_key);
    // A release past what the hold has left is refused; the rest goes back once.
    refused(
        &futures_order_margin(
            "futuresOrderMarginRelease",
            "0.750000000000000001",
            Some(0.0),
        ),
        &release_key,
    );
    once(
        &futures_order_margin("futuresOrderMarginRelease", "0.75", Some(0.0)),
        &release_key,
    );
    // A position's lock and top-up past what the owner has are refused; within it, each books once.
    refused(
        &futures_position_margin("futuresMarginLock", "59.750000000000000001", None),
        &lock_key,
    );
    once(
        &futures_position_margin("futuresMarginLock", "50", None),
        &lock_key,
    );
    refused(
        &futures_position_margin("futuresMarginAdd", "9.750000000000000001", Some(2.0)),
        &add_key,
    );
    once(
        &futures_position_margin("futuresMarginAdd", "9.75", Some(2.0)),
        &add_key,
    );
    assert_eq!(
        (k.bal(&owner), k.bal(&hold), k.bal(&pot), k.bal(&fees)),
        (
            "0".to_owned(),
            "0".to_owned(),
            "99.75".to_owned(),
            "0.25".to_owned()
        )
    );
    // svc-market holds no grant for any of them.
    for body in [
        futures_order_margin("futuresOrderMarginHold", "1", None),
        futures_apply("1", "0"),
        futures_order_margin("futuresOrderMarginRelease", "1", Some(1.0)),
        futures_position_margin("futuresMarginLock", "1", None),
        futures_position_margin("futuresMarginAdd", "1", Some(3.0)),
    ] {
        let (status, body) = market(&k, &body);
        assert_eq!(
            (status, code(&body).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            body.compact()
        );
    }
}

#[test]
fn trade_a_futures_margin_with_the_custody_layer_off_is_refused() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    // Each moves a customer's balance: refused 412, nothing booked.
    for (body, key) in [
        (
            futures_order_margin("futuresOrderMarginHold", "1", None),
            format!("futures.order.margin.hold:{MARGIN_ORDER}"),
        ),
        (
            futures_apply("1", "0"),
            format!("futures.fill:{MARGIN_FILL}"),
        ),
        (
            futures_order_margin("futuresOrderMarginRelease", "1", Some(0.0)),
            format!("futures.order.margin.release:{MARGIN_ORDER}:0"),
        ),
        (
            futures_position_margin("futuresMarginLock", "1", None),
            format!("futures.margin.lock:{CLOSE_POSITION}"),
        ),
        (
            futures_position_margin("futuresMarginAdd", "1", Some(2.0)),
            format!("futures.margin.add:{CLOSE_POSITION}:2"),
        ),
    ] {
        let (status, body) = trade(&k, &body);
        assert_eq!(
            (status, code(&body).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            body.compact()
        );
        assert_eq!(k.rows(&key), 0);
    }
}

const FUNDING_PAYEE_POSITION: &str = "5b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
const FUNDING_ID: &str = "BTC-PERP:2026-09-03T00:00:00.000Z:3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d:5b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";

/// `futuresFundingPay` of `amount` USDT from `CLOSE_POSITION`'s pot (`TRADE_USER`) to `USER`'s available.
fn futures_funding(amount: &str) -> Json {
    call(
        "futuresFundingPay",
        Json::obj([
            ("fundingId", Json::str(FUNDING_ID)),
            ("payerUserId", Json::str(TRADE_USER)),
            ("payerPositionId", Json::str(CLOSE_POSITION)),
            ("payeeUserId", Json::str(USER)),
            ("payeePositionId", Json::str(FUNDING_PAYEE_POSITION)),
            ("assetId", Json::str("USDT")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn trade_a_futures_funding_books_once_and_a_short_pot_is_refused() {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let pot = position_pot();
    let payee = usdt("user", USER, "");
    // The payer's pot holds 10: deposited to its owner, then locked into the position.
    seed_quote(
        &k,
        "deposit:test:funding-owner",
        usdt("user", TRADE_USER, ""),
        "USDT",
        "10",
    );
    booked(trade(
        &k,
        &futures_position_margin("futuresMarginLock", "10", None),
    ));
    let key = format!("futures.funding:{FUNDING_ID}");
    // A payment past what the payer's pot holds is refused, with nothing booked.
    let (status, reply) = trade(&k, &futures_funding("10.000000000000000001"));
    assert_eq!(
        (status, code(&reply).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        reply.compact()
    );
    assert_eq!(k.rows(&key), 0);
    // Within it, it books once: a retry is the same transaction.
    let first = booked(trade(&k, &futures_funding("2.5")));
    let again = booked(trade(&k, &futures_funding("2.5")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&key), 1);
    assert_eq!(
        (k.bal(&pot), k.bal(&payee)),
        ("7.5".to_owned(), "2.5".to_owned())
    );
    // svc-market holds no grant for it.
    let (status, body) = market(&k, &futures_funding("1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn trade_a_futures_funding_with_the_custody_layer_off_is_refused() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    // It moves a customer's balance: refused 412, nothing booked.
    let (status, body) = trade(&k, &futures_funding("1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("futures.funding:{FUNDING_ID}")), 0);
}

// ── svc-trade's spot holds: a call's attribution, and the token buyback's hold ─────────────────────────────────────

const SPOT_SESSION: &str = "6c6d6e6f-7071-4273-8475-767778797a7b";
const BUYBACK_ORDER: &str = "5a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";

fn attributed(mut body: Json, session: Option<&str>, api_key: Option<&str>) -> Json {
    let id = |v: Option<&str>| v.map_or(Json::Null, Json::str);
    if let Json::Object(fields) = &mut body {
        fields.push((
            "attribution".to_owned(),
            Json::obj([("sessionId", id(session)), ("apiKeyId", id(api_key))]),
        ));
    }
    body
}

fn buyback_hold(amount: &str) -> Json {
    call(
        "buybackOrderHold",
        Json::obj([
            ("orderId", Json::str(BUYBACK_ORDER)),
            ("quoteAsset", Json::str("USDT")),
            ("amount", Json::str(amount)),
        ]),
    )
}

fn buyback_release(amount: &str, sequence: f64) -> Json {
    call(
        "buybackOrderHoldRelease",
        Json::obj([
            ("orderId", Json::str(BUYBACK_ORDER)),
            ("quoteAsset", Json::str("USDT")),
            ("amount", Json::str(amount)),
            ("sequence", Json::Number(sequence)),
        ]),
    )
}

#[test]
fn trade_a_spot_hold_names_who_placed_it_in_the_meta_and_a_hold_posted_raw_before_is_the_same_booking()
 {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let taker_usdt = quote_account("user", QUOTE_TAKER, "USDT", "");
    let taker_hold = quote_account("user", QUOTE_TAKER, "USDT", TAKER_ORDER);
    seed_quote(
        &k,
        "deposit:test:spot-taker",
        taker_usdt.clone(),
        "USDT",
        "100",
    );
    let key = format!("order.hold:{TAKER_ORDER}");
    // The hold as svc-trade posted it raw before the door took it: the recipe's post with both ids stamped in its meta.
    let raw = Json::obj([
        ("idempotencyKey", Json::str(key.clone())),
        ("module", Json::str("trade")),
        ("reason", Json::str("order.hold")),
        (
            "meta",
            Json::obj([
                ("orderId", Json::str(TAKER_ORDER)),
                ("sessionId", Json::str(SPOT_SESSION)),
                ("apiKeyId", Json::Null),
            ]),
        ),
        (
            "entries",
            Json::Array(vec![
                Json::obj([
                    ("account", taker_usdt.clone()),
                    ("direction", Json::str("credit")),
                    ("amount", Json::str("40")),
                ]),
                Json::obj([
                    ("account", taker_hold.clone()),
                    ("direction", Json::str("debit")),
                    ("amount", Json::str("40")),
                ]),
            ]),
        ),
    ]);
    let first = booked(k.keyed("svc-trade", "/trpc/post", &raw));
    // The same hold through the door, named by the same session: the same transaction, nothing booked twice.
    let door_call = attributed(customer_hold("40"), Some(SPOT_SESSION), None);
    let again = booked(trade(&k, &door_call));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&key), 1);
    let (_, meta) = k.tx(&key).unwrap();
    assert_eq!(meta.get("sessionId"), Some(&Json::str(SPOT_SESSION)));
    assert_eq!(meta.get("apiKeyId"), Some(&Json::Null));
    assert_eq!(meta.get("orderId"), Some(&Json::str(TAKER_ORDER)));
    assert_eq!(
        (k.bal(&taker_usdt), k.bal(&taker_hold)),
        ("60".to_owned(), "40".to_owned())
    );
    // The ledger judges a repeat by its legs, not its meta: another stamp under the same key answers the first
    // transaction, and the book keeps the first stamp.
    let other = booked(trade(
        &k,
        &attributed(customer_hold("40"), None, Some("api-key-1")),
    ));
    assert_eq!(s(&first, "txId"), s(&other, "txId"));
    let (_, meta) = k.tx(&key).unwrap();
    assert_eq!(meta.get("sessionId"), Some(&Json::str(SPOT_SESSION)));
    // Other legs under the same key are refused 409; the first booking stands.
    let (status, body) = trade(
        &k,
        &attributed(customer_hold("41"), Some(SPOT_SESSION), None),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (409, Some(IDEMPOTENCY_CONFLICT)),
        "{}",
        body.compact()
    );
    // An attribution that names neither id never reaches the book.
    let (status, body) = trade(&k, &attributed(customer_hold("40"), None, None));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(POST_RECIPE_INPUT_INVALID)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&key), 1);
    assert_eq!(k.bal(&taker_hold), "40");
}

#[test]
fn trade_a_buyback_hold_and_release_book_once_with_the_custody_layer_off_and_a_short_engine_or_hold_is_refused()
 {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    let engine = quote_account("house", "rewards-engine", "USDT", "");
    let hold = Json::obj([
        ("ownerType", Json::str("house")),
        ("ownerId", Json::str("rewards-engine")),
        ("assetId", Json::str("USDT")),
        ("kind", Json::str("hold")),
        ("purpose", Json::str(format!("order:{BUYBACK_ORDER}"))),
    ]);
    seed_quote(
        &k,
        "deposit:test:buyback-engine",
        engine.clone(),
        "USDT",
        "50",
    );
    let hold_key = format!("order.hold.buyback:{BUYBACK_ORDER}");
    // More than the engine holds is refused, with nothing booked.
    let (status, body) = trade(
        &k,
        &attributed(
            buyback_hold("50.000000000000000001"),
            None,
            Some("house-buyback"),
        ),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&hold_key), 0);
    // It is our own money: it books with the custody layer off, once, its key and house key id on the book.
    let held = attributed(buyback_hold("50"), None, Some("house-buyback"));
    let first = booked(trade(&k, &held));
    let again = booked(trade(&k, &held));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&hold_key), 1);
    let (_, meta) = k.tx(&hold_key).unwrap();
    assert_eq!(meta.get("house"), Some(&Json::str("buyback")));
    assert_eq!(meta.get("apiKeyId"), Some(&Json::str("house-buyback")));
    assert_eq!(meta.get("sessionId"), Some(&Json::Null));
    // The unfilled remainder goes back once; a release past what the hold still holds is refused.
    let release = attributed(buyback_release("12.5", 0.0), None, Some("house-buyback"));
    booked(trade(&k, &release));
    booked(trade(&k, &release));
    assert_eq!(
        k.rows(&format!("order.release.buyback:{BUYBACK_ORDER}:0")),
        1
    );
    let (status, body) = trade(&k, &buyback_release("37.500000000000000001", 1.0));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(
        k.rows(&format!("order.release.buyback:{BUYBACK_ORDER}:1")),
        0
    );
    assert_eq!(
        (k.bal(&engine), k.bal(&hold)),
        ("12.5".to_owned(), "37.5".to_owned())
    );
    // A customer's spot hold moves a customer balance: refused 412 with the layer off.
    let (status, body) = trade(
        &k,
        &attributed(customer_hold("1"), Some(SPOT_SESSION), None),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    // svc-market holds no grant for the buyback.
    let (status, body) = market(&k, &buyback_hold("1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

// ── svc-trade's spot fills ───────────────────────────────────────────────────────────────────────────────────────────

const SPOT_MAKER: &str = "33333333-3333-4333-8333-333333333333";
const SPOT_MAKER_ORDER: &str = "4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d";

/// The taker buys `qty` BTC for `quote` USDT from the maker's resting ask; the maker pays no fee, the taker 20 bps.
fn spot_fill(qty: &str, quote: &str) -> Json {
    Json::obj([
        ("fillId", Json::str(QUOTE_FILL)),
        ("makerId", Json::str(SPOT_MAKER)),
        ("takerId", Json::str(QUOTE_TAKER)),
        ("makerOrderId", Json::str(SPOT_MAKER_ORDER)),
        ("takerOrderId", Json::str(TAKER_ORDER)),
        ("baseAsset", Json::str("BTC")),
        ("quoteAsset", Json::str("USDT")),
        ("qty", Json::str(qty)),
        ("quoteAmount", Json::str(quote)),
        ("takerSide", Json::str("buy")),
        ("makerFeeBps", Json::Number(0.0)),
        ("takerFeeBps", Json::Number(20.0)),
    ])
}

/// The fill's call, with the maker's session and the taker's API key stamped as each side placed its order.
fn fill_stamped(recipe: &str, input: Json) -> Json {
    let mut body = call(recipe, input);
    if let Json::Object(fields) = &mut body {
        fields.push((
            "attribution".to_owned(),
            Json::obj([
                (
                    "maker",
                    Json::obj([
                        ("sessionId", Json::str(SPOT_SESSION)),
                        ("apiKeyId", Json::Null),
                    ]),
                ),
                (
                    "taker",
                    Json::obj([
                        ("sessionId", Json::Null),
                        ("apiKeyId", Json::str("api-key-1")),
                    ]),
                ),
            ]),
        ));
    }
    body
}

fn with_field(mut input: Json, key: &str, value: Json) -> Json {
    if let Json::Object(fields) = &mut input {
        fields.push((key.to_owned(), value));
    }
    input
}

fn maker_hold(amount: &str) -> Json {
    call(
        "orderHold",
        Json::obj([
            ("orderId", Json::str(SPOT_MAKER_ORDER)),
            ("userId", Json::str(SPOT_MAKER)),
            ("assetId", Json::str("BTC")),
            ("amount", Json::str(amount)),
        ]),
    )
}

#[test]
fn trade_a_spot_fill_and_its_rebate_book_once_with_both_stamps_and_a_short_hold_or_an_unposted_fill_is_refused()
 {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let taker_usdt = quote_account("user", QUOTE_TAKER, "USDT", "");
    let taker_btc = quote_account("user", QUOTE_TAKER, "BTC", "");
    let taker_hold = quote_account("user", QUOTE_TAKER, "USDT", TAKER_ORDER);
    let maker_btc = quote_account("user", SPOT_MAKER, "BTC", "");
    let maker_usdt = quote_account("user", SPOT_MAKER, "USDT", "");
    let maker_hold_account = quote_account("user", SPOT_MAKER, "BTC", SPOT_MAKER_ORDER);
    seed_quote(
        &k,
        "deposit:test:fill-taker",
        taker_usdt.clone(),
        "USDT",
        "100",
    );
    seed_quote(&k, "deposit:test:fill-maker", maker_btc.clone(), "BTC", "1");
    booked(trade(
        &k,
        &attributed(customer_hold("100"), Some(SPOT_SESSION), None),
    ));
    booked(trade(
        &k,
        &attributed(maker_hold("1"), Some(SPOT_SESSION), None),
    ));
    let fill_key = format!("trade.fill:{QUOTE_FILL}");
    let rebate_key = format!("trade.fill.rebate:{QUOTE_FILL}");
    let rebate = fill_stamped(
        "tradeFillMakerRebate",
        with_field(spot_fill("1", "100"), "makerRebateBps", Json::Number(5.0)),
    );
    // A rebate for a fill the ledger has not booked is refused, with nothing booked.
    let (status, body) = trade(&k, &rebate);
    assert_ne!(status, 200, "{}", body.compact());
    assert_eq!(
        code(&body).as_deref(),
        Some(REBATE_UNBOUND),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&rebate_key), 0);
    // A fill larger than the taker's hold is refused, with nothing booked.
    let (status, body) = trade(
        &k,
        &fill_stamped("tradeFill", spot_fill("1", "100.000000000000000001")),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&fill_key), 0);
    // The fill books once, both sides' stamps on the book.
    let fill = fill_stamped("tradeFill", spot_fill("1", "100"));
    let first = booked(trade(&k, &fill));
    let again = booked(trade(&k, &fill));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&fill_key), 1);
    let (_, meta) = k.tx(&fill_key).unwrap();
    assert_eq!(meta.get("makerSessionId"), Some(&Json::str(SPOT_SESSION)));
    assert_eq!(meta.get("makerApiKeyId"), Some(&Json::Null));
    assert_eq!(meta.get("takerSessionId"), Some(&Json::Null));
    assert_eq!(meta.get("takerApiKeyId"), Some(&Json::str("api-key-1")));
    assert_eq!(meta.get("makerOrderId"), Some(&Json::str(SPOT_MAKER_ORDER)));
    // The taker's 20 bps fee is 0.002 BTC; the maker pays none.
    assert_eq!(
        (
            k.bal(&taker_hold),
            k.bal(&taker_btc),
            k.bal(&maker_hold_account),
            k.bal(&maker_usdt)
        ),
        (
            "0".to_owned(),
            "0.998".to_owned(),
            "0".to_owned(),
            "100".to_owned()
        )
    );
    // Now the rebate is bound to that fill: 5 bps of the 1 BTC the maker paid, rounded down, paid once.
    let first = booked(trade(&k, &rebate));
    let again = booked(trade(&k, &rebate));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&rebate_key), 1);
    assert_eq!(k.bal(&maker_btc), "0.0005");
    let (_, meta) = k.tx(&rebate_key).unwrap();
    assert_eq!(meta.get("makerRebate"), Some(&Json::str("500000000000000")));
    // A stamp missing a side never reaches the book.
    let mut half = call("tradeFill", spot_fill("1", "100"));
    if let Json::Object(fields) = &mut half {
        fields.push((
            "attribution".to_owned(),
            Json::obj([(
                "maker",
                Json::obj([
                    ("sessionId", Json::str(SPOT_SESSION)),
                    ("apiKeyId", Json::Null),
                ]),
            )]),
        ));
    }
    let (status, body) = trade(&k, &half);
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(POST_RECIPE_INPUT_INVALID)),
        "{}",
        body.compact()
    );
    // svc-market holds no grant for a spot fill.
    let (status, body) = market(&k, &fill);
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn trade_a_spot_fill_a_rebate_and_a_buyback_fill_are_refused_with_the_custody_layer_off() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    let buyback = Json::obj([
        ("fillId", Json::str(QUOTE_FILL)),
        ("makerId", Json::str(SPOT_MAKER)),
        ("makerOrderId", Json::str(SPOT_MAKER_ORDER)),
        ("takerOrderId", Json::str(BUYBACK_ORDER)),
        ("baseAsset", Json::str("IFC")),
        ("quoteAsset", Json::str("USDT")),
        ("qty", Json::str("5")),
        ("quoteAmount", Json::str("100")),
        ("makerFeeBps", Json::Number(10.0)),
    ]);
    for (body, key) in [
        (
            fill_stamped("tradeFill", spot_fill("1", "100")),
            format!("trade.fill:{QUOTE_FILL}"),
        ),
        (
            fill_stamped("buybackTakerFill", buyback),
            format!("trade.fill.buyback:{QUOTE_FILL}"),
        ),
    ] {
        let (status, reply) = trade(&k, &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            reply.compact()
        );
        assert_eq!(k.rows(&key), 0);
    }
    // A rebate is bound to its posted fill, which the layer never let book: refused before the layer is asked.
    let (status, reply) = trade(
        &k,
        &fill_stamped(
            "tradeFillMakerRebate",
            with_field(spot_fill("1", "100"), "makerRebateBps", Json::Number(5.0)),
        ),
    );
    assert_ne!(status, 200, "{}", reply.compact());
    assert_eq!(
        code(&reply).as_deref(),
        Some(REBATE_UNBOUND),
        "{}",
        reply.compact()
    );
    assert_eq!(k.rows(&format!("trade.fill.rebate:{QUOTE_FILL}")), 0);
}

// ── svc-trade's spot fee paid in the token (`feeCharge` in its token mode, `fee-ifc.ts`) ───────────────────────────

/// One fill leg's fee in the token: `gross` IFC at the order's 20% stake discount, stamped with the order's session.
fn token_fee(gross: &str) -> Json {
    attributed(
        call(
            "feeCharge",
            Json::obj([
                ("chargeId", Json::str(format!("ifc:{QUOTE_FILL}:taker"))),
                ("userId", Json::str(QUOTE_TAKER)),
                ("module", Json::str("trade")),
                ("reason", Json::str("trade.fill.fee_ifc")),
                ("mode", Json::str("token")),
                ("tokenAssetId", Json::str("IFC")),
                ("grossTokenAmount", Json::str(gross)),
                ("discountBps", Json::Number(2_000.0)),
            ]),
        ),
        Some(SPOT_SESSION),
        None,
    )
}

#[test]
fn trade_a_token_fee_books_once_at_the_discount_with_the_stamp_and_a_short_balance_is_refused_with_nothing_booked()
 {
    let Some((_db, k)) = quote_door(true) else {
        return;
    };
    let payer = quote_account("user", QUOTE_TAKER, "IFC", "");
    let fees = quote_account("house", "fees:trade", "IFC", "");
    let key = format!("fee:trade:ifc:{QUOTE_FILL}:taker");
    seed_quote(&k, "deposit:test:ifc-fee", payer.clone(), "IFC", "80");
    // 100.000000000000000001 gross at 20% charges 80.000000000000000001 less a discount rounded up: more than 80 held.
    let (status, body) = trade(&k, &token_fee("100.000000000000000002"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&key), 0);
    assert_eq!(
        (k.bal(&payer), k.bal(&fees)),
        ("80".to_owned(), "0".to_owned())
    );
    // The discount rounds in the payer's favour: 100.000000000000000001 gross charges exactly 80, once.
    let charge = token_fee("100.000000000000000001");
    let first = booked(trade(&k, &charge));
    let again = booked(trade(&k, &charge));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&key), 1);
    assert_eq!(
        (k.bal(&payer), k.bal(&fees)),
        ("0".to_owned(), "80".to_owned())
    );
    let (_, meta) = k.tx(&key).unwrap();
    assert_eq!(meta.get("mode"), Some(&Json::str("token")));
    assert_eq!(meta.get("discountBps"), Some(&Json::Number(2_000.0)));
    assert_eq!(meta.get("gross"), Some(&Json::str("100000000000000000001")));
    assert_eq!(meta.get("sessionId"), Some(&Json::str(SPOT_SESSION)));
    assert_eq!(meta.get("apiKeyId"), Some(&Json::Null));
    // A token body carrying the asset mode's fields never reaches the book.
    let mut mixed = call(
        "feeCharge",
        Json::obj([
            ("chargeId", Json::str("ifc:mixed")),
            ("userId", Json::str(QUOTE_TAKER)),
            ("module", Json::str("trade")),
            ("mode", Json::str("token")),
            ("tokenAssetId", Json::str("IFC")),
            ("grossTokenAmount", Json::str("1")),
            ("discountBps", Json::Number(0.0)),
            ("assetId", Json::str("IFC")),
            ("amount", Json::str("1")),
        ]),
    );
    let (status, body) = trade(&k, &mixed);
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(POST_RECIPE_INPUT_INVALID)),
        "{}",
        body.compact()
    );
    // svc-market holds no grant for the fee charge.
    mixed = token_fee("1");
    let (status, body) = market(&k, &mixed);
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows("fee:trade:ifc:mixed"), 0);
}

#[test]
fn trade_a_token_fee_is_refused_with_the_custody_layer_off() {
    let Some((_db, k)) = quote_door(false) else {
        return;
    };
    // No customer balance can be seeded with the layer off: the charge is refused before the balance is read.
    let payer = quote_account("user", QUOTE_TAKER, "IFC", "");
    let (status, body) = trade(&k, &token_fee("100"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (412, Some(CUSTODY_LAYER_OFF)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("fee:trade:ifc:{QUOTE_FILL}:taker")), 0);
    assert_eq!(k.bal(&payer), "0");
}

// ── svc-pay's ramps ──────────────────────────────────────────────────────────────────────────────────────────────────

const PAY_USER: &str = "44444444-4444-4444-8444-444444444444";
const PAY_WITHDRAWAL: &str = "55555555-5555-4555-8555-555555555555";
const CHAIN_OUT: &str =
    "base-sepolia:0xabababababababababababababababababababababababababababababababab:0";
const SECOND_OUT: &str =
    "base-sepolia:0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd:1";

/// The door with svc-pay's and svc-bank's own keys.
fn pay_door(custody_on: bool) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-pay", "svc-bank"],
            custody_on,
        },
    );
    Some((db, k))
}

fn pay(k: &Kit, body: &Json) -> (u16, Json) {
    k.keyed("svc-pay", "/trpc/postRecipe", body)
}

/// A USDC account of any owner.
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

/// svc-pay's custody deposit of `amount` USDC on chain output `railref`, as `depositCall` sends it.
fn pay_deposit(railref: &str, amount: &str) -> Json {
    call(
        "deposit",
        Json::obj([
            ("userId", Json::str(PAY_USER)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
            ("rail", Json::str("crypto-native")),
            ("railRef", Json::str(railref)),
        ]),
    )
}

/// Its reversal, as `depositReverseCall` sends it: keyed by `<rail>:<railRef>`.
fn pay_deposit_reverse(railref: &str, amount: &str) -> Json {
    call(
        "depositReverse",
        Json::obj([
            ("userId", Json::str(PAY_USER)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
            ("rail", Json::str("crypto-native")),
            ("railRef", Json::str(railref)),
            ("depositId", Json::str(format!("crypto-native:{railref}"))),
        ]),
    )
}

/// One step of a withdrawal attempt, as `withdrawCall` sends it, with the quoted fee.
fn pay_withdraw(recipe: &str, attempt: &str, amount: &str, fee: &str) -> Json {
    call(
        recipe,
        Json::obj([
            ("userId", Json::str(PAY_USER)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
            ("rail", Json::str("crypto-native")),
            ("withdrawalId", Json::str(attempt)),
            ("fee", Json::str(fee)),
        ]),
    )
}

#[test]
fn pay_a_deposit_and_a_withdrawal_with_its_fee_book_once_each_and_a_settle_naming_another_fee_is_refused()
 {
    let Some((_db, k)) = pay_door(true) else {
        return;
    };
    let user = usdc_account("user", PAY_USER, "available", None);
    let rail = usdc_account("treasury", "rail:crypto-native", "available", None);
    let fees = usdc_account("house", "fees:pay", "available", None);
    // The deposit: 40 from the rail into the person's available, once.
    let first = booked(pay(&k, &pay_deposit(CHAIN_OUT, "40")));
    let again = booked(pay(&k, &pay_deposit(CHAIN_OUT, "40")));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("deposit:crypto-native:{CHAIN_OUT}")), 1);
    assert_eq!(k.bal(&user), "40");
    // The hold: 25 and its 0.5 fee leave available for this attempt's own hold, once.
    let attempt = format!("{PAY_WITHDRAWAL}:0");
    let held = usdc_account(
        "user",
        PAY_USER,
        "hold",
        Some(&format!("withdraw:{attempt}")),
    );
    let hold = pay_withdraw("withdrawHold", &attempt, "25", "0.5");
    let first = booked(pay(&k, &hold));
    let again = booked(pay(&k, &hold));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("withdraw.hold:{attempt}")), 1);
    assert_eq!(
        (k.bal(&user), k.bal(&held)),
        ("14.5".to_owned(), "25.5".to_owned())
    );
    // A settle naming another fee than the hold carries is refused by the fee binding, and nothing is booked.
    let (status, body) = pay(&k, &pay_withdraw("withdrawSettle", &attempt, "25", "0.4"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(WITHDRAW_FEE_UNBOUND)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("withdraw.settle:{attempt}")), 0);
    // The settle: the whole hold drawn, 25 to the rail and 0.5 to pay's fee pot, once.
    let settle = pay_withdraw("withdrawSettle", &attempt, "25", "0.5");
    booked(pay(&k, &settle));
    booked(pay(&k, &settle));
    assert_eq!(k.rows(&format!("withdraw.settle:{attempt}")), 1);
    assert_eq!(
        (k.bal(&held), k.bal(&fees), k.bal(&rail)),
        ("0".to_owned(), "0.5".to_owned(), "-15".to_owned())
    );
    // A second attempt held and then reversed: the amount and the fee both go back to available, once.
    let second = format!("{PAY_WITHDRAWAL}:1");
    booked(pay(&k, &pay_withdraw("withdrawHold", &second, "10", "1")));
    let reverse = pay_withdraw("withdrawReverse", &second, "10", "1");
    booked(pay(&k, &reverse));
    booked(pay(&k, &reverse));
    assert_eq!(k.rows(&format!("withdraw.reverse:{second}")), 1);
    assert_eq!(k.bal(&user), "14.5");
    // svc-bank holds the withdrawal grants, but only svc-pay posts a withdrawal fee: its fee-carrying hold is refused.
    let third = format!("{PAY_WITHDRAWAL}:2");
    let (status, body) = k.keyed(
        "svc-bank",
        "/trpc/postRecipe",
        &pay_withdraw("withdrawHold", &third, "1", "0.5"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(WITHDRAW_FEE_UNBOUND)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("withdraw.hold:{third}")), 0);
    assert_eq!(k.bal(&user), "14.5");
}

#[test]
fn pay_a_reversed_deposit_books_once_one_the_balance_cannot_cover_is_refused_and_svc_bank_may_not_post_it()
 {
    let Some((_db, k)) = pay_door(true) else {
        return;
    };
    let user = usdc_account("user", PAY_USER, "available", None);
    booked(pay(&k, &pay_deposit(CHAIN_OUT, "40")));
    booked(pay(&k, &pay_deposit(SECOND_OUT, "5")));
    // Spend 30 of the 45, so the first deposit's 40 can no longer come back.
    booked(pay(
        &k,
        &pay_withdraw("withdrawHold", &format!("{PAY_WITHDRAWAL}:0"), "29", "1"),
    ));
    let (status, body) = pay(&k, &pay_deposit_reverse(CHAIN_OUT, "40"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(
        k.rows(&format!("deposit.reverse:crypto-native:{CHAIN_OUT}")),
        0
    );
    assert_eq!(k.bal(&user), "15");
    // The second deposit's 5 goes back to the rail, once.
    let reverse = pay_deposit_reverse(SECOND_OUT, "5");
    let first = booked(pay(&k, &reverse));
    let again = booked(pay(&k, &reverse));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(
        k.rows(&format!("deposit.reverse:crypto-native:{SECOND_OUT}")),
        1
    );
    assert_eq!(k.bal(&user), "10");
    // svc-bank holds no grant for it.
    let (status, body) = k.keyed(
        "svc-bank",
        "/trpc/postRecipe",
        &pay_deposit_reverse(CHAIN_OUT, "1"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn pay_a_ramp_moves_a_customer_balance_so_the_custody_layer_off_refuses_it_and_nothing_is_booked() {
    let Some((_db, k)) = pay_door(false) else {
        return;
    };
    for body in [
        pay_deposit(CHAIN_OUT, "40"),
        pay_deposit_reverse(CHAIN_OUT, "40"),
        pay_withdraw("withdrawHold", &format!("{PAY_WITHDRAWAL}:0"), "25", "0.5"),
    ] {
        let (status, reply) = pay(&k, &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            reply.compact()
        );
    }
    assert_eq!(k.rows(&format!("deposit:crypto-native:{CHAIN_OUT}")), 0);
}

// ── svc-pay's chargebacks ────────────────────────────────────────────────────────────────────────────────────────────

const PAY_MERCHANT: &str = "66666666-6666-4666-8666-666666666666";

/// A chargeback's debit or its won return, as `postDisputeOpening` and `postDisputeWon` send it.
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

/// The insurance fund's cover or its repayment, as `postDisputeShortfall` and `postDisputeShortfallRecovered` send it.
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
fn pay_a_chargeback_its_cover_and_its_win_book_once_each_and_a_pot_or_fund_that_cannot_cover_is_refused()
 {
    let Some((_db, k)) = pay_door(true) else {
        return;
    };
    let clearing = usdc_account(
        "module",
        &format!("pay:clearing:{PAY_MERCHANT}"),
        "available",
        None,
    );
    let proceeds = usdc_account(
        "module",
        &format!("pay:proceeds:{PAY_MERCHANT}"),
        "available",
        None,
    );
    let fund = usdc_account("house", "insurance-fund", "available", None);
    seed_quote(&k, "deposit:test:clearing", clearing.clone(), "USDC", "30");
    seed_quote(&k, "deposit:test:proceeds", proceeds.clone(), "USDC", "5");
    seed_quote(
        &k,
        "deposit:test:insurance-fund",
        fund.clone(),
        "USDC",
        "10",
    );
    // The debit: 30 from the unsettled window, 5 from settled proceeds, once.
    let open = pay_chargeback("chargebackOpen", "dsp_1", "30", "5");
    let first = booked(pay(&k, &open));
    let again = booked(pay(&k, &open));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows("pay.chargeback.open:dsp_1"), 1);
    assert_eq!(
        (k.bal(&clearing), k.bal(&proceeds)),
        ("0".to_owned(), "0".to_owned())
    );
    // A second dispute the pots can no longer cover is refused, with nothing booked.
    let (status, body) = pay(&k, &pay_chargeback("chargebackOpen", "dsp_2", "1", "0"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows("pay.chargeback.open:dsp_2"), 0);
    // The fund covers 10 once; a cover past what it holds is refused.
    let cover = pay_shortfall("chargebackShortfall", "dsp_2", "10");
    booked(pay(&k, &cover));
    booked(pay(&k, &cover));
    assert_eq!(k.rows("pay.chargeback.shortfall:dsp_2"), 1);
    assert_eq!(k.bal(&fund), "0");
    let (status, body) = pay(&k, &pay_shortfall("chargebackShortfall", "dsp_3", "1"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    // Won: the fund is repaid, then the merchant's legs come back in the same proportions, each once.
    booked(pay(
        &k,
        &pay_shortfall("chargebackShortfallRecovered", "dsp_2", "10"),
    ));
    let won = pay_chargeback("chargebackWon", "dsp_1", "30", "5");
    booked(pay(&k, &won));
    booked(pay(&k, &won));
    assert_eq!(k.rows("pay.chargeback.shortfall.recovered:dsp_2"), 1);
    assert_eq!(k.rows("pay.chargeback.won:dsp_1"), 1);
    assert_eq!(
        (k.bal(&clearing), k.bal(&proceeds), k.bal(&fund)),
        ("30".to_owned(), "5".to_owned(), "10".to_owned())
    );
    // svc-bank holds no grant for them.
    let (status, body) = k.keyed(
        "svc-bank",
        "/trpc/postRecipe",
        &pay_chargeback("chargebackOpen", "dsp_4", "1", "0"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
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
    // The fund and the rail are INTAFACED's own: its cover is not a customer balance.
    booked(pay(
        &k,
        &pay_shortfall("chargebackShortfall", "dsp_1", "10"),
    ));
    assert_eq!(k.bal(&fund), "0");
}

// ── svc-pay's FX conversions ─────────────────────────────────────────────────────────────────────────────────────────

const PAY_FX_CONV: &str = "77777777-7777-4777-8777-777777777777";
const PAY_FX_CONV_2: &str = "88888888-8888-4888-8888-888888888888";

fn pay_fx_account(
    owner_type: &str,
    owner_id: &str,
    asset_id: &str,
    kind: &str,
    purpose: Option<&str>,
) -> Json {
    let mut fields = vec![
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str(asset_id)),
        ("kind", Json::str(kind)),
    ];
    if let Some(p) = purpose {
        fields.push(("purpose", Json::str(p)));
    }
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

fn pay_fx_hold(recipe: &str, conversion_id: &str, amount: &str, sequence: Option<f64>) -> Json {
    let mut fields = vec![
        ("conversionId", Json::str(conversion_id)),
        ("merchantId", Json::str(PAY_MERCHANT)),
        ("fromAsset", Json::str("USD")),
        ("amount", Json::str(amount)),
    ];
    if let Some(seq) = sequence {
        fields.push(("sequence", Json::Number(seq)));
    }
    call(
        recipe,
        Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

fn pay_fx_fill(
    recipe: &str,
    conversion_id: &str,
    from_amount: &str,
    to_amount: &str,
    fee_amount: &str,
    spread_amount: &str,
) -> Json {
    call(
        recipe,
        Json::obj([
            ("conversionId", Json::str(conversion_id)),
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("merchantUserId", Json::str(PAY_USER)),
            ("venueId", Json::str("binance-spot")),
            ("fromAsset", Json::str("USD")),
            ("toAsset", Json::str("USDT")),
            ("fromAmount", Json::str(from_amount)),
            ("toAmount", Json::str(to_amount)),
            ("feeAmount", Json::str(fee_amount)),
            ("spreadAmount", Json::str(spread_amount)),
        ]),
    )
}

fn pay_fx_late(
    audit_id: &str,
    conversion_id: &str,
    funding: &str,
    from_amount: &str,
    to_amount: &str,
    fee_amount: &str,
    spread_amount: &str,
) -> Json {
    call(
        "fxConversionLateFill",
        Json::obj([
            ("conversionId", Json::str(conversion_id)),
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("merchantUserId", Json::str(PAY_USER)),
            ("venueId", Json::str("binance-spot")),
            ("fromAsset", Json::str("USD")),
            ("toAsset", Json::str("USDT")),
            ("fromAmount", Json::str(from_amount)),
            ("toAmount", Json::str(to_amount)),
            ("feeAmount", Json::str(fee_amount)),
            ("spreadAmount", Json::str(spread_amount)),
            ("auditId", Json::str(audit_id)),
            ("funding", Json::str(funding)),
        ]),
    )
}

#[test]
fn pay_fx_conversion_hold_fill_release_reverse_and_late_fill_book_once_each_and_unfunded_is_refused()
 {
    let Some((_db, k)) = pay_door(true) else {
        return;
    };
    let clearing_owner = format!("pay:clearing:{PAY_MERCHANT}");
    let clearing_usd = pay_fx_account("module", &clearing_owner, "USD", "available", None);
    let hold_usd = pay_fx_account(
        "module",
        &clearing_owner,
        "USD",
        "hold",
        Some(&format!("conversion:{PAY_FX_CONV}")),
    );
    let user_usdt = pay_fx_account("user", PAY_USER, "USDT", "available", None);
    let fees_usdt = pay_fx_account("house", "fees:pay", "USDT", "available", None);
    let venue_usd = pay_fx_account("treasury", "venue:binance-spot", "USD", "available", None);
    let venue_usdt = pay_fx_account("treasury", "venue:binance-spot", "USDT", "available", None);
    let inv_usd = pay_fx_account("treasury", "pay:fx-inventory", "USD", "available", None);
    let inv_usdt = pay_fx_account("treasury", "pay:fx-inventory", "USDT", "available", None);
    seed_quote(
        &k,
        "deposit:test:fx-clearing",
        clearing_usd.clone(),
        "USD",
        "100",
    );
    // Hold 100 USD once; a retry returns the same transaction.
    let hold = pay_fx_hold("fxConversionHold", PAY_FX_CONV, "100", None);
    let first = booked(pay(&k, &hold));
    let again = booked(pay(&k, &hold));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("pay.conversion.hold:{PAY_FX_CONV}")), 1);
    assert_eq!(
        (k.bal(&clearing_usd), k.bal(&hold_usd)),
        ("0".to_owned(), "100".to_owned())
    );
    // A second hold past clearing is refused, with nothing booked.
    let (status, body) = pay(
        &k,
        &pay_fx_hold("fxConversionHold", PAY_FX_CONV_2, "1", None),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows(&format!("pay.conversion.hold:{PAY_FX_CONV_2}")), 0);
    // Partial fill of 60 USD (59.5 USDT to merchant + 0.3 fee + 0.2 spread), booked once.
    let fill = pay_fx_fill("fxConversion", PAY_FX_CONV, "60", "59.5", "0.3", "0.2");
    booked(pay(&k, &fill));
    booked(pay(&k, &fill));
    assert_eq!(k.rows(&format!("pay.conversion:{PAY_FX_CONV}")), 1);
    assert_eq!(
        (
            k.bal(&hold_usd),
            k.bal(&user_usdt),
            k.bal(&fees_usdt),
            k.bal(&venue_usd),
            k.bal(&venue_usdt)
        ),
        (
            "40".to_owned(),
            "59.5".to_owned(),
            "0.5".to_owned(),
            "60".to_owned(),
            "-60".to_owned()
        )
    );
    // Release the unfilled 40 USD under sequence 1, once.
    let release = pay_fx_hold("fxConversionRelease", PAY_FX_CONV, "40", Some(1.0));
    booked(pay(&k, &release));
    booked(pay(&k, &release));
    assert_eq!(
        k.rows(&format!("pay.conversion.release:{PAY_FX_CONV}:1")),
        1
    );
    assert_eq!(
        (k.bal(&hold_usd), k.bal(&clearing_usd)),
        ("0".to_owned(), "40".to_owned())
    );
    // Below-minimum fill settles directly from its own hold onto house inventory in one post:
    // clearing is restored, venue and inventory legs are booked, and merchant/fee USDT stay untouched.
    let hold_rev_id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeef";
    let hold_rev_usd = pay_fx_account(
        "module",
        &clearing_owner,
        "USD",
        "hold",
        Some(&format!("conversion:{hold_rev_id}")),
    );
    booked(pay(
        &k,
        &pay_fx_hold("fxConversionHold", hold_rev_id, "40", None),
    ));
    let reverse = pay_fx_fill(
        "fxConversionReverse",
        hold_rev_id,
        "40",
        "39.5",
        "0.3",
        "0.2",
    );
    booked(pay(&k, &reverse));
    booked(pay(&k, &reverse));
    assert_eq!(k.rows(&format!("pay.conversion.reverse:{hold_rev_id}")), 1);
    assert_eq!(
        (
            k.bal(&hold_rev_usd),
            k.bal(&clearing_usd),
            k.bal(&user_usdt),
            k.bal(&fees_usdt),
            k.bal(&venue_usd),
            k.bal(&venue_usdt),
            k.bal(&inv_usd),
            k.bal(&inv_usdt)
        ),
        (
            "0".to_owned(),
            "40".to_owned(),
            "59.5".to_owned(),
            "0.5".to_owned(),
            "100".to_owned(),
            "-100".to_owned(),
            "-40".to_owned(),
            "40".to_owned()
        )
    );
    // Late fill funded from merchant clearing books once, and an inventory-funded one lands on house inventory.
    let late_merchant = pay_fx_late(
        "audit-late-merchant",
        PAY_FX_CONV_2,
        "merchant",
        "25",
        "24.5",
        "0.3",
        "0.2",
    );
    booked(pay(&k, &late_merchant));
    booked(pay(&k, &late_merchant));
    assert_eq!(k.rows("pay.conversion.late:audit-late-merchant"), 1);
    assert_eq!(
        (k.bal(&clearing_usd), k.bal(&user_usdt), k.bal(&fees_usdt)),
        ("15".to_owned(), "84".to_owned(), "1".to_owned())
    );
    let late_inv = pay_fx_late(
        "audit-late-inv",
        PAY_FX_CONV_2,
        "inventory",
        "10",
        "10",
        "0",
        "0",
    );
    booked(pay(&k, &late_inv));
    booked(pay(&k, &late_inv));
    assert_eq!(k.rows("pay.conversion.late:audit-late-inv"), 1);
    assert_eq!(
        (k.bal(&inv_usd), k.bal(&inv_usdt)),
        ("-50".to_owned(), "50".to_owned())
    );
    // svc-bank holds no grant for FX conversions.
    let (status, body) = k.keyed("svc-bank", "/trpc/postRecipe", &hold);
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn pay_fx_conversion_custody_layer_off_refuses_merchant_legs_and_inventory_late_fill_still_books() {
    let Some((_db, k)) = pay_door(false) else {
        return;
    };
    let inv_usd = pay_fx_account("treasury", "pay:fx-inventory", "USD", "available", None);
    let inv_usdt = pay_fx_account("treasury", "pay:fx-inventory", "USDT", "available", None);
    for body in [
        pay_fx_hold("fxConversionHold", PAY_FX_CONV, "10", None),
        pay_fx_hold("fxConversionRelease", PAY_FX_CONV, "10", Some(0.0)),
        pay_fx_fill("fxConversion", PAY_FX_CONV, "10", "9.5", "0.3", "0.2"),
        pay_fx_fill(
            "fxConversionReverse",
            PAY_FX_CONV,
            "10",
            "9.5",
            "0.3",
            "0.2",
        ),
        pay_fx_late(
            "audit-off-merchant",
            PAY_FX_CONV,
            "merchant",
            "10",
            "9.5",
            "0.3",
            "0.2",
        ),
    ] {
        let (status, reply) = pay(&k, &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            reply.compact()
        );
    }
    assert_eq!(k.rows(&format!("pay.conversion.hold:{PAY_FX_CONV}")), 0);
    // Inventory-funded late fill touches only house inventory and the venue boundary (both treasury).
    booked(pay(
        &k,
        &pay_fx_late(
            "audit-off-inv",
            PAY_FX_CONV,
            "inventory",
            "10",
            "10",
            "0",
            "0",
        ),
    ));
    assert_eq!(
        (k.bal(&inv_usd), k.bal(&inv_usdt)),
        ("-10".to_owned(), "10".to_owned())
    );
}

// ── svc-pay's payment capture, outside-custody fees and refunds ──────────────────────────────────────────────────────

const PAY_PAYMENT_ID: &str = "99999999-9999-4999-8999-999999999999";

fn pay_capture(payment_id: &str, amount: &str) -> Json {
    call(
        "paymentCapture",
        Json::obj([
            ("paymentId", Json::str(payment_id)),
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
            ("rail", Json::str("card-sandbox")),
            ("railRef", Json::str("cap_ref_1")),
        ]),
    )
}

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

fn pay_refund(
    recipe: &str,
    refund_id: &str,
    amount: &str,
    source: &str,
    settled_pot: Option<&str>,
) -> Json {
    let mut fields = vec![
        ("refundId", Json::str(refund_id)),
        ("paymentId", Json::str(PAY_PAYMENT_ID)),
        ("merchantId", Json::str(PAY_MERCHANT)),
        ("merchantUserId", Json::str(PAY_USER)),
        ("assetId", Json::str("USDC")),
        ("amount", Json::str(amount)),
        ("rail", Json::str("card-sandbox")),
        ("source", Json::str(source)),
    ];
    if let Some(pot) = settled_pot {
        fields.push(("settledPot", Json::str(pot)));
    }
    call(
        recipe,
        Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()),
    )
}

#[test]
fn pay_capture_outside_fees_and_refunds_book_once_each_and_unfunded_blank_rate_and_wrong_caller_are_refused()
 {
    let Some((_db, k)) = pay_door(true) else {
        return;
    };
    let clearing = usdc_account(
        "module",
        &format!("pay:clearing:{PAY_MERCHANT}"),
        "available",
        None,
    );
    let proceeds = usdc_account(
        "module",
        &format!("pay:proceeds:{PAY_MERCHANT}"),
        "available",
        None,
    );
    let user = usdc_account("user", PAY_USER, "available", None);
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
    // Capture books once, entering clearing.
    let cap = pay_capture(PAY_PAYMENT_ID, "100");
    let first = booked(pay(&k, &cap));
    let again = booked(pay(&k, &cap));
    assert_eq!(s(&first, "txId"), s(&again, "txId"));
    assert_eq!(k.rows(&format!("payment.capture:{PAY_PAYMENT_ID}")), 1);
    assert_eq!(k.bal(&clearing), "100");
    // Partial refund out of clearing books once; an unfunded refund is refused with nothing booked.
    let ref_clearing = pay_refund("paymentRefund", "r-clr-1", "30", "clearing", None);
    booked(pay(&k, &ref_clearing));
    booked(pay(&k, &ref_clearing));
    assert_eq!(
        k.rows(&format!("payment.refund:{PAY_PAYMENT_ID}:r-clr-1")),
        1
    );
    assert_eq!(k.bal(&clearing), "70");
    let (status, body) = pay(
        &k,
        &pay_refund("paymentRefund", "r-clr-over", "80", "clearing", None),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(
        k.rows(&format!("payment.refund:{PAY_PAYMENT_ID}:r-clr-over")),
        0
    );
    // Reversing the clearing refund puts 30 back, once.
    let rev_clearing = pay_refund("paymentRefundReverse", "r-clr-1", "30", "clearing", None);
    booked(pay(&k, &rev_clearing));
    booked(pay(&k, &rev_clearing));
    assert_eq!(
        k.rows(&format!("payment.refund.reverse:{PAY_PAYMENT_ID}:r-clr-1")),
        1
    );
    assert_eq!(k.bal(&clearing), "100");
    // Settled refunds: proceeds pot and pre-cutover userAvailable pot (`settledPot: "user"`), plus reversal.
    seed_quote(
        &k,
        "deposit:test:proceeds-ref",
        proceeds.clone(),
        "USDC",
        "20",
    );
    seed_quote(&k, "deposit:test:user-ref", user.clone(), "USDC", "15");
    booked(pay(
        &k,
        &pay_refund("paymentRefund", "r-proc-1", "20", "settled", None),
    ));
    assert_eq!(k.bal(&proceeds), "0");
    booked(pay(
        &k,
        &pay_refund("paymentRefund", "r-user-1", "15", "settled", Some("user")),
    ));
    assert_eq!(k.bal(&user), "0");
    booked(pay(
        &k,
        &pay_refund(
            "paymentRefundReverse",
            "r-user-1",
            "15",
            "settled",
            Some("user"),
        ),
    ));
    assert_eq!(k.bal(&user), "15");
    // Outside-custody fees book once; blank rates keep their own 400 codes; wrong module is 403.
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
    let (status, body) = pay(
        &k,
        &pay_merchant_fee("trade", "pay-mod-1", "100", Some(100)),
    );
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
    // svc-bank holds no grant for paymentCapture.
    let (status, body) = k.keyed(
        "svc-bank",
        "/trpc/postRecipe",
        &pay_capture("pay-unauth", "1"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (403, Some(CALLER_FORBIDDEN)),
        "{}",
        body.compact()
    );
}

#[test]
fn pay_capture_and_refunds_refuse_custody_layer_off_while_outside_custody_fees_still_book() {
    let Some((_db, k)) = pay_door(false) else {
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
    for body in [
        pay_capture(PAY_PAYMENT_ID, "100"),
        pay_refund("paymentRefund", "r-off-1", "10", "clearing", None),
        pay_refund("paymentRefund", "r-off-2", "10", "settled", None),
        pay_refund("paymentRefund", "r-off-3", "10", "settled", Some("user")),
        pay_refund("paymentRefundReverse", "r-off-1", "10", "clearing", None),
    ] {
        let (status, reply) = pay(&k, &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            reply.compact()
        );
    }
    assert_eq!(k.rows(&format!("payment.capture:{PAY_PAYMENT_ID}")), 0);
    // Launch money model: outside-custody fees touch only house fees and treasury receivables, so they still book.
    booked(pay(
        &k,
        &pay_merchant_fee("pay", PAY_PAYMENT_ID, "100", Some(100)),
    ));
    booked(pay(
        &k,
        &pay_partner_fee("card-sandbox", "pay", PAY_PAYMENT_ID, "100", Some(250)),
    ));
    assert_eq!(
        (k.bal(&fees), k.bal(&merchant_recv), k.bal(&partner_recv)),
        ("3.5".to_owned(), "-1".to_owned(), "-2.5".to_owned())
    );
}

// ── svc-pay's settlements, merchant proceeds payouts and returned withdrawals ────────────────────────────────────────

fn pay_settlement(window: &str, gross: &str, fee: &str) -> Json {
    call(
        "merchantSettlement",
        Json::obj([
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("window", Json::str(window)),
            ("assetId", Json::str("USDC")),
            ("gross", Json::str(gross)),
            ("fee", Json::str(fee)),
        ]),
    )
}

fn pay_proceeds_payout(recipe: &str, withdrawal_id: &str, amount: &str) -> Json {
    call(
        recipe,
        Json::obj([
            ("merchantId", Json::str(PAY_MERCHANT)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
            ("rail", Json::str("crypto-native")),
            ("withdrawalId", Json::str(withdrawal_id)),
        ]),
    )
}

fn pay_withdraw_returned(withdrawal_id: &str, amount: &str) -> Json {
    call(
        "withdrawReturned",
        Json::obj([
            ("userId", Json::str(PAY_USER)),
            ("assetId", Json::str("USDC")),
            ("amount", Json::str(amount)),
            ("rail", Json::str("card-sandbox")),
            ("withdrawalId", Json::str(withdrawal_id)),
        ]),
    )
}

#[test]
fn pay_settlement_proceeds_payout_and_withdraw_returned_book_once_and_refuse_unfunded_unbound_and_wrong_caller()
 {
    let Some((_db, k)) = pay_door(true) else {
        return;
    };
    let clearing = usdc_account(
        "module",
        &format!("pay:clearing:{PAY_MERCHANT}"),
        "available",
        None,
    );
    let proceeds = usdc_account(
        "module",
        &format!("pay:proceeds:{PAY_MERCHANT}"),
        "available",
        None,
    );
    let hold_1 = usdc_account(
        "module",
        &format!("pay:proceeds:{PAY_MERCHANT}"),
        "hold",
        Some("payout:s-1:0"),
    );
    let hold_2 = usdc_account(
        "module",
        &format!("pay:proceeds:{PAY_MERCHANT}"),
        "hold",
        Some("payout:s-1:1"),
    );
    let fees = usdc_account("house", "fees:pay", "available", None);
    let user = usdc_account("user", PAY_USER, "available", None);
    // Capture 100 into clearing, then settle with 2.5 fee -> 97.5 proceeds + 2.5 house fees, once.
    booked(pay(&k, &pay_capture(PAY_PAYMENT_ID, "100")));
    let settle = pay_settlement("2026-12-02", "100", "2.5");
    let s1 = booked(pay(&k, &settle));
    let s2 = booked(pay(&k, &settle));
    assert_eq!(s(&s1, "txId"), s(&s2, "txId"));
    assert_eq!(
        k.rows(&format!("settlement:{PAY_MERCHANT}:2026-12-02:USDC")),
        1
    );
    assert_eq!(
        (k.bal(&clearing), k.bal(&proceeds), k.bal(&fees)),
        ("0".to_owned(), "97.5".to_owned(), "2.5".to_owned())
    );
    // Settling past clearing is refused, nothing booked.
    let (status, body) = pay(&k, &pay_settlement("2026-12-03", "10", "0"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(
        k.rows(&format!("settlement:{PAY_MERCHANT}:2026-12-03:USDC")),
        0
    );
    // Proceeds payout hold -> reverse puts money back into proceeds, once each.
    let p_hold_1 = pay_proceeds_payout("merchantProceedsPayoutHold", "s-1:0", "97.5");
    let p_rev_1 = pay_proceeds_payout("merchantProceedsPayoutReverse", "s-1:0", "97.5");
    let h1 = booked(pay(&k, &p_hold_1));
    let h1_again = booked(pay(&k, &p_hold_1));
    assert_eq!(s(&h1, "txId"), s(&h1_again, "txId"));
    assert_eq!(k.rows("pay.proceeds.payout.hold:s-1:0"), 1);
    assert_eq!(
        (k.bal(&proceeds), k.bal(&hold_1)),
        ("0".to_owned(), "97.5".to_owned())
    );
    booked(pay(&k, &p_rev_1));
    booked(pay(&k, &p_rev_1));
    assert_eq!(k.rows("pay.proceeds.payout.reverse:s-1:0"), 1);
    assert_eq!(
        (k.bal(&proceeds), k.bal(&hold_1)),
        ("97.5".to_owned(), "0".to_owned())
    );
    // Second attempt: hold -> settle out through the rail, once each; over-hold is refused.
    let (status, body) = pay(
        &k,
        &pay_proceeds_payout("merchantProceedsPayoutHold", "s-over:0", "100"),
    );
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some(INSUFFICIENT_FUNDS)),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows("pay.proceeds.payout.hold:s-over:0"), 0);
    booked(pay(
        &k,
        &pay_proceeds_payout("merchantProceedsPayoutHold", "s-1:1", "97.5"),
    ));
    let p_settle_2 = pay_proceeds_payout("merchantProceedsPayoutSettle", "s-1:1", "97.5");
    booked(pay(&k, &p_settle_2));
    booked(pay(&k, &p_settle_2));
    assert_eq!(k.rows("pay.proceeds.payout.settle:s-1:1"), 1);
    assert_eq!(
        (k.bal(&proceeds), k.bal(&hold_2)),
        ("0".to_owned(), "0".to_owned())
    );
    // withdrawReturned without a posted settle is refused by the binding check (`ledger.withdraw_return_unbound`).
    let (status, body) = pay(&k, &pay_withdraw_returned("w-none:0", "10"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.withdraw_return_unbound")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows("withdraw.returned:w-none:0"), 0);
    // Fund user, hold and settle a withdrawal, then return a partial amount once; over-return is refused.
    booked(pay(
        &k,
        &call(
            "deposit",
            Json::obj([
                ("userId", Json::str(PAY_USER)),
                ("assetId", Json::str("USDC")),
                ("amount", Json::str("100")),
                ("rail", Json::str("card-sandbox")),
                ("railRef", Json::str("dep-ret-1")),
            ]),
        ),
    ));
    let wd = Json::obj([
        ("userId", Json::str(PAY_USER)),
        ("assetId", Json::str("USDC")),
        ("amount", Json::str("40")),
        ("rail", Json::str("card-sandbox")),
        ("withdrawalId", Json::str("w-ret:0")),
    ]);
    booked(pay(&k, &call("withdrawHold", wd.clone())));
    booked(pay(&k, &call("withdrawSettle", wd)));
    assert_eq!(k.bal(&user), "60");
    let (status, body) = pay(&k, &pay_withdraw_returned("w-ret:0", "40.01"));
    assert_eq!(
        (status, code(&body).as_deref()),
        (400, Some("ledger.withdraw_return_unbound")),
        "{}",
        body.compact()
    );
    assert_eq!(k.rows("withdraw.returned:w-ret:0"), 0);
    let ret = pay_withdraw_returned("w-ret:0", "25");
    let r1 = booked(pay(&k, &ret));
    let r2 = booked(pay(&k, &ret));
    assert_eq!(s(&r1, "txId"), s(&r2, "txId"));
    assert_eq!(k.rows("withdraw.returned:w-ret:0"), 1);
    assert_eq!(k.bal(&user), "85");
    // svc-bank holds no grant for merchantSettlement, proceeds payouts or withdrawReturned.
    for body in [
        pay_settlement("2026-12-04", "10", "0"),
        pay_proceeds_payout("merchantProceedsPayoutHold", "s-unauth:0", "10"),
        pay_withdraw_returned("w-ret:0", "10"),
    ] {
        let (status, reply) = k.keyed("svc-bank", "/trpc/postRecipe", &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (403, Some(CALLER_FORBIDDEN)),
            "{}",
            reply.compact()
        );
    }
}

#[test]
fn pay_settlement_proceeds_payout_and_withdraw_returned_refuse_custody_layer_off() {
    let Some((db, on)) = pay_door(true) else {
        return;
    };
    // Seed a historical settled withdrawal while custody was on so `bindings::withdraw_return` passes once custody is
    // switched off and the custody gate itself is reached.
    booked(pay(
        &on,
        &call(
            "deposit",
            Json::obj([
                ("userId", Json::str(PAY_USER)),
                ("assetId", Json::str("USDC")),
                ("amount", Json::str("40")),
                ("rail", Json::str("card-sandbox")),
                ("railRef", Json::str("dep-w-off")),
            ]),
        ),
    ));
    let wd = Json::obj([
        ("userId", Json::str(PAY_USER)),
        ("assetId", Json::str("USDC")),
        ("amount", Json::str("40")),
        ("rail", Json::str("card-sandbox")),
        ("withdrawalId", Json::str("w-off:0")),
    ]);
    booked(pay(&on, &call("withdrawHold", wd.clone())));
    booked(pay(&on, &call("withdrawSettle", wd)));
    drop(on);
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-pay", "svc-bank"],
            custody_on: false,
        },
    );
    for body in [
        pay_settlement("2026-12-02", "100", "2.5"),
        pay_proceeds_payout("merchantProceedsPayoutHold", "s-off:0", "97.5"),
        pay_proceeds_payout("merchantProceedsPayoutSettle", "s-off:0", "97.5"),
        pay_proceeds_payout("merchantProceedsPayoutReverse", "s-off:0", "97.5"),
        pay_withdraw_returned("w-off:0", "25"),
    ] {
        let (status, reply) = pay(&k, &body);
        assert_eq!(
            (status, code(&reply).as_deref()),
            (412, Some(CUSTODY_LAYER_OFF)),
            "{}",
            reply.compact()
        );
    }
    assert_eq!(
        k.rows(&format!("settlement:{PAY_MERCHANT}:2026-12-02:USDC")),
        0
    );
    assert_eq!(k.rows("withdraw.returned:w-off:0"), 0);
}

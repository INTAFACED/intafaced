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
use support::door::{Kit, Setup, migrated};
use svc_ledger::db::with_client;
use svc_ledger::desk::{self, Actor};
use svc_ledger::errors::{FROZEN, Failure, INVALID_ENTRY, POST_EXPIRED, POSTING_REVERSED};
use svc_ledger::freeze;
use svc_ledger::posting::{self, rules};
use svc_ledger::reversal::{self, ALREADY_REVERSED, TX_NOT_FOUND};
use svc_ledger::status::read_freeze;

const SEED_KEY: &str = "test:operator-reverse:seed-1";
const UNKNOWN: &str = "99999999-9999-4999-8999-999999999999";
const OPERATOR: &str = "11111111-1111-4111-8111-111111111111";
const CHECKER: &str = "22222222-2222-4222-8222-222222222222";

fn door() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-ops", "svc-bank"],
        },
    );
    Some((db, k))
}

fn account(owner_type: &str, owner_id: &str, asset: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str(asset)),
        ("kind", Json::str("available")),
    ])
}

fn leg(account: Json, direction: &str, amount: &str) -> Json {
    Json::obj([
        ("account", account),
        ("direction", Json::str(direction)),
        ("amount", Json::str(amount)),
    ])
}

fn rail(asset: &str) -> Json {
    account("treasury", "rail:local-test", asset)
}

fn fees(asset: &str) -> Json {
    account("treasury", "rail:local-test-b", asset)
}

fn seed_post() -> Json {
    Json::obj([
        ("idempotencyKey", Json::str(SEED_KEY)),
        ("module", Json::str("ledger")),
        ("reason", Json::str("test.seed")),
        (
            "entries",
            Json::Array(vec![
                leg(rail("USDT"), "credit", "10.5"),
                leg(fees("USDT"), "debit", "10.5"),
                leg(rail("BTC"), "credit", "0.000000000000000001"),
                leg(fees("BTC"), "debit", "0.000000000000000001"),
            ]),
        ),
    ])
}

fn seed(k: &Kit) -> String {
    k.engine(&seed_post());
    k.tx(SEED_KEY).unwrap().0
}

fn call(original: &str, ordinal: &str) -> Json {
    Json::obj([
        ("originalTxId", Json::str(original)),
        ("ordinal", Json::str(ordinal)),
        ("reason", Json::str("LOCAL TEST booked to the wrong pot")),
        ("caseRef", Json::str("case-1")),
    ])
}

fn reverse(k: &Kit, caller: &str, original: &str, ordinal: &str) -> (u16, Json) {
    k.keyed(caller, "/trpc/operatorReverse", &call(original, ordinal))
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        other => panic!("{key} is {other:?} in {}", j.compact()),
    }
}

fn key(original: &str, ordinal: &str) -> String {
    format!("ops:reversal:{original}:{ordinal}")
}

fn reversals(k: &Kit) -> i64 {
    let mut c = postgres::Client::connect(&k.url(), postgres::NoTls).unwrap();
    c.query_one(
        "SELECT count(*) FROM ledger.ledger_tx WHERE module = 'ops' AND reason = 'operator.reversal'",
        &[],
    )
    .unwrap()
    .get(0)
}

#[test]
fn one_linked_reversal_posts_and_the_pair_nets_to_zero_per_asset() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    assert_eq!(k.bal(&fees("USDT")), "10.5");

    let (status, reply) = reverse(&k, "svc-ops", &original.to_uppercase(), "1");
    assert_eq!(status, 200, "{}", reply.compact());
    assert_eq!(s(&reply, "idempotencyKey"), key(&original, "1"));
    assert_eq!(s(&reply, "reverses"), original);
    let reversing = s(&reply, "txId");
    assert_ne!(reversing, original);
    assert!(s(&reply, "postedAt").ends_with('Z'));

    let (id, meta) = k.tx(&key(&original, "1")).unwrap();
    assert_eq!(id, reversing);
    assert_eq!(s(&meta, "reverses"), original);
    assert_eq!(s(&meta, "caseRef"), "case-1");
    assert_eq!(s(&meta, "why"), "LOCAL TEST booked to the wrong pot");

    let mut c = postgres::Client::connect(&k.url(), postgres::NoTls).unwrap();
    let nets: Vec<(String, String)> = c
        .query(
            "SELECT e.asset_id, sum(CASE WHEN e.direction = 'debit' THEN e.amount ELSE -e.amount END)::text
               FROM ledger.ledger_entries e
              WHERE e.tx_id IN ($1::text::uuid, $2::text::uuid)
              GROUP BY e.asset_id ORDER BY e.asset_id",
            &[&original, &reversing],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    assert_eq!(nets.len(), 2, "{nets:?}");
    for (asset, net) in &nets {
        assert!(
            net.trim_start_matches('-')
                .chars()
                .all(|ch| ch == '0' || ch == '.'),
            "{asset} nets {net}"
        );
    }
    let legs: i64 = c
        .query_one(
            "SELECT count(*) FROM ledger.ledger_entries WHERE tx_id = $1::text::uuid",
            &[&reversing],
        )
        .unwrap()
        .get(0);
    assert_eq!(legs, 4);
    for asset in ["USDT", "BTC"] {
        assert_eq!(k.bal(&fees(asset)), "0", "{asset}");
        assert_eq!(k.bal(&rail(asset)), "0", "{asset}");
    }
}

#[test]
fn the_same_key_and_body_replays_the_first_booking_and_books_nothing_twice() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let (status, first) = reverse(&k, "svc-ops", &original, "3");
    assert_eq!(status, 200, "{}", first.compact());
    let (status, again) = reverse(&k, "svc-ops", &original, "3");
    assert_eq!(status, 200, "{}", again.compact());
    assert_eq!(again.compact(), first.compact());
    assert_eq!(k.rows(&key(&original, "3")), 1);
    assert_eq!(reversals(&k), 1);
    assert_eq!(k.bal(&fees("USDT")), "0");
}

#[test]
fn a_second_ordinal_is_refused_already_reversed_naming_the_first() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let (_, first) = reverse(&k, "svc-ops", &original, "1");
    let (status, refused) = reverse(&k, "svc-ops", &original, "2");
    assert_eq!(status, 409, "{}", refused.compact());
    assert_eq!(s(&refused, "code"), ALREADY_REVERSED);
    assert_eq!(s(&refused, "reversedBy"), s(&first, "txId"));
    assert_eq!(k.rows(&key(&original, "2")), 0);
    assert_eq!(reversals(&k), 1);
}

// Catches: whoever books it again under its own key is told that it stands, while the books lack it.
#[test]
fn a_booking_that_was_reversed_is_refused_when_it_is_sent_again_and_names_the_reversal() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let again = || {
        posting::book(
            &k.store,
            k.door.posting(),
            &rules::read_post(&seed_post()).unwrap(),
        )
    };
    assert_eq!(again().unwrap().id, original);
    let (_, reply) = reverse(&k, "svc-ops", &original, "1");

    match again() {
        Err(Failure::Ledger { code, message }) => {
            assert_eq!(code, POSTING_REVERSED);
            assert!(message.contains(&s(&reply, "txId")), "{message}");
        }
        other => panic!("not refused: {other:?}"),
    }
    assert_eq!(k.rows(SEED_KEY), 1);
    assert_eq!(k.bal(&fees("USDT")), "0");
}

// Catches: a mistaken reversal that leaves our books short for good, or one taken back that books the amount twice.
#[test]
fn a_mistaken_reversal_is_taken_back_once_and_the_booking_stands_again_under_its_own_key() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let again = || {
        posting::book(
            &k.store,
            k.door.posting(),
            &rules::read_post(&seed_post()).unwrap(),
        )
    };
    let (_, mistake) = reverse(&k, "svc-ops", &original, "1");
    let mistake = s(&mistake, "txId");
    assert_eq!(k.bal(&fees("USDT")), "0");

    let (status, back) = reverse(&k, "svc-ops", &mistake, "1");
    assert_eq!(status, 200, "{}", back.compact());
    assert_eq!(s(&back, "reverses"), mistake);
    for (asset, amount) in [("USDT", "10.5"), ("BTC", "0.000000000000000001")] {
        assert_eq!(k.bal(&fees(asset)), amount, "{asset}");
    }

    // Whoever sends the first booking again hears that it stands, and nothing more is booked.
    assert_eq!(again().unwrap().id, original);
    assert_eq!(k.bal(&fees("USDT")), "10.5");

    // Neither the booking nor the mistake can be taken back a second time.
    for (tx, by) in [(&original, &mistake), (&mistake, &s(&back, "txId"))] {
        let (status, refused) = reverse(&k, "svc-ops", tx, "2");
        assert_eq!(status, 409, "{}", refused.compact());
        assert_eq!(s(&refused, "code"), ALREADY_REVERSED);
        assert_eq!(&s(&refused, "reversedBy"), by);
    }
    assert_eq!(reversals(&k), 2);
    assert_eq!(k.bal(&fees("USDT")), "10.5");

    // The first reversal was right after all: the booking is out again, and sent again it is refused naming the last one.
    let (status, out) = reverse(&k, "svc-ops", &s(&back, "txId"), "1");
    assert_eq!(status, 200, "{}", out.compact());
    assert_eq!(k.bal(&fees("USDT")), "0");
    match again() {
        Err(Failure::Ledger { code, message }) => {
            assert_eq!(code, POSTING_REVERSED);
            assert!(message.contains(&s(&out, "txId")), "{message}");
        }
        other => panic!("not refused: {other:?}"),
    }
}

#[test]
fn two_people_taking_the_same_mistake_back_at_once_book_it_once() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let (_, mistake) = reverse(&k, "svc-ops", &original, "1");
    let mistake = s(&mistake, "txId");
    let answers: Vec<u16> = std::thread::scope(|scope| {
        let handles: Vec<_> = ["1", "2", "3", "4"]
            .into_iter()
            .map(|n| {
                let (k, mistake) = (&k, &mistake);
                scope.spawn(move || reverse(k, "svc-ops", mistake, n).0)
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    assert_eq!(
        answers.iter().filter(|st| **st == 200).count(),
        1,
        "{answers:?}"
    );
    assert_eq!(reversals(&k), 2);
    assert_eq!(k.bal(&fees("USDT")), "10.5");
}

#[test]
fn an_unknown_original_is_refused_tx_not_found_and_nothing_is_booked() {
    let Some((_db, k)) = door() else { return };
    seed(&k);
    let (status, refused) = reverse(&k, "svc-ops", UNKNOWN, "1");
    assert_eq!(status, 404, "{}", refused.compact());
    assert_eq!(s(&refused, "code"), TX_NOT_FOUND);
    assert_eq!(reversals(&k), 0);
}

#[test]
fn a_frozen_ledger_refuses_with_nothing_booked_and_after_the_thaw_the_same_call_books_once() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    freeze::write(
        &k.store,
        freeze::Command::Freeze {
            reason: "operatorReverse freeze test",
            actor: OPERATOR,
        },
    )
    .unwrap();
    let (status, refused) = reverse(&k, "svc-ops", &original, "1");
    assert_eq!(status, 412, "{}", refused.compact());
    assert_eq!(s(&refused, "code"), FROZEN);
    assert_eq!(reversals(&k), 0);
    assert_eq!(k.bal(&fees("USDT")), "10.5");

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
    let (status, reply) = reverse(&k, "svc-ops", &original, "1");
    assert_eq!(status, 200, "{}", reply.compact());
    assert_eq!(reversals(&k), 1);
}

#[test]
fn the_database_refuses_a_second_reversal_that_skipped_the_doors_check() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let (status, _) = reverse(&k, "svc-ops", &original, "1");
    assert_eq!(status, 200);
    let legs = svc_ledger::db::with_client(k.store.pool().unwrap(), |c| {
        reversal::original_legs(c, &original)
    })
    .unwrap()
    .unwrap();
    let second = reversal::operator_reverse(&original, &legs, "2", "LOCAL TEST", "case-2").unwrap();
    let booked = posting::book(&k.store, k.door.posting(), &second);
    assert!(booked.is_err(), "{booked:?}");
    assert_eq!(k.rows(&key(&original, "2")), 0);
    assert_eq!(reversals(&k), 1);
}

// Catches: a reversal that was signed long ago and booked now, because only the host's own clock was asked.
#[test]
fn a_reversal_signed_too_long_ago_by_the_databases_clock_books_nothing() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let asked = service_kit::schema::Value::from_json(&call(&original, "1"));
    let now = service_kit::s2s::system_seconds();
    let (status, reply) = reversal::answer(&k.store, k.door.posting(), &asked, Some(now - 6 * 60));
    assert_ne!(status, 200);
    assert_eq!(s(&reply, "code"), POST_EXPIRED);
    assert_eq!(reversals(&k), 0);
    let (status, _) = reversal::answer(&k.store, k.door.posting(), &asked, Some(now));
    assert_eq!(status, 200);
    assert_eq!(reversals(&k), 1);
}

#[test]
fn two_keys_racing_book_once_and_the_other_is_refused_naming_the_winner() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let answers: Vec<(u16, Json)> = std::thread::scope(|scope| {
        let handles: Vec<_> = ["1", "2", "3", "4"]
            .into_iter()
            .map(|n| {
                let (k, original) = (&k, &original);
                scope.spawn(move || reverse(k, "svc-ops", original, n))
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let won: Vec<&Json> = answers
        .iter()
        .filter(|(st, _)| *st == 200)
        .map(|(_, j)| j)
        .collect();
    assert_eq!(won.len(), 1, "{answers:?}");
    let winner = s(won[0], "txId");
    for (status, reply) in answers.iter().filter(|(st, _)| *st != 200) {
        assert_eq!(*status, 409, "{}", reply.compact());
        assert_eq!(s(reply, "code"), ALREADY_REVERSED);
        assert_eq!(s(reply, "reversedBy"), winner);
    }
    assert_eq!(reversals(&k), 1);
}

#[test]
fn the_desks_one_transaction_read_shows_both_links() {
    let Some((_db, k)) = door() else { return };
    let original = seed(&k);
    let actor = Actor {
        actor_id: OPERATOR,
        request_id: Some("req-reverse"),
    };
    let before = desk::operator_tx_get(&k.store, actor, &original).unwrap();
    assert_eq!(before.get("reversedBy"), Some(&Json::Null));
    assert_eq!(before.get("reverses"), Some(&Json::Null));

    let (_, reply) = reverse(&k, "svc-ops", &original, "1");
    let reversing = s(&reply, "txId");
    let read = desk::operator_tx_get(&k.store, actor, &original).unwrap();
    assert_eq!(s(&read, "reversedBy"), reversing);
    assert_eq!(read.get("reverses"), Some(&Json::Null));
    let back = desk::operator_tx_get(&k.store, actor, &reversing).unwrap();
    assert_eq!(s(&back, "reverses"), original);
    assert_eq!(back.get("reversedBy"), Some(&Json::Null));
    assert_eq!(s(&back, "module"), "ops");
    assert_eq!(s(&back, "reason"), "operator.reversal");
}

#[test]
fn an_original_that_moved_a_customers_balance_is_refused_invalid_entry_with_nothing_booked() {
    let Some(db) = migrated() else { return };
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &["svc-ops"],
        },
    );
    let customer = account("user", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "USDT");
    k.engine(&Json::obj([
        ("idempotencyKey", Json::str(SEED_KEY)),
        ("module", Json::str("ledger")),
        ("reason", Json::str("deposit.credited")),
        (
            "entries",
            Json::Array(vec![
                leg(rail("USDT"), "credit", "10.5"),
                leg(customer.clone(), "debit", "10.5"),
            ]),
        ),
    ]));
    let original = k.tx(SEED_KEY).unwrap().0;
    let (status, refused) = reverse(&k, "svc-ops", &original, "1");
    assert_eq!(status, 400, "{}", refused.compact());
    assert_eq!(s(&refused, "code"), INVALID_ENTRY);
    assert_eq!(
        s(&refused, "message"),
        "A reversal touches only INTAFACED's own records; the original moves a customer's balance"
    );
    assert_eq!(reversals(&k), 0);
    assert_eq!(k.rows(&key(&original, "1")), 0);
    assert_eq!(k.bal(&customer), "10.5");
}

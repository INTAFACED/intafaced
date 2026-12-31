#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_kit::{
    CardAsk, HOLDER, Kit, Opts, authorize, capture, count, issue, kit, reverse, row, set_status,
    text,
};

use service_kit::json::Json;

fn plain() -> Option<Kit> {
    kit(Opts::default())
}

fn card(k: &Kit) -> String {
    issue(k, CardAsk::default())
}

fn id(a: &Json) -> String {
    text(a, "authorizationId")
}

fn auth_row(k: &Kit, card: &str, reference: &str) -> Vec<Option<String>> {
    row(
        k,
        &format!(
            "SELECT decision::text, status::text, partner_hold_ref, amount::text, id::text FROM bank.card_authorizations \
              WHERE card_id = '{card}' AND authorization_ref = '{reference}'"
        ),
    )
}

#[test]
fn declines_on_a_frozen_card_and_the_freeze_is_what_a_user_reaches_for_first() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    set_status(&k, &c, "frozen");
    let a = authorize(&k, &c, "auth-1", "10").ok();
    assert_eq!(text(&a, "decision"), "declined");
    assert_eq!(text(&a, "declineCode"), "bank.card_not_active");
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "500");
}

#[test]
fn declines_above_the_per_authorisation_ceiling() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "5000");
    let c = issue(
        &k,
        CardAsk {
            limit: Some("200"),
            ..CardAsk::default()
        },
    );
    let over = authorize(&k, &c, "auth-1", "200.000000000000000001").ok();
    assert_eq!(text(&over, "declineCode"), "bank.card_limit_exceeded");
    let on_the_line = authorize(&k, &c, "auth-2", "200").ok();
    assert_eq!(text(&on_the_line, "decision"), "approved");
}

#[test]
fn returns_a_declined_authorisation_on_redelivery_and_does_not_hold() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "50");
    let c = card(&k);
    let first = authorize(&k, &c, "auth-1", "120").ok();
    let again = authorize(&k, &c, "auth-1", "1").ok();
    assert_eq!(id(&again), id(&first));
    assert_eq!(text(&again, "decision"), "declined");
    assert_eq!(
        text(&again, "declineCode"),
        "bank.card_partner_insufficient_funds"
    );
    assert_eq!(auth_row(&k, &c, "auth-1")[1].as_deref(), Some("rejected"));
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "50");
    assert_eq!(k.held("USDT"), "0");
}

#[test]
fn refuses_a_settlement_that_disagrees_with_the_amount_its_row_was_claimed_for() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let auth = id(&authorize(&k, &c, "auth-1", "100").ok());
    k.posting.freeze(true);
    assert_eq!(
        capture(&k, &c, "auth-1", "40").code(),
        "bank.posting_frozen"
    );
    assert_eq!(
        reverse(&k, &c, "auth-1").code(),
        "bank.card_settlement_kind_conflict"
    );
    k.posting.freeze(false);
    assert_eq!(
        capture(&k, &c, "auth-1", "100").code(),
        "bank.card_settlement_amount_conflict"
    );
    assert_eq!(k.held("USDT"), "100");
    assert_eq!(
        count(
            &k,
            &format!("SELECT count(*) FROM bank.card_cashback WHERE authorization_id = '{auth}'")
        ),
        0
    );
    let r = capture(&k, &c, "auth-1", "40").ok();
    assert_eq!(text(&r, "captured"), "40");
    assert_eq!(text(&r, "returned"), "60");
    assert_eq!(k.held("USDT"), "0");
}

#[test]
fn refuses_to_capture_against_a_declined_authorisation_which_holds_nothing() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "10");
    let c = card(&k);
    assert_eq!(
        text(&authorize(&k, &c, "auth-1", "120").ok(), "decision"),
        "declined"
    );
    assert_eq!(
        capture(&k, &c, "auth-1", "120").code(),
        "bank.card_authorization_declined"
    );
}

#[test]
fn conserves_value_across_issue_authorise_decline_partial_capture_and_reversal() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "1000");
    let c = card(&k);
    authorize(&k, &c, "auth-1", "300").ok();
    capture(&k, &c, "auth-1", "180").ok();
    authorize(&k, &c, "auth-2", "90").ok();
    reverse(&k, &c, "auth-2").ok();
    let declined = authorize(&k, &c, "auth-3", "5000").ok();
    assert_eq!(text(&declined, "decision"), "declined");
    assert_eq!(k.money().total("USDT"), "1000");
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "820");
    assert_eq!(k.held("USDT"), "0");
}

fn converting(k: &Kit, limit: &'static str) -> String {
    issue(
        k,
        CardAsk {
            asset: Some("BTC"),
            limit: Some(limit),
            ..CardAsk::default()
        },
    )
}

#[test]
fn declines_a_card_that_settles_in_another_asset_and_converts_nothing() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "BTC", "1");
    let c = converting(&k, "1");
    k.db.client()
        .execute("UPDATE bank.cards SET settlement_asset_id = 'USDT'", &[])
        .unwrap();
    let a = authorize(&k, &c, "auth-1", "0.5").ok();
    assert_eq!(text(&a, "decision"), "declined");
    assert_eq!(text(&a, "declineCode"), "bank.card_not_active");
    assert_eq!(count(&k, "SELECT count(*) FROM bank.card_conversions"), 0);
    assert_eq!(k.money().holds(HOLDER, None, "BTC"), "1");
}

#[test]
fn a_card_move_without_its_founders_approval_moves_nothing() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let bare = crate::card_ops_kit::call(
        &k,
        crate::card_ops_kit::OPERATOR,
        crate::card_ops_kit::DESK,
        "ops.cardAuthorize",
        &Json::obj([
            ("cardId", Json::str(c.clone())),
            ("authorizationRef", Json::str("auth-1")),
            ("amount", Json::str("10")),
        ]),
    );
    assert_eq!(bare.code(), "action_approval.missing");
    let wrong = k.desk.issue(
        "bank.card_authorize",
        &[
            ("cardId".to_owned(), c.clone()),
            ("authorizationRef".to_owned(), "auth-1".to_owned()),
            ("amount".to_owned(), "10".to_owned()),
        ],
    );
    let mut fields = vec![
        ("cardId".to_owned(), Json::str(c.clone())),
        ("authorizationRef".to_owned(), Json::str("auth-1")),
        ("amount".to_owned(), Json::str("11")),
    ];
    fields.extend(wrong.into_iter().map(|(k2, v)| (k2.to_owned(), v)));
    let refused = crate::card_ops_kit::call(
        &k,
        crate::card_ops_kit::OPERATOR,
        crate::card_ops_kit::DESK,
        "ops.cardAuthorize",
        &Json::Object(fields),
    );
    assert_eq!(refused.code(), "action_approval.consume_failed");
    assert_eq!(
        count(&k, "SELECT count(*) FROM bank.card_authorizations"),
        0
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDT"), "500");
}

#[test]
fn every_other_staff_door_for_card_money_wants_a_second_person_and_moves_nothing_without_one() {
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDT", "500");
    let c = card(&k);
    let _auth = id(&authorize(&k, &c, "auth-1", "100").ok());
    let journal = k.money().posts();
    let on = || ("cardId", Json::str(c.clone()));
    let held = || ("authorizationRef", Json::str("auth-1"));
    let amount = || ("amount", Json::str("3"));
    let doors = [
        ("ops.cardCapture", Json::obj([on(), held(), amount()])),
        ("ops.cardReverse", Json::obj([on(), held()])),
        ("ops.cardResumeSettlement", Json::obj([on(), held()])),
    ];
    for (path, input) in doors {
        let a = crate::card_ops_kit::call(
            &k,
            crate::card_ops_kit::OPERATOR,
            crate::card_ops_kit::DESK,
            path,
            &input,
        );
        assert_eq!(a.code(), "action_approval.missing", "{path}");
    }
    assert_eq!(k.desk.consumed(), 1);
    assert_eq!(k.money().posts(), journal);
    assert_eq!(k.held("USDT"), "100");
}

fn signed_issuer(opts: Opts) -> Option<(Kit, [u8; 32])> {
    use std::collections::BTreeMap;
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).unwrap();
    let path = std::env::temp_dir().join(service_kit::approvals::random_uuid().unwrap());
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&path)
            .unwrap();
        f.write_all(&key).unwrap();
    }
    let settings = BTreeMap::from([
        ("RAIL_ISSUER".into(), "stand-in".into()),
        ("RAIL_ISSUER_SECRET_FILE".into(), path.display().to_string()),
    ]);
    let built = crate::card_ops_kit::with_settings(opts, settings);
    std::fs::remove_file(path).unwrap();
    built.map(|k| (k, key))
}

fn send_notice(k: &Kit, key: &[u8; 32], body: &str, peer: &str) -> service_kit::server::Response {
    use hmac::{Hmac, Mac};
    use service_kit::server::Request;
    use sha2::Sha256;
    use svc_bank::door::system_now;
    let t = system_now().0 / 1000;
    let mut mac = Hmac::<Sha256>::new_from_slice(key).unwrap();
    mac.update(format!("{t}.{body}").as_bytes());
    let signature = format!("t={t},v1={:x}", mac.finalize().into_bytes());
    k.door.handle_from(
        &Request {
            url: "/test-issuer/notice",
            method: "POST",
            headers: &[("issuer-signature".into(), signature)],
            body,
        },
        "event",
        peer,
    )
}

#[test]
fn advice_waits_for_the_book_then_releases_once() {
    use service_kit::pg::Pool;
    use svc_bank::door::system_now;
    use svc_bank::partner::{
        Funding, TestPartner,
        journal::{Entry, Journal, Postgres, Unwritten},
        router::Wiring,
    };

    #[derive(Debug)]
    struct Restart {
        book: Postgres,
        first: bool,
    }
    impl Journal for Restart {
        fn write(&mut self, next: i64, entries: &[Entry]) -> Result<(), Unwritten> {
            self.book.write(next, entries)
        }
        fn from(&mut self, next: i64) -> Result<Vec<Entry>, String> {
            if std::mem::take(&mut self.first) {
                return Err("reading the book".into());
            }
            self.book.from(next)
        }
    }
    let Some((mut k, key)) = signed_issuer(Opts {
        lasts: true,
        ..Default::default()
    }) else {
        return;
    };
    let c = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    k.money()
        .0
        .lock()
        .fund(
            HOLDER,
            &Funding {
                fund_id: "start".into(),
                asset_id: "USDC".into(),
                amount: crate::card_ops_kit::amt("5"),
            },
            system_now(),
        )
        .unwrap();
    let at = system_now().0;
    let ask = format!(
        r#"{{"is":"ask","id":"A","card":"{c}","minor":"100","currency":"USD","shop":{{"name":"Cafe","category":"5812","country":"GB","online":true}},"at":{at},"answerBy":{}}}"#,
        at + 2000
    );
    let advice = format!(
        r#"{{"is":"advice","id":"advice:A","ask":"A","approved":false,"card":"{c}","minor":"100","currency":"USD","at":{at},"answerBy":{}}}"#,
        at + 2000
    );
    let send = |bank: &Kit, body: &str| send_notice(bank, &key, body, "127.0.0.1");
    assert_eq!(send(&k, &ask).body, r#"{"approved":true}"#);
    assert_eq!(k.held("USDC"), "1");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "4");

    let receipts = |bank: &Kit| {
        count(
            bank,
            "SELECT count(*) FROM bank.card_notices WHERE event_id='advice:A'",
        )
    };
    let wiring = |partner| Wiring {
        partner: Some(partner),
        freeze: Box::new(k.posting.clone()),
        ..Wiring::none()
    };
    // A readable book that doesn't hold this account gives a final refusal.
    k.door = k.door.with_partner(wiring(TestPartner::new().unwrap()));
    assert_eq!(send(&k, &advice).status, 409);
    assert_eq!(receipts(&k), 0);

    let book = Restart {
        book: Postgres(Pool::new(&k.db.url, 1)),
        first: true,
    };
    k.door = k.door.with_partner(wiring(
        TestPartner::new().unwrap().with_journal(Box::new(book)),
    ));
    assert_eq!(send(&k, &advice).status, 503);
    assert_eq!(receipts(&k), 0);
    // The partner waits one second before reading its book again.
    std::thread::sleep(std::time::Duration::from_secs(1));
    for _ in 0..2 {
        assert_eq!(send(&k, &advice).status, 200);
        assert_eq!(receipts(&k), 1);
        assert_eq!(k.held("USDC"), "0");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "5");
    }
}

#[test]
fn signed_issuer_uses_only_spending_and_resumes_after_a_lost_partner_reply() {
    use svc_bank::door::system_now;
    let Some((k, key)) = signed_issuer(Opts::default()) else {
        return;
    };
    let c = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    k.money().fund(HOLDER, None, "USDC", "100");
    k.db.client()
        .execute(
            "UPDATE bank.cards SET only_merchant='Cafe',only_category='5812',daily_limit=20.01, monthly_limit=25 WHERE id=$1::text::uuid",
            &[&c],
        )
        .unwrap();
    let send = |body: &str, peer: &str| send_notice(&k, &key, body, peer);
    let event = |kind: &str, id: &str, amount: &str, last: bool| {
        let at = system_now().0;
        format!(
            r#"{{"is":"{kind}","id":"{id}","card":"{c}","minor":"{amount}","currency":"USD","shop":{{"name":"Cafe","category":"5812","country":"GB","online":true}},"at":{at},"answerBy":{},"ask":"A","last":{last}}}"#,
            at + 2000
        )
    };
    let local = |body: &str| send(body, "127.0.0.1");
    for (id, from, to) in [("shop", "Cafe", "Other"), ("category", "5812", "5813")] {
        let blocked = event("ask", id, "100", false).replace(from, to);
        assert_eq!(local(&blocked).body, r#"{"approved":false}"#);
        assert_eq!(k.held("USDC"), "0");
    }
    let paused = event("ask", "paused", "100", false);
    k.db.client().execute("INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed)
      VALUES('paused',$1::text::uuid,'paused',$2,'ask',1,100,0,0,0,0,100,0,0,0,0,0,false)",&[&c,&paused]).unwrap();
    set_status(&k, &c, "frozen");
    assert_eq!(local(&paused).body, r#"{"approved":false}"#);
    assert_eq!(k.held("USDC"), "0");
    set_status(&k, &c, "active");
    let declined = event("advice", "advice:paused", "100", false)
        .replace(r#""ask":"A""#, r#""ask":"paused""#)
        .replace(r#""last":false"#, r#""approved":false"#);
    assert_eq!(local(&declined).status, 200);
    {
        use crate::card_ops_kit::{CUSTOMER, call};
        let report = call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.partnerHeld",
            &Json::obj([("cardId", Json::str(&c)), ("limit", Json::int(1))]),
        )
        .ok();
        let Some(Json::Array(rows)) = report.get("notices") else {
            panic!("activity missing")
        };
        assert_eq!(text(&rows[0], "reason"), "bank.card_frozen");
    }
    // A posted reservation is still awaiting the live answer. Recreate
    // that interruption and let housekeeping run before the second read.
    let interrupted = |id: &str| {
        let body = event("ask", id, "100", false);
        assert_eq!(local(&body).body, r#"{"approved":true}"#);
        k.db.client()
            .execute(
                "UPDATE bank.card_notices SET done=false WHERE event_id=$1",
                &[&id],
            )
            .unwrap();
        k.door.recover_card_receipts().unwrap();
        assert_eq!(
            count(
                &k,
                "SELECT count(*) FROM bank.card_notices WHERE NOT done AND hold=100"
            ),
            1
        );
        assert_eq!(k.held("USDC"), "1");
        body
    };
    let ordinary = interrupted("ordinary");
    assert_eq!(local(&ordinary).body, r#"{"approved":true}"#);
    assert_eq!(k.held("USDC"), "1");
    // The issuer owns expiry at seven days. Its collection can still
    // arrive before the bank's fallback a day later.
    k.db.client().execute("UPDATE bank.card_notices SET recorded_at=now()-interval '169 hours' WHERE event_id='ordinary'", &[]).unwrap();
    k.door.recover_card_receipts().unwrap();
    assert_eq!(k.held("USDC"), "1");
    let linked = |kind: &str, id: &str, ask: &str| {
        event(kind, id, "100", true).replace(r#""ask":"A""#, &format!(r#""ask":"{ask}""#))
    };
    let collect = linked("cleared", "collected", "ordinary");
    assert_eq!(local(&collect).status, 200);
    assert_eq!(k.held("USDC"), "0");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "99");
    assert_eq!(
        local(&linked("refund", "collected-back", "ordinary")).status,
        200
    );
    for (id, update) in [
        ("less", "per_authorization_limit=0.50"),
        ("elsewhere", "only_merchant='Other'"),
        ("less_daily", "daily_limit=0.50"),
    ] {
        let pending = interrupted(id);
        k.db.client()
            .execute(
                &format!("UPDATE bank.cards SET {update} WHERE id=$1::text::uuid"),
                &[&c],
            )
            .unwrap();
        assert_eq!(local(&pending).body, r#"{"approved":false}"#);
        assert_eq!(k.held("USDC"), "0");
        k.db.client().execute("UPDATE bank.cards SET per_authorization_limit=1000,only_merchant='Cafe',daily_limit=20.01 WHERE id=$1::text::uuid",&[&c]).unwrap();
        assert_eq!(local(&pending).body, r#"{"approved":false}"#);
    }
    let stopped = interrupted("issuer-no");
    let no = linked("advice", "advice:issuer-no", "issuer-no")
        .replace(r#""last":true"#, r#""approved":false"#);
    assert_eq!(local(&no).status, 200);
    assert_eq!(local(&stopped).body, r#"{"approved":false}"#);
    assert_eq!(k.held("USDC"), "0");
    let early = linked("released", "early", "cancelled");
    assert_eq!(local(&early).status, 200);
    assert_eq!(local(&early).status, 200);
    assert_eq!(
        local(&event("ask", "cancelled", "100", false)).body,
        r#"{"approved":false}"#
    );
    let late = linked("cleared", "cancelled-sale", "cancelled");
    let response = local(&late);
    assert!(response.body.contains(r#""refused":true"#));
    assert!(response.body.contains(r#""captured":"0""#));
    assert_eq!(local(&late).body, response.body);
    assert_eq!(k.held("USDC"), "0");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "100");
    let credit = event("refund", "E", "500", true);
    assert_eq!(local(&credit).status, 503);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "100");
    let ask = event("ask", "A", "2000", false);
    assert_eq!(
        local(&ask.replace(&c, &crate::card_ops_kit::uuid())).status,
        409
    );
    k.db.client().execute("UPDATE bank.cards SET channel_abroad=false,residence_country='US' WHERE id=$1::text::uuid",&[&c]).unwrap();
    assert_eq!(
        local(&event("ask", "foreign", "100", false)).body,
        r#"{"approved":false}"#
    );
    k.db.client()
        .execute(
            "UPDATE bank.cards SET channel_abroad=true WHERE id=$1::text::uuid",
            &[&c],
        )
        .unwrap();
    assert_eq!(send(&ask, "192.0.2.10").status, 401);
    assert_eq!(local(&ask).body, r#"{"approved":true}"#);
    assert_eq!(local(&ask).body, r#"{"approved":true}"#);
    assert_eq!(local(&event("ask", "A", "2100", false)).status, 409);
    assert_eq!(k.held("USDC"), "20");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "80");
    let approved = || {
        use crate::card_ops_kit::{CUSTOMER, call};
        let list = call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.list",
            &Json::obj([("limit", Json::int(200))]),
        )
        .ok();
        let Json::Array(cards) = list else {
            panic!("missing card list")
        };
        let Some(Json::Array(open)) = cards
            .iter()
            .find(|one| one.get("id") == Some(&Json::str(&c)))
            .and_then(|one| one.get("approved"))
        else {
            panic!("missing approvals");
        };
        open.clone()
    };
    assert_eq!(approved().len(), 1);
    assert_eq!(approved()[0].get("amount"), Some(&Json::str("20.00")));
    assert_eq!(approved()[0].get("to"), Some(&Json::str("Cafe")));
    // The $20 is still theirs until the shop collects it, so their total stays $100.
    let theirs = || {
        use crate::card_ops_kit::{CUSTOMER, call};
        let Json::Array(rows) = call(
            &k,
            HOLDER,
            CUSTOMER,
            "spaces.list",
            &Json::obj([("limit", Json::int(50))]),
        )
        .ok() else {
            panic!("spaces")
        };
        let mut all: Vec<String> = rows
            .iter()
            .filter(|r| text(r, "assetId") == "USDC")
            .map(|r| {
                let why = r.get("setAside").map(|w| format!(" {}", text(w, "for")));
                text(r, "balance") + &why.unwrap_or_default()
            })
            .collect();
        all.sort();
        all
    };
    // What an open purchase holds says so, and is no money that the bank keeps back.
    assert_eq!(theirs(), ["20 card", "80"]);
    set_status(&k, &c, "frozen");
    assert_eq!(
        local(&event("ask", "B", "100", false)).body,
        r#"{"approved":false}"#
    );
    // The shop already received a yes. An account freeze does not cancel it.
    k.lock.0.locks.lock().unwrap().insert(
        HOLDER.to_owned(),
        svc_bank::transfers::ports::LockState {
            self_frozen: true,
            ..Default::default()
        },
    );
    let first = event("cleared", "C", "1250", false);
    assert_eq!(local(&first).status, 200);
    k.db.client()
        .execute(
            "UPDATE bank.card_notices SET done=false WHERE event_id='C'",
            &[],
        )
        .unwrap();
    assert_eq!(local(&first).status, 200);
    assert_eq!(k.held("USDC"), "7.5");
    assert_eq!(approved()[0].get("amount"), Some(&Json::str("7.50")));
    k.lock.0.locks.lock().unwrap().remove(HOLDER);
    assert_eq!(theirs(), ["7.5 card", "80"]);
    assert_eq!(local(&event("cleared", "D", "950", true)).status, 200);
    assert_eq!(k.held("USDC"), "0");
    assert_eq!(theirs(), ["80"]);
    assert_eq!(
        row(
            &k,
            "SELECT review::text FROM bank.card_notices WHERE event_id='D'"
        )[0]
        .as_deref(),
        Some("200")
    );
    // The decision on a dispute belongs to that event, not to an earlier adjustment.
    assert_eq!(
        local(&event("dispute", "question", "100", true)).status,
        200
    );
    assert_eq!(local(&event("lost", "answer", "100", true)).status, 200);
    {
        use crate::card_ops_kit::{CUSTOMER, call};
        let report = call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.partnerHeld",
            &Json::obj([("cardId", Json::str(&c)), ("limit", Json::int(3))]),
        )
        .ok();
        let Some(Json::Array(rows)) = report.get("notices") else {
            panic!("activity")
        };
        assert_eq!(text(&rows[0], "kind"), "lost");
        assert_eq!(text(&rows[0], "review"), "0");
        assert_eq!(text(&rows[2], "review"), "200");
    }
    assert_eq!(local(&credit).status, 200);
    assert_eq!(local(&credit).status, 200);
    // $2 of the $5 refund cancels the part above the buyer's $20 hold.
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "83");
    assert_eq!(
        row(
            &k,
            "SELECT excess::text FROM bank.card_notices WHERE event_id='E'"
        )[0]
        .as_deref(),
        Some("0")
    );
    set_status(&k, &c, "active");
    assert_eq!(
        local(&event("ask", "F", "1", false)).body,
        r#"{"approved":true}"#
    );
    assert_eq!(
        local(&event("ask", "G", "1", false)).body,
        r#"{"approved":false}"#
    );
    assert_eq!(k.held("USDC"), "0.01");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "82.99");
    let linked = |kind: &str, id: &str, amount: &str, ref_id: &str| {
        event(kind, id, amount, true).replace(r#""ask":"A""#, &format!(r#""ask":"{ref_id}""#))
    };
    // The card itself is open. What stands in the way is the account, or the partner.
    k.db.client()
        .execute(
            "UPDATE bank.cards SET daily_limit=NULL, monthly_limit=NULL WHERE id=$1::text::uuid",
            &[&c],
        )
        .unwrap();
    let shut = |self_frozen, locked| {
        k.lock.0.locks.lock().unwrap().insert(
            HOLDER.to_owned(),
            svc_bank::transfers::ports::LockState {
                self_frozen,
                locked,
                unlocks_at: None,
            },
        );
    };
    let partner = |down: bool, figures: &str| {
        let mut state = k.door.partner().partner.as_ref().unwrap().lock();
        let mut sw = state.board.get(HOLDER);
        sw.down = down;
        figures.clone_into(&mut sw.figures);
        state.board.set(HOLDER, sw);
    };
    let refused = |id: &str| {
        assert_eq!(
            local(&event("ask", id, "100", false)).body,
            r#"{"approved":false}"#,
            "{id}"
        );
        assert_eq!(k.held("USDC"), "0.01", "{id}");
        row(
            &k,
            &format!("SELECT reason FROM bank.card_notices WHERE event_id='{id}' AND done"),
        )[0]
        .clone()
        .unwrap()
    };
    shut(true, false);
    assert_eq!(refused("frozen"), "bank.account_frozen_self");
    shut(false, true);
    assert_eq!(refused("locked"), "bank.security_locked");
    shut(false, false);
    partner(true, "live");
    assert_eq!(refused("away"), "unknown");
    partner(false, "stale");
    assert_eq!(refused("old"), "unknown");
    partner(false, "live");
    assert_eq!(
        local(&event("ask", "open", "100", false)).body,
        r#"{"approved":true}"#
    );
    // A hold was written before the answer was committed. On recovery the
    // owner's current decision wins, and that same answer survives a thaw.
    let before = event("ask", "before", "100", false);
    assert_eq!(local(&before).body, r#"{"approved":true}"#);
    k.db.client()
        .execute(
            "UPDATE bank.card_notices SET done=false WHERE event_id='before'",
            &[],
        )
        .unwrap();
    shut(true, false);
    assert_eq!(local(&before).body, r#"{"approved":false}"#);
    assert_eq!(k.held("USDC"), "1.01");
    shut(false, false);
    assert_eq!(local(&before).body, r#"{"approved":false}"#);
    assert_eq!(k.held("USDC"), "1.01");
    // Resume a saved hold after the answer window, a saved return before
    // it was posted, and an old approval that never heard from the issuer.
    for (id, update) in [
        (
            "slow",
            "done=false,body=jsonb_set(body::jsonb,'{answerBy}','1')::text",
        ),
        (
            "saved",
            "done=false,reason='deadline',release=hold,hold=0,held=0,closed=true",
        ),
        ("unheard", "recorded_at=now()-interval '8 days'"),
    ] {
        assert_eq!(
            local(&event("ask", id, "50", false)).body,
            r#"{"approved":true}"#
        );
        assert_eq!(k.held("USDC"), "1.51");
        k.db.client()
            .execute(
                &format!("UPDATE bank.card_notices SET {update} WHERE event_id=$1"),
                &[&id],
            )
            .unwrap();
        k.door.run_till_jobs().unwrap();
        k.door.run_till_jobs().unwrap();
        assert_eq!(k.held("USDC"), "1.01");
        assert_eq!(
            k.db.client()
                .query_one(
                    "SELECT sum(release)::bigint FROM bank.card_notices WHERE purchase=$1 AND done",
                    &[&id]
                )
                .unwrap()
                .get::<_, i64>(0),
            50
        );
    }
    // What came before still finishes on a shut account, and its money comes back.
    shut(true, true);
    assert_eq!(
        local(&linked("released", "give-back", "100", "open")).status,
        200
    );
    shut(false, false);
    assert_eq!(k.held("USDC"), "0.01");
    k.db.client()
        .execute(
            "UPDATE bank.cards SET daily_limit=20.01, monthly_limit=25 WHERE id=$1::text::uuid",
            &[&c],
        )
        .unwrap();

    // The operator can stop new holds while old ones continue to settle.
    k.db.client().execute("INSERT INTO bank.partner_stops(partner_id, stopped_kinds,revision,reason,approved_by) VALUES('test-partner',ARRAY['card_hold'],1,'Review new requests','approver-2') ON CONFLICT(partner_id) DO UPDATE SET stopped_kinds=EXCLUDED.stopped_kinds",&[]).unwrap();
    // A proposed hold was never posted before the stop. It is now past
    // its deadline, so the following release must not wait behind it.
    k.db.client().execute("INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed)
      VALUES('old-ask',$1::text::uuid,'old-ask','{\"answerBy\":1,\"minor\":\"1\"}','ask',1,1,0,0,0,0,1,0,0,0,0,0,false)",&[&c]).unwrap();
    assert_eq!(local(&linked("released", "cancel", "1", "F")).status, 200);
    k.db.client().execute("UPDATE bank.partner_stops SET stopped_kinds=ARRAY[]::text[] WHERE partner_id='test-partner'",&[]).unwrap();
    assert_eq!(
        local(&event("ask", "again", "1", false)).body,
        r#"{"approved":true}"#
    );
    assert_eq!(
        local(&linked("released", "expire:again", "1", "again")).status,
        200
    );
    assert_eq!(k.held("USDC"), "0");
    let standby = linked("advice", "advice:absent", "1", "absent")
        .replace(r#""last":true"#, r#""approved":true"#);
    assert_eq!(local(&standby).status, 200);
    assert_eq!(
        local(&event("ask", "full", "1", false)).body,
        r#"{"approved":false}"#
    );
    assert_eq!(local(&linked("cleared", "late", "1", "absent")).status, 200);
    assert_eq!(
        local(&linked("refund", "settled", "1", "absent")).status,
        200
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "83");
    // The same issuer purchase may be credited back on a successor, but a
    // second refund must never pay back more than the original debit.
    set_status(&k, &c, "closed");
    let successor = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    k.db.client()
        .execute(
            "UPDATE bank.cards SET replaces_card_id=$2::text::uuid WHERE id=$1::text::uuid",
            &[&successor, &c],
        )
        .unwrap();
    let refund = event("refund", "successor", "1700", true).replace(&c, &successor);
    assert_eq!(local(&refund).status, 200);
    assert_eq!(local(&refund).status, 200);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "100");
}

/// Every state is asked twice at the till: a cent above what the card panel says, then exactly that.
#[test]
fn a_purchase_takes_exactly_what_the_card_says_it_can_take_and_refuses_a_cent_more_for_that_reason()
{
    use crate::card_ops_kit::{CUSTOMER, call};
    use hmac::{Hmac, Mac};
    use service_kit::server::Request;
    use sha2::Sha256;
    use std::collections::{BTreeMap, BTreeSet};
    use svc_bank::door::system_now;
    use svc_bank::transfers::ports::LockState;
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).unwrap();
    let path = std::env::temp_dir().join(crate::card_ops_kit::uuid());
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&path)
            .unwrap();
        f.write_all(&key).unwrap();
    }
    let settings = BTreeMap::from([
        ("RAIL_ISSUER".into(), "stand-in".into()),
        ("RAIL_ISSUER_SECRET_FILE".into(), path.display().to_string()),
    ]);
    let built = crate::card_ops_kit::with_settings(Opts::default(), settings);
    std::fs::remove_file(path).unwrap();
    let Some(k) = built else { return };
    let c = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    let ask = |id: &str, minor: i64, online: bool| -> bool {
        let at = system_now().0;
        let body = format!(
            r#"{{"is":"ask","id":"{id}","card":"{c}","minor":"{minor}","currency":"USD","shop":{{"name":"Cafe","category":"5812","country":"GB","online":{online}}},"at":{at},"answerBy":{},"ask":"{id}","last":false}}"#,
            at + 2000
        );
        let t = at / 1000;
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).unwrap();
        mac.update(format!("{t}.{body}").as_bytes());
        let answer = k.door.handle_from(
            &Request {
                url: "/test-issuer/notice",
                method: "POST",
                headers: &[(
                    "issuer-signature".into(),
                    format!("t={t},v1={:x}", mac.finalize().into_bytes()),
                )],
                body: &body,
            },
            "event",
            "127.0.0.1",
        );
        match answer.body.as_str() {
            r#"{"approved":true}"# => true,
            r#"{"approved":false}"# => false,
            other => panic!("{} {other}", answer.status),
        }
    };
    let mut seed = 11_u64;
    let mut next = |n: i64| -> i64 {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        i64::try_from((seed >> 33) % u64::try_from(n).unwrap()).unwrap()
    };
    let dollars = |cents: i64| format!("{}.{:02}", cents / 100, cents % 100);
    let mut reasons = BTreeSet::new();
    let mut paid = 0;
    for round in 0..60 {
        k.money()
            .fund(HOLDER, None, "USDC", &dollars(1 + next(2_000)));
        let spent = 60_000 + i64::from(round) * 10;
        let some = |on: bool, cents: i64| on.then(|| dollars(cents));
        let day = some(next(3) == 0, 1 + next(spent));
        let month = some(next(3) == 0, 1 + next(spent));
        let (online, tap) = (next(4) != 0, next(4) != 0);
        let abroad = next(8) != 0;
        k.db.client()
            .execute(
                "UPDATE bank.cards SET per_authorization_limit=$2::text::numeric, daily_limit=$3::text::numeric, \
                 monthly_limit=$4::text::numeric, channel_online=$5, channel_contactless=$6, channel_abroad=$7 WHERE id=$1::text::uuid",
                &[&c, &dollars(1 + next(4_000)), &day, &month, &online, &tap, &abroad],
            )
            .unwrap();
        // Set up this trial's card before applying its random owner freeze.
        // A freeze left by the previous trial now also blocks setup.
        k.lock.0.set_lock(HOLDER, LockState::default());
        set_status(&k, &c, if next(10) == 0 { "frozen" } else { "active" });
        k.lock.0.locks.lock().unwrap().insert(
            HOLDER.to_owned(),
            LockState {
                self_frozen: next(8) == 0,
                locked: next(12) == 0,
                unlocks_at: None,
            },
        );
        k.posting.freeze(next(12) == 0);
        let report = call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.partnerHeld",
            &Json::obj([("cardId", Json::str(&c)), ("limit", Json::int(5))]),
        )
        .ok();
        let says = report.get("capacity").unwrap();
        assert_eq!(
            text(says, "held"),
            text(report.get("figures").unwrap(), "held")
        );
        let shown = crate::card_ops_kit::amt(&text(says, "available"));
        let cents = i64::try_from(shown.scaled() / 10_000_000_000_000_000).unwrap();
        // A way of paying that is off is tried only when the other one is off too.
        let by = online || !tap;
        let more = format!("more-{round}");
        assert!(!ask(&more, cents + 1, by), "{round}: {says:?}");
        let because = row(
            &k,
            &format!("SELECT reason FROM bank.card_notices WHERE event_id='{more}'"),
        )[0]
        .clone()
        .unwrap();
        let because = match because.as_str() {
            "insufficient" => "bank.card_partner_insufficient_funds",
            other => other,
        };
        assert_eq!(because, text(says, "code"), "{round}: {says:?}");
        reasons.insert(because.to_owned());
        if cents > 0 {
            assert!(ask(&format!("all-{round}"), cents, by), "{round}: {says:?}");
            paid += 1;
        }
    }
    assert!(paid >= 15, "{paid}");
    assert!(reasons.len() >= 6, "{reasons:?}");

    // Catches: shops that ask the same card at the same moment, and some hear no although the money is there.
    k.lock.0.set_lock(HOLDER, LockState::default());
    set_status(&k, &c, "active");
    k.posting.freeze(false);
    k.db.client()
        .execute(
            "UPDATE bank.cards SET per_authorization_limit=1000, daily_limit=NULL, monthly_limit=NULL, \
             channel_online=true, channel_abroad=true WHERE id=$1::text::uuid",
            &[&c],
        )
        .unwrap();
    k.money().fund(HOLDER, None, "USDC", "50");
    let day = || {
        let holds = call(&k, HOLDER, CUSTOMER, "partnerHolds", &Json::Null).ok();
        let day = holds.get("day").unwrap();
        assert_eq!(day.get("everything"), Some(&Json::Bool(false)));
        crate::card_ops_kit::amt(&text(day, "left")).scaled()
    };
    let before = day();
    for round in 0..4 {
        let approved = std::thread::scope(|shops| {
            let all: Vec<_> = (0..8)
                .map(|shop| {
                    let ask = &ask;
                    shops.spawn(move || ask(&format!("together-{round}-{shop}"), 100, true))
                })
                .collect();
            all.into_iter()
                .map(|one| one.join().unwrap())
                .filter(|yes| *yes)
                .count()
        });
        assert_eq!(approved, 8, "{round}");
    }
    let went = crate::card_ops_kit::amt("32").scaled();
    assert_eq!(
        before - day(),
        went,
        "what a card holds is gone from the day"
    );
}

#[test]
fn issuer_till_keeps_one_receipt_after_the_buyer_loses_the_answer() {
    use crate::card_ops_kit::{CUSTOMER, OTHER, call, uuid, with_settings};
    use service_kit::server::Request;
    use std::{
        collections::BTreeMap,
        io::Write,
        net::{TcpListener, TcpStream},
        os::unix::fs::OpenOptionsExt,
        process::{Child, Command},
        time::Duration,
    };
    struct Issuer(Child, std::path::PathBuf);
    impl Drop for Issuer {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
            let _ = std::fs::remove_dir_all(&self.1);
        }
    }
    let local = "127.0.0.1:0";
    let bank = tiny_http::Server::http(local).unwrap();
    let addr = TcpListener::bind(local).unwrap().local_addr().unwrap();
    let origin = format!("http://{addr}");
    let dir = std::env::temp_dir().join(uuid());
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("signing");
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).unwrap();
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .unwrap()
        .write_all(&key)
        .unwrap();
    let counter = tiny_http::Server::http(local).unwrap();
    let settings = BTreeMap::from([
        (
            "BANK_TEST_SALES_URL".into(),
            format!("http://{}", counter.server_addr()),
        ),
        ("BANK_TEST_SALES_SIGNING".into(), uuid()),
        ("RAIL_ISSUER".into(), "stand-in".into()),
        ("RAIL_ISSUER_SECRET_FILE".into(), path.display().to_string()),
        ("RAIL_ISSUER_URL".into(), origin),
    ]);
    let lasting = Opts {
        lasts: true,
        ..Opts::default()
    };
    let Some(k) = with_settings(lasting, settings.clone()) else {
        std::fs::remove_dir_all(dir).unwrap();
        return;
    };
    let start = || {
        let mut server = Command::new("node")
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap())
            .envs(&settings)
            .env("APP_ENV", "test")
            .env("RAIL_MAKER", "stand-in")
            .env("TEST_ISSUER_FILE", dir.join("events.sqlite"))
            .env(
                "TEST_CARD_BANK_URL",
                format!("http://{}", bank.server_addr()),
            )
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../packages/pretend-rails/src/issuer.mjs"
            ))
            .spawn()
            .unwrap();

        for _ in 0..200 {
            if TcpStream::connect(addr).is_ok() {
                break;
            }
            assert!(server.try_wait().unwrap().is_none());
            std::thread::sleep(Duration::from_millis(25));
        }
        server
    };
    let mut issuer = Issuer(start(), dir.clone());
    let ready = || call(&k, HOLDER, CUSTOMER, "cards.tillReady", &Json::obj([])).ok();
    let shop_ready = |status: u16, body: &str, enabled: bool| {
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let req = counter
                    .recv_timeout(Duration::from_secs(10))
                    .unwrap()
                    .unwrap();
                assert_eq!(req.url(), "/ready");
                assert_eq!(req.method(), &tiny_http::Method::Get);
                req.respond(tiny_http::Response::from_string(body).with_status_code(status))
                    .unwrap();
            });
            let response = ready();
            assert_eq!(response.get("ready"), Some(&Json::Bool(true)));
            assert_eq!(response.get("checkout") == Some(&Json::Bool(true)), enabled);
        });
    };
    let available = r#"{"status":"ok","service":"svc-get-paid","cardCheckout":true}"#;
    shop_ready(503, available, false);
    shop_ready(200, r#"{"status":"ok","service":"svc-get-paid"}"#, false);
    shop_ready(200, available, true);
    let card = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    k.money().fund(HOLDER, None, "USDC", "40");
    let sample = |user, action: &str| {
        call(
            &k,
            user,
            CUSTOMER,
            "cards.sample",
            &Json::obj([("cardId", Json::str(&card)), ("action", Json::str(action))]),
        )
    };
    assert_ne!(sample(OTHER, "order").0, 200);
    assert_ne!(sample(OTHER, "metalOrder").0, 200);
    assert_ne!(sample(OTHER, "metalRead").0, 200);
    assert_eq!(text(&sample(HOLDER, "metalRead").ok(), "state"), "none");
    assert_eq!(text(&sample(HOLDER, "metalOrder").ok(), "state"), "making");
    assert_ne!(sample(HOLDER, "metalActivate").0, 200);
    for (action, state) in [
        ("order", "ordered"),
        ("send", "sent"),
        ("order", "sent"),
        ("receive", "delivered"),
        ("activate", "activated"),
    ] {
        assert_eq!(text(&sample(HOLDER, action).ok(), "state"), state);
    }
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    let sample_id = uuid();
    let open_sample = || {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.openBill",
            &Json::obj([
                ("id", Json::str(&sample_id)),
                ("shop", Json::str("Corner Cafe")),
                ("category", Json::str("5812")),
                ("minor", Json::str("450")),
            ]),
        )
        .ok()
    };
    assert_eq!(text(&open_sample(), "state"), "open");
    k.db.client().execute("UPDATE bank.test_bills SET expires_at=now()-interval '10 minutes' WHERE id=$1::text::uuid",&[&sample_id]).unwrap();
    assert_eq!(text(&open_sample(), "state"), "open");
    k.db.client()
        .execute(
            "UPDATE bank.test_bills SET expires_at=now()-interval '1 hour', payer_id=owner_id,
       card_id=$2::text::uuid, attempt=id, next_try=NULL WHERE id=$1::text::uuid",
            &[&sample_id, &card],
        )
        .unwrap();
    assert_eq!(text(&open_sample(), "state"), "open");
    let id = uuid();
    let request = |minor: &str, include_card: bool| {
        let mut fields = vec![
            ("id".into(), Json::str(&id)),
            ("shop".into(), Json::str("Cafe")),
            ("category".into(), Json::str("5812")),
            ("minor".into(), Json::str(minor)),
        ];
        if include_card {
            fields.push(("cardId".into(), Json::str(&card)))
        }
        Json::Object(fields)
    };
    let check = |user| {
        call(
            &k,
            user,
            CUSTOMER,
            "cards.bill",
            &Json::obj([("id", Json::str(&id))]),
        )
        .ok()
    };
    let pay = |user, minor| call(&k, user, CUSTOMER, "cards.payBill", &request(minor, true));
    issuer.0.kill().unwrap();
    issuer.0.wait().unwrap();
    let no_issuer = ready();
    assert_eq!(no_issuer.get("ready"), Some(&Json::Bool(false)));
    assert!(no_issuer.get("checkout").is_none());
    assert_ne!(sample(HOLDER, "metalRead").0, 200);
    assert_ne!(
        call(
            &k,
            OTHER,
            CUSTOMER,
            "cards.openBill",
            &request("1299", false)
        )
        .0,
        200
    );
    assert!(
        !k.db
            .client()
            .query_one(
                "SELECT EXISTS(SELECT 1 FROM bank.test_bills WHERE id=$1::text::uuid)",
                &[&id]
            )
            .unwrap()
            .get::<_, bool>(0)
    );
    issuer.0 = start();
    let opened = call(
        &k,
        OTHER,
        CUSTOMER,
        "cards.openBill",
        &request("1299", false),
    )
    .ok();
    assert_eq!(text(&opened, "state"), "open");
    issuer.0.kill().unwrap();
    issuer.0.wait().unwrap();
    assert_ne!(pay(HOLDER, "1299").0, 200);
    assert_eq!(text(&check(HOLDER), "state"), "open");
    assert_eq!(k.held("USDC"), "0");
    issuer.0 = start();
    assert_ne!(pay(OTHER, "1299").0, 200);
    assert_ne!(pay(HOLDER, "1399").0, 200);
    let mut metal = request("1299", true);
    if let Json::Object(fields) = &mut metal {
        fields.push(("medium".into(), Json::str("metal")));
    }
    // The old sample has been activated. It cannot stand in for collection.
    assert_ne!(call(&k, HOLDER, CUSTOMER, "cards.payBill", &metal).0, 200);
    set_status(&k, &card, "frozen");
    assert_ne!(sample(HOLDER, "metalOrder").0, 200);
    set_status(&k, &card, "active");
    assert_eq!(text(&check(HOLDER), "state"), "open");
    // While the first attempt is awaiting the issuer, only that buyer
    // and the seller see it. A confirmed refusal lets another card try.
    let other_card = issue(
        &k,
        CardAsk {
            user: Some(OTHER),
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    let pay_other = || {
        let mut terms = request("1299", false);
        if let Json::Object(fields) = &mut terms {
            fields.push(("cardId".into(), Json::str(&other_card)))
        }
        call(&k, OTHER, CUSTOMER, "cards.payBill", &terms)
    };
    set_status(&k, &other_card, "frozen");
    assert_ne!(pay_other().0, 200);
    assert_eq!(text(&check(HOLDER), "state"), "open");
    set_status(&k, &other_card, "active");
    assert_eq!(text(&pay_other().ok(), "state"), "checking");
    assert_ne!(pay(HOLDER, "1299").0, 200);
    // A refusal already written to the bank counts before any advice arrives.
    k.db.client().execute("INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,reason,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed,done)
      VALUES('bill-'||$1::text,$2::text::uuid,'bill-'||$1::text,'{}','ask','insufficient',1,0,0,0,0,0,0,0,0,0,0,0,true,true)",&[&id,&other_card]).unwrap();
    assert_eq!(text(&check(OTHER), "state"), "declined");
    assert_eq!(text(&check(HOLDER), "state"), "open");
    let door = &k.door;
    let callbacks = |age: Option<&str>, count: usize| {
        for i in 0..count {
            let mut req = bank.recv_timeout(Duration::from_secs(12)).unwrap().unwrap();
            let mut body = String::new();
            req.as_reader().read_to_string(&mut body).unwrap();
            let headers = req
                .headers()
                .iter()
                .map(|h| {
                    (
                        h.field.to_string().to_ascii_lowercase(),
                        h.value.as_str().to_string(),
                    )
                })
                .collect::<Vec<_>>();
            let out = door.handle_from(
                &Request {
                    method: "POST",
                    url: req.url(),
                    headers: &headers,
                    body: &body,
                },
                "issuer",
                "127.0.0.1",
            );
            if i == 0
                && let Some(id) = age
            {
                assert_eq!(out.body, r#"{"approved":true}"#);
                k.db.client().execute("UPDATE bank.test_bills SET expires_at=now()-interval '10 minutes' WHERE id=$1::text::uuid",&[&id]).unwrap();
            }
            if i == 2 && age.is_some() {
                assert!(body.contains(r#""is":"released""#));
            }
            req.respond(tiny_http::Response::from_string(out.body).with_status_code(out.status))
                .unwrap();
        }
    };
    std::thread::scope(|s| {
        s.spawn(|| callbacks(None, 3));
        // The server can answer every caller before the issuer calls back.
        let start = std::sync::Barrier::new(16);
        std::thread::scope(|requests| {
            for _ in 0..16 {
                requests.spawn(|| {
                    start.wait();
                    let initial = pay(HOLDER, "1299").ok();
                    assert_eq!(text(&initial, "state"), "checking");
                });
            }
        });
        k.door.run_till_jobs().unwrap();
        k.door.run_till_jobs().unwrap();
    });
    let seller = check(OTHER);
    let buyer = check(HOLDER);
    assert_eq!(text(&seller, "state"), "paid");
    assert_ne!(
        call(
            &k,
            crate::card_ops_kit::APPROVER,
            CUSTOMER,
            "cards.bill",
            &Json::obj([("id", Json::str(&id))])
        )
        .0,
        200
    );
    assert_eq!(
        row(
            &k,
            "SELECT body::jsonb#>>'{shop,online}' FROM bank.card_notices WHERE notice='ask' AND hold>0"
        )[0]
        .as_deref(),
        Some("false")
    );
    assert_eq!(text(&seller, "id"), text(&buyer, "id"));
    assert_eq!(seller.get("cardId"), Some(&Json::Null));
    assert_eq!(pay(HOLDER, "1299").ok(), buyer);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.01");
    let changes = Json::obj([
        ("cardId", Json::str(&card)),
        (
            "previous",
            Json::obj([("perAuthorizationLimit", Json::str("1000"))]),
        ),
        ("perAuthorizationLimit", Json::str("16.05")),
        ("purpose", Json::str("Coffee")),
        ("onlyMerchant", Json::str("Cafe")),
        ("onlyCategory", Json::str("5812")),
    ]);
    let change = |who| call(&k, who, CUSTOMER, "cards.changeLimits", &changes);
    assert_ne!(change(OTHER).0, 200);
    assert_eq!(text(&change(HOLDER).ok(), "purpose"), "Coffee");
    assert_ne!(change(HOLDER).0, 200);
    let report = || {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.partnerHeld",
            &Json::obj([("cardId", Json::str(&card)), ("limit", Json::int(5))]),
        )
        .ok()
        .get("capacity")
        .unwrap()
        .clone()
    };
    assert_eq!(text(&report(), "available"), "16.05");
    assert_eq!(text(&report(), "spending"), "27.01");
    assert_eq!(text(&report(), "reason"), "limit");
    set_status(&k, &card, "frozen");
    assert_eq!(text(&report(), "available"), "0");
    assert_eq!(text(&report(), "reason"), "frozen");
    // Receipt truth comes from the cumulative purchase rather than from
    // a particular clearing id, including after a split or full refund.
    k.db.client().execute("UPDATE bank.card_notices SET charged=500,closed=false,event_id='split' WHERE notice='cleared'",&[]).unwrap();
    assert_eq!(text(&check(OTHER), "state"), "partially_paid");
    assert_eq!(text(&pay(HOLDER, "1299").ok(), "state"), "partially_paid");
    k.db.client().execute("UPDATE bank.card_notices SET charged=1299,closed=true,returned=1299 WHERE notice='cleared'",&[]).unwrap();
    assert_eq!(text(&check(HOLDER), "state"), "refunded");
    let second = uuid();
    let make = |second: &str, with_card: bool| {
        let mut v = request("1299", with_card);
        if let Json::Object(fields) = &mut v
            && let Some((_, value)) = fields.iter_mut().find(|(key, _)| key == "id")
        {
            *value = Json::str(second)
        }
        v
    };
    set_status(&k, &card, "active");
    call(&k, OTHER, CUSTOMER, "cards.openBill", &make(&second, false)).ok();
    assert_eq!(
        text(
            &call(&k, HOLDER, CUSTOMER, "cards.payBill", &make(&second, true)).ok(),
            "state"
        ),
        "checking"
    );
    k.db.client().execute("UPDATE bank.test_bills SET expires_at=now()-interval '10 minutes' WHERE id=$1::text::uuid",&[&second]).unwrap();
    k.door.run_till_jobs().unwrap();
    assert_eq!(
        text(
            &call(&k, HOLDER, CUSTOMER, "cards.payBill", &make(&second, true)).ok(),
            "state"
        ),
        "expired"
    );
    let waiting: bool =
        k.db.client()
            .query_one(
                "SELECT next_try IS NULL FROM bank.test_bills WHERE id=$1::text::uuid",
                &[&second],
            )
            .unwrap()
            .get(0);
    assert!(waiting);
    // If the checkout expires between the hold and the issuer's response,
    // the next attempt returns that hold instead of completing the purchase.
    let third = uuid();
    call(&k, OTHER, CUSTOMER, "cards.openBill", &make(&third, false)).ok();
    call(&k, HOLDER, CUSTOMER, "cards.payBill", &make(&third, true)).ok();
    std::thread::scope(|s| {
        s.spawn(|| callbacks(Some(&third), 3));
        door.run_till_jobs().unwrap();
        assert_eq!(k.held("USDC"), "12.99");
        issuer.0.kill().unwrap();
        issuer.0.wait().unwrap();
        let current = || {
            call(
                &k,
                HOLDER,
                CUSTOMER,
                "cards.bill",
                &Json::obj([("id", Json::str(&third))]),
            )
            .ok()
        };
        let receipt = current();
        assert_eq!(text(&receipt, "state"), "checking");
        assert_eq!(text(&receipt, "heldMinor"), "1299");
        let seller = call(
            &k,
            OTHER,
            CUSTOMER,
            "cards.bill",
            &Json::obj([("id", Json::str(&third))]),
        )
        .ok();
        assert_eq!(text(&seller, "heldMinor"), "0");
        assert_eq!(seller.get("cardId"), Some(&Json::Null));
        k.db.client()
            .execute(
                "UPDATE bank.test_bills SET next_try=now() WHERE id=$1::text::uuid",
                &[&third],
            )
            .unwrap();
        door.run_till_jobs().unwrap();
        assert_eq!(text(&current(), "state"), "checking");
        assert_eq!(k.held("USDC"), "12.99");
        issuer.0 = start();
        k.db.client()
            .execute(
                "UPDATE bank.test_bills SET next_try=now() WHERE id=$1::text::uuid",
                &[&third],
            )
            .unwrap();
        door.run_till_jobs().unwrap();
    });
    assert_eq!(k.held("USDC"), "0");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.01");
    // The pass is redeemed at the shop. Its return always follows the same purchase.
    let books_card = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    let book = uuid();
    let basket = |medium: Option<&str>| {
        let mut fields = vec![
            ("id".into(), Json::str(&book)),
            ("category".into(), Json::str("5942")),
            ("shop".into(), Json::str("Station Books")),
            ("minor".into(), Json::str("1265")),
        ];
        if let Some(m) = medium {
            fields.push(("cardId".into(), Json::str(&books_card)));
            fields.push(("medium".into(), Json::str(m)));
        }
        Json::Object(fields)
    };
    let buy = |user, medium: &str| call(&k, user, CUSTOMER, "cards.payBill", &basket(Some(medium)));
    call(&k, HOLDER, CUSTOMER, "cards.openBill", &basket(None)).ok();
    assert_ne!(buy(OTHER, "pass").0, 200);
    assert_ne!(buy(HOLDER, "passReturn").0, 200);
    assert_eq!(text(&buy(HOLDER, "pass").ok(), "state"), "checking");
    std::thread::scope(|scope| {
        scope.spawn(|| callbacks(None, 3));
        door.run_till_jobs().unwrap();
    });
    assert_eq!(text(&buy(HOLDER, "pass").ok(), "state"), "paid");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "14.36");
    assert_ne!(buy(OTHER, "passReturn").0, 200);
    assert_eq!(text(&buy(HOLDER, "passReturn").ok(), "state"), "checking");
    std::thread::scope(|scope| {
        scope.spawn(|| callbacks(None, 1));
        door.run_till_jobs().unwrap();
    });
    assert_eq!(text(&buy(HOLDER, "passReturn").ok(), "state"), "refunded");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.01");

    // One card payment at a person's till, with the same sale across lost replies.
    let qr = "checkout_one_sale";
    let checkout = |user, action: &str, id: &str| {
        call(
            &k,
            user,
            CUSTOMER,
            "cards.sale",
            &Json::obj([
                ("code", Json::str(qr)),
                ("id", Json::str(id)),
                ("minor", Json::str("450")),
                ("action", Json::str(action)),
            ]),
        )
    };
    // What the seller's own list says of it: how much is in Spending, what of that waits to go back, and how far it is.
    let sold = |user| match call(&k, user, CUSTOMER, "spending.list", &Json::Null)
        .ok()
        .get("rows")
    {
        Some(Json::Array(all)) => all
            .iter()
            .filter(|r| text(r, "kind") == "sale")
            .map(|r| ["cents", "gone", "waits", "stage"].map(|key| text(r, key)))
            .collect::<Vec<_>>(),
        other => panic!("no rows: {other:?}"),
    };
    let seller_balances = || {
        let Json::Array(rows) = call(
            &k,
            OTHER,
            CUSTOMER,
            "spaces.list",
            &Json::obj([("limit", Json::int(50))]),
        )
        .ok() else {
            panic!("seller spaces")
        };
        let mut amounts: Vec<String> = rows
            .iter()
            .filter(|r| text(r, "assetId") == "USDC")
            .map(|r| text(r, "balance"))
            .collect();
        amounts.sort();
        amounts
    };
    k.money().fund(OTHER, None, "USDC", "5");
    assert_eq!(seller_balances(), ["5"]);
    assert_ne!(checkout(OTHER, "pay", &books_card).0, 200);
    assert_eq!(
        text(&checkout(HOLDER, "pay", &books_card).ok(), "state"),
        "checking"
    );
    assert_eq!(
        text(&checkout(HOLDER, "pay", &books_card).ok(), "state"),
        "checking"
    );
    let sale: String =
        k.db.client()
            .query_one(
                "SELECT id::text FROM bank.sale_attempts WHERE code=$1",
                &[&qr],
            )
            .unwrap()
            .get(0);
    let payment = uuid();
    let mut observer = k.db.client();
    let mut counter_reply = |verb: &str, state: &str| {
        let mut req = counter
            .recv_timeout(Duration::from_secs(10))
            .unwrap()
            .unwrap();
        assert_eq!(req.url(), format!("/s2s/v1/sales/{verb}"));
        // The shop has not answered yet. A separate connection can already
        // take this sale's lock, including on the initial claim and settlement.
        assert!(
            observer
                .query_one(
                    "SELECT pg_try_advisory_xact_lock(hashtext('shop-sale'), hashtext($1))",
                    &[&sale]
                )
                .unwrap()
                .get::<_, bool>(0)
        );
        let mut body = String::new();
        req.as_reader().read_to_string(&mut body).unwrap();
        let data = service_kit::json::parse(&body).unwrap();
        assert_eq!(text(&data, "ref"), sale);
        if verb == "hold" {
            assert_eq!(text(&data, "buyer"), HOLDER);
        }
        if verb == "settle" {
            assert_eq!(text(&data, "outcome"), "paid");
        }
        let answer = Json::obj([
            ("code", Json::str(qr)),
            ("payment", Json::str(&payment)),
            ("state", Json::str(state)),
            ("ref", Json::str(&sale)),
            ("amount", Json::str("4.50")),
            ("shop", Json::str("Corner Shop")),
            ("until", Json::str("2099-12-31T09:00:00.000Z")),
            ("seller", Json::str(OTHER)),
            ("back", Json::str(if verb == "back" { "4.50" } else { "0" })),
        ]);
        req.respond(tiny_http::Response::from_string(answer.compact()))
            .unwrap();
    };
    std::thread::scope(|scope| {
        scope.spawn(|| counter_reply("hold", "held"));
        door.run_till_jobs().unwrap();
    });
    std::thread::scope(|scope| {
        scope.spawn(|| callbacks(None, 3));
        door.run_till_jobs().unwrap();
    });
    std::thread::scope(|scope| {
        scope.spawn(|| counter_reply("settle", "paid"));
        door.run_till_jobs().unwrap();
    });
    assert_eq!(
        text(&checkout(HOLDER, "read", &books_card).ok(), "state"),
        "paid"
    );
    assert_eq!(k.money().holds(OTHER, None, "USDC"), "9.5");
    assert_eq!(seller_balances(), ["9.5"]);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "22.51");
    assert_ne!(checkout(HOLDER, "back", &sale).0, 200);
    k.lock.0.locks.lock().unwrap().insert(
        OTHER.to_owned(),
        svc_bank::transfers::ports::LockState {
            self_frozen: true,
            ..Default::default()
        },
    );
    assert_ne!(checkout(OTHER, "back", &sale).0, 200);
    assert_eq!(seller_balances(), ["9.5"]);
    assert_eq!(sold(OTHER), [["450", "-450", "0", "paid"]]);
    assert_eq!(
        text(&checkout(HOLDER, "read", &books_card).ok(), "state"),
        "paid"
    );
    k.lock.0.locks.lock().unwrap().remove(OTHER);
    assert_eq!(
        text(&checkout(OTHER, "back", &sale).ok(), "state"),
        "checking"
    );
    assert_eq!(
        text(&checkout(OTHER, "back", &sale).ok(), "state"),
        "checking"
    );
    assert_eq!(seller_balances(), ["4.5", "5"]);
    assert_eq!(sold(OTHER), [["450", "-450", "450", "held"]]);
    std::thread::scope(|scope| {
        scope.spawn(|| callbacks(None, 1));
        scope.spawn(|| counter_reply("back", "paid"));
        door.run_till_jobs().unwrap();
    });
    assert_eq!(
        text(&checkout(OTHER, "back", &sale).ok(), "state"),
        "refunded"
    );
    assert_eq!(k.money().holds(OTHER, None, "USDC"), "5");
    assert_eq!(seller_balances(), ["5"]);
    assert_eq!(
        text(&checkout(OTHER, "back", &sale).ok(), "state"),
        "refunded"
    );
    assert_eq!(seller_balances(), ["5"]);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.01");
    assert_eq!(sold(OTHER), [["450", "0", "0", "returned"]]);
    assert!(sold(HOLDER).is_empty());
    // A prepared instruction is not a confirmed hold in customer activity.
    k.db.client().execute("INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed)
      VALUES('pending',$1::text::uuid,'pending','{\"minor\":\"2000\"}','ask',1,2000,0,0,0,0,2000,0,0,0,0,0,false)",&[&card]).unwrap();
    let detail = call(
        &k,
        HOLDER,
        CUSTOMER,
        "cards.partnerHeld",
        &Json::obj([("cardId", Json::str(&card)), ("limit", Json::int(5))]),
    )
    .ok();
    let Some(Json::Array(notices)) = detail.get("notices") else {
        panic!("activity missing")
    };
    let latest = notices.first().unwrap();
    assert_eq!(text(latest, "held"), "0");
    assert_eq!(latest.get("received"), Some(&Json::Bool(false)));
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.01");
    assert_eq!(k.held("USDC"), "0");
}

#[test]
fn the_everyday_card_has_one_owner_receipt() {
    use crate::card_ops_kit::{CUSTOMER, call, uuid};
    let Some(k) = plain() else { return };
    let order = || {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.issue",
            &Json::obj([
                ("cardId", Json::str(uuid())),
                ("assetId", Json::str("USDC")),
                ("perAuthorizationLimit", Json::str("100")),
                ("purpose", Json::str("Everyday")),
                ("designId", Json::str("dragon")),
                ("cardType", Json::str("virtual")),
            ]),
        )
        .ok()
    };
    let first = order();
    assert_eq!(text(&first, "id"), text(&order(), "id"));
}

#[test]
fn two_edits_keep_the_smaller_limit_in_either_order() {
    use crate::card_ops_kit::{CUSTOMER, call};
    let Some(k) = plain() else { return };
    let id = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    let change = |old: &str, new: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "cards.changeLimits",
            &Json::obj([
                ("cardId", Json::str(&id)),
                ("purpose", Json::str("Daily")),
                ("perAuthorizationLimit", Json::str(new)),
                (
                    "previous",
                    Json::obj([
                        ("purpose", Json::str("Daily")),
                        ("perAuthorizationLimit", Json::str(old)),
                    ]),
                ),
            ]),
        )
    };
    k.db.client().execute("UPDATE bank.cards SET purpose='Daily',per_authorization_limit=100 WHERE id=$1::text::uuid",&[&id]).unwrap();
    change("100", "500").ok();
    assert_eq!(
        text(&change("100", "10").ok(), "perAuthorizationLimit"),
        "10"
    );
    assert_ne!(change("100", "500").0, 200);
    change("10", "100").ok();
    change("100", "10").ok();
    assert_ne!(change("100", "500").0, 200);
    let lock = |locked| {
        k.lock.0.set_lock(
            HOLDER,
            svc_bank::transfers::ports::LockState {
                locked,
                self_frozen: false,
                unlocks_at: None,
            },
        )
    };
    lock(true);
    assert_ne!(change("10", "50").0, 200);
    change("10", "9").ok();
    lock(false);
    change("9", "10").ok();
    k.db.client()
        .execute(
            "UPDATE bank.cards SET status='frozen',frozen_by='operator' WHERE id=$1::text::uuid",
            &[&id],
        )
        .unwrap();
    assert_ne!(change("10", "5").0, 200);
}

/// Restart with the test issuer permanently removed. The committed hold
/// may already be in the book even if its notice lost its final write.
#[test]
fn a_retired_issuer_leaves_its_receipts_and_returns_only_open_money_once() {
    use crate::card_ops_kit::{CUSTOMER, OTHER, call, uuid};
    use service_kit::money::parse_amount;
    use svc_bank::partner::CardStep;
    let Some(k) = plain() else { return };
    let card = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    k.money().fund(HOLDER, None, "USDC", "40");
    for done in [true, false] {
        let id = uuid();
        let purchase = format!("bill-{id}");
        let key = format!("card.partner.notice:{purchase}:{purchase}:card_hold");
        k.door.cards_deps(k.door.now(), |d| {
            d.t.custody
                .bank_for(HOLDER)
                .unwrap()
                .card_move(
                    &key,
                    CardStep::Hold,
                    HOLDER,
                    "USDC",
                    parse_amount("12.99").unwrap(),
                    d.now(),
                )
                .unwrap();
        });
        k.db.client().execute("INSERT INTO bank.test_bills(id,owner_id,shop,category,minor,payer_id,card_id,attempt,next_try)
  VALUES($1::text::uuid,$2,'Cafe','5812',1299,$3,$4::text::uuid,$1::text::uuid,now())",&[&id,&OTHER,&HOLDER,&card]).unwrap();
        k.db.client().execute("INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed,done)
 VALUES($1,$2::text::uuid,$1,'{\"minor\":\"1299\"}','ask',1,1299,0,0,0,0,1299,0,0,0,0,0,false,$3)",&[&purchase,&card,&done]).unwrap();
        let receipt = || {
            call(
                &k,
                HOLDER,
                CUSTOMER,
                "cards.bill",
                &Json::obj([("id", Json::str(&id))]),
            )
            .ok()
        };
        assert_eq!(text(&receipt(), "state"), "checking");
        assert_eq!(k.held("USDC"), "12.99");
        k.door.run_till_jobs().unwrap();
        k.door.run_till_jobs().unwrap();
        let end = receipt();
        assert_eq!(text(&end, "state"), "expired");
        assert_eq!(text(&end, "heldMinor"), "0");
        assert_eq!(k.held("USDC"), "0");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert_eq!(
            k.db.client()
                .query_one(
                    "SELECT sum(release)::bigint FROM bank.card_notices WHERE purchase=$1 AND done",
                    &[&purchase]
                )
                .unwrap()
                .get::<_, i64>(0),
            1299
        );
    }
}

#[test]
fn a_card_counts_only_near_bills_still_in_free_spending() {
    use crate::card_ops_kit::{CUSTOMER, OTHER, call, uuid};
    let Some(k) = plain() else { return };
    k.money().fund(HOLDER, None, "USDC", "70");
    let card = issue(
        &k,
        CardAsk {
            asset: Some("USDC"),
            ..Default::default()
        },
    );
    let add = |user: &str, stage: &str, days: i64, amount: &str, sent: bool| {
        let id = uuid();
        k.db.client().execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,sent_at)
          VALUES ($1::text::uuid,$2,'Bill',$3::text::numeric,now()+$4::bigint * interval '1 day',$5,now(),CASE WHEN $6 THEN now() END)",
          &[&id,&user,&amount,&days,&stage,&sent]).unwrap();
        id
    };
    add(HOLDER, "waiting", 30, "10.20", false);
    add(HOLDER, "reserved", -1, "3.45", false);
    add(HOLDER, "reserved", 1, "6", true);
    add(HOLDER, "waiting", 32, "700", false);
    add(OTHER, "waiting", 1, "12", false);
    for (stage, prefix) in [("reserved", "bill:"), ("waiting", "bank-pay:")] {
        let id = add(HOLDER, stage, 2, "5", false);
        k.money()
            .fund(HOLDER, Some(&format!("{prefix}{id}")), "USDC", "5");
    }
    let report = call(
        &k,
        HOLDER,
        CUSTOMER,
        "cards.partnerHeld",
        &Json::obj([("cardId", Json::str(&card)), ("limit", Json::int(5))]),
    )
    .ok();
    let capacity = report.get("capacity").unwrap();
    assert_eq!(text(capacity, "waiting"), "13.65");
    assert_eq!(text(capacity, "spending"), "70");
}

#[test]
fn a_frozen_owner_can_freeze_the_card_but_opening_it_needs_a_fresh_yes() {
    use crate::card_ops_kit::now;
    use svc_bank::{cards::core, transfers::ports::LockState};
    let Some(k) = plain() else { return };
    let id = card(&k);
    k.lock.0.set_lock(
        HOLDER,
        LockState {
            self_frozen: true,
            ..Default::default()
        },
    );
    set_status(&k, &id, "frozen");
    let result = k
        .door
        .cards_deps(now(), |d| core::set_status(d, &id, "active", Some(HOLDER)));
    assert!(result.is_err());
    assert_eq!(
        row(&k, "SELECT status::text FROM bank.cards")[0].as_deref(),
        Some("frozen")
    );
    k.lock.0.set_lock(HOLDER, LockState::default());
    set_status(&k, &id, "active");
}

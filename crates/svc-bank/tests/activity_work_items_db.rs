#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};

use support::TestDb;

const SECRET: &str = "bank-work-items-edge-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";

struct Bank {
    door: BankDoor,
    db: TestDb,
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let door = BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth::unwired(),
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap();
    Some(Bank { door, db })
}

impl Bank {
    fn card(&self, user: &str, status: &str, frozen_by: Option<&str>) -> String {
        let issuer_ref = format!("TEST-{}", service_kit::approvals::random_uuid().unwrap());
        self.db
            .client()
            .query_one(
                "INSERT INTO bank.cards (user_id, asset_id, settlement_asset_id, issuer, issuer_ref, pan_tail, per_authorization_limit, status, frozen_by)
                 VALUES ($1, 'USDT', 'USDT', 'card-sim', $2, '4242', '100', $3::text::bank.card_status, $4)
                 RETURNING id::text",
                &[&user, &issuer_ref, &status, &frozen_by],
            )
            .unwrap()
            .get(0)
    }

    fn list_as(&self, user: &str, delegated: Option<(&str, &str)>) -> (u16, Json) {
        let mut fields = vec![
            ("sub".to_owned(), Json::str(user)),
            (
                "scopes".to_owned(),
                Json::Array(vec![Json::str("bank:read")]),
            ),
            ("tier".to_owned(), Json::str("full")),
            ("mfa".to_owned(), Json::Bool(true)),
            (
                "sid".to_owned(),
                Json::str(service_kit::approvals::random_uuid().unwrap()),
            ),
            ("userId".to_owned(), Json::str(user)),
            (
                "expiresAt".to_owned(),
                Json::str("2099-01-01T00:00:00.000Z"),
            ),
        ];
        if let Some((k, v)) = delegated {
            fields.push((k.to_owned(), Json::str(v)));
        }
        let raw = Json::Object(fields).compact();
        let sig = edge::sign(&raw, SECRET, "DE").unwrap();
        let headers = vec![
            ("x-intafaced-principal".to_owned(), raw),
            ("x-intafaced-principal-sig".to_owned(), sig),
            ("x-intafaced-region".to_owned(), "DE".to_owned()),
        ];
        let res = self.door.handle_from(
            &Request {
                method: "GET",
                url: "/trpc/workItems.list",
                headers: &headers,
                body: "",
            },
            "req-work-items-db",
            "127.0.0.1",
        );
        (res.status, json::parse(&res.body).unwrap())
    }

    fn items(&self, user: &str) -> Vec<Json> {
        let (status, body) = self.list_as(user, None);
        assert_eq!(status, 200, "{}", body.compact());
        match body
            .get("result")
            .and_then(|r| r.get("data"))
            .and_then(|d| d.get("items"))
        {
            Some(Json::Array(a)) => a.clone(),
            other => panic!("{other:?}"),
        }
    }
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(other) => other.compact(),
        None => "absent".to_owned(),
    }
}

#[test]
fn nothing_owed_is_an_empty_list() {
    let Some(b) = bank() else { return };
    b.card(ADA, "active", None);
    let (status, body) = b.list_as(ADA, None);
    assert_eq!(
        (status, body.compact()),
        (200, r#"{"result":{"data":{"items":[]}}}"#.to_owned())
    );
}

#[test]
fn a_frozen_card_frozen_by_them_is_theirs_to_lift_frozen_by_the_bank_they_wait_closed_and_active_cards_are_nothing()
 {
    let Some(b) = bank() else { return };
    let mine = b.card(ADA, "frozen", Some("owner"));
    let banks = b.card(ADA, "frozen", Some("operator"));
    let unrecorded = b.card(ADA, "frozen", None);
    b.card(ADA, "closed", None);
    b.card(ADA, "active", None);
    let card = |id: &str, severity: &str, title: &str, reason: Option<&str>| {
        let mut f = vec![
            ("id".to_owned(), Json::str(format!("card_frozen:{id}"))),
            ("kind".to_owned(), Json::str("card_frozen")),
            ("source".to_owned(), Json::str("bank")),
            ("severity".to_owned(), Json::str(severity)),
            ("titleKey".to_owned(), Json::str(title)),
            ("link".to_owned(), Json::str("/bank/cards")),
        ];
        if let Some(r) = reason {
            f.push(("reasonCode".to_owned(), Json::str(r)));
        }
        Json::Object(f).compact()
    };
    assert_eq!(
        b.items(ADA).iter().map(Json::compact).collect::<Vec<_>>(),
        [
            card(
                &mine,
                "action",
                "bank.card.frozen_by_you",
                Some("bank.card_frozen_by_owner")
            ),
            card(
                &banks,
                "info",
                "bank.card.frozen_by_bank",
                Some("bank.card_frozen_by_operator")
            ),
            card(&unrecorded, "action", "bank.card.frozen", None),
        ]
    );
}

#[test]
fn only_the_signed_persons_own_records_and_only_bank_kinds() {
    let Some(b) = bank() else { return };
    let bobs = b.card(BOB, "frozen", Some("owner"));
    let adas = b.card(ADA, "frozen", Some("operator"));

    let ada = b.items(ADA);
    for item in &ada {
        assert_eq!(s(item, "source"), "bank");
        assert!(s(item, "id").starts_with(&format!("{}:", s(item, "kind"))));
        assert!(["/bank", "/bank/cards"].contains(&s(item, "link").as_str()));
    }
    let ids = |items: &[Json]| items.iter().map(|i| s(i, "id")).collect::<Vec<_>>();
    assert_eq!(ids(&ada), [format!("card_frozen:{adas}")]);
    assert_eq!(ids(&b.items(BOB)), [format!("card_frozen:{bobs}")]);
}

#[test]
fn an_api_key_or_a_sub_account_has_no_home_of_its_own_refused_and_nothing_of_the_owners_is_read_out()
 {
    let Some(b) = bank() else { return };
    b.card(ADA, "frozen", Some("owner"));
    for delegated in [
        ("kid", "TEST-api-key"),
        ("sub_account", "33333333-3333-4333-8333-333333333333"),
    ] {
        let (status, body) = b.list_as(ADA, Some(delegated));
        let err = body.get("error").unwrap();
        assert_eq!(status, 403, "{}", body.compact());
        assert_eq!(
            s(err.get("data").unwrap(), "code"),
            "FORBIDDEN",
            "{}",
            body.compact()
        );
        assert!(s(err, "message").contains("bank.work_items_delegated"));
        assert!(!body.compact().contains("card_frozen"));
    }
    assert_eq!(b.items(ADA).len(), 1);
}

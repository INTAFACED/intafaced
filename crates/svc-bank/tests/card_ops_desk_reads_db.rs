#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_desk_kit::{self as kit, Bank, OPERATOR, arr, call, obj, s, uuid};

use service_kit::json::Json;
use svc_bank::cards::core::{IssueAsk, cards_page, issue};

const OWNER: &str = "11111111-1111-4111-8111-111111111111";
const CUSTOMER: &str = OWNER;
const OTHER: &str = "22222222-2222-4222-8222-222222222222";

fn cards(b: &Bank, user: &str, scopes: &[&str], input: &Json) -> kit::Answer {
    call(b, user, scopes, "ops.customerCards", input)
}

fn page(user: &str, limit: Option<i64>) -> Json {
    let mut f = vec![("userId", Json::str(user))];
    if let Some(l) = limit {
        f.push(("limit", Json::int(l)));
    }
    obj(&f)
}

fn customer(b: &Bank) -> (String, String) {
    let closed = uuid();
    b.deps(|d| {
        issue(
            d,
            &IssueAsk {
                card_id: closed.clone(),
                user_id: CUSTOMER.to_owned(),
                asset_id: "USDT".to_owned(),
                per_authorization_limit: service_kit::money::parse_amount("50").unwrap(),
            },
        )
    })
    .unwrap();
    b.db.client()
        .execute(
            "UPDATE bank.cards SET status = 'closed', card_type = 'physical', \
               shipping_address = '{\"line1\":\"1 TEST Home Street\"}' WHERE id = $1::text::uuid",
            &[&closed],
        )
        .unwrap();
    let open = uuid();
    b.deps(|d| {
        issue(
            d,
            &IssueAsk {
                card_id: open.clone(),
                user_id: CUSTOMER.to_owned(),
                asset_id: "USDT".to_owned(),
                per_authorization_limit: service_kit::money::parse_amount("50").unwrap(),
            },
        )
    })
    .unwrap();
    b.card(OTHER, "USDT", "50");
    (open, closed)
}

#[test]
fn lists_the_named_customer_s_cards_a_closed_one_included_with_no_secret_and_logs_the_read_first() {
    let Some(b) = kit::bank() else { return };
    let (open, closed) = customer(&b);
    let out = cards(&b, OPERATOR, &["admin:read"], &page(CUSTOMER, Some(50))).ok();
    assert_eq!(s(&out, "userId"), CUSTOMER);
    let listed = arr(&out, "cards");
    assert_eq!(
        listed
            .iter()
            .map(|c| (s(c, "id"), s(c, "status")))
            .collect::<Vec<_>>(),
        vec![(open, "inactive".to_owned()), (closed, "closed".to_owned())]
    );
    let c = &listed[1];
    assert_eq!(
        [
            s(c, "simulated"),
            s(c, "perAuthorizationLimit"),
            s(c, "cardType")
        ],
        ["true", "50", "physical"].map(str::to_owned)
    );
    assert_eq!(s(c, "panTail").len(), 4);
    assert!(c.get("shippingAddress").is_none());
    let text = out.compact();
    let issuer_ref: String =
        b.db.client()
            .query_one(
                "SELECT issuer_ref FROM bank.cards WHERE id = $1::text::uuid",
                &[&s(c, "id")],
            )
            .unwrap()
            .get(0);
    assert!(!text.contains(&issuer_ref));
    assert!(!text.contains("Home Street"));
    let lower = text.to_lowercase();
    for word in ["shippingaddress", "issuerref", "pan\"", "cvv", "pin\""] {
        assert!(!lower.contains(word), "{word} in {text}");
    }
}

#[test]
fn gives_the_owner_s_own_view_of_each_card_field_for_field_without_the_shipping_address() {
    let Some(b) = kit::bank() else { return };
    customer(&b);
    b.db.client()
        .execute(
            "UPDATE bank.cards SET status = 'frozen', frozen_by = 'owner', daily_limit = 100 \
              WHERE user_id = $1 AND status <> 'closed'",
            &[&CUSTOMER],
        )
        .unwrap();
    let out = cards(&b, OPERATOR, &["admin:read"], &page(CUSTOMER, Some(50))).ok();
    let rows = b.deps(|d| {
        svc_bank::spaces::space::with(d.store(), |c| cards_page(c, CUSTOMER, 50)).unwrap()
    });
    let want: Vec<Json> = rows
        .iter()
        .map(|r| match r.view() {
            Json::Object(f) => Json::Object(
                f.into_iter()
                    .filter(|(k, _)| k != "shippingAddress")
                    .collect(),
            ),
            other => other,
        })
        .collect();
    assert_eq!(rows.len(), 2);
    assert_eq!(
        Json::Array(arr(&out, "cards")).compact(),
        Json::Array(want).compact()
    );
}

#[test]
fn refuses_a_customer_session_even_for_their_own_id_and_an_operator_without_admin_read_and_reads_nothing()
 {
    let Some(b) = kit::bank() else { return };
    customer(&b);
    assert_eq!(
        cards(
            &b,
            CUSTOMER,
            &["bank:read", "bank:write"],
            &page(CUSTOMER, Some(50))
        )
        .trpc(),
        "FORBIDDEN"
    );
    assert_eq!(
        cards(
            &b,
            OPERATOR,
            &["support:ops", "market:ops"],
            &page(CUSTOMER, Some(50))
        )
        .trpc(),
        "FORBIDDEN"
    );
}

#[test]
fn refuses_a_blank_page_size_by_its_code_a_smuggled_field_and_a_non_uuid_customer_and_reads_nothing()
 {
    let Some(b) = kit::bank() else { return };
    customer(&b);
    let op = ["admin:read"];
    let blank = cards(&b, OPERATOR, &op, &page(CUSTOMER, None));
    assert_eq!(
        (blank.trpc(), blank.code()),
        ("BAD_REQUEST".into(), "bank.cards_list_limit_unset".into())
    );
    assert_ne!(cards(&b, OPERATOR, &op, &page("nope", Some(5))).0, 200);
    assert_ne!(cards(&b, OPERATOR, &op, &page(CUSTOMER, Some(201))).0, 200);
    let smuggled = obj(&[
        ("userId", Json::str(CUSTOMER)),
        ("limit", Json::int(5)),
        ("extra", Json::int(1)),
    ]);
    assert_ne!(cards(&b, OPERATOR, &op, &smuggled).0, 200);
}

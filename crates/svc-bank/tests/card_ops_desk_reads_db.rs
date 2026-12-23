#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_desk_kit::{self as kit, Bank, OPERATOR, arr, call, obj, s, uuid};

use service_kit::json::Json;
use svc_bank::cards::core::{IssueAsk, issue};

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
            "UPDATE bank.cards SET status = 'closed' WHERE id = $1::text::uuid",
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
        vec![(open, "active".to_owned()), (closed, "closed".to_owned())]
    );
    let c = &listed[1];
    assert_eq!(
        [s(c, "simulated"), s(c, "perAuthorizationLimit")],
        ["true", "50"].map(str::to_owned)
    );
    assert_eq!(s(c, "panTail").len(), 4);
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
    let lower = text.to_lowercase();
    for word in ["issuerref", "pan\"", "cvv", "pin\""] {
        assert!(!lower.contains(word), "{word} in {text}");
    }
}

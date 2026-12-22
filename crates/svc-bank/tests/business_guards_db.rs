#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use service_kit::json::{self, Json};
use service_kit::server::Request;
use svc_bank::business::policy::{self, Capability};
use svc_bank::business::service::{self as svc, Account, NewAccount};

use crate::business_kit::{Answer, Bank, amt, bank, call_as_service, uuid};

const ADMIN: &str = "11111111-1111-4111-8111-111111111111";

fn uid(n: usize) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

fn open(b: &Bank, creator: &str) -> Account {
    let id = uuid();
    b.deps(|d| {
        svc::create_account(
            d,
            &NewAccount {
                account_id: &id,
                name: "Team Co",
                asset_id: "USDT",
                spend_threshold: amt("100"),
                creator_user_id: creator,
            },
        )
    })
    .unwrap()
}

fn eligibility(b: &Bank, account_id: &str, user_id: &str) -> String {
    b.deps(|d| svc::approver_eligibility(d, account_id, user_id))
        .unwrap()
        .compact()
}

#[test]
fn answers_for_every_role_exactly_as_the_capability_table_says() {
    let Some(b) = bank() else { return };
    let account = open(&b, ADMIN);
    let roles: Vec<&str> = policy::ROLES
        .iter()
        .copied()
        .filter(|r| *r != "admin")
        .collect();
    for (i, role) in roles.iter().enumerate() {
        b.sql()
            .execute(
                "INSERT INTO bank.business_members (account_id, user_id, role) VALUES ($1::text::uuid, $2, $3::text::bank.business_member_role)",
                &[&account.id, &uid(i + 1), role],
            )
            .unwrap();
    }
    for (i, role) in roles.iter().enumerate() {
        let answer = eligibility(&b, &account.id, &uid(i + 1));
        let want = if policy::role_can(role, Capability::Approve) {
            format!(r#"{{"state":"eligible","role":"{role}"}}"#)
        } else {
            format!(r#"{{"state":"role_cannot_approve","role":"{role}"}}"#)
        };
        assert_eq!(answer, want, "{role}");
    }
    assert_eq!(
        eligibility(&b, &account.id, ADMIN),
        r#"{"state":"eligible","role":"admin"}"#
    );
}

#[test]
fn refuses_someone_who_is_not_on_the_team_an_unknown_account_and_a_closed_one() {
    let Some(b) = bank() else { return };
    let account = open(&b, ADMIN);
    assert_eq!(
        eligibility(&b, &account.id, &uid(99)),
        r#"{"state":"not_a_member"}"#
    );
    assert_eq!(
        eligibility(&b, &uuid(), ADMIN),
        r#"{"state":"no_such_account"}"#
    );
    b.sql()
        .execute(
            "UPDATE bank.business_accounts SET status = 'closed' WHERE id = $1::text::uuid",
            &[&account.id],
        )
        .unwrap();
    assert_eq!(
        eligibility(&b, &account.id, ADMIN),
        r#"{"state":"account_closed"}"#
    );
}

fn call_unsigned(b: &Bank, path: &str, input: &Json) -> Answer {
    let body = input.compact();
    let headers = vec![("content-type".to_owned(), "application/json".to_owned())];
    let url = format!("/trpc/{path}");
    let res = b.door.handle_from(
        &Request {
            method: "POST",
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-business-guards-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap_or(Json::Null))
}

#[test]
fn serves_svc_pay_only_another_service_is_forbidden_and_no_service_is_unauthorized() {
    let Some(b) = bank() else { return };
    let account = open(&b, ADMIN);
    let input = Json::obj([
        ("accountId", Json::str(account.id.clone())),
        ("userId", Json::str(ADMIN)),
    ]);
    let pay = call_as_service(&b, "svc-pay", "business.approverEligibility", &input);
    assert_eq!(pay.ok().compact(), r#"{"state":"eligible","role":"admin"}"#);
    let trade = call_as_service(&b, "svc-trade", "business.approverEligibility", &input);
    assert_eq!(trade.trpc(), "FORBIDDEN", "{}", trade.1.compact());
    let none = call_unsigned(&b, "business.approverEligibility", &input);
    assert_eq!(none.trpc(), "UNAUTHORIZED", "{}", none.1.compact());
}

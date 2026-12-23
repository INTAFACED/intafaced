#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_desk_kit::{self as kit, Bank, OPERATOR, Setup, arr, call, obj, rest, s, uuid};

use service_kit::json::Json;
use svc_bank::card_ops_desk::reserves::{card_terms_or_none, read as reserves_read};
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::{PartnerTerms, Reserve};
use svc_bank::errors::Refusal;
use svc_bank::partner::TestPartner;

const OWNER: &str = "11111111-1111-4111-8111-111111111111";

const RESERVES_AT: &str = "2026-11-09T02:00:00.000Z";

fn reserves(partner: Option<&TestPartner>, card: Option<&PartnerTerms>) -> Json {
    reserves_read(partner, card, kit::at(RESERVES_AT))
}

fn row(partner: &str, label: &str, reserve: &Json) -> Json {
    obj(&[
        ("partner", Json::str(partner)),
        ("label", Json::str(label)),
        ("test", Json::Bool(true)),
        ("reserve", reserve.clone()),
    ])
}

fn status(s: &str) -> Json {
    obj(&[("status", Json::str(s))])
}

fn partners(j: &Json) -> String {
    Json::Array(arr(j, "partners")).compact()
}

fn freeze(card: &str, reason: &str, client: &str, approval: &[(&'static str, Json)]) -> Json {
    let mut f = vec![
        ("cardId", Json::str(card)),
        ("status", Json::str("frozen")),
        ("reason", Json::str(reason)),
        ("clientRequestId", Json::str(client)),
    ];
    f.extend(approval.iter().cloned());
    obj(&f)
}

fn status_of(b: &Bank, card: &str) -> String {
    b.db.client()
        .query_one(
            "SELECT status::text FROM bank.cards WHERE id = $1::text::uuid",
            &[&card],
        )
        .unwrap()
        .get(0)
}

#[test]
fn freezes_a_card_only_with_a_matching_approval() {
    let Some(b) = kit::bank() else { return };
    let active = b.card(OWNER, "USDT", "100");
    let frozen = b.card(OWNER, "USDT", "100");
    let closed = b.card(OWNER, "BTC", "100");
    let mut c = b.db.client();
    c.execute(
        "UPDATE bank.cards SET status = 'frozen', frozen_by = 'owner' WHERE id = $1::text::uuid",
        &[&frozen],
    )
    .unwrap();
    c.execute(
        "UPDATE bank.cards SET status = 'closed' WHERE id = $1::text::uuid",
        &[&closed],
    )
    .unwrap();
    let treasury = ["admin:treasury"];
    let set = |input: &Json| call(&b, OPERATOR, &treasury, "ops.setCardStatus", input);

    let none = set(&freeze(&active, "lost phone", &uuid(), &[]));
    assert_eq!(none.trpc(), "PRECONDITION_FAILED");
    assert_eq!(status_of(&b, &active), "active");

    let other = b.desk.issue(
        "bank.ops.setCardStatus",
        &[("cardId", frozen.as_str()), ("status", "frozen")],
    );
    let wrong = set(&freeze(&active, "customer reported theft", &uuid(), &other));
    assert_eq!(wrong.trpc(), "PRECONDITION_FAILED");
    assert_eq!(status_of(&b, &active), "active");

    let matched = b.desk.issue(
        "bank.ops.setCardStatus",
        &[("cardId", active.as_str()), ("status", "frozen")],
    );
    let client = uuid();
    let first = set(&freeze(
        &active,
        "customer reported theft",
        &client,
        &matched,
    ))
    .ok();
    assert_eq!(
        first.compact(),
        obj(&[
            ("cardId", Json::str(active.clone())),
            ("status", Json::str("frozen")),
            ("frozenBy", Json::str("operator")),
        ])
        .compact()
    );
    let second = set(&freeze(
        &active,
        "customer reported theft",
        &client,
        &matched,
    ))
    .ok();
    assert_eq!(second.compact(), first.compact());
    assert_eq!(b.desk.consumed(), 1, "a replay spends no second approval");
    assert_eq!(
        b.count("SELECT count(*)::int8 FROM bank.card_operator_commands"),
        1
    );

    let owner = call(
        &b,
        OWNER,
        &["bank:read", "bank:write"],
        "cards.setStatus",
        &obj(&[
            ("cardId", Json::str(active.clone())),
            ("status", Json::str("active")),
        ]),
    );
    assert!(
        owner.message().contains("bank.card_operator_frozen"),
        "{:?}",
        owner
    );
    assert_eq!(status_of(&b, &active), "frozen");
    assert_eq!(
        set(&freeze(&frozen, "too short", &uuid(), &[])).code(),
        "bank.ops_reason_too_short"
    );
    assert_eq!(
        set(&freeze(&frozen, "customer reported theft", &client, &[])).code(),
        "bank.card_command_conflict"
    );
    assert_eq!(
        call(
            &b,
            OPERATOR,
            &["admin:read"],
            "ops.setCardStatus",
            &freeze(&active, "customer reported theft", &uuid(), &[])
        )
        .trpc(),
        "FORBIDDEN"
    );
}

#[test]
fn reads_the_test_partner_bank_and_the_test_card_partner_as_not_known_never_zero_or_none() {
    let partner = TestPartner::new().unwrap();
    let out = reserves(Some(&partner), Some(&PartnerTerms::nothing_reported()));
    assert_eq!(
        out.compact(),
        obj(&[
            ("asOf", Json::str(RESERVES_AT)),
            (
                "partners",
                Json::Array(vec![
                    row("bank", "TEST partner bank", &status("not_known")),
                    row("card", "TEST partner card", &status("not_known")),
                ])
            ),
        ])
        .compact()
    );
}

#[test]
fn keeps_the_programme_reserve_not_known_whatever_one_person_switched_their_own_reserve_to() {
    let partner = TestPartner::new().unwrap();
    {
        let user = "11111111-1111-4111-8111-111111111111";
        let mut book = partner.lock();
        let mut sw = book.board.get(user);
        sw.reserve = "none".to_owned();
        book.board.set(user, sw);
    }
    assert_eq!(
        partners(&reserves(Some(&partner), None)),
        Json::Array(vec![row("bank", "TEST partner bank", &status("not_known"))]).compact()
    );
}

fn reported_terms(as_of: Option<&str>, reserve: Reserve) -> PartnerTerms {
    PartnerTerms {
        figures_as_of: as_of.map(|a| {
            if a == "now" {
                svc_bank::cards::terms::FiguresAsOf::Now
            } else {
                svc_bank::cards::terms::FiguresAsOf::At(a.to_owned())
            }
        }),
        reserve: Some(reserve),
        ..PartnerTerms::nothing_reported()
    }
}

fn usdc(amount: &str) -> Reserve {
    Reserve::Required {
        amount: amount.to_owned(),
        asset_id: "USDC".to_owned(),
    }
}

#[test]
fn carries_a_card_partner_reserve_it_reports_and_one_it_says_is_not_required() {
    let t = reported_terms(Some("2026-11-10T08:00:00.000Z"), usdc("25000.00"));
    assert_eq!(
        partners(&reserves(None, Some(&t))),
        Json::Array(vec![row(
            "card",
            "TEST partner card",
            &obj(&[
                ("status", Json::str("reported")),
                ("assetId", Json::str("USDC")),
                ("amount", Json::str("25000.00")),
                ("asOf", Json::str("2026-11-10T08:00:00.000Z")),
            ])
        )])
        .compact()
    );
    let none = reported_terms(Some("now"), Reserve::NotRequired);
    assert_eq!(
        arr(&reserves(None, Some(&none)), "partners")[0]
            .get("reserve")
            .unwrap()
            .compact(),
        status("none").compact()
    );
}

#[test]
fn b2_change_6_a_reserve_the_card_partner_sent_with_no_time_is_not_known_never_stamped_with_our_read_time()
 {
    for reserve in [usdc("25000.00"), Reserve::NotRequired] {
        let t = reported_terms(None, reserve);
        assert_eq!(
            arr(&reserves(None, Some(&t)), "partners")[0]
                .get("reserve")
                .unwrap()
                .compact(),
            status("not_known").compact()
        );
    }
    let live = reported_terms(Some("now"), usdc("1"));
    let r = arr(&reserves(None, Some(&live)), "partners")[0]
        .get("reserve")
        .cloned()
        .unwrap();
    assert_eq!(
        (s(&r, "status"), s(&r, "asOf")),
        ("reported".into(), RESERVES_AT.into())
    );
}

#[test]
fn lists_no_partner_a_deployment_has_no_adapter_for() {
    assert_eq!(partners(&reserves(None, None)), "[]");
}

#[test]
fn reads_no_card_issuer_as_no_card_partner_and_throws_any_other_failure() {
    assert!(card_terms_or_none(&Issuer::None).unwrap().is_none());
    match card_terms_or_none(&Issuer::SimNotLive) {
        Err(Refusal::Bank(e)) => assert_eq!(e.row.code, "bank.card_sim_not_live"),
        other => panic!("{other:?}"),
    }
}

#[test]
fn the_partner_reserves_door_answers_svc_ops_alone() {
    let Some(b) = kit::bank_with(Setup {
        test_partner: true,
        ..Setup::default()
    }) else {
        return;
    };
    let path = "/internal/capital/partner-reserves";
    let body = obj(&[]);
    let (st, out) = rest(
        &b.door,
        "POST",
        path,
        Some(&body),
        Some("svc-ops"),
        "127.0.0.1",
    );
    assert_eq!(st, 200, "{}", out.compact());
    assert_eq!(
        partners(&out),
        Json::Array(vec![
            row("bank", "TEST partner bank", &status("not_known")),
            row("card", "TEST partner card", &status("not_known")),
        ])
        .compact()
    );
    assert_eq!(
        rest(&b.door, "POST", path, Some(&body), None, "127.0.0.1").0,
        401
    );
    let (st, out) = rest(
        &b.door,
        "POST",
        path,
        Some(&body),
        Some("svc-earn"),
        "127.0.0.1",
    );
    assert_eq!((st, s(&out, "code")), (403, "bank.caller_forbidden".into()));

    let not_live = b.rewired(Setup {
        issuer: Issuer::SimNotLive,
        ..Setup::default()
    });
    let (st, out) = rest(
        &not_live,
        "POST",
        path,
        Some(&body),
        Some("svc-ops"),
        "127.0.0.1",
    );
    assert_eq!(
        (st, s(&out, "code")),
        (500, "bank.card_sim_not_live".into())
    );
    let none = b.rewired(Setup {
        issuer: Issuer::None,
        ..Setup::default()
    });
    let (st, out) = rest(
        &none,
        "POST",
        path,
        Some(&body),
        Some("svc-ops"),
        "127.0.0.1",
    );
    assert_eq!((st, partners(&out)), (200, "[]".to_owned()));
}

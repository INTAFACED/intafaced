#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::card_ops_desk_kit::{self as kit, obj};

use crate::card_ops_desk_kit::{Setup, arr, rest, s};
use service_kit::json::Json;

use svc_bank::card_ops_desk::reserves::read as reserves_read;
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::{PartnerTerms, Reserve};
use svc_bank::partner::TestPartner;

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

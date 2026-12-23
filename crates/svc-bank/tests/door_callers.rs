#![allow(clippy::unwrap_used, clippy::panic, reason = "a test")]

use std::collections::BTreeMap;

use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::jobs::{JOB_DOORS, PARTNER_RESERVES, RESTORE_WATERMARK};
use svc_bank::door::rest::DOORS;
use svc_bank::door::{self, Access, BankDoor, DoorConfig, ServiceAuth};

const INTERNAL: &str = "a-bank-door-callers-internal-secret-long-enough";

const SERVICES: [&str; 15] = [
    "svc-academy",
    "svc-agents",
    "svc-bank",
    "svc-campaigns",
    "svc-edge",
    "svc-identity",
    "svc-ledger",
    "svc-market",
    "svc-ops",
    "svc-p2p",
    "svc-pay",
    "svc-support",
    "svc-tax",
    "svc-token",
    "svc-trade",
];

/// Written out by hand, not read from the code: a service added to a call has to be added here too.
const SERVICE_CALLS: [(&str, &[&str]); 6] = [
    ("business.approverEligibility", &["svc-pay"]),
    ("paymentDisputes.decide", &["svc-support"]),
    ("ramps.destinations.sendable", &["svc-pay"]),
    ("safety.transferSent", &["svc-support"]),
    ("spaces.ownedAccounts", &["svc-tax"]),
    ("transfers.settleWithdrawal", &["svc-pay"]),
];

/// The calls anybody may make, signed in or not.
const PUBLIC_CALLS: [&str; 5] = [
    "autoInvest.policy",
    "business.policy",
    "eligibility.get",
    "health",
    "safety.regionNotice",
];

const REST_DOORS: [(&str, &str); 5] = [
    ("/internal/closure-check", "svc-identity"),
    ("/internal/agents/team-membership", "svc-agents"),
    ("/internal/agents/usage-payment", "svc-agents"),
    ("/internal/restore/watermark", "svc-ops"),
    ("/internal/capital/partner-reserves", "svc-ops"),
];

fn door() -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: "a-bank-door-callers-edge-secret-long-enough".to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::Require,
        },
        env,
        now: door::system_now,
        store: svc_bank::db::Store::Down("no database".to_owned()),
    })
    .unwrap()
}

fn post(door: &BankDoor, path: &str, service: Option<&str>) -> u16 {
    let mut headers = service.map_or_else(Vec::new, |s| {
        s2s::legacy_headers(s, INTERNAL, "{}", system_seconds()).unwrap()
    });
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let req = Request {
        method: "POST",
        url: path,
        headers: &headers,
        body: "{}",
    };
    door.handle_as(&req, "door-callers").status
}

#[test]
fn each_service_call_admits_only_the_services_named_here() {
    let door = door();
    let mut named = 0;
    for call in &door::calls::CALLS {
        let only: &[&str] = match call.access {
            Access::Scope(_) | Access::AnyScope { .. } => continue,
            Access::Public => {
                assert!(PUBLIC_CALLS.contains(&call.path), "{} is public", call.path);
                continue;
            }
            Access::Job => &["svc-bank"],
            Access::Service(_) => {
                named += 1;
                let found = SERVICE_CALLS.iter().find(|(path, _)| *path == call.path);
                found
                    .unwrap_or_else(|| panic!("say here who may call {}", call.path))
                    .1
            }
        };
        let nobody = door.admit(call, None, None, "DE").unwrap_err();
        assert_eq!(nobody.code, "UNAUTHORIZED", "nobody at {}", call.path);
        for service in SERVICES {
            let got = door.admit(call, None, Some(service), "DE");
            let want = (!only.contains(&service)).then_some("FORBIDDEN");
            assert_eq!(
                got.err().map(|e| e.code),
                want,
                "{service} at {}",
                call.path
            );
        }
    }
    assert_eq!(named, SERVICE_CALLS.len());
}

#[test]
fn each_internal_door_admits_only_the_service_named_here() {
    let door = door();
    let ours: Vec<&str> = DOORS
        .iter()
        .map(|d| d.path)
        .chain([RESTORE_WATERMARK, PARTNER_RESERVES])
        .collect();
    assert_eq!(ours, REST_DOORS.map(|(path, _)| path));
    for (path, only) in REST_DOORS {
        assert_eq!(post(&door, path, None), 401, "nobody at {path}");
        for service in SERVICES {
            let status = post(&door, path, Some(service));
            let refused = status == 401 || status == 403;
            assert_eq!(refused, service != only, "{service} at {path}: {status}");
        }
    }
    for job in JOB_DOORS {
        assert_eq!(post(&door, job.path, None), 401, "nobody at {}", job.path);
        let edge = post(&door, job.path, Some("svc-edge"));
        assert_eq!(edge, 401, "the edge at {}", job.path);
    }
}

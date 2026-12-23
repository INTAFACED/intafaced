use crate::common;

use common::{date, door, fake};
use svc_tax::tax::TaxDeps;
use svc_tax::wire::{Response, Wire, callers};

const USER: &str = "11111111-1111-4111-8111-111111111111";

/// Written out by hand, not read from the code: a call whose scope changes has to change here too.
const READS: [&str; 5] = [
    "lotBook",
    "pnlOverTime",
    "missingBasis",
    "exportPreview",
    "exportPack",
];
const WRITES: [&str; 6] = [
    "basisOverride.set",
    "basisOverride.remove",
    "setLotMethod",
    "setDayMethod",
    "pickSaleLot",
    "setIncludeTransfers",
];

fn wire() -> Wire {
    door::serve(fake::service(TaxDeps::new(
        "",
        std::sync::Arc::new(fake::FakeLedger::default()),
        None,
        Box::new(|| date("2026-01-02T00:00:00.000Z")),
    )))
}

fn ask(wire: &Wire, headers: &[(String, String)], path: &str) -> Response {
    if path != "exportPack" && READS.contains(&path) {
        door::query(wire, headers, path, None)
    } else {
        door::mutate(wire, headers, path, "{}")
    }
}

/// Catches a call that answers nobody's session, and a key that may only read changing a person's tax records.
#[test]
fn every_call_wants_a_session_and_the_scope_named_here() {
    assert_eq!(
        callers().len(),
        1 + READS.len() + WRITES.len(),
        "name the new call here too"
    );
    let wire = wire();
    let refusal =
        |headers: &[(String, String)], path: &str| door::error(&ask(&wire, headers, path)).1;
    for path in READS.iter().chain(&WRITES) {
        assert_eq!(refusal(&[], path), "UNAUTHORIZED", "{path}: nobody");
        let wrong = if READS.contains(path) {
            "tax:write"
        } else {
            "tax:read"
        };
        let key = door::signed(USER, &[wrong], "DE");
        assert_eq!(refusal(&key, path), "FORBIDDEN", "{path}: {wrong}");
    }
}

/// Catches a call that serves somebody from a sanctioned country, or from one we don't serve, whatever they may do.
#[test]
fn every_call_refuses_a_caller_from_a_region_that_is_not_served() {
    let wire = wire();
    let from = |region: &str| door::signed(USER, &["tax:read", "tax:write"], region);
    for path in READS.iter().chain(&WRITES) {
        for region in ["US", "IR"] {
            let r = ask(&wire, &from(region), path);
            assert_eq!(r.status, 403, "{path} from {region}: {}", r.body);
            assert!(
                r.body.contains("denied.region_blocked"),
                "{path} from {region}: {}",
                r.body
            );
        }
        let served = ask(&wire, &from("DE"), path);
        assert_ne!(served.status, 403, "{path} from DE: {}", served.body);
    }
}

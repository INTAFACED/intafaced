//! Who may call each door of the engine, written out by hand and not read from the code: a door that is opened to
//! one more service has to be changed here too.

#![allow(clippy::unwrap_used, clippy::panic, reason = "a test")]

use crate::ported_c_common;

use ported_c_common::{mount, send, signed};
use svc_matching::door::{Guard, ROUTES, Scope};

const ANYBODY: [&str; 10] = [
    "/metrics",
    "/health",
    "/ready",
    "/markets/:marketId/depth/l3",
    "/markets/:marketId/depth",
    "/markets",
    "/spreads",
    "/spreads/:spreadId/book",
    "/rulebook",
    "/rulebook/versions",
];

const TRADE_AND_EDGE: [&str; 13] = [
    "/markets/:marketId/halt",
    "/markets/:marketId/resume",
    "/halt-all",
    "/resume-all",
    "/markets/:marketId/reduce-only",
    "/markets/:marketId/reduce-only/resume",
    "/markets/:marketId/post-only",
    "/markets/:marketId/post-only/resume",
    "/markets/:marketId/prelaunch",
    "/markets/:marketId/open",
    "/markets/:marketId/expire",
    "/markets/:marketId/delist",
    "/surveillance/cases",
];

const FOUNDERS: [(&str, Scope); 7] = [
    ("/operator/in-flight", Scope::Read),
    ("/operator/rulebook/check", Scope::Write),
    ("/operator/rulebook/publish", Scope::Write),
    ("/operator/halt", Scope::Write),
    ("/operator/resume", Scope::Write),
    ("/operator/halt-all", Scope::Write),
    ("/operator/resume-all", Scope::Write),
];

const SERVICES: [&str; 7] = [
    "svc-bank",
    "svc-edge",
    "svc-identity",
    "svc-ledger",
    "svc-ops",
    "svc-pay",
    "svc-trade",
];

/// Every other door takes svc-trade alone.
#[test]
fn each_door_refuses_nobody_and_every_service_not_named_here() {
    let door = mount();
    for route in &ROUTES {
        let named = format!("{} {}", route.method, route.path);
        let url = route
            .path
            .replace(":marketId", "BTC-USDT")
            .replace(":orderId", "11111111-1111-4111-8111-111111111111")
            .replace(":accountId", "desk")
            .replace(":spreadId", "test-spread");
        if ANYBODY.contains(&route.path) {
            assert_eq!(route.guard, Guard::Open, "{named}");
            continue;
        }
        if let Some((_, scope)) = FOUNDERS.iter().find(|(path, _)| *path == route.path) {
            assert_eq!(route.guard, Guard::Founder(*scope), "{named}");
            continue;
        }
        let payload = if route.method == "GET" || route.method == "DELETE" {
            ""
        } else {
            "{}"
        };
        let nobody = send(&door, route.method, &url, payload, &[]);
        assert_eq!(nobody.status, 401, "nobody at {named}");
        let allowed: &[&str] = if TRADE_AND_EDGE.contains(&route.path) {
            &["svc-trade", "svc-edge"]
        } else {
            &["svc-trade"]
        };
        for service in SERVICES.iter().filter(|s| !allowed.contains(s)) {
            let headers = signed(service, payload);
            let answer = send(&door, route.method, &url, payload, &headers);
            assert_eq!(answer.status, 403, "{service} at {named}");
        }
    }
    assert!(
        ported_c_common::kinds(&door).is_empty(),
        "a refused call reached the engine"
    );
}

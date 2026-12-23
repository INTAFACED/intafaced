#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "a test"
)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use svc_dex::access::Jurisdiction;
use svc_dex::auth::{Sessions, Setting, store::FileStore};
use svc_dex::door::{self, Deps, DexDoor};
use svc_dex::honesty;
use svc_dex::json::Json;
use svc_dex::order::book::Book;
use svc_dex::order::settings::Settings;
use svc_dex::order::trigger;
use svc_dex::server::Request;
use svc_dex::time::{Instant, zod_datetime};

const SECRET: &str = "a-dex-wire-replay-edge-secret-long-enough";

fn now() -> Instant {
    zod_datetime("2026-11-19T00:00:00.000Z", false).unwrap()
}

fn door() -> DexDoor {
    let dir = std::env::temp_dir().join(format!("svc-dex-door-regions-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let trigger = Arc::new(trigger::Deps {
        settings: Settings::default(),
        price: Box::new(trigger::Unwired),
        fill: Box::new(trigger::Unwired),
        book: Mutex::new(Book::open(&dir).unwrap()),
    });
    let deps = Deps {
        venues: Box::new(|_| Ok(Vec::new())),
        max_age_ms: None,
        depth: None,
        hide_list: None,
        now,
        honesty: honesty::Door {
            amm_venue_wired: false,
            external_venue_wired: false,
        },
        trigger,
        sessions: Sessions::new(
            Setting::default(),
            Box::new(FileStore::open(&dir, || now().0).unwrap()),
        ),
    };
    let env: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        ("INTAFACED_SANCTIONS_REGIONS", "KP"),
        ("INTAFACED_SANCTIONS_LIST_SOURCE", "wire-replay-fixture"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_owned(), v.to_owned()))
    .collect();
    DexDoor::new(
        SECRET.to_owned(),
        Jurisdiction::from_env(&env).unwrap(),
        deps,
    )
}

// Catches: marking any non-health svc-dex procedure Public or dropping jurisdiction.check_open in DexDoor lets sanctioned (KP) or unserved (US) callers reach quote/order/auth routes.
#[test]
fn every_non_health_call_refuses_sanctioned_and_unserved_regions() {
    let d = door();
    let Json::Array(rows) = door::callers() else {
        panic!("door::callers() must return an array");
    };
    assert!(rows.len() > 1);
    for row in rows {
        let Json::String(path) = row.get("path").unwrap() else {
            panic!("missing path");
        };
        let Json::String(kind) = row.get("type").unwrap() else {
            panic!("missing type");
        };
        let is_query = kind == "query";
        let Json::String(caller) = row.get("caller").unwrap() else {
            panic!("missing caller");
        };
        if path == "health" {
            assert_eq!(caller, "public");
            continue;
        }
        assert_eq!(
            caller, "jurisdiction",
            "{path} must be jurisdiction-screened"
        );
        let url = format!("/trpc/{path}");
        for blocked in ["KP", "US"] {
            let h = vec![("x-intafaced-region".to_owned(), blocked.to_owned())];
            let req = Request {
                method: if is_query { "GET" } else { "POST" },
                url: &url,
                headers: &h,
                body: if is_query { "" } else { "{}" },
            };
            let res = d.handle_as(&req, "region-check");
            assert_eq!(
                res.status, 403,
                "{path} from {blocked}: got {} {}",
                res.status, res.body
            );
            assert!(
                res.body.contains("denied.region_blocked"),
                "{path} from {blocked}: {}",
                res.body
            );
        }
        let h_de = vec![("x-intafaced-region".to_owned(), "DE".to_owned())];
        let req_de = Request {
            method: if is_query { "GET" } else { "POST" },
            url: &url,
            headers: &h_de,
            body: if is_query { "" } else { "{}" },
        };
        let res_de = d.handle_as(&req_de, "region-check");
        assert!(
            !res_de.body.contains("denied.region_blocked"),
            "{path} from DE must not be region_blocked: {}",
            res_de.body
        );
    }

    // Forged edge principal is refused by DexDoor before reaching order.get.
    let forged_headers = vec![
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
        (
            "x-intafaced-principal".to_owned(),
            r#"{"sub":"11111111-1111-4111-8111-111111111111","scopes":["trade:read"],"tier":"basic","mfa":false,"sid":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","expiresAt":"2099-01-01T00:00:00.000Z"}"#.to_owned(),
        ),
        (
            "x-intafaced-principal-sig".to_owned(),
            "00".repeat(32),
        ),
    ];
    let forged_req = Request {
        method: "GET",
        url: "/trpc/order.get?input=%7B%22orderHash%22%3A%220xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd%22%7D",
        headers: &forged_headers,
        body: "",
    };
    let forged_res = d.handle_as(&forged_req, "forged-check");
    assert_eq!(
        forged_res.status, 401,
        "forged principal: {}",
        forged_res.body
    );
    assert!(
        forged_res.body.contains("dex.order.principal_required"),
        "forged principal: {}",
        forged_res.body
    );
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;

use service_kit::edge;
use service_kit::json::Json;
use service_kit::s2s;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_agents::db::Store;
use svc_agents::door::{self, Access, AgentsDoor, DoorConfig, Kind, Pre, ServiceAuth};
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::readiness::ReadyInput;

const SECRET: &str = "an-agents-door-callers-edge-secret-long-enough";
const INTERNAL: &str = "an-agents-door-callers-s2s-secret-long-enough";
const USER: &str = "11111111-1111-4111-8111-111111111111";

fn now() -> Instant {
    Instant(1_795_046_400_000)
}

const PUBLIC_CALLS: [&str; 7] = [
    "copyIntel.policy",
    "health",
    "merchant.policy",
    "navigator.policy",
    "own.identity.agentCall",
    "scanner.policy",
    "support.policy",
];

const SETTLE_CALLS: [&str; 2] = ["usage.settle", "usage.settleSession"];

const SERVICE_CALLS: [(&str, &[&str]); 1] = [("own.policy.forService", &["svc-trade"])];

const ADMIN_READ_CALLS: [&str; 12] = [
    "fleet.audit",
    "fleet.export",
    "fleet.registry",
    "ops.sessions",
    "opsAlerts.checkRule",
    "opsAlerts.desk",
    "opsAlerts.policy",
    "opsLog.actions",
    "opsLog.export",
    "opsLog.reasons",
    "opsLog.transcript",
    "routes.desk",
];

const ADMIN_WRITE_CALLS: [&str; 13] = [
    "fleet.killKind",
    "fleet.quarantine",
    "fleet.reassign",
    "fleet.restore",
    "fleet.restoreKind",
    "ops.reconcileSpendHolds",
    "opsAlerts.createRule",
    "opsAlerts.evaluate",
    "opsAlerts.setNotifications",
    "opsAlerts.setOverride",
    "routes.confirm",
    "routes.propose",
    "routes.withdraw",
];

const EXECUTE_CALLS: [&str; 28] = [
    "copyIntel.runSession",
    "marketplace.install",
    "merchant.runSession",
    "navigator.ask",
    "navigator.onchain.bind",
    "navigator.onchain.revoke",
    "navigator.runSession",
    "own.approval.approve",
    "own.run",
    "own.schedules.cancel",
    "own.schedules.create",
    "own.session.close",
    "own.session.open",
    "own.tool.try",
    "own.triggers.create",
    "run.background.askMore",
    "run.background.pause",
    "run.background.resume",
    "run.background.start",
    "run.background.stop",
    "run.complete",
    "scanner.runSession",
    "session.close",
    "session.open",
    "support.runSession",
    "team.runs.close",
    "team.runs.open",
    "team.runs.run",
];

const PERSON_MFA_CALLS: [&str; 1] = ["ops.reconcileSpendHolds"];
const COACH_RUN_CALLS: [&str; 1] = ["coach.journal"];
const OWN_DELEGATABLE_READS: [&str; 3] = ["own.assistant.state", "own.catalogue", "own.status"];
const TEAM_POST_CALLS: [&str; 5] = [
    "team.actions.approve",
    "team.actions.hold",
    "team.grants.set",
    "team.pool.set",
    "team.projects.create",
];

struct Caller {
    scopes: Option<&'static [&'static str]>,
    mfa: bool,
    kid: Option<&'static str>,
    sub_account: Option<&'static str>,
    service: Option<&'static str>,
    region: &'static str,
}

const ANON: Caller = Caller {
    scopes: None,
    mfa: false,
    kid: None,
    sub_account: None,
    service: None,
    region: "DE",
};

const READ: Caller = Caller {
    scopes: Some(&["agents:read"]),
    mfa: false,
    kid: None,
    sub_account: None,
    service: None,
    region: "DE",
};

const EXECUTE_NO_ID_WRITE: Caller = Caller {
    scopes: Some(&["agents:read", "agents:execute"]),
    mfa: false,
    kid: None,
    sub_account: None,
    service: None,
    region: "DE",
};

const EXECUTE: Caller = Caller {
    scopes: Some(&["agents:read", "agents:execute", "identity:write"]),
    mfa: false,
    kid: None,
    sub_account: None,
    service: None,
    region: "DE",
};

const ADMIN_READ: Caller = Caller {
    scopes: Some(&["agents:read", "admin:read"]),
    mfa: false,
    kid: None,
    sub_account: None,
    service: None,
    region: "DE",
};

const ADMIN_NO_MFA: Caller = Caller {
    scopes: Some(&["agents:read", "admin:read", "admin:write"]),
    mfa: false,
    kid: None,
    sub_account: None,
    service: None,
    region: "DE",
};

const API_KEY: Caller = Caller {
    scopes: Some(&[
        "agents:read",
        "agents:execute",
        "admin:read",
        "admin:write",
        "identity:write",
    ]),
    mfa: true,
    kid: Some("key-1"),
    sub_account: None,
    service: None,
    region: "DE",
};

const SUB_ACCOUNT: Caller = Caller {
    scopes: Some(&[
        "agents:read",
        "agents:execute",
        "admin:read",
        "admin:write",
        "identity:write",
    ]),
    mfa: true,
    kid: None,
    sub_account: Some("33333333-3333-4333-8333-333333333333"),
    service: None,
    region: "DE",
};

fn door(extra_env: &[(&str, &str)]) -> AgentsDoor {
    let mut env: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        ("NODE_ENV", "test"),
        ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
        ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in extra_env {
        env.insert((*k).to_owned(), (*v).to_owned());
    }
    AgentsDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
        },
        env,
        now,
        store: Store::Down("svc-agents: door callers test has no database".to_owned()),
        gateway: GatewaySlice::unwired("fixture-asset"),
        ready: ReadyInput::unwired(),
        metering: svc_agents::metering::Metering::unwired("USDC", 60),
        runtime: svc_agents::runtime::Runtime::unwired(),
        ops: svc_agents::ops::Ops::unwired(),
        background: svc_agents::background::Settings::default(),
        advisors: svc_agents::advisors::Advisors::unwired(),
        own: svc_agents::own::Own::unwired(),
        team: svc_agents::team::Team::unwired(),
    })
    .unwrap()
}

fn hit(
    door: &AgentsDoor,
    call: &door::Call,
    caller: &Caller,
    input: Option<&str>,
) -> (u16, String) {
    let (method, url, body) = match call.kind {
        Kind::Query => {
            let url = match input {
                Some(i) => format!("/trpc/{}?input={i}", call.path),
                None => format!("/trpc/{}", call.path),
            };
            ("GET", url, String::new())
        }
        Kind::Mutation => (
            "POST",
            format!("/trpc/{}", call.path),
            input.unwrap_or("{}").to_owned(),
        ),
    };
    let mut headers = Vec::new();
    if let Some(scopes) = caller.scopes {
        let mut fields = vec![
            ("sub", Json::str(USER)),
            ("userId", Json::str(USER)),
            ("sid", Json::str("22222222-2222-4222-8222-222222222222")),
            (
                "scopes",
                Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
            ),
            ("tier", Json::str("full")),
            ("mfa", Json::Bool(caller.mfa)),
            ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
        ];
        if let Some(kid) = caller.kid {
            fields.push(("kid", Json::str(kid)));
        }
        if let Some(sub_account) = caller.sub_account {
            fields.push(("sub_account", Json::str(sub_account)));
        }
        let raw =
            Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()).compact();
        let sig = edge::sign(&raw, SECRET, caller.region).unwrap();
        headers.push(("x-intafaced-principal".to_owned(), raw));
        headers.push(("x-intafaced-principal-sig".to_owned(), sig));
        headers.push(("x-intafaced-region".to_owned(), caller.region.to_owned()));
    }
    if let Some(svc) = caller.service {
        headers.extend(s2s::legacy_headers(svc, INTERNAL, &body, now().0 / 1000).unwrap());
    }
    if call.kind == Kind::Mutation {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = door.handle_as(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "door-callers",
    );
    (res.status, res.body)
}

#[test]
fn call_table_matches_hand_pinned_access_and_delegation_policy() {
    let mut public_seen = 0;
    let mut settle_seen = 0;
    let mut service_seen = 0;
    let mut admin_read_seen = 0;
    let mut admin_write_seen = 0;
    let mut execute_seen = 0;
    let mut mfa_seen = 0;
    let mut coach_seen = 0;
    let mut team_post_seen = 0;

    for call in &door::calls::CALLS {
        match call.access {
            Access::Public => {
                assert!(
                    PUBLIC_CALLS.contains(&call.path),
                    "{} became public",
                    call.path
                );
                public_seen += 1;
            }
            Access::Settle => {
                assert!(
                    SETTLE_CALLS.contains(&call.path),
                    "{} became settle",
                    call.path
                );
                settle_seen += 1;
            }
            Access::Service(allowed) => {
                let want = SERVICE_CALLS
                    .iter()
                    .find(|(p, _)| *p == call.path)
                    .unwrap_or_else(|| panic!("{} became a service call", call.path))
                    .1;
                assert_eq!(allowed, want, "service allowlist drifted on {}", call.path);
                service_seen += 1;
            }
            Access::Scope(g) => {
                if g.scope == "admin:read" {
                    assert!(
                        ADMIN_READ_CALLS.contains(&call.path),
                        "{} has admin:read",
                        call.path
                    );
                    admin_read_seen += 1;
                } else if g.scope == "admin:write" {
                    assert!(
                        ADMIN_WRITE_CALLS.contains(&call.path),
                        "{} has admin:write",
                        call.path
                    );
                    admin_write_seen += 1;
                } else if g.scope == "agents:execute" {
                    assert!(
                        EXECUTE_CALLS.contains(&call.path),
                        "{} has agents:execute",
                        call.path
                    );
                    execute_seen += 1;
                    assert!(
                        matches!(call.pre, Pre::PersonOnly(_)),
                        "{} has agents:execute without Pre::PersonOnly",
                        call.path
                    );
                } else {
                    assert!(
                        !EXECUTE_CALLS.contains(&call.path),
                        "{} lost agents:execute (now {})",
                        call.path,
                        g.scope
                    );
                }
            }
        }
        if matches!(call.pre, Pre::PersonMfa) {
            assert!(
                PERSON_MFA_CALLS.contains(&call.path),
                "{} has PersonMfa",
                call.path
            );
            mfa_seen += 1;
        }
        if matches!(call.pre, Pre::CoachRun) {
            assert!(
                COACH_RUN_CALLS.contains(&call.path),
                "{} has CoachRun",
                call.path
            );
            coach_seen += 1;
        }
        assert_eq!(
            call.post.key, call.post.sub_account,
            "post.key and post.sub_account drifted on {}",
            call.path
        );
        if (call.path.starts_with("own.")
            && !PUBLIC_CALLS.contains(&call.path)
            && !SERVICE_CALLS.iter().any(|(p, _)| *p == call.path)
            && !OWN_DELEGATABLE_READS.contains(&call.path))
            || call.path == "spend.limits.set"
        {
            assert!(
                (call.post.key && call.post.sub_account) || matches!(call.pre, Pre::PersonOnly(_)),
                "{} lost API-key/sub-account refusal",
                call.path
            );
            if call.post.key {
                assert!(
                    call.post.lacks_identity_write,
                    "{} lost identity:write requirement",
                    call.path
                );
            }
        }
        if TEAM_POST_CALLS.contains(&call.path) {
            assert!(
                call.post.key && call.post.sub_account,
                "{} lost team API-key/sub-account refusal",
                call.path
            );
            team_post_seen += 1;
        }
        if call.path.starts_with("fleet.")
            || call.path.starts_with("opsAlerts.")
            || call.path.starts_with("opsLog.")
            || (call.path.starts_with("routes.") && call.path != "routes.list")
        {
            assert!(
                matches!(call.pre, Pre::PersonOnly(_)),
                "ops/fleet call {} lost Pre::PersonOnly",
                call.path
            );
        }
    }

    assert_eq!(public_seen, PUBLIC_CALLS.len());
    assert_eq!(settle_seen, SETTLE_CALLS.len());
    assert_eq!(service_seen, SERVICE_CALLS.len());
    assert_eq!(admin_read_seen, ADMIN_READ_CALLS.len());
    assert_eq!(admin_write_seen, ADMIN_WRITE_CALLS.len());
    assert_eq!(execute_seen, EXECUTE_CALLS.len());
    assert_eq!(mfa_seen, PERSON_MFA_CALLS.len());
    assert_eq!(coach_seen, COACH_RUN_CALLS.len());
    assert_eq!(team_post_seen, TEAM_POST_CALLS.len());
}

#[test]
fn door_enforces_callers_scopes_delegation_and_region_across_all_196_calls() {
    let d = door(&[]);
    let restricted = door(&[
        ("INTAFACED_SCREENING_FAIL_CLOSED", "on"),
        ("INTAFACED_SANCTIONS_LIST_SOURCE", "ofac-2026-test"),
        ("INTAFACED_SANCTIONS_REGIONS", "KP:sanctioned"),
    ]);

    for call in &door::calls::CALLS {
        let (anon_st, _) = hit(&d, call, &ANON, None);
        match call.access {
            Access::Public => {
                assert!(
                    anon_st != 401 && anon_st != 403,
                    "public {} refused anon with {anon_st}",
                    call.path
                );
            }
            Access::Settle => {
                assert_eq!(anon_st, 401, "settle {} admitted anon", call.path);
                assert_eq!(hit(&d, call, &EXECUTE, None).0, 401);
                let wrong = Caller {
                    service: Some("svc-edge"),
                    ..ANON
                };
                assert_eq!(hit(&d, call, &wrong, None).0, 403);
                let right = Caller {
                    service: Some("svc-agents"),
                    ..ANON
                };
                let ok_st = hit(&d, call, &right, None).0;
                assert!(
                    ok_st != 401 && ok_st != 403,
                    "settle {} refused svc-agents with {ok_st}",
                    call.path
                );
            }
            Access::Service(allowed) => {
                assert_eq!(anon_st, 401, "service {} admitted anon", call.path);
                assert_eq!(hit(&d, call, &EXECUTE, None).0, 401);
                let wrong = Caller {
                    service: Some("svc-edge"),
                    ..ANON
                };
                assert_eq!(hit(&d, call, &wrong, None).0, 403);
                let right = Caller {
                    service: Some(allowed[0]),
                    ..ANON
                };
                let ok_st = hit(&d, call, &right, None).0;
                assert!(
                    ok_st != 401 && ok_st != 403,
                    "service {} refused {} with {ok_st}",
                    call.path,
                    allowed[0]
                );
            }
            Access::Scope(g) => {
                assert_eq!(anon_st, 401, "scoped {} admitted anon", call.path);
                if g.scope != "agents:read" {
                    assert_eq!(
                        hit(&d, call, &READ, None).0,
                        403,
                        "{} (scope {}) admitted agents:read",
                        call.path,
                        g.scope
                    );
                }
                if g.scope.starts_with("admin:") {
                    assert_eq!(
                        hit(&d, call, &EXECUTE, None).0,
                        403,
                        "admin {} admitted non-admin execute",
                        call.path
                    );
                }
                if g.scope == "admin:write" {
                    assert_eq!(
                        hit(&d, call, &ADMIN_READ, None).0,
                        403,
                        "admin:write {} admitted admin:read",
                        call.path
                    );
                }
                if g.person {
                    let s2s_user = Caller {
                        service: Some("svc-edge"),
                        ..EXECUTE
                    };
                    assert_eq!(
                        hit(&d, call, &s2s_user, None).0,
                        403,
                        "person-only {} admitted s2s caller",
                        call.path
                    );
                }
                match call.pre {
                    Pre::PersonOnly(_) => {
                        assert_eq!(
                            hit(&d, call, &API_KEY, None).0,
                            403,
                            "{} admitted API key",
                            call.path
                        );
                        assert_eq!(
                            hit(&d, call, &SUB_ACCOUNT, None).0,
                            403,
                            "{} admitted sub-account",
                            call.path
                        );
                    }
                    Pre::PersonMfa => {
                        assert_eq!(
                            hit(&d, call, &ADMIN_NO_MFA, None).0,
                            401,
                            "{} admitted admin without MFA",
                            call.path
                        );
                        assert_eq!(
                            hit(&d, call, &API_KEY, None).0,
                            403,
                            "{} admitted API key",
                            call.path
                        );
                        assert_eq!(
                            hit(&d, call, &SUB_ACCOUNT, None).0,
                            403,
                            "{} admitted sub-account",
                            call.path
                        );
                    }
                    Pre::CoachRun => {
                        assert_eq!(hit(&d, call, &READ, None).0, 403);
                        assert_eq!(hit(&d, call, &API_KEY, None).0, 403);
                        assert_eq!(hit(&d, call, &SUB_ACCOUNT, None).0, 403);
                    }
                    Pre::None => {}
                }
                if g.module && g.scope == "agents:read" {
                    let blocked = Caller {
                        region: "KP",
                        ..READ
                    };
                    let (st, body) = hit(&restricted, call, &blocked, None);
                    assert_eq!(
                        st, 403,
                        "{} admitted sanctioned region KP: {body}",
                        call.path
                    );
                    assert!(
                        body.contains("denied.region_blocked"),
                        "{} did not return denied.region_blocked for KP: {body}",
                        call.path
                    );
                    let (ok_st, ok_body) = hit(&restricted, call, &READ, None);
                    assert!(
                        !ok_body.contains("denied.region_blocked")
                            && !ok_body.contains("denied.screening_unconfigured"),
                        "{} refused allowed region DE ({ok_st}): {ok_body}",
                        call.path
                    );
                }
            }
        }
    }

    // Exercise post-parse guards (post.key, post.sub_account, post.lacks_identity_write)
    // live through AgentsDoor::handle_as on a no-input post-guarded procedure.
    let post_call = door::call("own.usageByDay").unwrap();
    for (label, caller) in [
        ("api-key", &API_KEY),
        ("sub-account", &SUB_ACCOUNT),
        ("no-identity-write", &EXECUTE_NO_ID_WRITE),
    ] {
        let (st, body) = hit(&d, post_call, caller, None);
        assert_eq!(st, 403, "own.usageByDay admitted {label}: {body}");
        assert!(
            body.contains("A signed-in user session is required"),
            "unexpected 403 body for {label}: {body}"
        );
    }
}

#[test]
fn compose_never_invents_agents_billing_asset_window_or_metering_switch() {
    let compose_path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docker-compose.apps.yml");
    let compose = std::fs::read_to_string(&compose_path).unwrap();
    for key in [
        "AGENTS_FEE_ASSET_ID",
        "AGENTS_METERING_ENABLED",
        "AGENTS_USAGE_WINDOW_MINUTES",
    ] {
        let required = format!("{key}: ${{{key}:?");
        let invented = format!("{key}: ${{{key}:-");
        assert!(
            compose.contains(&required),
            "docker-compose.apps.yml must require {key} via `:?` (expected {required:?})"
        );
        assert!(
            !compose.contains(&invented),
            "docker-compose.apps.yml must not default {key} via `:-`"
        );
    }
}

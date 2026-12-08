//! The wire replay (`services/svc-dex/src/wire-replay.test.ts`): every call the TypeScript router mounted, each with its
//! own inputs and six generic ones, five callers and two set-ups (every owner value blank; every owner value set, with
//! one live fake venue, a read hide list and the internal book on), answered by this door and held byte for byte to the
//! TypeScript's recording, `services/svc-dex/src/wire-replay.golden/`. The clock and the screening list are the
//! recording's. Recorded error bodies carry `"stack":"<stack>"`, dropped on reading as the TypeScript test drops it; a
//! venue's `latencyMs` is the wall-clock time its read took, set to 0 on both sides.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "a test"
)]

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use svc_dex::access::Jurisdiction;
use svc_dex::auth::{Sessions, Setting, store::FileStore};
use svc_dex::door::{self, Deps, DexDoor};
use svc_dex::edge;
use svc_dex::honesty;
use svc_dex::json::{self, Json};
use svc_dex::money::{Amount, parse_amount};
use svc_dex::order::book::Book;
use svc_dex::order::settings::{Domain, Settings};
use svc_dex::order::trigger;
use svc_dex::quote::hide_list::{HideList, Reader, Refused};
use svc_dex::quote::venue::{self as venue, Kind, Unavailable, Venue};
use svc_dex::server::Request;
use svc_dex::time::{Instant, zod_datetime};

const SECRET: &str = "a-dex-wire-replay-edge-secret-long-enough";
const USER: &str = "11111111-1111-4111-8111-111111111111";

fn now() -> Instant {
    zod_datetime("2026-11-19T00:00:00.000Z", false).unwrap()
}

fn golden_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../services/svc-dex/src/wire-replay.golden")
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

/// One venue with depth on both sides, read at the recording's clock.
struct ReplayVenue;

impl Venue for ReplayVenue {
    fn id(&self) -> &str {
        "intachain-clob"
    }
    fn kind(&self) -> Kind {
        Kind::ExternalDex
    }
    fn fee_bps(&self) -> i64 {
        5
    }
    fn settlement_cost(&self) -> Amount {
        Amount::ZERO
    }
    fn fetch_depth(&self, _: &str, _: i64) -> Result<venue::Book, Unavailable> {
        Ok(venue::Book {
            bids: vec![(amt("99"), amt("10"))],
            asks: vec![(amt("101"), amt("10"))],
            sequence: 1,
            observed_at: now(),
            chain_finality: Some("finalized"),
        })
    }
}

struct ReplayHideList;

impl Reader for ReplayHideList {
    fn read(&self) -> Result<HideList, Refused> {
        Ok(HideList {
            pools: Vec::new(),
            markets: vec!["HIDDEN-USD".to_owned()],
        })
    }
}

fn fresh_dir(setup: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "svc-dex-wire-replay-{}-{setup}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn door(setup: &str) -> DexDoor {
    let dir = fresh_dir(setup);
    let set = setup == "set";
    let settings = if set {
        Settings {
            min_size: Some(amt("1").scaled()),
            restricted_tokens: Some(Vec::new()),
            warn_tokens: Some(Vec::new()),
            slippage_bps: Some(50),
            oracle_max_age_ms: Some(1_000),
            order_domain: Some(Domain {
                name: "INTAFACED".to_owned(),
                version: "1".to_owned(),
                chain_id: 1,
                verifying_contract: format!("0x{}", "e".repeat(40)),
            }),
        }
    } else {
        Settings::default()
    };
    let trigger = Arc::new(trigger::Deps {
        settings,
        price: Box::new(trigger::Unwired),
        fill: Box::new(trigger::Unwired),
        book: Mutex::new(Book::open(&dir).unwrap()),
    });
    let deps = Deps {
        venues: if set {
            Box::new(|_| Ok(vec![Box::new(ReplayVenue) as Box<dyn Venue>]))
        } else {
            Box::new(|_| Ok(Vec::new()))
        },
        max_age_ms: set.then_some(2_000),
        depth: set.then_some(50),
        hide_list: if set {
            Some(Box::new(ReplayHideList))
        } else {
            None
        },
        now,
        honesty: honesty::Door {
            internal_book_enabled: set,
            amm_venue_wired: false,
            external_venue_wired: set,
            internal_book_priced: None,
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

fn s(v: &str) -> Json {
    Json::str(v)
}

fn obj(fields: Vec<(&str, Json)>) -> Json {
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

fn typed_order(expiry: Option<&str>, variant: &str) -> Json {
    let mut f = vec![
        ("variant", s(variant)),
        ("maker", s(&format!("0x{}", "a".repeat(40)))),
        ("tokenIn", s(&format!("0x{}", "b".repeat(40)))),
        ("tokenOut", s(&format!("0x{}", "c".repeat(40)))),
        ("amountIn", s("10")),
        ("triggerPrice", s("100")),
        ("minOut", s("0.09")),
    ];
    if let Some(e) = expiry {
        f.push(("expiry", s(e)));
    }
    obj(f)
}

fn signature() -> Json {
    s(&format!("0x{}", "1".repeat(130)))
}

fn signed(typed: Json) -> Json {
    obj(vec![("typedOrder", typed), ("signature", signature())])
}

/// Each call with its own inputs: the valid one first.
/// One call: its path, whether it is a query, and its own named inputs.
type Call = (&'static str, bool, Vec<(&'static str, Option<Json>)>);

fn calls() -> Vec<Call> {
    let wallet = format!("0x{}", "a".repeat(40));
    let hash = format!("0x{}", "d".repeat(64));
    let valid = typed_order(Some("2026-11-20T00:00:00Z"), "buy_below");
    let preview = |side: &str, qty: &str, quotes: Vec<Json>| {
        obj(vec![
            ("side", s(side)),
            ("qty", s(qty)),
            ("quotes", Json::Array(quotes)),
        ])
    };
    let pq = |venue: &str, kind: &str, fill: &str, amount: &str, fee: i64, settle: &str| {
        obj(vec![
            ("venue", s(venue)),
            ("kind", s(kind)),
            ("fillableQty", s(fill)),
            ("quoteAmount", s(amount)),
            ("feeBps", Json::int(fee)),
            ("settlementCost", s(settle)),
        ])
    };
    let quote = |symbol: &str, side: &str, qty: &str| {
        obj(vec![
            ("symbol", s(symbol)),
            ("side", s(side)),
            ("qty", s(qty)),
        ])
    };
    vec![
        ("health", true, vec![("valid", None)]),
        (
            "quote",
            true,
            vec![
                ("valid", Some(quote("IFC-USD", "buy", "1"))),
                ("sell", Some(quote("IFC-USD", "sell", "1"))),
                ("too-big", Some(quote("IFC-USD", "buy", "1000"))),
                ("hidden", Some(quote("HIDDEN-USD", "buy", "1"))),
                (
                    "bad-qty",
                    Some(quote("IFC-USD", "buy", "1.0000000000000000001")),
                ),
            ],
        ),
        (
            "routePreview",
            true,
            vec![
                (
                    "valid",
                    Some(preview(
                        "buy",
                        "2",
                        vec![
                            pq("a", "book", "1", "100", 5, "0"),
                            pq("b", "pool", "5", "510", 30, "0.1"),
                        ],
                    )),
                ),
                ("no-quotes", Some(preview("sell", "1", Vec::new()))),
                (
                    "bad-fee",
                    Some(preview(
                        "buy",
                        "1",
                        vec![pq("a", "book", "1", "1", 10_000, "0")],
                    )),
                ),
            ],
        ),
        (
            "limitOrder",
            false,
            vec![
                (
                    "valid",
                    Some(obj(vec![
                        ("symbol", s("IFC-USD")),
                        ("side", s("buy")),
                        ("price", s("100")),
                        ("size", s("1")),
                        (
                            "window",
                            obj(vec![
                                ("startsAt", s("2026-11-19T00:00:00Z")),
                                ("endsAt", s("2026-11-20T00:00:00Z")),
                            ]),
                        ),
                    ])),
                ),
                (
                    "blank-price",
                    Some(obj(vec![
                        ("symbol", s("IFC-USD")),
                        ("side", s("buy")),
                        ("size", s("1")),
                    ])),
                ),
                (
                    "blank-window",
                    Some(obj(vec![
                        ("symbol", s("IFC-USD")),
                        ("side", s("sell")),
                        ("price", s("100")),
                        ("size", s("1")),
                        ("window", s("")),
                    ])),
                ),
                (
                    "negative-size",
                    Some(obj(vec![
                        ("symbol", s("IFC-USD")),
                        ("side", s("buy")),
                        ("price", s("100")),
                        ("size", s("-1")),
                    ])),
                ),
            ],
        ),
        (
            "order.validate",
            false,
            vec![
                ("valid", Some(signed(valid.clone()))),
                ("unsigned", Some(obj(vec![("typedOrder", valid.clone())]))),
                ("no-expiry", Some(signed(typed_order(None, "buy_below")))),
                (
                    "past-expiry",
                    Some(signed(typed_order(
                        Some("2026-01-01T00:00:00Z"),
                        "buy_below",
                    ))),
                ),
                (
                    "bad-variant",
                    Some(signed(typed_order(
                        Some("2026-11-20T00:00:00Z"),
                        "sideways",
                    ))),
                ),
            ],
        ),
        (
            "order.createTrigger",
            false,
            vec![
                ("valid", Some(signed(valid.clone()))),
                ("unsigned", Some(obj(vec![("typedOrder", valid)]))),
            ],
        ),
        (
            "order.get",
            true,
            vec![
                ("valid", Some(obj(vec![("orderHash", s(&hash))]))),
                ("bad-hash", Some(obj(vec![("orderHash", s("nope"))]))),
            ],
        ),
        (
            "order.attempts",
            true,
            vec![
                ("valid", Some(obj(vec![("orderHash", s(&hash))]))),
                ("bad-hash", Some(obj(vec![("orderHash", s("nope"))]))),
            ],
        ),
        (
            "auth.challenge",
            false,
            vec![(
                "valid",
                Some(obj(vec![
                    ("address", s(&wallet)),
                    ("chainId", Json::int(1)),
                ])),
            )],
        ),
        (
            "auth.verify",
            false,
            vec![(
                "valid",
                Some(obj(vec![
                    ("challenge", s("placeholder")),
                    ("signature", s("0xab")),
                ])),
            )],
        ),
        (
            "auth.refresh",
            false,
            vec![("valid", Some(obj(vec![("refreshToken", s("placeholder"))])))],
        ),
        (
            "auth.logout",
            false,
            vec![("valid", Some(obj(vec![("accessToken", s("placeholder"))])))],
        ),
        (
            "auth.logoutAll",
            false,
            vec![("valid", Some(obj(vec![("accessToken", s("placeholder"))])))],
        ),
        (
            "orders.count",
            false,
            vec![
                ("valid", Some(obj(vec![("wallet", s(&wallet))]))),
                ("bad-wallet", Some(obj(vec![("wallet", s("nope"))]))),
            ],
        ),
    ]
}

/// Every call also gets: nothing; null; a wrong type; an empty object; its valid input plus a key; every field null.
fn inputs(own: &[(&'static str, Option<Json>)]) -> Vec<(&'static str, Option<Json>)> {
    let valid = own[0].1.clone();
    let fields = match &valid {
        Some(Json::Object(f)) => Some(f.clone()),
        _ => None,
    };
    let mut out = own.to_vec();
    out.push(("absent", None));
    out.push(("null", Some(Json::Null)));
    out.push(("wrong-type", Some(Json::int(7))));
    out.push(("empty", Some(Json::Object(Vec::new()))));
    let mut extra = fields.clone().unwrap_or_default();
    extra.push(("extra".to_owned(), Json::int(1)));
    out.push(("extra-key", Some(Json::Object(extra))));
    out.push((
        "all-null",
        Some(fields.map_or(Json::Null, |f| {
            Json::Object(f.into_iter().map(|(k, _)| (k, Json::Null)).collect())
        })),
    ));
    out
}

/// Nobody; signed-in in a served region, in an unserved one, in a screened one; a principal with no signature.
const CALLERS: [(&str, &str, &str); 5] = [
    ("anon", "DE", "none"),
    ("signed", "DE", "signed"),
    ("signed-US", "US", "signed"),
    ("signed-KP", "KP", "signed"),
    ("forged", "DE", "forged"),
];

fn headers(region: &str, how: &str) -> Vec<(String, String)> {
    let region_h = ("x-intafaced-region".to_owned(), region.to_owned());
    if how == "none" {
        return vec![region_h];
    }
    let scopes = if how == "forged" {
        vec![s("admin:treasury")]
    } else {
        Vec::new()
    };
    let raw = obj(vec![
        ("sub", s(USER)),
        ("scopes", Json::Array(scopes)),
        ("tier", s("none")),
        ("mfa", Json::Bool(false)),
        ("sid", s("22222222-2222-4222-8222-222222222222")),
        ("userId", s(USER)),
        ("expiresAt", s("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let mut h = vec![("x-intafaced-principal".to_owned(), raw.clone())];
    if how == "signed" {
        h.push((
            "x-intafaced-principal-sig".to_owned(),
            edge::sign(&raw, SECRET, region).unwrap(),
        ));
    }
    h.push(region_h);
    h
}

/// `"latencyMs":<digits>` as `"latencyMs":0`.
fn zero_latency(body: &str) -> String {
    let key = "\"latencyMs\":";
    let mut out = String::new();
    let mut rest = body;
    while let Some(at) = rest.find(key) {
        out.push_str(&rest[..at + key.len()]);
        let after = &rest[at + key.len()..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        out.push('0');
        rest = &after[digits..];
    }
    out.push_str(rest);
    out
}

fn golden(name: &str) -> Json {
    let text = std::fs::read_to_string(golden_dir().join(format!("{name}.json"))).unwrap();
    json::parse(&text.replace("\\\"stack\\\":\\\"<stack>\\\",", "")).unwrap()
}

#[test]
fn the_callers_are_the_recorded_ones() {
    assert_eq!(door::callers(), golden("callers"));
}

#[test]
fn every_request_answers_as_the_typescript_recorded() {
    let mut diffs = Vec::new();
    let mut count = 0;
    for setup in ["blank", "set"] {
        let recorded = golden(setup);
        let d = door(setup);
        let before = count;
        for (path, is_query, own) in calls() {
            for (input_name, input) in inputs(&own) {
                for (caller, region, how) in CALLERS {
                    let key = format!("{setup} {path} {input_name} {caller}");
                    let h = headers(region, how);
                    let text = input.as_ref().map(Json::compact);
                    let url = match (&text, is_query) {
                        (Some(t), true) => {
                            format!("/trpc/{path}?input={}", venue::encode_uri_component(t))
                        }
                        _ => format!("/trpc/{path}"),
                    };
                    let body = if is_query {
                        String::new()
                    } else {
                        text.clone().unwrap_or_default()
                    };
                    let req = Request {
                        method: if is_query { "GET" } else { "POST" },
                        url: &url,
                        headers: &h,
                        body: &body,
                    };
                    let res = d.handle_as(&req, "replay-request");
                    let got = zero_latency(&res.body);
                    count += 1;
                    let Some(was) = recorded.get(&key) else {
                        diffs.push(format!("{key}: not recorded"));
                        continue;
                    };
                    let status = match was.get("status") {
                        Some(Json::Number(n)) => n.to_string(),
                        _ => String::new(),
                    };
                    let want = match was.get("body") {
                        Some(Json::String(b)) => b.clone(),
                        _ => String::new(),
                    };
                    if status != res.status.to_string() || want != got {
                        diffs.push(format!(
                            "{key}:\n  want {status} {want}\n  got  {} {got}",
                            res.status
                        ));
                    }
                }
            }
        }
        if let Json::Object(f) = &recorded {
            assert_eq!(
                f.len(),
                count - before,
                "{setup}: as many requests as recorded answers"
            );
        }
    }
    assert!(
        diffs.is_empty(),
        "{} of {count} differ:\n{}",
        diffs.len(),
        diffs.join("\n")
    );
}

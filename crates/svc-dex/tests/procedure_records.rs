#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use svc_dex::access::Jurisdiction;
use svc_dex::auth::{Sessions, Setting, store::FileStore};
use svc_dex::door::{self, Deps, DexDoor};
use svc_dex::honesty;
use svc_dex::json::{self, Json};
use svc_dex::order::book::Book;
use svc_dex::order::settings::Settings;
use svc_dex::order::trigger;
use svc_dex::server::Request;
use svc_dex::time::{Instant, zod_datetime};

const SCHEMA: &str = include_str!("../../../packages/contracts/procedures/svc-dex.schema.json");
const SECRET: &str = "a-dex-samples-edge-secret-long-enough";

fn text(v: &Json, key: &str) -> Option<String> {
    match v.get(key) {
        Some(Json::String(s)) => Some(s.clone()),
        _ => None,
    }
}

fn records() -> Vec<(String, Json)> {
    let schema = json::parse(SCHEMA).unwrap();
    let Some(Json::Object(procedures)) = schema.get("procedures") else {
        panic!("no procedures");
    };
    procedures
        .iter()
        .filter(|(_, r)| {
            text(r, "service").as_deref() == Some("svc-dex")
                && text(r, "transport").as_deref() == Some("trpc")
        })
        .map(|(n, r)| (n.clone(), r.clone()))
        .collect()
}

fn now() -> Instant {
    zod_datetime("2026-11-19T00:00:00.000Z", false).unwrap()
}

// A fresh folder per call: the tests run as parallel threads of one process, so a folder named by the process id
// alone was shared, and one test removed it while another was opening its book in it (#16054).
fn book_dir() -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "svc-dex-procedure-records-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn serve() -> DexDoor {
    let dir = book_dir();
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
            internal_book_enabled: false,
            amm_venue_wired: false,
            external_venue_wired: false,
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
        ("INTAFACED_SANCTIONS_LIST_SOURCE", "samples-fixture"),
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

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn send(door: &DexDoor, path: &str, query: bool, input: Option<&Json>) -> (u16, Json) {
    let input = input.map(Json::compact);
    let mut headers = vec![("x-intafaced-region".to_owned(), "DE".to_owned())];
    let (method, url, body) = if query {
        let q = input
            .as_deref()
            .map(|i| format!("?input={}", encode(i)))
            .unwrap_or_default();
        ("GET", format!("/trpc/{path}{q}"), String::new())
    } else {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        ("POST", format!("/trpc/{path}"), input.unwrap_or_default())
    };
    let res = door.handle_as(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "procedure-records",
    );
    (res.status, json::parse(&res.body).unwrap())
}

fn error_data(body: &Json) -> Option<&Json> {
    body.get("error").and_then(|e| e.get("data"))
}

fn cause_code(body: &Json) -> Option<String> {
    error_data(body)
        .and_then(|d| d.get("cause"))
        .and_then(|c| text(c, "code"))
}

#[test]
fn each_record_is_the_call_the_door_serves() {
    let records = records();
    assert!(records.len() >= 8, "{} svc-dex records", records.len());
    let Json::Array(callers) = door::callers() else {
        panic!("callers() is a list");
    };
    for (name, record) in &records {
        let path = text(record, "path").unwrap();
        let call = callers
            .iter()
            .find(|c| text(c, "path").as_deref() == Some(path.as_str()))
            .unwrap_or_else(|| panic!("{name}: the door serves no {path}"));
        assert_eq!(
            text(call, "type"),
            text(record, "kind"),
            "{name}: {path}'s kind"
        );
        let access = record.get("access").unwrap();
        assert_eq!(
            text(call, "caller"),
            text(access, "caller"),
            "{name}: {path}'s caller"
        );
    }
}

#[test]
fn each_record_sample_reaches_its_verdict_at_the_door() {
    let door = serve();
    let mut checked = 0;
    for (name, record) in records() {
        let path = text(&record, "path").unwrap();
        let query = text(&record, "kind").as_deref() == Some("query");
        let Some(Json::Array(samples)) = record.get("samples") else {
            panic!("{name} has no samples");
        };
        for (i, sample) in samples.iter().enumerate() {
            let (status, body) = send(&door, &path, query, sample.get("input"));
            let refuse = text(sample, "verdict").as_deref() == Some("refuse");
            let label = format!("{name} #{i} {}", body.compact());
            let for_input = status == 400 && cause_code(&body).is_none();
            assert_eq!(for_input, refuse, "{label}: {status}");
            assert!(status < 500, "{label}: {status}");
            checked += 1;
        }
    }
    assert!(checked >= 14, "{checked} samples");
    println!("procedure records: {checked} samples checked at the door");
}

#[test]
fn each_accepted_sample_is_answered_or_refused_with_a_refusal_its_record_lists() {
    let door = serve();
    for (name, record) in records() {
        let path = text(&record, "path").unwrap();
        let query = text(&record, "kind").as_deref() == Some("query");
        let Some(Json::Array(samples)) = record.get("samples") else {
            panic!("{name} has no samples");
        };
        let sample = samples
            .iter()
            .find(|s| text(s, "verdict").as_deref() == Some("accept"));
        let (status, body) = send(&door, &path, query, sample.and_then(|s| s.get("input")));
        let code = if status == 200 {
            None
        } else {
            cause_code(&body)
        };
        let Some(code) = code else {
            assert_eq!(status, 200, "{name}: {}", body.compact());
            continue;
        };
        let listed = record
            .get("refusals")
            .and_then(|r| r.get(&code))
            .and_then(|s| match s {
                Json::String(s) => Some(s.clone()),
                _ => None,
            })
            .unwrap_or_else(|| {
                panic!(
                    "{name}: {code} is not a refusal its record lists: {}",
                    body.compact()
                )
            });
        let sent = error_data(&body).and_then(|d| text(d, "code"));
        assert_eq!(
            sent.as_deref(),
            Some(listed.as_str()),
            "{name}: {code} is sent as {listed}"
        );
    }
}

// Catches: serve() naming its book folder by the process id alone again, so this binary's parallel tests share one
// folder and one removes it while another opens its book there (#16054: Rust (rest) flaked with "No such file or
// directory"). Types and lint cannot see two calls colliding on a path, and the other tests only fail when the
// threads happen to interleave.
#[test]
fn no_door_removes_another_doors_book_folder() {
    let first = book_dir();
    let kept = first.join("kept");
    std::fs::write(&kept, "mine").unwrap();
    let second = book_dir();
    assert_ne!(first, second, "two doors share one book folder");
    assert_eq!(std::fs::read_to_string(&kept).unwrap(), "mine");
    let doors: Vec<_> = (0..8)
        .map(|_| std::thread::spawn(|| drop(serve())))
        .collect();
    for door in doors {
        door.join().unwrap();
    }
}

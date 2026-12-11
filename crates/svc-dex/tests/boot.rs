//! How svc-dex is started: the fleet's compose file runs this crate's binary in its own image, with the owner's blanks
//! left blank, and the binary itself refuses local-test stand-ins outside an explicit dev or test. It holds the pins the
//! TypeScript service's tests held on how it was started: `quote-depth-compose-pin.test.ts`,
//! `quote-max-age-compose-pin.test.ts` and `quote/dex-fee-compose-wiring.test.ts` (each owner value passed through once
//! from the host, no invented default), and `local-test-fixture-boot.e2e.test.ts` (#4611): the real binary, booted,
//! exits non-zero without ever serving `/health` and prints the stable refusal code on a `ZZ:` screening list or
//! screening fail-closed switched off, under APP_ENV staging, prod, unset and empty, and starts under dev and test.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use service_kit::posture::LOCAL_TEST_FIXTURE_REFUSE_CODE;

const COMPOSE: &str = include_str!("../../../docker-compose.apps.yml");

/// `composeServiceBlock(compose, name)`: the service's lines, up to the next top-level service.
fn block(name: &str) -> String {
    let lines: Vec<&str> = COMPOSE.split('\n').collect();
    let header = format!("  {name}:");
    let start = lines
        .iter()
        .position(|l| l.trim_end() == header)
        .unwrap_or_else(|| panic!("no {name} block in docker-compose.apps.yml"));
    let mut end = start + 1;
    while end < lines.len() && (lines[end].trim().is_empty() || lines[end].starts_with("   ")) {
        end += 1;
    }
    lines[start..end].join("\n")
}

/// Lines that are exactly `line` (trimmed).
fn count(haystack: &str, line: &str) -> usize {
    haystack.lines().filter(|l| l.trim() == line).count()
}

/// Lines that assign `key` (`<indent>KEY:`).
fn assignments(haystack: &str, key: &str) -> usize {
    let lead = format!("{key}:");
    haystack
        .lines()
        .filter(|l| l.starts_with(' ') && l.trim_start().starts_with(&lead))
        .count()
}

#[test]
fn compose_runs_the_rust_binary_on_4010_with_no_database_and_no_internal_secret() {
    let b = block("svc-dex");
    for line in [
        "image: intafaced/svc-dex:dev",
        "dockerfile: crates/svc-dex/Dockerfile",
        "command: ['/app/svc-dex']",
        "SERVICE_NAME: svc-dex",
        "HTTP_PORT: '4010'",
        "expose: ['4010']",
        "test: ['CMD', 'curl', '-fsS', 'http://127.0.0.1:4010/health']",
    ] {
        assert_eq!(count(&b, line), 1, "svc-dex's block holds `{line}` once");
    }
    // The fleet's shared env and the edge secret only: the Protocol Plane holds no balance of ours.
    assert_eq!(count(&b, "<<: [*service-env, *edge-secret]"), 1);
    assert!(!b.contains("internal-secret"), "no internal service secret");
    assert_eq!(assignments(&b, "INTERNAL_SERVICE_SECRET"), 0);
    assert_eq!(
        assignments(&b, "DATABASE_URL"),
        0,
        "svc-dex has no database"
    );
    assert!(!b.contains("<<: *app"), "svc-dex is not the Node image");
    assert!(!b.contains("services/svc-dex"), "no TypeScript entry");
}

#[test]
fn the_dockerfile_builds_this_crate_and_runs_it_as_non_root() {
    let d = include_str!("../Dockerfile");
    assert!(d.contains("cargo build --release --locked -p svc-dex"));
    assert!(d.contains("COPY --from=build /svc-dex /app/svc-dex"));
    assert!(d.contains("USER nobody"));
    assert!(d.contains("CMD [\"/app/svc-dex\"]"));
    // curl is what the compose healthcheck runs.
    assert!(d.contains("curl"));
}

// ── quote-depth-compose-pin.test.ts ─────────────────────────────────────────────────────────────────────────────────

#[test]
fn the_quote_depth_is_one_empty_pass_through_never_50() {
    let b = block("svc-dex");
    assert_eq!(count(&b, "SERVICE_NAME: svc-dex"), 1);
    assert_eq!(count(&b, "DEX_QUOTE_DEPTH: ${DEX_QUOTE_DEPTH:-}"), 1);
    assert_eq!(assignments(&b, "DEX_QUOTE_DEPTH"), 1);
    assert!(!b.contains("DEX_QUOTE_DEPTH:-50"));
}

// ── quote-max-age-compose-pin.test.ts ───────────────────────────────────────────────────────────────────────────────

#[test]
fn the_quote_max_age_is_one_empty_pass_through_never_2000() {
    let b = block("svc-dex");
    assert_eq!(count(&b, "SERVICE_NAME: svc-dex"), 1);
    assert_eq!(count(&b, "QUOTE_MAX_AGE_MS: ${QUOTE_MAX_AGE_MS:-}"), 1);
    assert_eq!(assignments(&b, "QUOTE_MAX_AGE_MS"), 1);
    assert!(!b.contains("QUOTE_MAX_AGE_MS:-2000"));
}

// ── quote/dex-fee-compose-wiring.test.ts ────────────────────────────────────────────────────────────────────────────

fn env_of(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

#[test]
fn the_clob_fee_settlement_cost_and_internal_book_fee_pass_through_empty() {
    let b = block("svc-dex");
    for (key, line) in [
        (
            "DEX_CLOB_FEE_BPS",
            "DEX_CLOB_FEE_BPS: ${DEX_CLOB_FEE_BPS:-}",
        ),
        (
            "DEX_CLOB_SETTLEMENT_COST",
            "DEX_CLOB_SETTLEMENT_COST: '${DEX_CLOB_SETTLEMENT_COST:-}'",
        ),
        (
            "DEX_INTERNAL_BOOK_FEE_BPS",
            "DEX_INTERNAL_BOOK_FEE_BPS: ${DEX_INTERNAL_BOOK_FEE_BPS:-}",
        ),
    ] {
        assert_eq!(count(&b, line), 1, "svc-dex's block holds `{line}` once");
        assert_eq!(assignments(&b, key), 1, "{key} is set once");
    }
    assert!(!COMPOSE.contains(&format!(
        "DEX_INTERNAL_BOOK_FEE_BPS: ${{DEX_INTERNAL_BOOK_FEE_BPS:-{}}}",
        20
    )));
    assert!(!b.contains("DEX_CLOB_FEE_BPS:-0") && !b.contains("DEX_CLOB_SETTLEMENT_COST:-0"));

    // The loader invents no fee either: unset is unpublished, and an explicit one is the owner's.
    let base = [
        ("NODE_ENV", "test"),
        ("EDGE_PRINCIPAL_SECRET", "ssssssssssssssssssssssssssssssss"),
    ];
    let unset = svc_dex::env::load(&env_of(&base)).unwrap();
    assert_eq!(unset.internal_book_fee_bps, None);
    let mut seven = env_of(&base);
    seven.insert("DEX_INTERNAL_BOOK_FEE_BPS".to_owned(), "7".to_owned());
    assert_eq!(
        svc_dex::env::load(&seven).unwrap().internal_book_fee_bps,
        Some(7)
    );
}

// ── local-test-fixture-boot.e2e.test.ts (#4611) ─────────────────────────────────────────────────────────────────────

const ZZ_LIST: &str = "ZZ:local-test-stand-in";
const REAL_LIST: &str = "KP:UN resolution ref,XK:counsel-reviewed ref";
const REAL_SOURCE: &str = "counsel-reviewed-2026-10";

#[test]
fn the_rust_refusal_code_is_the_typescript_one() {
    // `LOCAL_TEST_FIXTURE_REFUSE_CODE` in packages/config/src/local-test-guard.ts.
    let ts = include_str!("../../../packages/config/src/local-test-guard.ts");
    assert!(ts.contains(&format!(
        "export const LOCAL_TEST_FIXTURE_REFUSE_CODE = '{LOCAL_TEST_FIXTURE_REFUSE_CODE}' as const;"
    )));
}

fn free_port() -> u16 {
    let probe = TcpListener::bind("127.0.0.1:0").unwrap();
    probe.local_addr().unwrap().port()
}

fn fresh_dir() -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "svc-dex-boot-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A plain HTTP/1.1 GET of /health: true on a 200.
fn health_ok(port: u16) -> bool {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    if s.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut head = [0_u8; 12];
    s.read_exact(&mut head).is_ok() && head.starts_with(b"HTTP/1.1 200")
}

struct Outcome {
    listened: bool,
    exit_code: Option<i32>,
    output: String,
}

/// Boots the real binary with the TypeScript test's minimal environment plus `extra` (`None`: left unset).
fn boot(extra: &[(&str, Option<&str>)]) -> Outcome {
    let port = free_port();
    let dir = fresh_dir();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_svc-dex"));
    cmd.env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("SERVICE_NAME", "svc-dex")
        .env("HTTP_HOST", "127.0.0.1")
        .env("HTTP_PORT", port.to_string())
        .env("LOG_LEVEL", "fatal")
        .env("OTEL_ENABLED", "false")
        .env("EDGE_PRINCIPAL_SECRET", "e".repeat(48))
        .env("DEX_ORDER_STORE_DIR", &dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in extra {
        if let Some(v) = v {
            cmd.env(k, v);
        }
    }
    let mut child = cmd.spawn().unwrap();
    let drain = |mut r: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut s = String::new();
            let _ = r.read_to_string(&mut s);
            s
        })
    };
    let out = drain(Box::new(child.stdout.take().unwrap()));
    let err = drain(Box::new(child.stderr.take().unwrap()));

    let deadline = Instant::now() + Duration::from_secs(20);
    let mut listened = false;
    while Instant::now() < deadline {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        if health_ok(port) {
            listened = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    if child.try_wait().unwrap().is_none() {
        let _ = child.kill();
    }
    let status = child.wait().unwrap();
    let output = format!("{}{}", out.join().unwrap(), err.join().unwrap());
    let _ = std::fs::remove_dir_all(&dir);
    Outcome {
        listened,
        exit_code: status.code(),
        output,
    }
}

const REFUSING: [(&str, Option<&str>); 4] = [
    ("staging", Some("staging")),
    ("prod", Some("prod")),
    ("unset", None),
    ("empty", Some("")),
];

fn assert_refused(label: &str, why: &str, out: &Outcome) {
    assert!(
        !out.listened,
        "APP_ENV={label}, {why}: it served /health\n{}",
        out.output
    );
    assert!(
        out.exit_code.is_some_and(|c| c != 0),
        "APP_ENV={label}, {why}: exit {:?}\n{}",
        out.exit_code,
        out.output
    );
    assert!(
        out.output.contains(LOCAL_TEST_FIXTURE_REFUSE_CODE),
        "APP_ENV={label}, {why}: no {LOCAL_TEST_FIXTURE_REFUSE_CODE} in\n{}",
        out.output
    );
}

#[test]
fn refuses_to_start_on_a_zz_screening_list_outside_dev_and_test() {
    for (label, app_env) in REFUSING {
        let out = boot(&[
            ("APP_ENV", app_env),
            ("INTAFACED_SANCTIONS_REGIONS", Some(ZZ_LIST)),
            ("INTAFACED_SANCTIONS_LIST_SOURCE", Some(REAL_SOURCE)),
        ]);
        assert_refused(label, "a ZZ list", &out);
    }
}

#[test]
fn refuses_to_start_with_screening_fail_closed_off_even_on_a_real_list() {
    for (label, app_env) in REFUSING {
        let out = boot(&[
            ("APP_ENV", app_env),
            ("INTAFACED_SANCTIONS_REGIONS", Some(REAL_LIST)),
            ("INTAFACED_SANCTIONS_LIST_SOURCE", Some(REAL_SOURCE)),
            ("INTAFACED_SCREENING_FAIL_CLOSED", Some("off")),
        ]);
        assert_refused(label, "fail-closed off", &out);
    }
}

#[test]
fn starts_under_dev_and_test_with_a_zz_list_and_fail_closed_off() {
    for app_env in ["dev", "test"] {
        let out = boot(&[
            ("APP_ENV", Some(app_env)),
            ("INTAFACED_SANCTIONS_REGIONS", Some(ZZ_LIST)),
            ("INTAFACED_SCREENING_FAIL_CLOSED", Some("off")),
        ]);
        assert!(
            !out.output.contains(LOCAL_TEST_FIXTURE_REFUSE_CODE),
            "APP_ENV={app_env}: refused\n{}",
            out.output
        );
        assert!(
            out.listened,
            "APP_ENV={app_env}: never served /health\n{}",
            out.output
        );
    }
}

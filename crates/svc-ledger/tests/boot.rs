#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

const COMPOSE: &str = include_str!("../../../docker-compose.apps.yml");
const ENV_RS: &str = include_str!("../src/env.rs");
const MAIN_RS: &str = include_str!("../src/main.rs");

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

fn count(haystack: &str, line: &str) -> usize {
    haystack.lines().filter(|l| l.trim() == line).count()
}

fn assignments(haystack: &str, key: &str) -> usize {
    let lead = format!("{key}:");
    haystack
        .lines()
        .filter(|l| l.starts_with(' ') && l.trim_start().starts_with(&lead))
        .count()
}

fn live(src: &str) -> String {
    src.lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn the_posting_switch_reaches_the_container_and_is_never_defaulted_off() {
    let b = block("svc-ledger");
    assert_eq!(
        count(
            &b,
            "LEDGER_POSTING_ENABLED: ${LEDGER_POSTING_ENABLED:-true}"
        ),
        1
    );
    assert_eq!(assignments(&b, "LEDGER_POSTING_ENABLED"), 1);
    assert!(!b.contains("${LEDGER_POSTING_ENABLED:-false}"));
    assert_eq!(
        count(
            &b,
            "JWT_ACCESS_SECRET: ${JWT_ACCESS_SECRET:?missing — copy .env.example to .env}"
        ),
        1
    );
    assert!(
        !b.contains("${JWT_ACCESS_SECRET:-"),
        "no silent default for the operator secret"
    );
    assert_eq!(
        assignments(&b, "INTERNAL_SERVICE_SECRET"),
        0,
        "only *internal-secret sets it"
    );
    assert!(ENV_RS.contains(".get(\"LEDGER_POSTING_ENABLED\")\n        .is_none_or("));
}

#[test]
fn the_served_door_requires_body_bound_signatures() {
    let main = live(MAIN_RS);
    assert_eq!(main.matches("body_bind: BodyBind::Require,").count(), 1);
    assert!(
        !main.contains("INTERNAL_SERVICE_BODY_BIND"),
        "never read from the environment"
    );
    assert!(!main.contains("BodyBind::AcceptBoth"));
}

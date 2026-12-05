//! How svc-agents is started: the fleet's compose file runs this crate's binary in its own image, after its own
//! `migrate` one-shot, with the owner's blanks left blank. It holds the pins the TypeScript service's tests held on how
//! it was started: `academy-url-compose-pin.test.ts`, `identity-url-compose-pin.test.ts`,
//! `jwt-access-ttl-issuer-audience-compose-pin.test.ts`, `oplog/compose-pin.test.ts`,
//! `upstream-auth-header-prefix-compose-pin.test.ts` and `usage-window-timeout-compose-pin.test.ts`. Their checks on
//! `env.ts` are held here on `src/env.rs`'s source and, for what each field loads as, by `env_parity.rs` (every
//! recorded environment answered as `env.ts` did).
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

const COMPOSE: &str = include_str!("../../../docker-compose.apps.yml");
const ENV_EXAMPLE: &str = include_str!("../../../.env.example");
const ENV_RS: &str = include_str!("../src/env.rs");
const MAIN_RS: &str = include_str!("../src/main.rs");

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

/// The source with `//` comments dropped, so a commented-out line proves nothing.
fn live(src: &str) -> String {
    src.lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn compose_runs_the_rust_binary_on_4008_after_its_own_migrations() {
    let b = block("svc-agents");
    for line in [
        "image: intafaced/svc-agents:dev",
        "dockerfile: crates/svc-agents/Dockerfile",
        "command: ['/app/svc-agents']",
        "SERVICE_NAME: svc-agents",
        "HTTP_PORT: '4008'",
        "expose: ['4008']",
        "DATABASE_URL: postgres://svc_agents:${SVC_AGENTS_DB_PASSWORD:-svc_agents}@postgres:5432/intafaced",
        "test: ['CMD', 'curl', '-fsS', 'http://127.0.0.1:4008/health']",
    ] {
        assert_eq!(count(&b, line), 1, "svc-agents' block holds `{line}` once");
    }
    assert_eq!(
        count(&b, "<<: [*service-env, *edge-verify, *internal-secret]"),
        1
    );
    assert!(!b.contains("*edge-secret"));
    assert!(!b.contains("<<: *app"), "svc-agents is not the Node image");
    assert!(!b.contains("services/svc-agents"), "no TypeScript entry");
    assert!(b.contains("svc-agents-migrate:\n        condition: service_completed_successfully"));
    assert!(b.contains("postgres:\n        condition: service_healthy"));
    assert!(b.contains("svc-ledger:\n        condition: service_healthy"));
    assert!(b.contains("<<: *needs-bus"));

    let m = block("svc-agents-migrate");
    for line in [
        "image: intafaced/svc-agents:dev",
        "command: ['/app/svc-agents', 'migrate']",
        "restart: 'no'",
        "DATABASE_URL: postgres://svc_agents:${SVC_AGENTS_DB_PASSWORD:-svc_agents}@postgres:5432/intafaced",
    ] {
        assert_eq!(count(&m, line), 1, "svc-agents-migrate holds `{line}` once");
    }
}

/// `academy-url-compose-pin.test.ts` and `identity-url-compose-pin.test.ts`: the Coach's curriculum, identity and the
/// ledger are each pinned once on the fleet network; the ledger is required with no localhost default, identity is
/// optional with none.
#[test]
fn the_outside_services_are_pinned_once_and_never_guessed() {
    let b = block("svc-agents");
    for (key, line) in [
        ("ACADEMY_URL", "ACADEMY_URL: http://svc-academy:4016"),
        ("IDENTITY_URL", "IDENTITY_URL: http://svc-identity:4002"),
        ("LEDGER_URL", "LEDGER_URL: http://svc-ledger:4001"),
    ] {
        assert_eq!(count(&b, line), 1, "svc-agents' block holds `{line}` once");
        assert_eq!(assignments(&b, key), 1, "{key} is set once");
    }
    assert!(!b.contains("localhost:4001"));
    // env.rs: LEDGER_URL is a required URL; IDENTITY_URL is among the optional URLs; no localhost default.
    let env = live(ENV_RS);
    assert!(env.contains("o.url(\"LEDGER_URL\");"));
    assert!(env.contains(
        "for k in [\"IDENTITY_URL\", \"ACADEMY_URL\", \"SUPPORT_URL\", \"TRADE_URL\"] {"
    ));
    assert!(!env.contains("localhost:4001") && !env.contains("localhost:4002"));
    // main.rs: the ledger client is built from LEDGER_URL only; a blank IDENTITY_URL builds no identity port.
    let main = live(MAIN_RS);
    assert!(main.contains("&str_of(\"LEDGER_URL\")"));
    assert!(main.contains("env.str(\"IDENTITY_URL\").filter(|u| !u.is_empty())"));
    assert!(!main.contains("localhost:4001") && !main.contains("localhost:4002"));
}

/// `jwt-access-ttl-issuer-audience-compose-pin.test.ts` and `upstream-auth-header-prefix-compose-pin.test.ts`: each
/// reaches the container once with the loader's default; no operator signing secret is invented for this service.
#[test]
fn the_token_settings_and_the_upstream_auth_reach_the_container_with_the_loaders_defaults() {
    let b = block("svc-agents");
    for (key, line) in [
        (
            "JWT_ACCESS_TTL_SECONDS",
            "JWT_ACCESS_TTL_SECONDS: ${JWT_ACCESS_TTL_SECONDS:-900}",
        ),
        ("JWT_ISSUER", "JWT_ISSUER: ${JWT_ISSUER:-intafaced}"),
        (
            "JWT_AUDIENCE",
            "JWT_AUDIENCE: ${JWT_AUDIENCE:-intafaced.api}",
        ),
        (
            "AGENTS_UPSTREAM_AUTH_HEADER",
            "AGENTS_UPSTREAM_AUTH_HEADER: ${AGENTS_UPSTREAM_AUTH_HEADER:-x-api-key}",
        ),
        (
            "AGENTS_UPSTREAM_AUTH_PREFIX",
            "AGENTS_UPSTREAM_AUTH_PREFIX: ${AGENTS_UPSTREAM_AUTH_PREFIX:-}",
        ),
    ] {
        assert_eq!(count(&b, line), 1, "svc-agents' block holds `{line}` once");
        assert_eq!(assignments(&b, key), 1, "{key} is set once");
    }
    assert_eq!(
        assignments(&b, "JWT_ACCESS_SECRET"),
        0,
        "agents trusts the edge, it signs no token"
    );
    let env = live(ENV_RS);
    assert!(env.contains("o.string(\"AGENTS_UPSTREAM_AUTH_HEADER\", \"x-api-key\");"));
    assert!(env.contains("o.string(\"AGENTS_UPSTREAM_AUTH_PREFIX\", \"\");"));
}

/// `usage-window-timeout-compose-pin.test.ts`: the billing window, metering switch and fee asset refuse `compose up`
/// when unset or blank (never 60, never true, never `IFC`); the timeout is 60000; the fee asset is required in env.rs;
/// the provider stays `mock`.
#[test]
fn the_billing_window_and_the_metering_switch_are_never_invented() {
    let b = block("svc-agents");
    for line in [
        "AGENTS_USAGE_WINDOW_MINUTES: ${AGENTS_USAGE_WINDOW_MINUTES:?missing — copy .env.example to .env}",
        "AGENTS_METERING_ENABLED: ${AGENTS_METERING_ENABLED:?missing — copy .env.example to .env}",
        "AGENTS_UPSTREAM_TIMEOUT_MS: ${AGENTS_UPSTREAM_TIMEOUT_MS:-60000}",
        "AGENTS_PROVIDER: ${AGENTS_PROVIDER:-mock}",
        "AGENTS_FEE_ASSET_ID: ${AGENTS_FEE_ASSET_ID:?missing — copy .env.example to .env}",
    ] {
        assert_eq!(count(&b, line), 1, "svc-agents' block holds `{line}` once");
    }
    assert_eq!(
        assignments(COMPOSE, "AGENTS_FEE_ASSET_ID"),
        1,
        "set for svc-agents only"
    );
    assert_eq!(
        assignments(COMPOSE, "AGENTS_USAGE_WINDOW_MINUTES"),
        1,
        "set for svc-agents only"
    );
    assert_eq!(
        assignments(COMPOSE, "AGENTS_UPSTREAM_TIMEOUT_MS"),
        1,
        "set for svc-agents only"
    );
    assert!(
        !b.contains("AGENTS_METERING_ENABLED:-true")
            && !b.contains("AGENTS_USAGE_WINDOW_MINUTES:-60")
            && !b.contains("AGENTS_FEE_ASSET_ID:-IFC")
    );
    assert!(!b.contains("AGENTS_PROVIDER:-upstream"));
    for key in [
        "AGENTS_UPSTREAM_BASE_URL",
        "AGENTS_UPSTREAM_API_KEY",
        "AGENTS_UPSTREAM_HEADERS",
        "AGENTS_UPSTREAM_MODELS",
        "AGENTS_UPSTREAM_COMPLETIONS_PATH",
        "AGENTS_UPSTREAM_EMBEDDINGS_PATH",
        "AGENTS_ROUTING_TABLE",
    ] {
        assert_eq!(count(&b, &format!("{key}:")), 1, "{key} is passed key-only");
    }
    let env = live(ENV_RS);
    assert!(
        env.contains("o.issue(\"AGENTS_METERING_ENABLED\", \"agents.metering_enabled_unset\")")
    );
    assert!(env.contains("None => o.issue(\"AGENTS_FEE_ASSET_ID\", REQUIRED_STRING),"));
    assert!(env.contains("o.int(\"AGENTS_UPSTREAM_TIMEOUT_MS\", 1000, 600_000, Some(60_000));"));
    assert!(env.contains("int_issues(window, 1, 1440)") && env.contains("1440 % n != 0"));
}

/// `oplog/compose-pin.test.ts`: the operator log's three owner values are blank-is-unset in env.rs, passed key-only
/// once, and blank in `.env.example`.
#[test]
fn the_operator_log_owner_values_pass_through_blank() {
    let b = block("svc-agents");
    let env = live(ENV_RS);
    for (key, decl) in [
        (
            "AGENTS_LOG_READ_REASONS",
            "o.blank_string(\"AGENTS_LOG_READ_REASONS\", false, None);",
        ),
        (
            "AGENTS_OPS_ACTIONS_LIMIT",
            "o.blank_int(\"AGENTS_OPS_ACTIONS_LIMIT\", 1, 500);",
        ),
        (
            "AGENTS_TRANSCRIPT_RETENTION_DAYS",
            "o.blank_int(\"AGENTS_TRANSCRIPT_RETENTION_DAYS\", 0, 3650);",
        ),
    ] {
        assert!(env.contains(decl), "env.rs declares `{decl}`");
        assert_eq!(assignments(&b, key), 1, "{key} is set once");
        assert_eq!(count(&b, &format!("{key}:")), 1, "{key} is passed key-only");
        let lines: Vec<&str> = ENV_EXAMPLE
            .lines()
            .filter(|l| l.trim_start_matches("# ").starts_with(&format!("{key}=")))
            .collect();
        assert_eq!(
            lines,
            [format!("# {key}=")],
            "{key} is blank in .env.example"
        );
    }
}

/// #6044: the spend-hold reconciler's max age is blank-is-unset in env.rs, passed key-only once, and blank in
/// `.env.example` (no default age).
#[test]
fn the_spend_hold_max_age_owner_value_passes_through_blank() {
    let b = block("svc-agents");
    let env = live(ENV_RS);
    let main = live(MAIN_RS);
    let key = "AGENTS_SPEND_HOLD_MAX_AGE_SECONDS";
    assert!(
        env.contains("\"AGENTS_SPEND_HOLD_MAX_AGE_SECONDS\""),
        "env.rs declares {key}"
    );
    assert!(
        main.contains("env.str(\"AGENTS_SPEND_HOLD_MAX_AGE_SECONDS\")"),
        "main.rs wires {key} into Ops::from_env"
    );
    assert_eq!(assignments(&b, key), 1, "{key} is set once");
    assert_eq!(count(&b, &format!("{key}:")), 1, "{key} is passed key-only");
    let lines: Vec<&str> = ENV_EXAMPLE
        .lines()
        .filter(|l| l.trim_start_matches("# ").starts_with(&format!("{key}=")))
        .collect();
    assert_eq!(
        lines,
        [format!("# {key}=")],
        "{key} is blank in .env.example"
    );
}

struct TempEnvFile(std::path::PathBuf);

impl Drop for TempEnvFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Every `${VAR:?...}` variable name in `text` (skipping YAML comment lines).
fn required_compose_vars(text: &str) -> std::collections::BTreeSet<String> {
    let mut vars = std::collections::BTreeSet::new();
    for line in text.lines() {
        if line.trim_start().starts_with('#') {
            continue;
        }
        let mut rest = line;
        while let Some(at) = rest.find("${") {
            let after = &rest[at + 2..];
            let name_len = after
                .bytes()
                .take_while(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'_')
                .count();
            let tail = &after[name_len..];
            if name_len > 0 && (tail.starts_with(":?") || tail.starts_with('?')) {
                vars.insert(after[..name_len].to_owned());
            }
            rest = after;
        }
    }
    vars
}

/// `.env.example` without `AGENTS_FEE_ASSET_ID`, with every other `:?` compose variable filled so only
/// `AGENTS_FEE_ASSET_ID` varies when evaluating `docker compose config`.
fn compose_env_without_fee_asset() -> String {
    let mut out = String::new();
    let mut set = std::collections::BTreeSet::new();
    for line in ENV_EXAMPLE.lines() {
        let trimmed = line.trim();
        let stripped = trimmed.strip_prefix("export ").unwrap_or(trimmed);
        if let Some((key, val)) = stripped.split_once('=') {
            if key == "AGENTS_FEE_ASSET_ID" {
                continue;
            }
            let cleaned = val.trim().trim_matches('"').trim_matches('\'');
            if !cleaned.is_empty() && !cleaned.starts_with('#') {
                set.insert(key.to_owned());
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    for var in required_compose_vars(COMPOSE) {
        if var != "AGENTS_FEE_ASSET_ID" && !set.contains(&var) {
            out.push_str(&var);
            out.push_str("=/compose-test-placeholder\n");
        }
    }
    out
}

fn run_compose_config(root: &std::path::Path, env_contents: &str) -> std::process::Output {
    static NEXT_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = NEXT_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!(
        "svc-agents-compose-fee-{}-{seq}.env",
        std::process::id()
    ));
    std::fs::write(&path, env_contents).expect("write temp compose env file");
    let guard = TempEnvFile(path);

    let mut cmd = std::process::Command::new("docker");
    cmd.current_dir(root).env_clear();
    for key in [
        "PATH",
        "HOME",
        "DOCKER_HOST",
        "DOCKER_CONFIG",
        "DOCKER_CONTEXT",
    ] {
        if let Ok(val) = std::env::var(key) {
            cmd.env(key, val);
        }
    }
    cmd.args([
        "compose",
        "--env-file",
        guard.0.to_str().expect("UTF-8 temp env path"),
        "-f",
        "docker-compose.apps.yml",
        "config",
        "--format",
        "json",
    ])
    .output()
    .expect("docker compose must be available to evaluate docker-compose.apps.yml")
}

/// Issue #4552: actual `docker compose config` evaluation refuses when `AGENTS_FEE_ASSET_ID` is unset or blank, and
/// passes an explicit owner asset through to `svc-agents` unchanged (never inventing `IFC`).
#[test]
fn compose_config_refuses_unset_or_blank_fee_asset_and_passes_explicit_asset() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..");
    let base_env = compose_env_without_fee_asset();

    let unset = run_compose_config(&root, &base_env);
    assert!(
        !unset.status.success(),
        "docker compose config must refuse unset AGENTS_FEE_ASSET_ID (exit {:?})",
        unset.status.code()
    );
    let unset_err = String::from_utf8_lossy(&unset.stderr);
    assert!(
        unset_err.contains("AGENTS_FEE_ASSET_ID") && unset_err.contains("missing"),
        "unset refusal should name AGENTS_FEE_ASSET_ID and missing; stderr:\n{unset_err}"
    );

    let blank = run_compose_config(&root, &format!("{base_env}AGENTS_FEE_ASSET_ID=\n"));
    assert!(
        !blank.status.success(),
        "docker compose config must refuse blank AGENTS_FEE_ASSET_ID (exit {:?})",
        blank.status.code()
    );
    let blank_err = String::from_utf8_lossy(&blank.stderr);
    assert!(
        blank_err.contains("AGENTS_FEE_ASSET_ID") && blank_err.contains("missing"),
        "blank refusal should name AGENTS_FEE_ASSET_ID and missing; stderr:\n{blank_err}"
    );

    let explicit = run_compose_config(&root, &format!("{base_env}AGENTS_FEE_ASSET_ID=USDT\n"));
    assert!(
        explicit.status.success(),
        "docker compose config must accept explicit AGENTS_FEE_ASSET_ID; stderr:\n{}",
        String::from_utf8_lossy(&explicit.stderr)
    );
    let parsed = service_kit::json::parse(&String::from_utf8_lossy(&explicit.stdout))
        .expect("compose config --format json emits valid JSON");
    let got = parsed
        .get("services")
        .and_then(|s| s.get("svc-agents"))
        .and_then(|s| s.get("environment"))
        .and_then(|e| e.get("AGENTS_FEE_ASSET_ID"))
        .and_then(|v| match v {
            service_kit::json::Json::String(s) => Some(s.as_str()),
            _ => None,
        });
    assert_eq!(
        got,
        Some("USDT"),
        "explicit owner fee asset passes unchanged into svc-agents"
    );
}

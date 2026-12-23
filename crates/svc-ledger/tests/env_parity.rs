#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;

use svc_ledger::env;

fn base_env(extra: &[(&str, &str)], remove: &[&str]) -> BTreeMap<String, String> {
    let mut source: BTreeMap<String, String> = [
        ("NODE_ENV", "test"),
        (
            "DATABASE_URL",
            "postgres://ledger:ledger@localhost:5432/ledger",
        ),
        (
            "INTERNAL_SERVICE_SECRET",
            "placeholder-ledger-env-internal-secret-long",
        ),
        (
            "JWT_ACCESS_SECRET",
            "placeholder-ledger-env-access-secret-long-x",
        ),
        ("DATABASE_POOL_MAX", "10"),
        ("RECONCILE_CRON_MINUTES", "5"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_owned(), v.to_owned()))
    .collect();
    for k in remove {
        source.remove(*k);
    }
    for (k, v) in extra {
        source.insert((*k).to_owned(), (*v).to_owned());
    }
    source
}

#[test]
fn ledger_env_loads_valid_configs_normalizes_rails_and_refuses_every_invalid_setting() {
    let ok = env::load(&base_env(&[], &[])).expect("base env loads");
    assert_eq!(ok.idempotency_conflict_mode, "detect");
    assert_eq!(ok.clock_skew_bound_ms, None);
    assert!(ok.rail_statement_urls.is_empty());
    assert!(ok.open_items_urls.is_empty());

    let custom = env::load(&base_env(
        &[
            ("HTTP_PORT", "4101"),
            ("SERVICE_NAME", "svc-ledger-b"),
            ("LEDGER_IDEMPOTENCY_CONFLICT_MODE", "refuse"),
            ("RECONCILE_CRON_MINUTES", "15"),
            (
                "LEDGER_RECONCILE_RAIL_CARD_SANDBOX_URL",
                "https://rail.test/s",
            ),
            (
                "LEDGER_RECONCILE_OPEN_ITEMS_CARD_SANDBOX_URL",
                "http://localhost:9/o",
            ),
            ("LEDGER_CLOCK_SKEW_BOUND_MS", "5000"),
            ("LEDGER_RECONCILE_MAX_STALE_HOURS", "48"),
            ("RECONCILE_MAX_CONSECUTIVE_INCOMPLETE", "3"),
            ("LEDGER_CUSTODY_LAYER", "on"),
            ("LEDGER_POSTING_ENABLED", " YES "),
            ("IDENTITY_URL", "http://identity:4002"),
            (
                "LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL",
                "https://example.test/snap",
            ),
            ("S2S_AUTH_MODE", "dual"),
            ("INTERNAL_SERVICE_BODY_BIND", "require"),
        ],
        &[],
    ))
    .expect("custom env loads");
    assert_eq!(custom.idempotency_conflict_mode, "refuse");
    assert_eq!(custom.clock_skew_bound_ms, Some(5000));
    assert_eq!(
        custom
            .rail_statement_urls
            .get("card-sandbox")
            .map(String::as_str),
        Some("https://rail.test/s")
    );
    assert_eq!(
        custom
            .open_items_urls
            .get("card-sandbox")
            .map(String::as_str),
        Some("http://localhost:9/o")
    );

    // Accepted empty/off/loopback optional overrides
    for extra in [
        &[("LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS", "")][..],
        &[("LEDGER_CUSTODY_LAYER", "off")][..],
        &[("LEDGER_CUSTODY_LAYER", "")][..],
        &[("LEDGER_POSTING_ENABLED", "false")][..],
        &[("LEDGER_POSTING_ENABLED", "")][..],
        &[("LEDGER_CLOCK_SKEW_BOUND_MS", "")][..],
        &[(
            "LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL",
            "http://127.0.0.1:9/snap",
        )][..],
        &[("LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL", "")][..],
    ] {
        env::load(&base_env(extra, &[]))
            .unwrap_or_else(|e| panic!("expected ok for {extra:?}: {}", e.message));
    }

    // All required/invalid boot refusals (Floor #8: blank/zero RECONCILE_CRON_MINUTES, bad rails, options, bounds, URLs, secrets)
    type RefusalCase<'a> = (&'a [(&'a str, &'a str)], &'a [&'a str], &'a str);
    let refusals: &[RefusalCase<'_>] = &[
        (
            &[],
            &["DATABASE_POOL_MAX", "RECONCILE_CRON_MINUTES"],
            "DATABASE_POOL_MAX",
        ),
        (
            &[("LEDGER_IDEMPOTENCY_CONFLICT_MODE", "warn")],
            &[],
            "LEDGER_IDEMPOTENCY_CONFLICT_MODE",
        ),
        (
            &[("LEDGER_RECONCILE_RAIL_card_URL", "https://rail.test/s")],
            &[],
            "not a rail id",
        ),
        (
            &[(
                "LEDGER_RECONCILE_RAIL_CARD_SANDBOX_URL",
                "http://rail.test/s",
            )],
            &[],
            "must be https",
        ),
        (
            &[("RECONCILE_CRON_MINUTES", "0")],
            &[],
            "RECONCILE_CRON_MINUTES",
        ),
        (
            &[("RECONCILE_CRON_MINUTES", "   ")],
            &[],
            "RECONCILE_CRON_MINUTES",
        ),
        (
            &[("RECONCILE_CRON_MINUTES", "often")],
            &[],
            "RECONCILE_CRON_MINUTES",
        ),
        (
            &[("LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS", "1")],
            &[],
            "LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS",
        ),
        (
            &[("LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS", "9999999999")],
            &[],
            "LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS",
        ),
        (
            &[("LEDGER_RECONCILE_MAX_STALE_HOURS", "1.5")],
            &[],
            "LEDGER_RECONCILE_MAX_STALE_HOURS",
        ),
        (
            &[("RECONCILE_MAX_CONSECUTIVE_INCOMPLETE", "0")],
            &[],
            "RECONCILE_MAX_CONSECUTIVE_INCOMPLETE",
        ),
        (
            &[("LEDGER_CUSTODY_LAYER", "maybe")],
            &[],
            "LEDGER_CUSTODY_LAYER",
        ),
        (&[("IDENTITY_URL", "identity")], &[], "IDENTITY_URL"),
        (
            &[(
                "LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL",
                "http://example.test/snap",
            )],
            &[],
            "must be https",
        ),
        (
            &[("JWT_ACCESS_SECRET", "short-placeholder")],
            &["INTERNAL_SERVICE_SECRET"],
            "INTERNAL_SERVICE_SECRET",
        ),
        (
            &[
                ("JWT_ACCESS_TTL_SECONDS", "30"),
                ("JWT_ISSUER", "other"),
                ("JWT_AUDIENCE", "aud"),
            ],
            &[],
            "JWT_ACCESS_TTL_SECONDS",
        ),
        (&[("HTTP_PORT", "eighty")], &[], "HTTP_PORT"),
    ];
    for &(extra, remove, needle) in refusals {
        let err = env::load(&base_env(extra, remove)).expect_err(&format!(
            "expected refusal for extra={extra:?} rm={remove:?}"
        ));
        assert!(
            err.message.contains(needle),
            "expected {needle:?} in {:?}",
            err.message
        );
    }
}

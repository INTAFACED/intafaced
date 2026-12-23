#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test"
)]

use std::collections::BTreeMap;

fn base_env(extra: &[(&str, &str)]) -> BTreeMap<String, String> {
    let mut source: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        (
            "EDGE_PRINCIPAL_SECRET",
            "test-edge-principal-secret-0123456789abcdef",
        ),
        (
            "INTERNAL_SERVICE_SECRET",
            "test-internal-service-secret-0123456789abcdef",
        ),
        (
            "DATABASE_URL",
            "postgres://bank:bank@localhost:5432/bank_test",
        ),
        ("DATABASE_POOL_MAX", "4"),
        ("TRANSFER_BATCH_SIZE", "200"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_owned(), v.to_owned()))
    .collect();
    for (k, v) in extra {
        source.insert((*k).to_owned(), (*v).to_owned());
    }
    source
}

#[test]
fn bank_env_loads_base_and_refuses_bad_ports_batch_sizes_urls_secrets_options_and_prod_dev_material()
 {
    let loaded = svc_bank::env::load(&base_env(&[])).expect("base test env loads cleanly");
    assert_eq!(loaded.int("HTTP_PORT"), Some(4009));
    assert_eq!(loaded.int("TRANSFER_BATCH_SIZE"), Some(200));

    let cases: &[(&[(&str, &str)], &str)] = &[
        (&[("HTTP_PORT", "abc")], "HTTP_PORT"),
        (&[("HTTP_PORT", "80.5")], "HTTP_PORT"),
        (&[("TRANSFER_BATCH_SIZE", "abc")], "TRANSFER_BATCH_SIZE"),
        (&[("TRANSFER_BATCH_SIZE", "0")], "TRANSFER_BATCH_SIZE"),
        (&[("TRANSFER_BATCH_SIZE", "1.5")], "TRANSFER_BATCH_SIZE"),
        (&[("BANK_CARD_ISSUER", "bad")], "BANK_CARD_ISSUER"),
        (&[("BANK_TEST_PARTNER", "bad")], "BANK_TEST_PARTNER"),
        (
            &[("BANK_RECOVERY_JOBS_INTERVAL_MS", "100")],
            "BANK_RECOVERY_JOBS_INTERVAL_MS",
        ),
        (
            &[("INTERNAL_SERVICE_SECRET", "short")],
            "INTERNAL_SERVICE_SECRET",
        ),
        (&[("S2S_AUTH_MODE", "bad")], "S2S_AUTH_MODE"),
        (&[("LEDGER_URL", "not-a-url")], "LEDGER_URL"),
        (&[("IDENTITY_URL", "not-a-url")], "IDENTITY_URL"),
        (&[("PAY_URL", "not-a-url")], "PAY_URL"),
        (&[("TRADE_URL", "not-a-url")], "TRADE_URL"),
        // In production posture, dev database credentials (bank:bank) must be refused
        (
            &[
                ("APP_ENV", "production"),
                ("BANK_STEP_UP_MONEY_OUT", "required"),
            ],
            "config.dev_material_in_production_posture",
        ),
    ];
    for (extra, needle) in cases {
        let err = svc_bank::env::load(&base_env(extra))
            .expect_err(&format!("expected refusal for {extra:?}"));
        assert!(
            err.message.contains(needle),
            "expected {needle:?} in {:?}",
            err.message
        );
    }

    for missing in ["DATABASE_URL", "EDGE_PRINCIPAL_SECRET"] {
        let mut env = base_env(&[]);
        env.remove(missing);
        let err = svc_bank::env::load(&env).expect_err(&format!("expected missing {missing}"));
        assert!(
            err.message.contains(missing),
            "expected {missing:?} in {:?}",
            err.message
        );
    }
}

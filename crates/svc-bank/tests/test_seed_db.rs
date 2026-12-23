#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::io::Write;
use std::process::{Command, Stdio};

use service_kit::json::{self, Json};

fn seed(url: &str, app_env: &str, op: &str, input: &str) -> (i32, Json) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_svc-bank"))
        .args(["test-seed", op])
        .env_clear()
        .env("DATABASE_URL", url)
        .env("APP_ENV", app_env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    match child.stdin.take().unwrap().write_all(input.as_bytes()) {
        Err(e) if e.kind() == std::io::ErrorKind::BrokenPipe => {}
        other => other.unwrap(),
    }
    let out = child.wait_with_output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    let body = if text.is_empty() {
        Json::Null
    } else {
        json::parse(&text).unwrap_or_else(|e| panic!("not JSON ({e:?}): {text}"))
    };
    (out.status.code().unwrap_or(-1), body)
}

const POOL: &str = r#"{"poolId":"6c1d2f4e-0b7a-4c1e-8a2d-3f4b5c6d7e8f","assetId":"USDT","kind":"flexible","name":"TEST · USDT flexible (local test, not a real rate)","aprBps":400,"termDays":null,"minDeposit":"0"}"#;

#[test]
fn outside_a_test_stack_it_refuses_before_reading_the_database() {
    for app_env in ["production", "staging", ""] {
        let (code, out) = seed(
            "postgres://nobody:nothing@127.0.0.1:1/none_test",
            app_env,
            "create-pool",
            POOL,
        );
        assert_eq!(code, 1, "APP_ENV {app_env:?}");
        assert_eq!(out, Json::Null, "APP_ENV {app_env:?}: nothing on stdout");
    }
}

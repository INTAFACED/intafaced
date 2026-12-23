#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::cell::Cell;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use svc_dex::auth::{self, Cap, Sessions, Setting, store::FileStore};
use svc_dex::error::Refusal;
use svc_dex::json::Json;
use svc_dex::time::{Instant, v8_date_parse};

use crate::wallet::sign_typed;

const KEY: &str = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const OTHER: &str = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const WALLET: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const TOKEN_A: &str = "0x00000000000000000000000000000000000a11ce";
const CHAIN: i64 = 84_532;

fn setting() -> Setting {
    Setting {
        secret: Some("TEST-order-session-secret-0123456789abcdef".to_owned()),
        access_ttl_s: Some(3_600),
        refresh_ttl_s: Some(86_400),
        cap: Some(vec![Cap {
            token: TOKEN_A.to_owned(),
            symbol: "TEST A".to_owned(),
            max: "10000".to_owned(),
        }]),
    }
}

thread_local! {
    static NOW: Cell<i64> = const { Cell::new(0) };
}

fn store_now() -> i64 {
    NOW.with(Cell::get)
}

fn at() -> Instant {
    Instant(store_now())
}

fn set_now(ms: i64) {
    NOW.with(|c| c.set(ms));
}

fn ms(iso: &str) -> i64 {
    v8_date_parse(iso).unwrap()
}

fn fresh_dir() -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "svc-dex-order-session-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn sessions(setting: Setting) -> (Sessions, PathBuf) {
    set_now(ms("2026-11-07T08:00:00Z"));
    let dir = fresh_dir();
    let svc = Sessions::new(setting, Box::new(FileStore::open(&dir, store_now).unwrap()));
    (svc, dir)
}

fn text(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(s)) => s.clone(),
        other => panic!("{key} is not a string: {other:?}"),
    }
}

fn code<T: std::fmt::Debug>(r: Result<T, Refusal>) -> String {
    match r {
        Ok(v) => panic!("expected a refusal, got {v:?}"),
        Err(e) => e.code,
    }
}

fn challenge(svc: &Sessions) -> Json {
    svc.challenge(WALLET, CHAIN, at()).unwrap()
}

fn sign(c: &Json, key: &str) -> String {
    sign_typed(key, c.get("typedData").unwrap())
}

fn open(svc: &Sessions) -> Json {
    let c = challenge(svc);
    svc.verify(&text(&c, "challenge"), &sign(&c, KEY), at())
        .unwrap()
}

#[test]
fn a_replay_is_refused_after_a_restart_too_the_spent_nonce_is_on_disk() {
    let (svc, dir) = sessions(setting());
    let c = challenge(&svc);
    let signature = sign(&c, KEY);
    svc.verify(&text(&c, "challenge"), &signature, at())
        .unwrap();
    drop(svc);
    let restarted = Sessions::new(
        setting(),
        Box::new(FileStore::open(&dir, store_now).unwrap()),
    );
    assert_eq!(
        code(restarted.verify(&text(&c, "challenge"), &signature, at())),
        "dex.auth.challenge_replayed"
    );
}

#[test]
fn refuses_a_signature_from_another_wallet_and_spends_nothing() {
    let (svc, _) = sessions(setting());
    let c = challenge(&svc);
    assert_eq!(
        code(svc.verify(&text(&c, "challenge"), &sign(&c, OTHER), at())),
        "dex.auth.signature_not_owner"
    );
    let s = svc
        .verify(&text(&c, "challenge"), &sign(&c, KEY), at())
        .unwrap();
    assert_eq!(text(&s, "wallet"), WALLET);
}

#[test]
fn refuses_an_altered_or_expired_challenge() {
    let (svc, _) = sessions(setting());
    let c = challenge(&svc);
    let signature = sign(&c, KEY);
    let sealed = text(&c, "challenge");
    assert_eq!(
        code(svc.verify(&format!("{sealed}x"), &signature, at())),
        "dex.auth.challenge_invalid"
    );
    set_now(store_now() + 6 * 60 * 1000);
    assert_eq!(
        code(svc.verify(&sealed, &signature, at())),
        "dex.auth.challenge_invalid"
    );
}

#[test]
fn logout_revokes_the_access_and_refresh_tokens_at_once_and_refresh_is_single_use() {
    let (svc, _) = sessions(setting());
    let first = open(&svc);
    let second = svc.refresh(&text(&first, "refreshToken"), at()).unwrap();
    assert_eq!(
        code(svc.refresh(&text(&first, "refreshToken"), at())),
        "dex.auth.unauthenticated"
    );
    svc.logout(&text(&second, "accessToken"), at()).unwrap();
    assert_eq!(
        code(svc.logout(&text(&second, "accessToken"), at())),
        "dex.auth.unauthenticated"
    );
    assert_eq!(
        code(svc.refresh(&text(&second, "refreshToken"), at())),
        "dex.auth.unauthenticated"
    );
}

#[test]
fn a_refresh_never_carries_the_session_past_the_end_the_wallet_signed() {
    let (svc, _) = sessions(setting());
    let c = challenge(&svc);
    let first = svc
        .verify(&text(&c, "challenge"), &sign(&c, KEY), at())
        .unwrap();
    let signed_end = ms(&text(&c, "sessionExpiresAt"));
    set_now(signed_end - 60_000);
    let again = svc.refresh(&text(&first, "refreshToken"), at()).unwrap();
    assert!(ms(&text(&again, "accessExpiresAt")) <= signed_end);
    assert!(ms(&text(&again, "refreshExpiresAt")) <= signed_end);
    set_now(signed_end + 1);
    assert_eq!(
        code(svc.refresh(&text(&again, "refreshToken"), at())),
        "dex.auth.unauthenticated"
    );
    assert_eq!(
        code(svc.logout(&text(&again, "accessToken"), at())),
        "dex.auth.unauthenticated"
    );
}

#[test]
fn logout_all_ends_every_earlier_session_of_the_wallet() {
    let (svc, _) = sessions(setting());
    let a = open(&svc);
    let b = open(&svc);
    set_now(store_now() + 1_000);
    svc.logout_all(&text(&b, "accessToken"), at()).unwrap();
    assert_eq!(
        code(svc.logout(&text(&a, "accessToken"), at())),
        "dex.auth.unauthenticated"
    );
    assert_eq!(
        code(svc.logout(&text(&b, "accessToken"), at())),
        "dex.auth.unauthenticated"
    );
}

#[test]
fn a_test_secret_refuses_to_boot_outside_dev_or_test_and_a_malformed_cap_schedule_refuses() {
    let err = auth::check_setting(setting(), Some("production")).unwrap_err();
    assert!(err.contains("TEST secret"), "{err}");
    assert!(auth::check_setting(setting(), Some("dev")).is_ok());
    let empty = auth::parse_cap_schedule("[]").unwrap_err();
    assert!(empty.contains("non-empty"), "{empty}");
    let short =
        auth::parse_cap_schedule(r#"[{"token":"0x1","symbol":"A","max":"1"}]"#).unwrap_err();
    assert!(short.contains("token, symbol, max"), "{short}");
    assert_eq!(
        auth::parse_cap_schedule(&format!(
            r#"[{{"token":"{TOKEN_A}","symbol":"TEST A","max":"10000"}}]"#
        ))
        .unwrap(),
        setting().cap.unwrap()
    );
}

//! The wallet's order session (`auth/`), carried from `services/svc-dex/src/auth/order-session.test.ts` (D-limit-dca-01,
//! SIG-1..SIG-3): the challenge shows the scope, the session end and the cap before anything is signed; a REAL EIP-712
//! wallet signature (tests/wallet, a fixed key) issues a session once and its nonce is spent on disk, so a replay is
//! refused even after a restart; another wallet's signature spends nothing; refresh is single use and never outlives the
//! end the wallet signed; logout and logoutAll revoke; blank owner settings refuse by name and write nothing.
//!
//! The TypeScript reads a token's wallet through `principal(accessToken)`, which no route calls; the Rust port has no
//! such method. Here a token is read through `logout`/`logoutAll`, which read the access token first and refuse
//! `dex.auth.unauthenticated` exactly where `principal` does.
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

use crate::wallet::{address_of, sign_typed};

const KEY: &str = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const OTHER: &str = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
/// viem's `privateKeyToAccount(KEY).address`.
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
    /// The store's clock (`() => at.now.getTime()`); each test runs on its own thread.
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

/// `sessions(setting)`: a fresh store directory, the clock at 2026-11-07T08:00:00Z.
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

/// A challenge, signed by the wallet and verified: the issued session.
fn open(svc: &Sessions) -> Json {
    let c = challenge(svc);
    svc.verify(&text(&c, "challenge"), &sign(&c, KEY), at())
        .unwrap()
}

#[test]
fn the_test_keys_are_the_wallets_viem_names() {
    assert_eq!(address_of(KEY), WALLET.to_lowercase());
    assert_eq!(
        address_of(OTHER),
        "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc"
    );
}

#[test]
fn shows_the_scope_the_session_expiry_and_the_cap_before_anything_is_signed_and_signs_them() {
    let (svc, _) = sessions(setting());
    let c = challenge(&svc);
    assert!(text(&c, "scope").contains("moves no funds"));
    assert_eq!(text(&c, "sessionExpiresAt"), "2026-11-07T09:00:00.000Z");
    assert_eq!(
        c.get("cap").unwrap().compact(),
        format!(r#"[{{"token":"{TOKEN_A}","symbol":"TEST A","max":"10000"}}]"#)
    );
    let typed = c.get("typedData").unwrap();
    let message = typed.get("message").unwrap();
    assert_eq!(text(message, "wallet"), WALLET);
    assert_eq!(text(message, "scope"), text(&c, "scope"));
    assert_eq!(text(message, "cap"), "10000 TEST A open at once");
    let Some(Json::Array(domain)) = typed.get("types").and_then(|t| t.get("EIP712Domain")) else {
        panic!("no EIP712Domain");
    };
    let names: Vec<String> = domain.iter().map(|f| text(f, "name")).collect();
    assert_eq!(names, ["name", "version", "chainId"]);
}

#[test]
fn verifies_the_wallet_signature_once_and_the_same_signed_challenge_again_is_replayed() {
    let (svc, _) = sessions(setting());
    let c = challenge(&svc);
    let signature = sign(&c, KEY);
    let session = svc
        .verify(&text(&c, "challenge"), &signature, at())
        .unwrap();
    assert_eq!(text(&session, "wallet"), WALLET);
    assert_eq!(
        code(svc.verify(&text(&c, "challenge"), &signature, at())),
        "dex.auth.challenge_replayed"
    );
    // The issued access token speaks for the wallet.
    let out = svc.logout(&text(&session, "accessToken"), at()).unwrap();
    assert_eq!(
        out.compact(),
        format!(r#"{{"revoked":true,"wallet":"{WALLET}"}}"#)
    );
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
    // The owner can still use the challenge: a wrong signature did not burn it.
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
fn an_expired_access_token_is_refused() {
    let (svc, _) = sessions(setting());
    let s = open(&svc);
    set_now(store_now() + 3_601 * 1000);
    assert_eq!(
        code(svc.logout(&text(&s, "accessToken"), at())),
        "dex.auth.unauthenticated"
    );
}

#[test]
fn blank_owner_settings_refuse_by_name_and_nothing_is_written() {
    for (blanked, expected) in [
        (
            Setting {
                secret: None,
                ..setting()
            },
            "dex.auth.session_unset",
        ),
        (
            Setting {
                access_ttl_s: None,
                ..setting()
            },
            "dex.auth.lifetime_unset",
        ),
        (
            Setting {
                cap: None,
                ..setting()
            },
            "dex.order.cap_unset",
        ),
    ] {
        let (svc, dir) = sessions(blanked);
        assert_eq!(code(svc.challenge(WALLET, CHAIN, at())), expected);
        assert!(
            !dir.join("dex.auth.json").exists(),
            "{expected}: the store wrote"
        );
    }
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

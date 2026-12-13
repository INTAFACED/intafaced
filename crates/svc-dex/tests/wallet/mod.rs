#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "a test helper: a failure is the point"
)]

use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};
use svc_dex::json::Json;

fn key_bytes(hex: &str) -> Vec<u8> {
    let d = hex.strip_prefix("0x").unwrap();
    (0..d.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&d[i..i + 2], 16).unwrap())
        .collect()
}

fn signing_key(hex: &str) -> SigningKey {
    SigningKey::from_slice(&key_bytes(hex)).unwrap()
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn address_of(key: &str) -> String {
    let point = signing_key(key).verifying_key().to_sec1_point(false);
    let bytes = point.as_bytes();
    let hash = Keccak256::digest(&bytes[1..]);
    format!("0x{}", to_hex(&hash[12..]))
}

pub fn sign_typed(key: &str, typed_data: &Json) -> String {
    let value: serde_json::Value = serde_json::from_str(&typed_data.compact()).unwrap();
    let digest = trade_signer::typed_data_digest(&value).unwrap();
    let (sig, recovery) = signing_key(key).sign_prehash_recoverable(&digest);
    let mut out = sig.to_bytes().to_vec();
    out.push(27 + recovery.to_byte());
    format!("0x{}", to_hex(&out))
}

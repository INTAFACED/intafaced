//! A test wallet: signs EIP-712 typed data as viem's `account.signTypedData` does, from a fixed private key. The digest
//! is `trade-signer`'s `typed_data_digest` (held to viem on recorded inputs, intafaced#14465), not this crate's own, so a
//! signature here checks the crate's digest against an independent one; the signature is k256's, `r ‖ s ‖ v` with
//! `v` 27 or 28.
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

/// The key's address, lowercase: the last 20 bytes of keccak256 of the uncompressed public key.
pub fn address_of(key: &str) -> String {
    let point = signing_key(key).verifying_key().to_sec1_point(false);
    let bytes = point.as_bytes();
    let hash = Keccak256::digest(&bytes[1..]);
    format!("0x{}", to_hex(&hash[12..]))
}

/// `signTypedData(typedData)` with the key: `0x` and 65 bytes.
pub fn sign_typed(key: &str, typed_data: &Json) -> String {
    let value: serde_json::Value = serde_json::from_str(&typed_data.compact()).unwrap();
    let digest = trade_signer::typed_data_digest(&value).unwrap();
    let (sig, recovery) = signing_key(key).sign_prehash_recoverable(&digest);
    let mut out = sig.to_bytes().to_vec();
    out.push(27 + recovery.to_byte());
    format!("0x{}", to_hex(&out))
}

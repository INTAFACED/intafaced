//! The chain's hashes (`hashTxV1` / `hashTxV2`, `packages/ledger-client/src/memory-ledger.ts`):
//! - v1 (historical, unprefixed 64 lowercase hex): sha256 over the previous hash, one space, and the transaction's
//!   canonical JSON (`id`, `module`, `reason`, `postedAt`, `entries`). Preserved so historical journals still verify.
//! - v2 (version-identified `v2:<64-hex>`): sha256 over `"v2\0"`, the previous hash, one space, and canonical JSON
//!   binding `v: 2`, `id`, `idempotencyKey`, `module`, `reason`, canonical `meta`, `postedAt`, and `entries`.

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;
use sha2::{Digest, Sha256};

use crate::posting::rules;

/// `8.64e15`: the largest distance from the epoch a JavaScript `Date` holds, in milliseconds.
const DATE_LIMIT_MS: i64 = 8_640_000_000_000_000;

/// Prefix identifying a version-2 transaction digest (`v2:<64-hex>`).
pub const V2_PREFIX: &str = "v2:";

/// The digest version stored in `ledger_tx.hash`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HashVersion {
    /// Historical unprefixed 64-char hex digest (movement fields only).
    V1,
    /// Versioned `v2:<64-hex>` digest binding `idempotencyKey` and canonical `meta`.
    V2,
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Identify the digest version carried by a stored `ledger_tx.hash`, or `None` for any unknown/malformed format.
pub fn hash_version(hash: &str) -> Option<HashVersion> {
    if is_hex64(hash) {
        Some(HashVersion::V1)
    } else if hash.strip_prefix(V2_PREFIX).is_some_and(is_hex64) {
        Some(HashVersion::V2)
    } else {
        None
    }
}

/// One entry as the hash reads it.
pub struct HashEntry<'a> {
    pub account_id: &'a str,
    pub asset_id: &'a str,
    pub direction: &'a str,
    pub amount: Amount,
}

/// One transaction as the v1 hash reads it. `posted_at_ms` is the instant as `new Date(column)` reads it: cut to the
/// millisecond.
pub struct HashTx<'a> {
    pub id: &'a str,
    pub module: &'a str,
    pub reason: &'a str,
    pub posted_at_ms: i64,
    pub entries: &'a [HashEntry<'a>],
}

/// One transaction as the v2 hash reads it, binding `idempotency_key` and canonical `meta`.
pub struct HashTxV2<'a> {
    pub id: &'a str,
    pub idempotency_key: &'a str,
    pub module: &'a str,
    pub reason: &'a str,
    /// Metadata JSON object (canonicalized inside [`hash_tx_v2`]).
    pub meta: &'a Json,
    pub posted_at_ms: i64,
    pub entries: &'a [HashEntry<'a>],
}

fn hash_entries_json(entries: &[HashEntry<'_>]) -> Vec<Json> {
    entries
        .iter()
        .map(|e| {
            Json::obj([
                ("accountId", Json::str(e.account_id)),
                ("assetId", Json::str(e.asset_id)),
                ("direction", Json::str(e.direction)),
                ("amount", Json::str(format_amount(e.amount))),
            ])
        })
        .collect()
}

/// Historical v1 `hashTxV1(tx, previousHash)`. `None` where `toISOString` throws: an instant no JavaScript `Date` holds.
pub fn hash_tx(tx: &HashTx<'_>, previous: Option<&str>) -> Option<String> {
    if !(-DATE_LIMIT_MS..=DATE_LIMIT_MS).contains(&tx.posted_at_ms) {
        return None;
    }
    let body = Json::obj([
        ("id", Json::str(tx.id)),
        ("module", Json::str(tx.module)),
        ("reason", Json::str(tx.reason)),
        ("postedAt", Json::str(Instant(tx.posted_at_ms).iso())),
        ("entries", Json::Array(hash_entries_json(tx.entries))),
    ]);
    let mut h = Sha256::new();
    h.update(previous.unwrap_or("").as_bytes());
    // Space, not NUL: every stored `ledger_tx.hash` was written with this byte.
    h.update(b" ");
    h.update(body.compact().as_bytes());
    Some(
        h.finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
    )
}

/// Version 2 `hashTxV2(tx, previousHash)`: `v2:<64-hex>`, binding `idempotencyKey` and canonical `meta`.
/// Returns `None` if `posted_at_ms` is outside JavaScript `Date` range or `meta` is not a JSON object.
pub fn hash_tx_v2(tx: &HashTxV2<'_>, previous: Option<&str>) -> Option<String> {
    if !(-DATE_LIMIT_MS..=DATE_LIMIT_MS).contains(&tx.posted_at_ms) {
        return None;
    }
    let Json::Object(meta_fields) = tx.meta else {
        return None;
    };
    let canonical_meta = rules::canonical_meta(Some(meta_fields));
    let body = Json::obj([
        ("v", Json::int(2)),
        ("id", Json::str(tx.id)),
        ("idempotencyKey", Json::str(tx.idempotency_key)),
        ("module", Json::str(tx.module)),
        ("reason", Json::str(tx.reason)),
        ("meta", canonical_meta),
        ("postedAt", Json::str(Instant(tx.posted_at_ms).iso())),
        ("entries", Json::Array(hash_entries_json(tx.entries))),
    ]);
    let mut h = Sha256::new();
    h.update(b"v2\0");
    h.update(previous.unwrap_or("").as_bytes());
    h.update(b" ");
    h.update(body.compact().as_bytes());
    let hex: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    Some(format!("{V2_PREFIX}{hex}"))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use super::*;

    // The digests `hashTx` gives for these two transactions (node, `@intafaced/ledger-client`).
    #[test]
    fn the_digest_is_the_typescripts() {
        let entries = [
            HashEntry {
                account_id: "a0000000-0000-4000-8000-000000000001",
                asset_id: "USDT",
                direction: "debit",
                amount: Amount::whole(10),
            },
            HashEntry {
                account_id: "a0000000-0000-4000-8000-000000000002",
                asset_id: "USDT",
                direction: "credit",
                amount: Amount::whole(10),
            },
        ];
        let first = HashTx {
            id: "70000000-0000-4000-8000-000000000001",
            module: "ledger",
            reason: "deposit \"quoted\"\n",
            posted_at_ms: 1_795_000_000_123,
            entries: &entries,
        };
        let one = hash_tx(&first, None).unwrap();
        assert_eq!(
            one,
            "4f52510a9b1f1720b6df37043b284a9b3ed70cbf533bcde3ea2a13aec8dab173"
        );
        let second = HashTx {
            id: "70000000-0000-4000-8000-000000000002",
            posted_at_ms: 1_795_000_000_999,
            ..first
        };
        assert_eq!(
            hash_tx(&second, Some(&one)).unwrap(),
            "30e9080f12c388ab8c77168a3cf93fbdb6511fe73809f5047070bc86695f8938"
        );
    }

    #[test]
    fn an_instant_no_date_holds_has_no_digest() {
        let tx = HashTx {
            id: "x",
            module: "m",
            reason: "r",
            posted_at_ms: DATE_LIMIT_MS + 1,
            entries: &[],
        };
        assert_eq!(hash_tx(&tx, None), None);
    }

    #[test]
    fn version_2_binds_key_and_canonical_meta_and_identifies_version() {
        let entries = [
            HashEntry {
                account_id: "a0000000-0000-4000-8000-000000000001",
                asset_id: "USDT",
                direction: "debit",
                amount: Amount::whole(10),
            },
            HashEntry {
                account_id: "a0000000-0000-4000-8000-000000000002",
                asset_id: "USDT",
                direction: "credit",
                amount: Amount::whole(10),
            },
        ];
        let meta_a = Json::obj([
            ("z", Json::int(1)),
            ("a", Json::obj([("b", Json::int(2)), ("a", Json::int(1))])),
            ("10", Json::str("ten")),
            ("2", Json::str("two")),
        ]);
        let meta_b = Json::obj([
            ("2", Json::str("two")),
            ("a", Json::obj([("a", Json::int(1)), ("b", Json::int(2))])),
            ("z", Json::int(1)),
            ("10", Json::str("ten")),
        ]);
        let tx_a = HashTxV2 {
            id: "70000000-0000-4000-8000-000000000001",
            idempotency_key: "deposit:test:v2-1",
            module: "ledger",
            reason: "deposit.credited",
            meta: &meta_a,
            posted_at_ms: 1_795_000_000_123,
            entries: &entries,
        };
        let tx_b = HashTxV2 {
            meta: &meta_b,
            ..tx_a
        };
        let d_a = hash_tx_v2(&tx_a, None).unwrap();
        let d_b = hash_tx_v2(&tx_b, None).unwrap();
        assert_eq!(d_a, d_b, "meta key order must canonicalize identically");
        assert_eq!(hash_version(&d_a), Some(HashVersion::V2));

        let different_key = hash_tx_v2(
            &HashTxV2 {
                idempotency_key: "deposit:test:v2-2",
                ..tx_a
            },
            None,
        )
        .unwrap();
        assert_ne!(d_a, different_key);

        let different_meta = Json::obj([("z", Json::int(2))]);
        let d_meta = hash_tx_v2(
            &HashTxV2 {
                meta: &different_meta,
                ..tx_a
            },
            None,
        )
        .unwrap();
        assert_ne!(d_a, d_meta);

        let v1 = "4f52510a9b1f1720b6df37043b284a9b3ed70cbf533bcde3ea2a13aec8dab173";
        assert_eq!(hash_version(v1), Some(HashVersion::V1));
        assert_eq!(hash_version(&format!("v3:{v1}")), None);
        assert_eq!(hash_version("not-a-hash"), None);
    }
}

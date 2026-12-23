use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;
use sha2::{Digest, Sha256};

use crate::posting::rules;

const DATE_LIMIT_MS: i64 = 8_640_000_000_000_000;

pub const V2_PREFIX: &str = "v2:";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HashVersion {
    V1,
    V2,
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn hash_version(hash: &str) -> Option<HashVersion> {
    if is_hex64(hash) {
        Some(HashVersion::V1)
    } else if hash.strip_prefix(V2_PREFIX).is_some_and(is_hex64) {
        Some(HashVersion::V2)
    } else {
        None
    }
}

pub struct HashEntry<'a> {
    pub account_id: &'a str,
    pub asset_id: &'a str,
    pub direction: &'a str,
    pub amount: Amount,
}

pub struct HashTx<'a> {
    pub id: &'a str,
    pub module: &'a str,
    pub reason: &'a str,
    pub posted_at_ms: i64,
    pub entries: &'a [HashEntry<'a>],
}

pub struct HashTxV2<'a> {
    pub id: &'a str,
    pub idempotency_key: &'a str,
    pub module: &'a str,
    pub reason: &'a str,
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
    h.update(b" ");
    h.update(body.compact().as_bytes());
    Some(
        h.finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
    )
}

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
}

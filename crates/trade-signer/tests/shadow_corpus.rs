//! The shadow's recorded answers (#14465): every request in `fixtures/shadow.golden.jsonl` was answered by the
//! TypeScript check (`assertSignatureRecovers`, services/svc-trade/src/venue/user-venue-door.ts, through
//! tooling/bench/shadow/signer-shadow.mjs --record), and the Rust must give the same verdict, digest and recovered
//! address on each, the faulted requests included.

use serde_json::Value;
use trade_signer::{Verdict, check_signature, recover_address, to_hex, typed_data_digest};

const GOLDEN: &str = include_str!("fixtures/shadow.golden.jsonl");

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

#[test]
fn every_recorded_request_gets_the_typescript_answer() {
    let mut checked = 0;
    let mut accepted = 0;
    let mut faults = std::collections::BTreeSet::new();
    for line in GOLDEN.lines().filter(|l| !l.trim().is_empty()) {
        let request: Value = serde_json::from_str(line).unwrap();
        let ts = &request["ts"];
        let typed = &request["typedData"];
        let prepared = text(&request, "digest");
        let digest = typed_data_digest(typed).ok();
        let recovered = digest
            .as_ref()
            .filter(|d| to_hex(d.as_slice()) == prepared.to_lowercase())
            .and_then(|d| recover_address(d, text(&request, "signature")).ok());
        let verdict = match check_signature(
            typed,
            prepared,
            text(&request, "signature"),
            text(&request, "signer"),
        ) {
            Verdict::Accept => "accept",
            Verdict::SignatureMismatch => "signature_mismatch",
        };
        let id = &request["id"];
        assert_eq!(verdict, text(ts, "verdict"), "request {id}: verdict");
        assert_eq!(
            digest.map(|d| to_hex(d.as_slice())).as_deref(),
            ts["digest"].as_str(),
            "request {id}: digest"
        );
        assert_eq!(
            recovered.as_deref(),
            ts["recovered"].as_str(),
            "request {id}: recovered address"
        );
        if verdict == "accept" {
            accepted += 1;
        }
        if let Some(fault) = request["fault"].as_str() {
            faults.insert(fault.to_owned());
        }
        checked += 1;
    }
    assert_eq!(checked, 400, "the fixture holds 400 requests");
    assert!(
        accepted > 100 && accepted < checked,
        "the fixture holds both answers ({accepted} accepted of {checked})"
    );
    assert!(
        faults.len() >= 20,
        "the fixture covers the faults ({} kinds)",
        faults.len()
    );
}

#[test]
fn a_changed_byte_turns_an_accept_into_a_mismatch() {
    let line = GOLDEN
        .lines()
        .find(|l| l.contains("\"verdict\":\"accept\"") && l.contains("\"fault\":null"))
        .unwrap();
    let request: Value = serde_json::from_str(line).unwrap();
    let typed = &request["typedData"];
    let prepared = text(&request, "digest");
    let signer = text(&request, "signer");
    let signature = text(&request, "signature");
    assert_eq!(
        check_signature(typed, prepared, signature, signer),
        Verdict::Accept
    );
    let mut flipped = signature.to_owned();
    let last = if flipped.ends_with('1') { "0" } else { "1" };
    flipped.replace_range(10..11, last);
    assert_eq!(
        check_signature(typed, prepared, &flipped, signer),
        Verdict::SignatureMismatch
    );
    let other = "0x0000000000000000000000000000000000000001";
    assert_eq!(
        check_signature(typed, prepared, signature, other),
        Verdict::SignatureMismatch
    );
}

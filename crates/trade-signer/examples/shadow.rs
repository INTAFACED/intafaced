//! The Rust side of the signer shadow (#14465): `tooling/bench/shadow/signer-shadow.mjs` runs it on the same requests as
//! the TypeScript check and compares.
//!
//!   cargo run --release -q -p trade-signer --example shadow -- <requests.jsonl> <rounds>
//!
//! Prints one JSON line per request (`{ id, verdict, digest, recovered }`, as the TypeScript side records them), then
//! one line `{ "timing": { "checkNs": [...] } }`: each request's check time in nanoseconds, the median over the
//! rounds. A request's JSON is parsed before its clock starts, as the TypeScript side's is.

use std::io::{BufRead, Write};
use std::time::Instant;

use serde_json::{Value, json};
use trade_signer::{Verdict, check_signature, recover_address, to_hex, typed_data_digest};

fn text<'a>(request: &'a Value, key: &str) -> &'a str {
    request.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let path = args
        .next()
        .ok_or("usage: shadow <requests.jsonl> <rounds>")?;
    let rounds: usize = args.next().unwrap_or_else(|| "5".into()).parse()?;
    let file = std::io::BufReader::new(std::fs::File::open(path)?);
    let mut requests = Vec::new();
    for line in file.lines() {
        let line = line?;
        if !line.trim().is_empty() {
            requests.push(serde_json::from_str::<Value>(&line)?);
        }
    }
    let out = std::io::stdout();
    let mut out = out.lock();
    for request in &requests {
        let typed = request.get("typedData").unwrap_or(&Value::Null);
        let prepared = text(request, "digest");
        let digest = typed_data_digest(typed).ok();
        let recovered = digest
            .as_ref()
            .filter(|d| to_hex(d.as_slice()) == prepared.to_lowercase())
            .and_then(|d| recover_address(d, text(request, "signature")).ok());
        let verdict = match check_signature(
            typed,
            prepared,
            text(request, "signature"),
            text(request, "signer"),
        ) {
            Verdict::Accept => "accept",
            Verdict::SignatureMismatch => "signature_mismatch",
        };
        let line = json!({
            "id": request.get("id"),
            "verdict": verdict,
            "digest": digest.map(|d| to_hex(d.as_slice())),
            "recovered": recovered,
        });
        writeln!(out, "{line}")?;
    }
    let mut times: Vec<Vec<u64>> = vec![Vec::with_capacity(rounds); requests.len()];
    for _ in 0..rounds {
        for (request, slot) in requests.iter().zip(times.iter_mut()) {
            let typed = request.get("typedData").unwrap_or(&Value::Null);
            let start = Instant::now();
            let verdict = check_signature(
                typed,
                text(request, "digest"),
                text(request, "signature"),
                text(request, "signer"),
            );
            let elapsed = start.elapsed();
            std::hint::black_box(verdict);
            slot.push(u64::try_from(elapsed.as_nanos()).unwrap_or(u64::MAX));
        }
    }
    let medians: Vec<u64> = times
        .into_iter()
        .map(|mut t| {
            t.sort_unstable();
            t.get(t.len() / 2).copied().unwrap_or_default()
        })
        .collect();
    writeln!(out, "{}", json!({ "timing": { "checkNs": medians } }))?;
    Ok(())
}

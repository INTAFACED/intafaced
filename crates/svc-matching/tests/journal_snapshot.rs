//! The durable snapshot (#11465): at the owner's cadence the engine writes its whole state beside the file journal and
//! cuts the journal there, so a cold start reads the snapshot and replays only the records after it. Boot time and its
//! memory peak then grow with the open book, not with the history.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::fs;
use std::path::{Path, PathBuf};

use service_kit::money::parse_amount;
use svc_matching::book::types::{EngineOrder, OrderType, Side, Tif};
use svc_matching::engine::{EngineParts, MatchingEngine, MemoryEventBus};
use svc_matching::journal::FileJournal;
use svc_matching::journal::replay::MemorySnapshotSink;

fn clock() -> i64 {
    1_767_225_600_000
}

fn temp_dir(prefix: &str) -> PathBuf {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).unwrap();
    let name: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let dir = std::env::temp_dir().join(format!("{prefix}{name}"));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn engine(path: &Path, every: u64) -> MatchingEngine {
    MatchingEngine::new(EngineParts {
        journal: Box::new(FileJournal::open(path).unwrap()),
        bus: Box::new(MemoryEventBus::default()),
        clock,
        expiry_clock: true,
        snapshot_every: every,
        sink: Box::new(MemorySnapshotSink::default()),
        enabled: true,
        spread_fills: true,
    })
}

fn order(id: &str, side: Side, qty: &str, price: &str) -> EngineOrder {
    EngineOrder::new(
        id,
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        OrderType::Limit,
        side,
        parse_amount(qty).unwrap(),
        Some(parse_amount(price).unwrap()),
        Tif::Gtc,
    )
}

fn lines(path: &Path) -> usize {
    fs::read_to_string(path)
        .unwrap()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .count()
}

#[test]
fn a_cold_start_reads_the_snapshot_and_replays_only_the_records_after_it() {
    let dir = temp_dir("matching-snapshot-");
    let path = dir.join("engine.ndjson");
    let books = {
        let mut live = engine(&path, 2);
        for (i, price) in ["100", "101", "102", "103", "104"].iter().enumerate() {
            let id = format!("1111111{i}-1111-4111-8111-111111111111");
            assert!(
                live.submit("BTC-USDT", &order(&id, Side::Buy, "1", price), None)
                    .unwrap()
                    .accepted
            );
        }
        assert_eq!(live.journal().len(), 5, "five inputs journalled");
        live.serialize()
    };
    // The snapshot after the fourth record took everything before it: the file keeps only the fifth.
    assert_eq!(
        lines(&path),
        1,
        "the journal is cut at the last snapshot, not kept whole"
    );

    let mut cold = engine(&path, 2);
    let recovered = cold.recover().unwrap();
    assert_eq!(
        recovered.records, 1,
        "a cold start replays only the records after the snapshot"
    );
    assert_eq!(cold.resting_order_count(), 5);
    assert_eq!(cold.serialize(), books, "the same books as before the stop");
    assert_eq!(cold.journal().len(), 5, "the next record still takes seq 6");
    let _ = fs::remove_dir_all(&dir);
}

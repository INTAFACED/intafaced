#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test helper: a failure is the point"
)]

use service_kit::json::Json;
use svc_matching::engine::{EngineParts, MatchingEngine, MemoryEventBus};
use svc_matching::journal::JournalError;
use svc_matching::journal::io::EngineJournal;
use svc_matching::journal::record::{JournalCommand, JournalRecord};
use svc_matching::journal::replay::MemorySnapshotSink;

struct AfterSnapshot {
    snapshot: Option<Json>,
    base: usize,
    records: Vec<JournalRecord>,
}

impl EngineJournal for AfterSnapshot {
    fn append(&mut self, command: &JournalCommand) -> Result<JournalRecord, JournalError> {
        let record = command.with_seq(self.len() + 1);
        self.records.push(record.clone());
        Ok(record)
    }

    fn read(&self) -> Result<Vec<JournalRecord>, JournalError> {
        Ok(self.records.clone())
    }

    fn len(&self) -> usize {
        self.base + self.records.len()
    }

    fn close(&mut self) -> Result<(), JournalError> {
        Ok(())
    }

    fn snapshot(&self) -> Result<Option<Json>, JournalError> {
        Ok(self.snapshot.clone())
    }
}

fn started(journal: AfterSnapshot, clock: fn() -> i64) -> MatchingEngine {
    let mut engine = MatchingEngine::new(EngineParts {
        journal: Box::new(journal),
        bus: Box::new(MemoryEventBus::default()),
        clock,
        expiry_clock: true,
        snapshot_every: 0,
        sink: Box::new(MemorySnapshotSink::default()),
        enabled: true,
        spread_fills: true,
    });
    engine.recover().unwrap();
    engine
}

pub fn holds(live: &MatchingEngine, clock: fn() -> i64) -> usize {
    let records = live.journal().read().unwrap();
    let whole = cuts_hold(&records, clock);
    assert_eq!(
        live.cold_view().compact(),
        whole.compact(),
        "the live engine's view is the whole replay's"
    );
    records.len()
}

const CUTS: usize = 16;

pub fn cuts_hold(records: &[JournalRecord], clock: fn() -> i64) -> Json {
    let whole = started(
        AfterSnapshot {
            snapshot: None,
            base: 0,
            records: records.to_vec(),
        },
        clock,
    )
    .cold_view();
    let step = records.len().div_ceil(CUTS).max(1);
    let cuts =
        (1..=records.len()).filter(|cut| cut % step == 0 || *cut == records.len() || *cut == 1);
    for cut in cuts {
        let before = started(
            AfterSnapshot {
                snapshot: None,
                base: 0,
                records: records[..cut].to_vec(),
            },
            clock,
        );
        let snapshot = before.cold_view().get("snapshot").unwrap().clone();
        let after = started(
            AfterSnapshot {
                snapshot: Some(snapshot),
                base: cut,
                records: records[cut..].to_vec(),
            },
            clock,
        );
        assert_eq!(
            after.cold_view().compact(),
            whole.compact(),
            "a start from the snapshot after record {cut} of {} is the whole replay's",
            records.len()
        );
    }
    whole
}

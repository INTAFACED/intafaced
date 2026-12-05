//! The snapshot oracle (#11465): a cold start from a durable snapshot must rebuild what a replay of the whole journal
//! rebuilds. [`holds`] takes an engine a test drove, replays its journal whole, and then starts again from a snapshot
//! cut after records spread over it, each followed by the records after it; every start must leave the same
//! [`MatchingEngine::cold_view`], and so must the live engine itself, whose state the service snapshots.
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

/// A journal in memory that starts after a snapshot, as the file journal does after a cut.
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

/// Every cut of `live`'s journal starts to the same view as the whole replay, and the whole replay to the live view.
/// Returns how many records the journal held.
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

/// At most this many cuts a journal, spread evenly and the last always among them: every cut of the two long workloads
/// held when this was written, and sixteen keep the suite quick.
const CUTS: usize = 16;

/// Cuts of `records` start to the same view as their whole replay, which it returns.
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

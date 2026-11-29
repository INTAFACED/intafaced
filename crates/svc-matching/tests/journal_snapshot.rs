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
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use service_kit::json::{self, Json};
use service_kit::money::parse_amount;
use svc_matching::book::types::{ComboLeg, EngineOrder, Opt, OrderType, Side, Tif};
use svc_matching::engine::{EngineError, EngineParts, EventBus, MatchingEngine, MemoryEventBus};
use svc_matching::journal::record::JournalRecord;
use svc_matching::journal::replay::MemorySnapshotSink;
use svc_matching::journal::{FileJournal, JournalError};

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

fn submit_five(path: &Path, every: u64) -> String {
    let mut live = engine(path, every);
    for (i, price) in ["100", "101", "102", "103", "104"].iter().enumerate() {
        let id = format!("1111111{i}-1111-4111-8111-111111111111");
        assert!(
            live.submit("BTC-USDT", &order(&id, Side::Buy, "1", price), None)
                .unwrap()
                .accepted
        );
    }
    live.serialize()
}

fn snapshot_of(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap().to_os_string();
    name.push(".snapshot");
    path.with_file_name(name)
}

fn seqs(path: &Path) -> Vec<i64> {
    fs::read_to_string(path)
        .unwrap()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| JournalRecord(json::parse(l).unwrap()).seq().expect("a seq"))
        .collect()
}

#[test]
fn the_record_after_a_cut_takes_the_next_seq_and_the_snapshot_sits_beside_the_journal() {
    let dir = temp_dir("matching-snapshot-seq-");
    let path = dir.join("engine.ndjson");
    submit_five(&path, 2);
    assert_eq!(seqs(&path), vec![5]);
    let snapshot = json::parse(fs::read_to_string(snapshot_of(&path)).unwrap().trim()).unwrap();
    assert_eq!(snapshot.get("journalSeq"), Some(&Json::int(4)));
    assert_eq!(snapshot.get("format"), Some(&Json::int(1)));
    let _ = fs::remove_dir_all(&dir);
}

/// A crash after the snapshot is renamed into place and before the journal is cut leaves records the snapshot already
/// holds: the next open drops them, and nothing is replayed twice.
#[test]
fn a_crash_between_the_snapshot_and_the_cut_replays_nothing_twice() {
    let dir = temp_dir("matching-snapshot-crash-");
    let cut = dir.join("cut.ndjson");
    let books = submit_five(&cut, 2);
    // The same five inputs at the same clock, never cut: the journal as it stood before the cut, with the snapshot the
    // cut run published beside it.
    let whole = dir.join("whole.ndjson");
    assert_eq!(submit_five(&whole, 0), books);
    assert_eq!(seqs(&whole), vec![1, 2, 3, 4, 5]);
    fs::copy(snapshot_of(&cut), snapshot_of(&whole)).unwrap();

    let mut cold = engine(&whole, 2);
    assert_eq!(cold.journal().len(), 5);
    assert_eq!(
        seqs(&whole),
        vec![5],
        "the records the snapshot holds are dropped"
    );
    assert_eq!(cold.recover().unwrap().records, 1);
    assert_eq!(cold.serialize(), books);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_snapshot_that_does_not_read_refuses_the_open() {
    let dir = temp_dir("matching-snapshot-corrupt-");
    let path = dir.join("engine.ndjson");
    submit_five(&path, 2);
    fs::write(snapshot_of(&path), "{\"journalSeq\":4,").unwrap();
    let err = FileJournal::open(&path).unwrap_err();
    assert!(matches!(err, JournalError::Snapshot(_)), "{err}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_journal_that_does_not_run_on_from_its_snapshot_refuses_the_open() {
    let dir = temp_dir("matching-snapshot-gap-");
    let path = dir.join("engine.ndjson");
    submit_five(&path, 2);
    // The snapshot holds 4 records; the journal claims to start at 6.
    let line = fs::read_to_string(&path)
        .unwrap()
        .replace("\"seq\":5", "\"seq\":6");
    fs::write(&path, line).unwrap();
    let err = FileJournal::open(&path).unwrap_err();
    assert!(matches!(err, JournalError::Snapshot(_)), "{err}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_snapshot_of_another_format_refuses_the_cold_start() {
    let dir = temp_dir("matching-snapshot-format-");
    let path = dir.join("engine.ndjson");
    submit_five(&path, 2);
    let body =
        fs::read_to_string(snapshot_of(&path))
            .unwrap()
            .replacen("\"format\":1", "\"format\":2", 1);
    fs::write(snapshot_of(&path), body).unwrap();
    let mut cold = engine(&path, 2);
    let err = cold.recover().unwrap_err();
    assert!(matches!(err, EngineError::Replay(_)), "{err}");
    let _ = fs::remove_dir_all(&dir);
}

/// A bus that refuses its first publish, then takes every one.
#[derive(Clone, Default)]
struct FailsOnce(Arc<AtomicUsize>);

impl EventBus for FailsOnce {
    fn publish(&mut self, _name: &str, _payload: &Json, _key: &str) -> Result<(), String> {
        if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
            Err("bus down".to_owned())
        } else {
            Ok(())
        }
    }
}

/// An input whose event was never announced is announced again by the cold start that replays it: no snapshot may cut
/// it away before a cold start has.
#[test]
fn no_cut_while_an_input_is_owed_its_announcement() {
    let dir = temp_dir("matching-snapshot-owed-");
    let path = dir.join("engine.ndjson");
    let bus = FailsOnce::default();
    {
        let mut live = MatchingEngine::new(EngineParts {
            journal: Box::new(FileJournal::open(&path).unwrap()),
            bus: Box::new(bus.clone()),
            clock,
            expiry_clock: true,
            snapshot_every: 2,
            sink: Box::new(MemorySnapshotSink::default()),
            enabled: true,
            spread_fills: true,
        });
        let first = order(
            "11111110-1111-4111-8111-111111111111",
            Side::Buy,
            "1",
            "100",
        );
        assert!(matches!(
            live.submit("BTC-USDT", &first, None),
            Err(EngineError::Publish(_))
        ));
        for (i, price) in ["101", "102", "103"].iter().enumerate() {
            let id = format!("1111111{}-1111-4111-8111-111111111111", i + 1);
            assert!(
                live.submit("BTC-USDT", &order(&id, Side::Buy, "1", price), None)
                    .unwrap()
                    .accepted
            );
        }
    }
    assert_eq!(seqs(&path), vec![1, 2, 3, 4], "nothing cut");
    assert!(!snapshot_of(&path).exists());

    // The cold start announces the first order again; from then on the cadence cuts.
    let mut cold = MatchingEngine::new(EngineParts {
        journal: Box::new(FileJournal::open(&path).unwrap()),
        bus: Box::new(MemoryEventBus::default()),
        clock,
        expiry_clock: true,
        snapshot_every: 2,
        sink: Box::new(MemorySnapshotSink::default()),
        enabled: true,
        spread_fills: true,
    });
    assert_eq!(cold.recover().unwrap().records, 4);
    let more = order(
        "11111114-1111-4111-8111-111111111111",
        Side::Buy,
        "1",
        "104",
    );
    assert!(cold.submit("BTC-USDT", &more, None).unwrap().accepted);
    let more = order(
        "11111115-1111-4111-8111-111111111111",
        Side::Buy,
        "1",
        "105",
    );
    assert!(cold.submit("BTC-USDT", &more, None).unwrap().accepted);
    assert!(seqs(&path).is_empty(), "the cut at 6 took every record");
    assert_eq!(cold.journal().len(), 6);
    let _ = fs::remove_dir_all(&dir);
}

fn lim(id: &str, account: &str, side: Side, qty: &str, price: &str) -> EngineOrder {
    let mut o = order(id, side, qty, price);
    o.account_id = account.to_owned();
    o
}

fn accepted(engine: &mut MatchingEngine, market: &str, o: &EngineOrder) {
    let r = engine.submit(market, o, None).unwrap();
    assert!(r.accepted, "{} on {market}: {:?}", o.order_id, r.rejected);
}

/// Every layer's rows a snapshot must carry, live at once: a bracket entry still waiting and one part traded, a trailing
/// stop walked by a mark, a resting option and an open option position, a resting combo, an iceberg, positions and a
/// client order id claim. A cold start from a snapshot after any record rebuilds them as a whole replay does.
#[test]
fn a_snapshot_carries_every_layer_s_rows() {
    let mut live = MatchingEngine::new(EngineParts {
        journal: Box::new(svc_matching::journal::MemoryJournal::new()),
        bus: Box::new(MemoryEventBus::default()),
        clock,
        expiry_clock: true,
        snapshot_every: 0,
        sink: Box::new(MemorySnapshotSink::default()),
        enabled: true,
        spread_fills: true,
    });
    let amount = |s: &str| parse_amount(s).unwrap();

    // Brackets: one entry waiting, one entry part traded.
    for (entry, tp, sl, qty) in [
        (
            "b1000000-0000-4000-8000-000000000001",
            "b1000000-0000-4000-8000-0000000000a1",
            "b1000000-0000-4000-8000-0000000000b1",
            "1",
        ),
        (
            "b1000000-0000-4000-8000-000000000002",
            "b1000000-0000-4000-8000-0000000000a2",
            "b1000000-0000-4000-8000-0000000000b2",
            "3",
        ),
    ] {
        let mut o = lim(entry, "desk", Side::Buy, qty, "100");
        o.exits.bracket = Opt::Some(true);
        o.exits.take_profit = Opt::Some(amount("110"));
        o.exits.stop_loss = Opt::Some(amount("90"));
        o.exits.take_profit_order_id = Opt::Some(tp.to_owned());
        o.exits.stop_loss_order_id = Opt::Some(sl.to_owned());
        accepted(&mut live, "BRK", &o);
    }
    accepted(
        &mut live,
        "BRK",
        &lim(
            "b2000000-0000-4000-8000-000000000001",
            "mm",
            Side::Sell,
            "2",
            "100",
        ),
    );

    // A trailing stop, walked by a mark.
    let mut ts = EngineOrder::new(
        "c1000000-0000-4000-8000-000000000001",
        "desk",
        OrderType::Stop,
        Side::Sell,
        amount("2"),
        None,
        Tif::Gtc,
    );
    ts.trail = Opt::Some(amount("5"));
    ts.mark = Opt::Some(amount("100"));
    accepted(&mut live, "TRL", &ts);
    assert!(live.mark_trailing_stops("TRL", "104").unwrap().accepted);

    // Options: one resting, one position open.
    let opt = |id: &str, account: &str, side: Side, qty: &str| {
        let mut o = lim(id, account, side, qty, "5");
        o.strike = Opt::Some(amount("100"));
        o.expiry = Opt::Some("2027-03-26T08:00:00.000Z".to_owned());
        o
    };
    accepted(
        &mut live,
        "OPT",
        &opt(
            "d1000000-0000-4000-8000-000000000001",
            "writer",
            Side::Sell,
            "3",
        ),
    );
    accepted(
        &mut live,
        "OPT",
        &opt(
            "d1000000-0000-4000-8000-000000000002",
            "holder",
            Side::Buy,
            "1",
        ),
    );

    // A resting combo.
    let mut combo = lim(
        "e1000000-0000-4000-8000-000000000001",
        "desk",
        Side::Buy,
        "1",
        "7",
    );
    combo.combo = Opt::Some(true);
    combo.legs = Opt::Some(vec![
        ComboLeg {
            name: Some("call".to_owned()),
            ratio: Some(amount("1")),
            strike: Some(amount("100")),
            expiry: Some("2027-03-26T08:00:00.000Z".to_owned()),
        },
        ComboLeg {
            name: Some("put".to_owned()),
            ratio: Some(amount("1")),
            strike: Some(amount("90")),
            expiry: Some("2027-03-26T08:00:00.000Z".to_owned()),
        },
    ]);
    accepted(&mut live, "CMB", &combo);

    // An iceberg partly taken, and a client order id claimed.
    let mut ice = lim(
        "f1000000-0000-4000-8000-000000000001",
        "maker",
        Side::Sell,
        "10",
        "200",
    );
    ice.display_qty = Opt::Some(amount("2"));
    accepted(&mut live, "ICE", &ice);
    accepted(
        &mut live,
        "ICE",
        &lim(
            "f1000000-0000-4000-8000-000000000002",
            "taker",
            Side::Buy,
            "3",
            "200",
        ),
    );
    accepted(
        &mut live,
        "ICE",
        &lim(
            "f1000000-0000-4000-8000-000000000003",
            "same",
            Side::Buy,
            "1",
            "150",
        ),
    );
    accepted(
        &mut live,
        "ICE",
        &lim(
            "f1000000-0000-4000-8000-000000000005",
            "taker",
            Side::Buy,
            "1",
            "200",
        ),
    );
    let mut claimed = lim(
        "f1000000-0000-4000-8000-000000000004",
        "same",
        Side::Sell,
        "1",
        "300",
    );
    claimed.client_order_id = Some("client-1".to_owned());
    accepted(&mut live, "ICE", &claimed);

    let view = live.cold_view().compact();
    for row in [
        "\"pending\":[[",
        "\"trailRows\":[\"",
        "\"rest\":[[",
        "\"open\":[[",
        "\"identity\":",
        "\"displayPeak\":\"2\"",
        "\"previousTradePrice\":\"200\"",
        "\"claims\":[[",
    ] {
        assert!(view.contains(row), "the scenario leaves {row} live: {view}");
    }
    let records = crate::snapshot_oracle::holds(&live, clock);
    assert!(records >= 10, "{records}");
}

/// A cut that fails leaves the journal whole and the next cadence tries again (#11505): `/health` counts each failed cut
/// since the start and carries the last one's error, so a cut that keeps failing is seen, not only a journal that grows.
#[test]
fn a_cut_that_fails_is_counted_on_health_with_its_error() {
    let dir = temp_dir("matching-snapshot-failed-cut-");
    let path = dir.join("engine.ndjson");
    let mut live = engine(&path, 2);
    let health =
        |e: &MatchingEngine| svc_matching::status::health_body("svc-matching", e, None, clock());
    assert_eq!(
        health(&live).get("snapshotCut"),
        None,
        "no failed cut, nothing said"
    );
    // A directory where the snapshot is published: the rename over it fails, so the cut never happens.
    fs::create_dir_all(snapshot_of(&path).join("blocked")).unwrap();
    for (i, price) in ["100", "101", "102", "103"].iter().enumerate() {
        let id = format!("1111111{i}-1111-4111-8111-111111111111");
        assert!(
            live.submit("BTC-USDT", &order(&id, Side::Buy, "1", price), None)
                .unwrap()
                .accepted
        );
    }
    assert_eq!(lines(&path), 4, "a failed cut leaves the journal whole");
    let cut = health(&live)
        .get("snapshotCut")
        .cloned()
        .expect("a failed cut is on /health");
    assert_eq!(
        cut.get("failed"),
        Some(&Json::int(2)),
        "both cadences failed: {cut:?}"
    );
    assert!(
        matches!(cut.get("lastError"), Some(Json::String(e)) if !e.is_empty()),
        "the last failure's error: {cut:?}"
    );
    let _ = fs::remove_dir_all(&dir);
}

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
use svc_matching::book::types::{EngineOrder, Opt, OrderType, Side, Tif};
use svc_matching::book::wire::from_wire;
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
    assert_eq!(snapshot.get("format"), Some(&Json::int(2)));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_crash_between_the_snapshot_and_the_cut_replays_nothing_twice() {
    let dir = temp_dir("matching-snapshot-crash-");
    let cut = dir.join("cut.ndjson");
    let books = submit_five(&cut, 2);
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
            .replacen("\"format\":2", "\"format\":1", 1);
    fs::write(snapshot_of(&path), body).unwrap();
    let mut cold = engine(&path, 2);
    let err = cold.recover().unwrap_err();
    assert!(matches!(err, EngineError::Replay(_)), "{err}");
    let _ = fs::remove_dir_all(&dir);
}

fn refuses_to_open(path: &Path, body: &str, why: &str) {
    fs::write(path, body).unwrap();
    for _ in 0..2 {
        let err = FileJournal::open(path).unwrap_err().to_string();
        assert!(err.contains(why), "{why}: {err}");
        assert_eq!(
            fs::read_to_string(path).unwrap(),
            body,
            "{why}: the old record is still there, whole"
        );
    }
}

#[test]
fn an_old_record_of_a_removed_order_kind_refuses_the_start() {
    let dir = temp_dir("matching-old-kind-");
    let path = dir.join("engine.ndjson");
    submit_five(&path, 0);
    let plain = fs::read_to_string(&path).unwrap();
    for (key, value) in [
        ("spread", r#"{"instrument":{},"anchorReference":null}"#),
        ("strike", "\"100\""),
        ("strike", "null"),
        ("expiry", "\"2026-12-25T00:00:00.000Z\""),
        ("expiry", "null"),
        ("exercise", "true"),
        ("combo", "true"),
        ("legs", "[]"),
        ("legs", "null"),
        ("instrument", "\"spot\""),
    ] {
        let old = plain.replacen(
            "\"tif\":\"GTC\"",
            &format!("\"tif\":\"GTC\",\"{key}\":{value}"),
            1,
        );
        assert_ne!(old, plain);
        refuses_to_open(
            &path,
            &old,
            &format!("{key}: this engine no longer runs that kind of order"),
        );
        let first = json::parse(old.lines().next().unwrap()).unwrap();
        assert!(from_wire(first.get("order").unwrap()).is_err(), "{key}");
    }
    for (kind, rest) in [
        ("session_dead", r#""sessionId":"s-1""#),
        (
            "spread_list",
            r#""marketId":"SPR-1","operatorId":"op-1","instrument":{}"#,
        ),
    ] {
        let line = format!(r#"{{"seq":6,"kind":"{kind}","at":"2026-01-01T00:00:00.000Z",{rest}}}"#);
        refuses_to_open(
            &path,
            &format!("{plain}{line}\n"),
            &format!("journal encode missed {kind}"),
        );
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_old_record_behind_an_old_snapshot_refuses_the_start_too() {
    let dir = temp_dir("matching-old-both-");
    let path = dir.join("engine.ndjson");
    submit_five(&path, 2);
    let snapshot =
        fs::read_to_string(snapshot_of(&path))
            .unwrap()
            .replacen("\"format\":2", "\"format\":1", 1);
    fs::write(snapshot_of(&path), &snapshot).unwrap();
    let old = fs::read_to_string(&path).unwrap().replacen(
        "\"tif\":\"GTC\"",
        "\"tif\":\"GTC\",\"strike\":\"100\"",
        1,
    );
    refuses_to_open(
        &path,
        &old,
        "strike: this engine no longer runs that kind of order",
    );
    assert_eq!(fs::read_to_string(snapshot_of(&path)).unwrap(), snapshot);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_old_plain_order_keeps_every_field_it_was_written_with() {
    let dir = temp_dir("matching-old-plain-");
    let path = dir.join("engine.ndjson");
    let books = submit_five(&path, 0);
    let plain = fs::read_to_string(&path).unwrap();
    for (fields, count) in [
        (
            r#""sessionId":"s-1","clientOrderId":"c-1","environment":"live""#,
            1,
        ),
        (r#""combo":false"#, 5),
    ] {
        let old = plain.replacen(
            "\"tif\":\"GTC\"",
            &format!("\"tif\":\"GTC\",{fields}"),
            count,
        );
        assert_ne!(old, plain);
        fs::write(&path, &old).unwrap();
        let mut cold = engine(&path, 0);
        assert_eq!(cold.recover().unwrap().records, 5, "{fields}");
        assert_eq!(cold.serialize(), books, "{fields}: the same books");
        assert_eq!(fs::read_to_string(&path).unwrap(), old, "{fields}");
    }
    let _ = fs::remove_dir_all(&dir);
}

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

    let mut cold = MatchingEngine::new(EngineParts {
        journal: Box::new(FileJournal::open(&path).unwrap()),
        bus: Box::new(MemoryEventBus::default()),
        clock,
        expiry_clock: true,
        snapshot_every: 2,
        sink: Box::new(MemorySnapshotSink::default()),
        enabled: true,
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
    });
    let amount = |s: &str| parse_amount(s).unwrap();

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
    let last = lim(
        "f1000000-0000-4000-8000-000000000004",
        "same",
        Side::Sell,
        "1",
        "300",
    );
    accepted(&mut live, "ICE", &last);

    let view = live.cold_view().compact();
    for row in [
        "\"pending\":[[",
        "\"trailRows\":[\"",
        "\"displayPeak\":\"2\"",
        "\"previousTradePrice\":\"200\"",
    ] {
        assert!(view.contains(row), "the scenario leaves {row} live: {view}");
    }
    let records = crate::snapshot_oracle::holds(&live, clock);
    assert!(records >= 10, "{records}");
}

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

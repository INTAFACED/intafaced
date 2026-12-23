//! What the engine does when it crashes, or cannot write its journal, in the middle of a cancel or an amend: the order
//! stays refused until somebody settles it. Ported from `ifm.test.ts` and `ifm-crash.test.ts`. The TypeScript
//! `replay(records)` is the engine's cold start over a copy of the same journal.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::sync::{Arc, Mutex};

use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use svc_matching::book::types::{CancelReason, EngineAmend, EngineOrder, OrderType, Side, Tif};
use svc_matching::engine::{EngineParts, EventBus, MatchingEngine, MemoryEventBus, Published};
use svc_matching::journal::replay::MemorySnapshotSink;
use svc_matching::journal::{
    EngineJournal, FileJournal, JournalCommand, JournalError, JournalRecord, MemoryJournal,
};

const MARKET: &str = "BTC/USDT";
const REST: &str = "11111111-1111-4111-8111-111111111111";
const TAKE: &str = "22222222-2222-4222-8222-222222222222";
const ASK3: &str = "33333333-3333-4333-8333-333333333333";

fn a(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn clock() -> i64 {
    1_787_000_000_000
}

#[derive(Clone, Default)]
struct Bus {
    seen: Arc<Mutex<Vec<Published>>>,
    refuse_accepted_of: Option<&'static str>,
}

impl EventBus for Bus {
    fn publish(&mut self, name: &str, payload: &Json, key: &str) -> Result<(), String> {
        if name == "orderAccepted"
            && let Some(id) = self.refuse_accepted_of
            && payload.get("orderId") == Some(&Json::str(id))
        {
            return Err("submit boom".to_owned());
        }
        let mut inner = MemoryEventBus::default();
        inner.publish(name, payload, key)?;
        self.seen.lock().unwrap().extend(inner.published);
        Ok(())
    }
}

impl Bus {
    fn emitted(&self, name: &str) -> usize {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e.name == name)
            .count()
    }
}

struct Boom {
    inner: MemoryJournal,
    kind: &'static str,
    order: Option<&'static str>,
}

impl EngineJournal for Boom {
    fn append(&mut self, command: &JournalCommand) -> Result<JournalRecord, JournalError> {
        let c = &command.0;
        if c.get("kind") == Some(&Json::str(self.kind))
            && self
                .order
                .is_none_or(|id| c.get("orderId") == Some(&Json::str(id)))
        {
            return Err(JournalError::IoUnknown);
        }
        self.inner.append(command)
    }
    fn read(&self) -> Result<Vec<JournalRecord>, JournalError> {
        self.inner.read()
    }
    fn len(&self) -> usize {
        self.inner.len()
    }
    fn close(&mut self) -> Result<(), JournalError> {
        Ok(())
    }
}

fn engine_on(journal: Box<dyn EngineJournal + Send>, bus: Bus) -> MatchingEngine {
    MatchingEngine::new(EngineParts {
        journal,
        bus: Box::new(bus),
        clock,
        expiry_clock: false,
        snapshot_every: 0,
        sink: Box::new(MemorySnapshotSink::default()),
        enabled: true,
    })
}

fn build() -> (MatchingEngine, Bus) {
    let bus = Bus::default();
    (engine_on(Box::new(MemoryJournal::new()), bus.clone()), bus)
}

fn boom(kind: &'static str) -> (MatchingEngine, Bus) {
    let bus = Bus::default();
    let journal = Boom {
        inner: MemoryJournal::new(),
        kind,
        order: None,
    };
    (engine_on(Box::new(journal), bus.clone()), bus)
}

fn limit(id: &str, account: &str, side: Side, qty: &str, price: &str) -> EngineOrder {
    EngineOrder::new(
        id,
        account,
        OrderType::Limit,
        side,
        a(qty),
        Some(a(price)),
        Tif::Gtc,
    )
}

fn amend_price(id: &str, price: &str) -> EngineAmend {
    EngineAmend {
        order_id: id.to_owned(),
        expected_version: 1,
        price: Some(a(price)),
        ..EngineAmend::default()
    }
}

fn amend_qty(id: &str, qty: &str) -> EngineAmend {
    EngineAmend {
        order_id: id.to_owned(),
        expected_version: 1,
        qty: Some(a(qty)),
        ..EngineAmend::default()
    }
}

fn live_ids(engine: &MatchingEngine, market: &str) -> Vec<String> {
    let mut ids: Vec<String> = engine
        .resting_orders(Some(market))
        .into_iter()
        .map(|o| o.order_id)
        .collect();
    ids.sort();
    ids
}

fn ids(list: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = list.iter().map(|s| (*s).to_owned()).collect();
    v.sort();
    v
}

fn code(r: Option<&svc_matching::book::types::Reject>) -> Option<&str> {
    r.map(|r| r.code.as_str())
}

fn replay(records: &[JournalRecord]) -> MatchingEngine {
    let mut journal = MemoryJournal::new();
    for r in records {
        journal.append(&JournalCommand(r.0.clone())).unwrap();
    }
    let mut engine = engine_on(Box::new(journal), Bus::default());
    engine.recover().unwrap();
    engine
}

fn temp_path(prefix: &str) -> std::path::PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("{prefix}{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("engine.ndjson")
}

fn in_flight(order_id: &str, mutation: &str, qty: &str, at: &str) -> JournalCommand {
    JournalCommand(Json::obj([
        ("kind", Json::str("in_flight")),
        ("marketId", Json::str(MARKET)),
        ("at", Json::str(at)),
        ("orderId", Json::str(order_id)),
        ("mutation", Json::str(mutation)),
        ("inFlight", Json::Bool(true)),
        ("qty", Json::str(qty)),
    ]))
}

fn crash_window(side: Side, qty: &str, mutation: &str) -> std::path::PathBuf {
    let path = temp_path("matching-ifm-crash-");
    {
        let mut live = engine_on(Box::new(FileJournal::open(&path).unwrap()), Bus::default());
        live.submit(MARKET, &limit(REST, "desk", side, qty, "100"), None)
            .unwrap();
    }
    let mut j1 = FileJournal::open(&path).unwrap();
    j1.append(&in_flight(REST, mutation, qty, "2026-09-03T00:00:01.000Z"))
        .unwrap();
    assert!(
        !j1.read()
            .unwrap()
            .iter()
            .any(|r| r.kind() == Some("cancel"))
    );
    j1.close().unwrap();
    path
}

fn recovered_from(path: &std::path::Path) -> MatchingEngine {
    let mut engine = engine_on(Box::new(FileJournal::open(path).unwrap()), Bus::default());
    engine.recover().unwrap();
    engine
}

fn has_cancel(engine: &MatchingEngine) -> bool {
    engine
        .journal()
        .read()
        .unwrap()
        .iter()
        .any(|r| r.kind() == Some("cancel"))
}

#[test]
fn ifm_refuses_a_second_live_submit_of_the_same_order_id_while_cancel_is_in_flight() {
    let (mut engine, _) = boom("cancel");
    engine
        .submit(MARKET, &limit(REST, "desk", Side::Sell, "1", "100"), None)
        .unwrap();
    let e = engine
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap_err();
    assert!(e.to_string().contains("journal"));

    let second = engine
        .submit(MARKET, &limit(REST, "other", Side::Sell, "4", "99"), None)
        .unwrap();
    assert!(!second.accepted);
    assert_eq!(code(second.rejected.as_ref()), Some("in_flight"));
    assert!(second.fills.is_empty());
    assert!(second.resting.is_none());
    assert_eq!(live_ids(&engine, MARKET), ids(&[REST]));
    assert_eq!(engine.resting_orders(Some(MARKET)).len(), 1);
}

#[test]
fn ifm_refuses_a_second_amend_so_a_duplicate_fill_is_not_emitted() {
    let (mut engine, bus) = boom("amend");
    engine
        .submit(MARKET, &limit(ASK3, "mm", Side::Sell, "1", "100"), None)
        .unwrap();
    engine
        .submit(MARKET, &limit(REST, "desk", Side::Buy, "1", "90"), None)
        .unwrap();
    assert!(
        engine
            .amend(MARKET, &amend_price(REST, "100"), None)
            .is_err()
    );

    let second = engine
        .amend(MARKET, &amend_price(REST, "100"), None)
        .unwrap();
    assert!(!second.accepted);
    assert_eq!(code(second.rejected.as_ref()), Some("in_flight"));
    assert!(second.fills.is_empty());
    assert_eq!(bus.emitted("orderFilled"), 0);
    assert_eq!(live_ids(&engine, MARKET), ids(&[ASK3, REST]));
}

#[test]
fn ifm_refuses_a_second_cancel_while_the_first_is_unconfirmed() {
    let (mut engine, _) = boom("cancel");
    engine
        .submit(MARKET, &limit(REST, "desk", Side::Buy, "1", "100"), None)
        .unwrap();
    assert!(
        engine
            .cancel(MARKET, REST, CancelReason::Requested)
            .is_err()
    );

    let second = engine
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert!(!second.cancelled);
    assert_eq!(code(second.rejected.as_ref()), Some("in_flight"));
    assert!(second.cancellation.is_none());
    assert_eq!(live_ids(&engine, MARKET), ids(&[REST]));
}

#[test]
fn ifm_unknown_in_flight_refuses_further_mutation_and_does_not_invent_a_reconstructed_book() {
    let path = crash_window(Side::Sell, "2", "cancel");
    let mut recovered = recovered_from(&path);

    assert_eq!(live_ids(&recovered, MARKET), ids(&[REST]));
    let books = replay(&recovered.journal().read().unwrap());
    assert_eq!(books.resting_orders(Some(MARKET)).len(), 1);

    let cancel = recovered
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert!(!cancel.cancelled);
    assert_eq!(code(cancel.rejected.as_ref()), Some("in_flight_unknown"));

    let amend = recovered
        .amend(MARKET, &amend_qty(REST, "1"), None)
        .unwrap();
    assert!(!amend.accepted);
    assert_eq!(code(amend.rejected.as_ref()), Some("in_flight_unknown"));
    assert!(amend.fills.is_empty());

    let second = recovered
        .submit(MARKET, &limit(REST, "other", Side::Sell, "9", "50"), None)
        .unwrap();
    assert!(!second.accepted);
    assert_eq!(code(second.rejected.as_ref()), Some("in_flight_unknown"));
    assert!(second.fills.is_empty());
    assert_eq!(live_ids(&recovered, MARKET), ids(&[REST]));
}

#[test]
fn ifm_persists_in_flight_and_decimal_qty_so_a_crash_cannot_rest_a_second_live_order() {
    let path = temp_path("matching-ifm-");
    let qty = "1.5";
    let mut j1 = FileJournal::open(&path).unwrap();
    let rest = limit(REST, "desk", Side::Sell, qty, "100");
    j1.append(&JournalCommand(Json::obj([
        ("kind", Json::str("submit")),
        ("marketId", Json::str(MARKET)),
        ("at", Json::str("2026-09-01T00:00:00.000Z")),
        ("order", svc_matching::book::wire::to_wire(&rest, None)),
    ])))
    .unwrap();
    j1.append(&in_flight(REST, "amend", qty, "2026-09-01T00:00:01.000Z"))
        .unwrap();
    j1.close().unwrap();

    let on_disk: Vec<Json> = std::fs::read_to_string(&path)
        .unwrap()
        .trim()
        .split('\n')
        .map(|l| service_kit::json::parse(l).unwrap())
        .collect();
    assert_eq!(on_disk[1].get("kind"), Some(&Json::str("in_flight")));
    assert_eq!(on_disk[1].get("inFlight"), Some(&Json::Bool(true)));
    assert_eq!(on_disk[1].get("qty"), Some(&Json::str("1.5")));

    let mut recovered = recovered_from(&path);
    assert_eq!(live_ids(&recovered, MARKET), ids(&[REST]));
    assert_eq!(recovered.resting_orders(Some(MARKET)).len(), 1);
    assert_eq!(
        recovered.resting_orders(Some(MARKET))[0].remaining,
        a("1.5")
    );
    let r = recovered
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert_eq!(code(r.rejected.as_ref()), Some("in_flight_unknown"));
}

#[test]
fn ifm_clears_in_flight_after_a_confirmed_cancel_so_a_later_submit_of_that_id_can_rest_once() {
    let (mut engine, _) = build();
    engine
        .submit(MARKET, &limit(REST, "desk", Side::Sell, "1", "100"), None)
        .unwrap();
    let cancelled = engine
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert!(cancelled.cancelled);

    let again = engine
        .submit(MARKET, &limit(REST, "desk", Side::Sell, "1", "101"), None)
        .unwrap();
    assert!(again.accepted);
    assert!(again.rejected.is_none());
    assert_eq!(live_ids(&engine, MARKET), ids(&[REST]));
}

#[test]
fn ifm_confirmed_amend_then_take_emits_one_fill_not_a_duplicate() {
    let (mut engine, bus) = build();
    engine
        .submit(MARKET, &limit(ASK3, "mm", Side::Sell, "1", "100"), None)
        .unwrap();
    engine
        .submit(MARKET, &limit(REST, "desk", Side::Buy, "1", "90"), None)
        .unwrap();
    let amended = engine
        .amend(MARKET, &amend_price(REST, "100"), None)
        .unwrap();
    assert!(amended.accepted);
    assert_eq!(amended.fills.len(), 1);
    assert_eq!(amended.fills[0].qty, a("1"));
    assert_eq!(bus.emitted("orderFilled"), 1);

    let extra = engine
        .submit(MARKET, &limit(TAKE, "desk", Side::Buy, "1", "100"), None)
        .unwrap();
    assert!(extra.fills.is_empty());
}

#[test]
fn ifm_read_helpers_treat_missing_as_not_set() {
    let mut empty = replay(&[]);
    let r = empty
        .submit(MARKET, &limit(REST, "desk", Side::Sell, "1", "100"), None)
        .unwrap();
    assert!(r.accepted);
    let mut journal = MemoryJournal::new();
    let rest = limit(REST, "desk", Side::Sell, "1", "100");
    journal
        .append(&JournalCommand(Json::obj([
            ("kind", Json::str("submit")),
            ("marketId", Json::str(MARKET)),
            ("at", Json::str("2026-09-01T00:00:00.000Z")),
            ("order", svc_matching::book::wire::to_wire(&rest, None)),
        ])))
        .unwrap();
    journal
        .append(&JournalCommand(Json::obj([
            ("kind", Json::str("in_flight")),
            ("marketId", Json::str(MARKET)),
            ("at", Json::str("2026-09-01T00:00:01.000Z")),
            ("orderId", Json::str(REST)),
            ("mutation", Json::str("cancel")),
        ])))
        .unwrap();
    let mut engine = engine_on(Box::new(journal), Bus::default());
    engine.recover().unwrap();
    let r = engine
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert_eq!(code(r.rejected.as_ref()), Some("in_flight_unknown"));
}

#[test]
fn ifm_crash_file_journal_encode_of_in_flight_includes_in_flight_true_and_decimal_qty() {
    let path = temp_path("matching-ifm-crash-");
    let mut journal = FileJournal::open(&path).unwrap();
    journal
        .append(&in_flight(
            REST,
            "cancel",
            "1.5",
            "2026-09-03T00:00:00.000Z",
        ))
        .unwrap();
    journal.close().unwrap();
    let on_disk: Vec<Json> = std::fs::read_to_string(&path)
        .unwrap()
        .trim()
        .split('\n')
        .map(|l| service_kit::json::parse(l).unwrap())
        .collect();
    assert_eq!(on_disk.len(), 1);
    assert_eq!(on_disk[0].get("kind"), Some(&Json::str("in_flight")));
    assert_eq!(on_disk[0].get("inFlight"), Some(&Json::Bool(true)));
    assert_eq!(on_disk[0].get("qty"), Some(&Json::str("1.5")));
}

#[test]
fn ifm_crash_crash_window_recover_leaves_rest_live_no_invented_cancel_mutations_in_flight_unknown()
{
    let path = crash_window(Side::Sell, "2", "cancel");
    let mut recovered = engine_on(Box::new(FileJournal::open(&path).unwrap()), Bus::default());
    let before = recovered.journal().len();
    recovered.recover().unwrap();
    assert_eq!(recovered.journal().len(), before);
    assert!(!has_cancel(&recovered));
    assert_eq!(live_ids(&recovered, MARKET), ids(&[REST]));
    assert_eq!(recovered.resting_orders(Some(MARKET)).len(), 1);

    let cancel = recovered
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert!(!cancel.cancelled);
    assert_eq!(code(cancel.rejected.as_ref()), Some("in_flight_unknown"));
    assert!(cancel.cancellation.is_none());

    let amend = recovered
        .amend(MARKET, &amend_qty(REST, "1"), None)
        .unwrap();
    assert!(!amend.accepted);
    assert_eq!(code(amend.rejected.as_ref()), Some("in_flight_unknown"));
    assert!(amend.fills.is_empty());

    let second = recovered
        .submit(MARKET, &limit(REST, "other", Side::Sell, "9", "50"), None)
        .unwrap();
    assert!(!second.accepted);
    assert_eq!(code(second.rejected.as_ref()), Some("in_flight_unknown"));
    assert!(second.fills.is_empty());
    assert!(second.resting.is_none());
    assert_eq!(live_ids(&recovered, MARKET), ids(&[REST]));
    assert_eq!(recovered.resting_orders(Some(MARKET)).len(), 1);
    assert!(!has_cancel(&recovered));

    let books = replay(&recovered.journal().read().unwrap());
    assert_eq!(live_ids(&books, MARKET), ids(&[REST]));
}

#[test]
fn ifm_crash_replay_of_crash_window_journal_does_not_drop_the_rest_and_does_not_emit_a_cancel() {
    let path = crash_window(Side::Buy, "1", "amend");
    let j2 = FileJournal::open(&path).unwrap();
    let records = j2.read().unwrap().to_vec();
    drop(j2);
    assert!(!records.iter().any(|r| r.kind() == Some("cancel")));
    let bus = Bus::default();
    let mut journal = MemoryJournal::new();
    for r in &records {
        journal.append(&JournalCommand(r.0.clone())).unwrap();
    }
    let mut books = engine_on(Box::new(journal), bus.clone());
    books.recover().unwrap();
    assert_eq!(live_ids(&books, MARKET), ids(&[REST]));
    assert_eq!(bus.emitted("orderCancelled"), 0);
}

#[test]
fn ifm_crash_confirmed_cancel_after_a_clean_path_still_clears_so_a_later_submit_of_that_id_can_rest_once()
 {
    let path = temp_path("matching-ifm-crash-");
    let mut engine = engine_on(Box::new(FileJournal::open(&path).unwrap()), Bus::default());
    engine
        .submit(MARKET, &limit(REST, "desk", Side::Sell, "1", "100"), None)
        .unwrap();
    assert!(
        engine
            .cancel(MARKET, REST, CancelReason::Requested)
            .unwrap()
            .cancelled
    );
    assert!(live_ids(&engine, MARKET).is_empty());
    let again = engine
        .submit(MARKET, &limit(REST, "desk", Side::Sell, "1", "101"), None)
        .unwrap();
    assert!(again.accepted);
    assert!(again.rejected.is_none());
    assert!(again.fills.is_empty());
    assert_eq!(live_ids(&engine, MARKET), ids(&[REST]));
}

#[test]
fn ifm_crash_the_crash_window_refusal_comes_before_the_base_engines_gates() {
    let records = |flag: bool| {
        let mut journal = MemoryJournal::new();
        let rest = limit(REST, "desk", Side::Sell, "1", "100");
        journal
            .append(&JournalCommand(Json::obj([
                ("kind", Json::str("submit")),
                ("marketId", Json::str(MARKET)),
                ("at", Json::str("2026-09-01T00:00:00.000Z")),
                ("order", svc_matching::book::wire::to_wire(&rest, None)),
            ])))
            .unwrap();
        let mut mark = vec![
            ("kind".to_owned(), Json::str("in_flight")),
            ("marketId".to_owned(), Json::str(MARKET)),
            ("at".to_owned(), Json::str("2026-09-01T00:00:01.000Z")),
            ("orderId".to_owned(), Json::str(REST)),
            ("mutation".to_owned(), Json::str("cancel")),
        ];
        if flag {
            mark.push(("inFlight".to_owned(), Json::Bool(true)));
        }
        journal.append(&JournalCommand(Json::Object(mark))).unwrap();
        journal
            .append(&JournalCommand(Json::obj([
                ("kind", Json::str("maintenance")),
                ("marketId", Json::str(MARKET)),
                ("at", Json::str("2026-09-01T00:00:02.000Z")),
            ])))
            .unwrap();
        let mut engine = engine_on(Box::new(journal), Bus::default());
        engine.recover().unwrap();
        engine
    };
    let mut crashed = records(true);
    let r = crashed
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert_eq!(code(r.rejected.as_ref()), Some("in_flight_unknown"));
    let mut base_only = records(false);
    let r = base_only
        .cancel(MARKET, REST, CancelReason::Requested)
        .unwrap();
    assert_eq!(code(r.rejected.as_ref()), Some("market_maintenance"));
}

//! The engine's durable snapshot (#11465): what a cold start needs to start after a journal cut, written beside the file
//! journal at the owner's cadence (`MATCHING_SNAPSHOT_EVERY`), after which the journal holds only later records.
//!
//! A snapshot holds:
//! - every book whole ([`OrderBook::to_durable`]), its layer rows included;
//! - the records the rest of the cold start reads, carried forward ([`Carry`]): every market mode, venue switch and dead
//!   session, spread listing, surveillance evidence and rulebook version, each in journal order; the `in_flight`
//!   records no later amend or cancel of their order resolved; and every journalled submit's client order id claim.
//!
//! The cold start runs the same rebuilders over the carried records and then the journal's tail, so it rebuilds what a
//! replay of the whole journal would, and replays only the tail through the books.

use std::collections::{HashMap, HashSet};

use service_kit::json::Json;

use super::client_ids::{self, ClientIdKey, ClientIds};
use crate::book::order_book::OrderBook;
use crate::journal::record::JournalRecord;
use crate::journal::replay::{ENGINE_CONTROL_KINDS, js_sort_cmp};

/// The snapshot's format. A snapshot of another refuses the start rather than be misread.
pub const SNAPSHOT_FORMAT: i64 = 1;

/// The records a cold start reads beside the books, kept as they are journalled.
#[derive(Debug, Default, Clone)]
pub(super) struct Carry {
    /// Every mode, switch, dead session, listing, evidence and rulebook record, in journal order.
    control: Vec<JournalRecord>,
    /// The `in_flight` records whose order no later amend or cancel named, in journal order.
    in_flight: Vec<JournalRecord>,
    /// The orders with an `inFlight: true` record (`hydrateFromJournal`'s test), kept for the orders still carried.
    in_flight_true: HashSet<String>,
    /// Every journalled submit's client order id claim.
    claims: ClientIds,
}

fn order_id(record: &JournalRecord) -> Option<&str> {
    match record.field("orderId") {
        Some(Json::String(id)) => Some(id),
        _ => None,
    }
}

impl Carry {
    /// Take one record, as the journal admitted it.
    pub(super) fn observe(&mut self, record: &JournalRecord) {
        let kind = record.kind().unwrap_or("");
        match kind {
            "in_flight" => {
                if let Some(id) = order_id(record)
                    && matches!(record.field("inFlight"), Some(Json::Bool(true)))
                {
                    self.in_flight_true.insert(id.to_owned());
                }
                self.in_flight.push(record.clone());
            }
            "amend" | "cancel" => {
                if let Some(id) = order_id(record) {
                    self.in_flight.retain(|r| order_id(r) != Some(id));
                }
            }
            "submit" => {
                self.claims
                    .extend(client_ids::claims_in(std::slice::from_ref(record)));
            }
            "session_dead" => self.control.push(record.clone()),
            _ if ENGINE_CONTROL_KINDS.contains(&kind) => self.control.push(record.clone()),
            _ => {}
        }
    }

    /// The carried records, for the rebuilders that read records: the control records, then the open `in_flight`
    /// ones. No rebuilder reads one kind against the other's order.
    pub(super) fn records(&self) -> Vec<JournalRecord> {
        self.control
            .iter()
            .chain(self.in_flight.iter())
            .cloned()
            .collect()
    }

    /// The sessions reported dead, as replay's walk collects them.
    pub(super) fn dead_sessions(&self) -> Vec<String> {
        self.control
            .iter()
            .filter(|r| r.kind() == Some("session_dead"))
            .filter_map(|r| match r.field("sessionId") {
                Some(Json::String(id)) => Some(id.clone()),
                _ => None,
            })
            .collect()
    }

    /// Whether an order had an `inFlight: true` record.
    pub(super) fn in_flight_true(&self, id: &str) -> bool {
        self.in_flight_true.contains(id)
    }

    pub(super) fn claims(&self) -> &ClientIds {
        &self.claims
    }

    fn to_json(&self) -> Json {
        let carried: HashSet<&str> = self.in_flight.iter().filter_map(order_id).collect();
        // An order no carried record names is not open: a later `in_flight` for it is journalled `inFlight: true`, so
        // its mark is not needed again.
        let mut marked: Vec<&String> = self
            .in_flight_true
            .iter()
            .filter(|id| carried.contains(id.as_str()))
            .collect();
        marked.sort_by(|a, b| js_sort_cmp(a, b));
        let mut claims: Vec<&ClientIdKey> = self.claims.iter().collect();
        claims.sort();
        let records = |rs: &[JournalRecord]| Json::Array(rs.iter().map(|r| r.0.clone()).collect());
        Json::obj([
            ("control", records(&self.control)),
            ("inFlight", records(&self.in_flight)),
            (
                "inFlightTrue",
                Json::Array(marked.into_iter().cloned().map(Json::String).collect()),
            ),
            (
                "claims",
                Json::Array(
                    claims
                        .into_iter()
                        .map(|(a, e, c)| {
                            Json::Array(vec![
                                Json::str(a.clone()),
                                Json::str(e.clone()),
                                Json::str(c.clone()),
                            ])
                        })
                        .collect(),
                ),
            ),
        ])
    }

    fn from_json(carry: &Json) -> Result<Carry, String> {
        let list = |key: &str| match carry.get(key) {
            Some(Json::Array(items)) => Ok(items.as_slice()),
            _ => Err(format!("the snapshot's carry has no {key} list")),
        };
        let records = |key: &str| -> Result<Vec<JournalRecord>, String> {
            Ok(list(key)?.iter().cloned().map(JournalRecord).collect())
        };
        let text = |v: &Json| match v {
            Json::String(s) => Ok(s.clone()),
            _ => Err("the snapshot's carry holds a value that is not text".to_owned()),
        };
        let claims = list("claims")?
            .iter()
            .map(|row| match row {
                Json::Array(parts) => match parts.as_slice() {
                    [a, e, c] => Ok((text(a)?, text(e)?, text(c)?)),
                    _ => Err("a client order id claim is not three texts".to_owned()),
                },
                _ => Err("a client order id claim is not a list".to_owned()),
            })
            .collect::<Result<ClientIds, String>>()?;
        Ok(Carry {
            control: records("control")?,
            in_flight: records("inFlight")?,
            in_flight_true: list("inFlightTrue")?
                .iter()
                .map(text)
                .collect::<Result<_, _>>()?,
            claims,
        })
    }
}

/// The snapshot a cold start can start after: the engine's books and carry at `journal_seq` records.
pub(super) fn write(journal_seq: usize, books: &HashMap<String, OrderBook>, carry: &Carry) -> Json {
    let mut ids: Vec<&String> = books.keys().collect();
    ids.sort_by(|a, b| js_sort_cmp(a, b));
    Json::obj([
        ("format", Json::int(SNAPSHOT_FORMAT)),
        (
            "journalSeq",
            Json::int(i64::try_from(journal_seq).unwrap_or(i64::MAX)),
        ),
        (
            "books",
            Json::Array(
                ids.into_iter()
                    .filter_map(|id| books.get(id))
                    .map(OrderBook::to_durable)
                    .collect(),
            ),
        ),
        ("carry", carry.to_json()),
    ])
}

/// What a snapshot restores.
pub(super) struct Restored {
    pub journal_seq: usize,
    pub books: HashMap<String, OrderBook>,
    pub carry: Carry,
}

pub(super) fn read(snapshot: &Json) -> Result<Restored, String> {
    let format = snapshot
        .get("format")
        .and_then(crate::journal::record::whole);
    if format != Some(SNAPSHOT_FORMAT) {
        return Err(format!(
            "the snapshot's format is {format:?}; this build reads format {SNAPSHOT_FORMAT}"
        ));
    }
    let journal_seq = snapshot
        .get("journalSeq")
        .and_then(crate::journal::record::whole)
        .and_then(|n| usize::try_from(n).ok())
        .ok_or_else(|| "the snapshot names no journalSeq".to_owned())?;
    let Some(Json::Array(states)) = snapshot.get("books") else {
        return Err("the snapshot has no books list".to_owned());
    };
    let mut books = HashMap::new();
    for state in states {
        let book = OrderBook::from_durable(state).map_err(|e| e.to_string())?;
        books.insert(book.market_id().to_owned(), book);
    }
    let carry = Carry::from_json(
        snapshot
            .get("carry")
            .ok_or_else(|| "the snapshot has no carry".to_owned())?,
    )?;
    Ok(Restored {
        journal_seq,
        books,
        carry,
    })
}

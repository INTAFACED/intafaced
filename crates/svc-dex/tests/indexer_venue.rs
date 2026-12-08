//! The on-chain CLOB venue (`quote/venue.rs`, `Indexer`; `IndexerQuoteVenue` in the TypeScript) over svc-indexer's
//! replies. It carries the svc-dex side of `services/svc-indexer/src/dex-quote-finalized.compose.test.ts`: a book whose
//! `asOfHeight` is the status's `finalizedHeight` is priced, a book above finalized is refused `reorg_unconfirmed`
//! (MEV or a reorg can still revert it), and an indexer with no finalized block yet (`asOfHeight` and `asOfHash` null,
//! no levels) is refused `not_ready`. The same venue, built by `venues_for` from the CLOB costs, is what a quote reads.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use svc_dex::json::Json;
use svc_dex::money::{Amount, parse_amount};
use svc_dex::quote::set::venues_for;
use svc_dex::quote::venue::{Book, Indexer, Unavailable, Venue};

/// svc-indexer as the venue reads it: `status` and `book` tRPC replies, every URL asked recorded.
struct IndexerReplies {
    status: Json,
    book: Json,
    asked: Mutex<Vec<String>>,
}

fn reply(data: Json) -> String {
    Json::obj([("result", Json::obj([("data", data)]))]).compact()
}

impl Fetch for IndexerReplies {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        self.asked.lock().unwrap().push(req.url.clone());
        let path = req.url.split_once('?').map_or(req.url.as_str(), |(p, _)| p);
        let body = match path {
            "http://indexer.test/trpc/status" => reply(self.status.clone()),
            "http://indexer.test/trpc/book" => reply(self.book.clone()),
            other => panic!("the venue asked svc-indexer for {other}"),
        };
        Ok(HttpResponse { status: 200, body })
    }
}

fn height(h: Option<i64>) -> Json {
    h.map_or(Json::Null, Json::int)
}

fn level(p: &str, q: &str) -> Json {
    Json::Array(vec![Json::str(p), Json::str(q)])
}

/// A synced, unhalted indexer at `indexed`, finalized at `finalized`, serving a book as of `as_of`.
fn indexer(
    indexed: i64,
    finalized: Option<i64>,
    as_of: Option<i64>,
    asks: Vec<Json>,
) -> Arc<IndexerReplies> {
    let status = Json::obj([
        ("chainId", Json::int(31_337)),
        ("indexedHeight", Json::int(indexed)),
        ("finalizedHeight", height(finalized)),
        ("halted", Json::Null),
    ]);
    let book = Json::obj([
        ("market", Json::str("IFC-USD")),
        ("asOfHeight", height(as_of)),
        (
            "asOfHash",
            as_of.map_or(Json::Null, |h| Json::str(format!("0x{h:064x}"))),
        ),
        ("bids", Json::Array(Vec::new())),
        ("asks", Json::Array(asks)),
    ]);
    Arc::new(IndexerReplies {
        status,
        book,
        asked: Mutex::new(Vec::new()),
    })
}

fn venue(replies: &Arc<IndexerReplies>) -> Indexer {
    Indexer {
        fetch: Arc::clone(replies) as Arc<dyn Fetch>,
        base_url: "http://indexer.test".to_owned(),
        timeout_ms: 2_000,
        fee_bps: 0,
        settlement_cost: Amount::ZERO,
        region: Some("DE".to_owned()),
    }
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn refused(r: Result<Book, Unavailable>) -> Unavailable {
    match r {
        Ok(book) => panic!("the venue priced {book:?}"),
        Err(u) => u,
    }
}

#[test]
fn prices_a_book_as_of_the_finalized_height() {
    // indexedHeight 2, finalityDepth 1: finalized 1, and the book served is the finalized one.
    let replies = indexer(2, Some(1), Some(1), vec![level("101", "2")]);
    let book = venue(&replies).fetch_depth("IFC-USD", 10).unwrap();
    assert_eq!(book.asks, [(amt("101"), amt("2"))]);
    assert!(book.bids.is_empty());
    assert_eq!(book.sequence, 1, "the book's sequence is its height");
    assert_eq!(book.chain_finality, Some("finalized"));
    let asked = replies.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert_eq!(asked[0], "http://indexer.test/trpc/status");
    assert!(
        asked[1].starts_with("http://indexer.test/trpc/book?input="),
        "{asked:?}"
    );
}

#[test]
fn prices_a_book_below_the_finalized_height() {
    let replies = indexer(5, Some(4), Some(3), vec![level("101", "2")]);
    let book = venue(&replies).fetch_depth("IFC-USD", 10).unwrap();
    assert_eq!(book.sequence, 3);
}

#[test]
fn refuses_a_book_above_the_finalized_height_as_reorg_unconfirmed() {
    // RED on 94403f7a: indexedHeight 2, finalizedHeight 1, book asOfHeight 2.
    let replies = indexer(2, Some(1), Some(2), vec![level("101", "9")]);
    let u = refused(venue(&replies).fetch_depth("IFC-USD", 10));
    assert_eq!(u.reason, "reorg_unconfirmed", "{}", u.message);
    assert!(
        u.message
            .contains("asOfHeight 2 is above finalizedHeight 1"),
        "{}",
        u.message
    );
}

#[test]
fn refuses_an_indexer_with_no_finalized_block_yet_as_not_ready() {
    let replies = indexer(0, None, None, Vec::new());
    let u = refused(venue(&replies).fetch_depth("IFC-USD", 10));
    assert_eq!(u.reason, "not_ready", "{}", u.message);
}

#[test]
fn the_venue_a_quote_reads_is_this_one() {
    let source: BTreeMap<String, String> = [
        ("NODE_ENV", "test"),
        ("EDGE_PRINCIPAL_SECRET", "ssssssssssssssssssssssssssssssss"),
        ("INDEXER_URL", "http://indexer.test"),
        ("QUOTE_MAX_AGE_MS", "2000"),
        ("DEX_INTERNAL_BOOK_ENABLED", "false"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let env = svc_dex::env::load(&source).unwrap();
    for (as_of, priced) in [(1, true), (2, false)] {
        let replies = indexer(2, Some(1), Some(as_of), vec![level("101", "2")]);
        let fetch: Arc<dyn Fetch> = Arc::clone(&replies) as Arc<dyn Fetch>;
        let venues = venues_for(&env, Some((5, amt("0.1"))), &fetch, "DE").unwrap();
        assert_eq!(venues.len(), 1);
        assert_eq!(venues[0].id(), "intachain-clob");
        let got = venues[0].fetch_depth("IFC-USD", 10);
        if priced {
            assert_eq!(got.unwrap().sequence, 1);
        } else {
            assert_eq!(refused(got).reason, "reorg_unconfirmed");
        }
    }
}

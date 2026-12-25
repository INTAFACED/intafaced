#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use postgres::Client;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s::{KeyringEntry, Mode, ServiceSigner, SignedContext, system_seconds};
use service_kit::s2s_verify::{BodyBind, ServiceVerifier};
use service_kit::server::{Door, Request};
use service_kit::telemetry::Logger;
use service_kit::time::Instant;
use service_kit::tokens::TokenConfig;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use support::TestDb;
use svc_ledger::clock::system_ms;
use svc_ledger::db::Store;
use svc_ledger::door::{DoorConfig, Keys, LedgerDoor};
use svc_ledger::history::CURSOR_INVALID;
use svc_ledger::history::{
    self, AccountRef, HISTORY_MAX_ENTRIES, HOLDINGS_HISTORY_MAX_ROWS, HOLDINGS_TOO_LARGE,
    HOLDINGS_WINDOW_INVALID, HistoryEntry, HistoryRange, HoldingsHistory, HoldingsInput, Page,
    PageEntry, PageInput, RANGE_TOO_LARGE, ReadError,
};

fn h_e(ot: &str, oid: &str, a: &str, k: &str, purp: &str, dir: &str, amt: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(ot)),
        ("ownerId", Json::str(oid)),
        ("assetId", Json::str(a)),
        ("kind", Json::str(k)),
        ("purpose", Json::str(purp)),
        ("direction", Json::str(dir)),
        ("amount", Json::str(amt)),
    ])
}
fn h_p(key: &str, module: &str, reason: &str, meta: Json, entries: Vec<Json>) -> Json {
    Json::obj([
        ("idempotency", Json::str(key)),
        ("module", Json::str(module)),
        ("reason", Json::str(reason)),
        ("meta", meta),
        ("entries", Json::Array(entries)),
    ])
}
fn h_dep(rail: &str, rref: &str, u: &str, a: &str, amt: &str) -> Json {
    h_p(
        &format!("deposit:{rail}:{rref}"),
        "ledger",
        "deposit.credited",
        Json::obj([("rail", Json::str(rail)), ("railRef", Json::str(rref))]),
        vec![
            h_e(
                "treasury",
                &format!("rail:{rail}"),
                a,
                "available",
                "",
                "credit",
                amt,
            ),
            h_e("user", u, a, "available", "", "debit", amt),
        ],
    )
}
fn h_tx(k: &str, m: &str, r: &str, u: &str, a: &str, amt: &str, udir: &str) -> Json {
    let tdir = if udir == "debit" { "credit" } else { "debit" };
    h_p(
        k,
        m,
        r,
        Json::Object(Vec::new()),
        vec![
            h_e("user", u, a, "available", "", udir, amt),
            h_e(
                "treasury",
                "rail:crypto-native",
                a,
                "available",
                "",
                tdir,
                amt,
            ),
        ],
    )
}
fn build_history_book(name: &str) -> Vec<Json> {
    match name {
        "history" => vec![
            h_tx(
                "hist-deposit-1",
                "bank",
                "bank.transfer.in",
                "11111111-1111-4111-8111-111111111111",
                "USDT",
                "100.123456789012345678",
                "debit",
            ),
            h_tx(
                "hist-spend-1",
                "trade",
                "trade.fill",
                "11111111-1111-4111-8111-111111111111",
                "USDT",
                "25.5",
                "credit",
            ),
            h_tx(
                "hist-refund-1",
                "bank",
                "bank.transfer.in",
                "11111111-1111-4111-8111-111111111111",
                "USDT",
                "0.000000000000000001",
                "debit",
            ),
            h_tx(
                "hist-stranger-1",
                "bank",
                "bank.transfer.in",
                "22222222-2222-4222-8222-222222222222",
                "USDT",
                "999",
                "debit",
            ),
            h_tx(
                "hist-stranger-2",
                "trade",
                "trade.fill",
                "22222222-2222-4222-8222-222222222222",
                "USDT",
                "9",
                "credit",
            ),
            h_tx(
                "hist-quiet-open",
                "bank",
                "bank.transfer.in",
                "33333333-3333-4333-8333-333333333333",
                "USDT",
                "1",
                "debit",
            ),
        ],
        "page" => vec![
            h_tx(
                "pg-usdt-1",
                "bank",
                "bank.transfer.in",
                "71111111-1111-4111-8111-111111111111",
                "USDT",
                "1",
                "debit",
            ),
            h_tx(
                "pg-usd-1",
                "bank",
                "bank.transfer.in",
                "71111111-1111-4111-8111-111111111111",
                "USD",
                "2",
                "debit",
            ),
            h_tx(
                "pg-usdt-2",
                "bank",
                "bank.transfer.in",
                "71111111-1111-4111-8111-111111111111",
                "USDT",
                "3",
                "debit",
            ),
            h_tx(
                "pg-other-1",
                "bank",
                "bank.transfer.in",
                "72222222-2222-4222-8222-222222222222",
                "USDT",
                "999",
                "debit",
            ),
        ],
        "orderIds" => vec![
            h_dep(
                "crypto-native",
                "oid-taker-usdt",
                "81111111-1111-4111-8111-111111111111",
                "USDT",
                "5000",
            ),
            h_dep(
                "crypto-native",
                "oid-maker-btc",
                "82222222-2222-4222-8222-222222222222",
                "BTC",
                "5",
            ),
            h_dep(
                "crypto-native",
                "oid-self-usdt",
                "83333333-3333-4333-8333-333333333333",
                "USDT",
                "2000",
            ),
            h_dep(
                "crypto-native",
                "oid-self-btc",
                "83333333-3333-4333-8333-333333333333",
                "BTC",
                "2",
            ),
            h_p(
                "order.hold:d1111111-1111-4111-8111-d11111111111",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d1111111-1111-4111-8111-d11111111111"))]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "1000",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d1111111-1111-4111-8111-d11111111111",
                        "debit",
                        "1000",
                    ),
                ],
            ),
            h_p(
                "order.hold.amend:d1111111-1111-4111-8111-d11111111111:1",
                "trade",
                "order.hold.amend",
                Json::obj([
                    ("orderId", Json::str("d1111111-1111-4111-8111-d11111111111")),
                    ("sequence", Json::int(1)),
                ]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "500",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d1111111-1111-4111-8111-d11111111111",
                        "debit",
                        "500",
                    ),
                ],
            ),
            h_p(
                "order.hold:d2222222-2222-4222-8222-d22222222222",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d2222222-2222-4222-8222-d22222222222"))]),
                vec![
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "BTC",
                        "hold",
                        "order:d2222222-2222-4222-8222-d22222222222",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_p(
                "order.hold:d3333333-3333-4333-8333-d33333333333",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d3333333-3333-4333-8333-d33333333333"))]),
                vec![
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "BTC",
                        "hold",
                        "order:d3333333-3333-4333-8333-d33333333333",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_p(
                "trade.fill:oid-fill-1",
                "trade",
                "trade.fill",
                Json::obj([
                    ("fillId", Json::str("oid-fill-1")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(20)),
                    (
                        "makerOrderId",
                        Json::str("d2222222-2222-4222-8222-d22222222222"),
                    ),
                    (
                        "takerOrderId",
                        Json::str("d1111111-1111-4111-8111-d11111111111"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d1111111-1111-4111-8111-d11111111111",
                        "credit",
                        "600",
                    ),
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "599.4",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.6",
                    ),
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "BTC",
                        "hold",
                        "order:d2222222-2222-4222-8222-d22222222222",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.998",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.002",
                    ),
                ],
            ),
            h_p(
                "trade.fill:oid-fill-2",
                "trade",
                "trade.fill",
                Json::obj([
                    ("fillId", Json::str("oid-fill-2")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(20)),
                    (
                        "makerOrderId",
                        Json::str("d3333333-3333-4333-8333-d33333333333"),
                    ),
                    (
                        "takerOrderId",
                        Json::str("d1111111-1111-4111-8111-d11111111111"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d1111111-1111-4111-8111-d11111111111",
                        "credit",
                        "620",
                    ),
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "619.38",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.62",
                    ),
                    h_e(
                        "user",
                        "82222222-2222-4222-8222-222222222222",
                        "BTC",
                        "hold",
                        "order:d3333333-3333-4333-8333-d33333333333",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.998",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.002",
                    ),
                ],
            ),
            h_p(
                "order.release:d1111111-1111-4111-8111-d11111111111:0",
                "trade",
                "order.hold.released",
                Json::obj([("orderId", Json::str("d1111111-1111-4111-8111-d11111111111"))]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d1111111-1111-4111-8111-d11111111111",
                        "credit",
                        "280",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "280",
                    ),
                ],
            ),
            h_p(
                "mm.seed.fund:oid-seed-btc:BTC",
                "trade",
                "mm.seed.funded",
                Json::obj([
                    ("seedId", Json::str("oid-seed-btc")),
                    ("rail", Json::str("mm-seed")),
                ]),
                vec![
                    h_e(
                        "treasury",
                        "rail:mm-seed",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "3",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "3",
                    ),
                ],
            ),
            h_p(
                "order.hold:d4444444-4444-4444-8444-d44444444444",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d4444444-4444-4444-8444-d44444444444"))]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "700",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d4444444-4444-4444-8444-d44444444444",
                        "debit",
                        "700",
                    ),
                ],
            ),
            h_p(
                "order.hold.mm:mm-side-1",
                "trade",
                "order.hold.mm",
                Json::obj([
                    ("orderId", Json::str("mm-side-1")),
                    ("house", Json::str("market-maker")),
                ]),
                vec![
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:mm-side-1",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_p(
                "trade.fill.mm-maker:oid-mm-fill",
                "trade",
                "trade.fill.mm_maker",
                Json::obj([
                    ("fillId", Json::str("oid-mm-fill")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(20)),
                    ("makerOrderId", Json::str("mm-side-1")),
                    (
                        "takerOrderId",
                        Json::str("d4444444-4444-4444-8444-d44444444444"),
                    ),
                    ("house", Json::str("market-maker")),
                ]),
                vec![
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:d4444444-4444-4444-8444-d44444444444",
                        "credit",
                        "700",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "699.3",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.7",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:mm-side-1",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "81111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.998",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.002",
                    ),
                ],
            ),
            h_p(
                "order.hold:d5555555-5555-4555-8555-d55555555555",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d5555555-5555-4555-8555-d55555555555"))]),
                vec![
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "900",
                    ),
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "USDT",
                        "hold",
                        "order:d5555555-5555-4555-8555-d55555555555",
                        "debit",
                        "900",
                    ),
                ],
            ),
            h_p(
                "order.hold:d6666666-6666-4666-8666-d66666666666",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d6666666-6666-4666-8666-d66666666666"))]),
                vec![
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "BTC",
                        "hold",
                        "order:d6666666-6666-4666-8666-d66666666666",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_p(
                "trade.fill:oid-self-fill",
                "trade",
                "trade.fill",
                Json::obj([
                    ("fillId", Json::str("oid-self-fill")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(20)),
                    (
                        "makerOrderId",
                        Json::str("d6666666-6666-4666-8666-d66666666666"),
                    ),
                    (
                        "takerOrderId",
                        Json::str("d5555555-5555-4555-8555-d55555555555"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "USDT",
                        "hold",
                        "order:d5555555-5555-4555-8555-d55555555555",
                        "credit",
                        "900",
                    ),
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "899.1",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.9",
                    ),
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "BTC",
                        "hold",
                        "order:d6666666-6666-4666-8666-d66666666666",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "83333333-3333-4333-8333-333333333333",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.998",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.002",
                    ),
                ],
            ),
            h_dep(
                "crypto-native",
                "oid-free-usdt",
                "84444444-4444-4444-8444-444444444444",
                "USDT",
                "500",
            ),
            h_dep(
                "crypto-native",
                "oid-free-maker-btc",
                "85555555-5555-4555-8555-555555555555",
                "BTC",
                "1",
            ),
            h_p(
                "order.hold:d7777777-7777-4777-8777-d77777777777",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d7777777-7777-4777-8777-d77777777777"))]),
                vec![
                    h_e(
                        "user",
                        "84444444-4444-4444-8444-444444444444",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "400",
                    ),
                    h_e(
                        "user",
                        "84444444-4444-4444-8444-444444444444",
                        "USDT",
                        "hold",
                        "order:d7777777-7777-4777-8777-d77777777777",
                        "debit",
                        "400",
                    ),
                ],
            ),
            h_p(
                "order.hold:d8888888-8888-4888-8888-d88888888888",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d8888888-8888-4888-8888-d88888888888"))]),
                vec![
                    h_e(
                        "user",
                        "85555555-5555-4555-8555-555555555555",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "85555555-5555-4555-8555-555555555555",
                        "BTC",
                        "hold",
                        "order:d8888888-8888-4888-8888-d88888888888",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_p(
                "trade.fill:oid-free-fill",
                "trade",
                "trade.fill",
                Json::obj([
                    ("fillId", Json::str("oid-free-fill")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(0)),
                    ("takerFeeBps", Json::int(0)),
                    (
                        "makerOrderId",
                        Json::str("d8888888-8888-4888-8888-d88888888888"),
                    ),
                    (
                        "takerOrderId",
                        Json::str("d7777777-7777-4777-8777-d77777777777"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "84444444-4444-4444-8444-444444444444",
                        "USDT",
                        "hold",
                        "order:d7777777-7777-4777-8777-d77777777777",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "user",
                        "85555555-5555-4555-8555-555555555555",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "300",
                    ),
                    h_e(
                        "user",
                        "85555555-5555-4555-8555-555555555555",
                        "BTC",
                        "hold",
                        "order:d8888888-8888-4888-8888-d88888888888",
                        "credit",
                        "0.5",
                    ),
                    h_e(
                        "user",
                        "84444444-4444-4444-8444-444444444444",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.5",
                    ),
                ],
            ),
            h_dep(
                "crypto-native",
                "oid-bb-fee",
                "87777777-7777-4777-8777-777777777777",
                "USDT",
                "300",
            ),
            h_p(
                "fee:trade:oid-bb-fee",
                "trade",
                "fee.charged",
                Json::obj([("mode", Json::str("asset"))]),
                vec![
                    h_e(
                        "user",
                        "87777777-7777-4777-8777-777777777777",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "300",
                    ),
                ],
            ),
            h_p(
                "token.fee.sweep:buyback:oid-bb:trade:USDT",
                "token",
                "token.fee.swept",
                Json::obj([
                    ("windowId", Json::str("buyback:oid-bb")),
                    ("sourceModule", Json::str("trade")),
                ]),
                vec![
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "300",
                    ),
                ],
            ),
            h_p(
                "order.hold.buyback:oid-bb-order",
                "trade",
                "order.hold.buyback",
                Json::obj([
                    ("orderId", Json::str("oid-bb-order")),
                    ("house", Json::str("buyback")),
                ]),
                vec![
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "hold",
                        "order:oid-bb-order",
                        "debit",
                        "300",
                    ),
                ],
            ),
            h_dep(
                "crypto-native",
                "oid-bb-maker-btc",
                "86666666-6666-4666-8666-666666666666",
                "BTC",
                "1",
            ),
            h_p(
                "order.hold:d9999999-9999-4999-8999-d99999999999",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("d9999999-9999-4999-8999-d99999999999"))]),
                vec![
                    h_e(
                        "user",
                        "86666666-6666-4666-8666-666666666666",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "86666666-6666-4666-8666-666666666666",
                        "BTC",
                        "hold",
                        "order:d9999999-9999-4999-8999-d99999999999",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_p(
                "trade.fill.buyback:oid-bb-fill",
                "trade",
                "trade.fill.buyback",
                Json::obj([
                    ("fillId", Json::str("oid-bb-fill")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(0)),
                    (
                        "makerOrderId",
                        Json::str("d9999999-9999-4999-8999-d99999999999"),
                    ),
                    ("takerOrderId", Json::str("oid-bb-order")),
                    ("house", Json::str("buyback")),
                ]),
                vec![
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "hold",
                        "order:oid-bb-order",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "user",
                        "86666666-6666-4666-8666-666666666666",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "299.7",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.3",
                    ),
                    h_e(
                        "user",
                        "86666666-6666-4666-8666-666666666666",
                        "BTC",
                        "hold",
                        "order:d9999999-9999-4999-8999-d99999999999",
                        "credit",
                        "0.5",
                    ),
                    h_e(
                        "house",
                        "rewards-engine",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.5",
                    ),
                ],
            ),
        ],
        "holdings" => vec![
            h_dep(
                "crypto-native",
                "hh-usdt",
                "91111111-1111-4111-8111-111111111111",
                "USDT",
                "1000",
            ),
            h_dep(
                "crypto-native",
                "hh-btc",
                "92222222-2222-4222-8222-222222222222",
                "BTC",
                "1",
            ),
            h_p(
                "order.hold:e1111111-1111-4111-8111-e11111111111",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("e1111111-1111-4111-8111-e11111111111"))]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "700",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:e1111111-1111-4111-8111-e11111111111",
                        "debit",
                        "700",
                    ),
                ],
            ),
            h_p(
                "order.hold:e2222222-2222-4222-8222-e22222222222",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("e2222222-2222-4222-8222-e22222222222"))]),
                vec![
                    h_e(
                        "user",
                        "92222222-2222-4222-8222-222222222222",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.01",
                    ),
                    h_e(
                        "user",
                        "92222222-2222-4222-8222-222222222222",
                        "BTC",
                        "hold",
                        "order:e2222222-2222-4222-8222-e22222222222",
                        "debit",
                        "0.01",
                    ),
                ],
            ),
            h_p(
                "trade.fill:hh-fill-1",
                "trade",
                "trade.fill",
                Json::obj([
                    ("fillId", Json::str("hh-fill-1")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(20)),
                    (
                        "makerOrderId",
                        Json::str("e2222222-2222-4222-8222-e22222222222"),
                    ),
                    (
                        "takerOrderId",
                        Json::str("e1111111-1111-4111-8111-e11111111111"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:e1111111-1111-4111-8111-e11111111111",
                        "credit",
                        "600",
                    ),
                    h_e(
                        "user",
                        "92222222-2222-4222-8222-222222222222",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "599.4",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.6",
                    ),
                    h_e(
                        "user",
                        "92222222-2222-4222-8222-222222222222",
                        "BTC",
                        "hold",
                        "order:e2222222-2222-4222-8222-e22222222222",
                        "credit",
                        "0.01",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.00998",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.00002",
                    ),
                ],
            ),
            h_p(
                "order.release:e1111111-1111-4111-8111-e11111111111:0",
                "trade",
                "order.hold.released",
                Json::obj([("orderId", Json::str("e1111111-1111-4111-8111-e11111111111"))]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "hold",
                        "order:e1111111-1111-4111-8111-e11111111111",
                        "credit",
                        "100",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "100",
                    ),
                ],
            ),
            h_p(
                "withdraw.hold:hh-w-settled",
                "ledger",
                "withdraw.held",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    ("withdrawalId", Json::str("hh-w-settled")),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.003",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "hold",
                        "withdraw:hh-w-settled",
                        "debit",
                        "0.003",
                    ),
                ],
            ),
            h_p(
                "withdraw.settle:hh-w-settled",
                "ledger",
                "withdraw.settled",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    ("withdrawalId", Json::str("hh-w-settled")),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "hold",
                        "withdraw:hh-w-settled",
                        "credit",
                        "0.003",
                    ),
                    h_e(
                        "treasury",
                        "rail:crypto-native",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.003",
                    ),
                ],
            ),
            h_p(
                "withdraw.hold:hh-w-reversed",
                "ledger",
                "withdraw.held",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    ("withdrawalId", Json::str("hh-w-reversed")),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.002",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "hold",
                        "withdraw:hh-w-reversed",
                        "debit",
                        "0.002",
                    ),
                ],
            ),
            h_p(
                "withdraw.reverse:hh-w-reversed",
                "ledger",
                "withdraw.reversed",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    ("withdrawalId", Json::str("hh-w-reversed")),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "hold",
                        "withdraw:hh-w-reversed",
                        "credit",
                        "0.002",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.002",
                    ),
                ],
            ),
            h_p(
                "withdraw.hold:hh-w-open",
                "ledger",
                "withdraw.held",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    ("withdrawalId", Json::str("hh-w-open")),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "BTC",
                        "hold",
                        "withdraw:hh-w-open",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
        ],
        "holdingsMinute" => vec![
            h_p(
                "bank.transfer.p2p:hh-t-in:0",
                "bank",
                "bank.transfer.manual",
                Json::obj([
                    ("transferId", Json::str("hh-t-in")),
                    ("occurrence", Json::int(0)),
                ]),
                vec![
                    h_e(
                        "user",
                        "92222222-2222-4222-8222-222222222222",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "50",
                    ),
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "50",
                    ),
                ],
            ),
            h_p(
                "bank.transfer.p2p:hh-t-back:0",
                "bank",
                "bank.transfer.manual",
                Json::obj([
                    ("transferId", Json::str("hh-t-back")),
                    ("occurrence", Json::int(0)),
                ]),
                vec![
                    h_e(
                        "user",
                        "91111111-1111-4111-8111-111111111111",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "50",
                    ),
                    h_e(
                        "user",
                        "92222222-2222-4222-8222-222222222222",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "50",
                    ),
                ],
            ),
            h_dep(
                "crypto-native",
                "hh-bb-fee",
                "95555555-5555-4555-8555-555555555555",
                "USDT",
                "300",
            ),
            h_p(
                "fee:trade:hh-bb-fee",
                "trade",
                "fee.charged",
                Json::obj([("mode", Json::str("asset"))]),
                vec![
                    h_e(
                        "user",
                        "95555555-5555-4555-8555-555555555555",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "300",
                    ),
                ],
            ),
            h_p(
                "token.fee.sweep:buyback:hh-bb:trade:USDT",
                "token",
                "token.fee.swept",
                Json::obj([
                    ("windowId", Json::str("buyback:hh-bb")),
                    ("sourceModule", Json::str("trade")),
                ]),
                vec![
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "300",
                    ),
                ],
            ),
            h_p(
                "order.hold.buyback:hh-bb-order",
                "trade",
                "order.hold.buyback",
                Json::obj([
                    ("orderId", Json::str("hh-bb-order")),
                    ("house", Json::str("buyback")),
                ]),
                vec![
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "hold",
                        "order:hh-bb-order",
                        "debit",
                        "300",
                    ),
                ],
            ),
            h_dep(
                "crypto-native",
                "hh-bb-btc",
                "94444444-4444-4444-8444-444444444444",
                "BTC",
                "1",
            ),
            h_p(
                "order.hold:e3333333-3333-4333-8333-e33333333333",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("e3333333-3333-4333-8333-e33333333333"))]),
                vec![
                    h_e(
                        "user",
                        "94444444-4444-4444-8444-444444444444",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.5",
                    ),
                    h_e(
                        "user",
                        "94444444-4444-4444-8444-444444444444",
                        "BTC",
                        "hold",
                        "order:e3333333-3333-4333-8333-e33333333333",
                        "debit",
                        "0.5",
                    ),
                ],
            ),
            h_p(
                "trade.fill.buyback:hh-bb-fill",
                "trade",
                "trade.fill.buyback",
                Json::obj([
                    ("fillId", Json::str("hh-bb-fill")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(10)),
                    ("takerFeeBps", Json::int(0)),
                    (
                        "makerOrderId",
                        Json::str("e3333333-3333-4333-8333-e33333333333"),
                    ),
                    ("takerOrderId", Json::str("hh-bb-order")),
                    ("house", Json::str("buyback")),
                ]),
                vec![
                    h_e(
                        "house",
                        "rewards-engine",
                        "USDT",
                        "hold",
                        "order:hh-bb-order",
                        "credit",
                        "300",
                    ),
                    h_e(
                        "user",
                        "94444444-4444-4444-8444-444444444444",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "299.7",
                    ),
                    h_e(
                        "house",
                        "fees:trade",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "0.3",
                    ),
                    h_e(
                        "user",
                        "94444444-4444-4444-8444-444444444444",
                        "BTC",
                        "hold",
                        "order:e3333333-3333-4333-8333-e33333333333",
                        "credit",
                        "0.5",
                    ),
                    h_e(
                        "house",
                        "rewards-engine",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.5",
                    ),
                ],
            ),
        ],
        "rails" => vec![
            h_dep(
                "crypto-native",
                "r1",
                "74444444-4444-4444-8444-444444444444",
                "USDT",
                "1",
            ),
            h_dep(
                "bank-crypto-ledger",
                "r2",
                "74444444-4444-4444-8444-444444444444",
                "USDT",
                "1",
            ),
            h_dep(
                "local-test",
                "r2b",
                "74444444-4444-4444-8444-444444444444",
                "USDT",
                "1",
            ),
            h_dep(
                "not-a-known-rail",
                "r3",
                "74444444-4444-4444-8444-444444444444",
                "USDT",
                "1",
            ),
            h_p(
                "rail-nonstring",
                "ledger",
                "deposit.credited",
                Json::obj([
                    ("rail", Json::obj([("x", Json::int(1))])),
                    ("secret", Json::str("must-not-leak")),
                ]),
                vec![
                    h_e(
                        "treasury",
                        "rail:crypto-native",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "1",
                    ),
                    h_e(
                        "user",
                        "74444444-4444-4444-8444-444444444444",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "1",
                    ),
                ],
            ),
            h_tx(
                "rail-none",
                "bank",
                "bank.transfer.in",
                "74444444-4444-4444-8444-444444444444",
                "USDT",
                "1",
                "debit",
            ),
        ],
        "products" => vec![
            h_p(
                "mm.seed.fund:product-btc:BTC",
                "trade",
                "mm.seed.funded",
                Json::obj([
                    ("seedId", Json::str("product-btc")),
                    ("rail", Json::str("mm-seed")),
                ]),
                vec![
                    h_e(
                        "treasury",
                        "rail:mm-seed",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "10",
                    ),
                ],
            ),
            h_dep(
                "crypto-native",
                "product-u",
                "75555555-5555-4555-8555-555555555555",
                "USDT",
                "100",
            ),
            h_p(
                "order.hold:product-taker-desk",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("product-taker-desk"))]),
                vec![
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "hold",
                        "order:product-taker-desk",
                        "debit",
                        "10",
                    ),
                ],
            ),
            h_p(
                "order.hold.mm:product-maker-desk",
                "trade",
                "order.hold.mm",
                Json::obj([
                    ("orderId", Json::str("product-maker-desk")),
                    ("house", Json::str("market-maker")),
                ]),
                vec![
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:product-maker-desk",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
            h_p(
                "trade.fill.mm-maker:product-fill-desk",
                "trade",
                "trade.fill.mm_maker",
                Json::obj([
                    ("fillId", Json::str("product-fill-desk")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(0)),
                    ("takerFeeBps", Json::int(0)),
                    ("makerOrderId", Json::str("product-maker-desk")),
                    ("takerOrderId", Json::str("product-taker-desk")),
                    ("house", Json::str("market-maker")),
                ]),
                vec![
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "hold",
                        "order:product-taker-desk",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:product-maker-desk",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
            h_p(
                "order.hold:product-taker-convert",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("product-taker-convert"))]),
                vec![
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "hold",
                        "order:product-taker-convert",
                        "debit",
                        "10",
                    ),
                ],
            ),
            h_p(
                "order.hold.mm:product-maker-convert",
                "trade",
                "order.hold.mm",
                Json::obj([
                    ("orderId", Json::str("product-maker-convert")),
                    ("house", Json::str("market-maker")),
                ]),
                vec![
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:product-maker-convert",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
            h_p(
                "trade.fill.mm-maker:product-fill-convert",
                "trade",
                "trade.fill.mm_maker",
                Json::obj([
                    ("fillId", Json::str("product-fill-convert")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(0)),
                    ("takerFeeBps", Json::int(0)),
                    ("makerOrderId", Json::str("product-maker-convert")),
                    ("takerOrderId", Json::str("product-taker-convert")),
                    ("house", Json::str("market-maker")),
                    ("product", Json::str("convert")),
                ]),
                vec![
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "hold",
                        "order:product-taker-convert",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:product-maker-convert",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
            h_p(
                "order.hold:product-taker-odd",
                "trade",
                "order.hold",
                Json::obj([("orderId", Json::str("product-taker-odd"))]),
                vec![
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "hold",
                        "order:product-taker-odd",
                        "debit",
                        "10",
                    ),
                ],
            ),
            h_p(
                "order.hold.mm:product-maker-odd",
                "trade",
                "order.hold.mm",
                Json::obj([
                    ("orderId", Json::str("product-maker-odd")),
                    ("house", Json::str("market-maker")),
                ]),
                vec![
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "available",
                        "",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:product-maker-odd",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
            h_p(
                "trade.fill.mm-maker:product-fill-odd",
                "trade",
                "trade.fill.mm_maker",
                Json::obj([
                    ("fillId", Json::str("product-fill-odd")),
                    ("takerSide", Json::str("buy")),
                    ("makerFeeBps", Json::int(0)),
                    ("takerFeeBps", Json::int(0)),
                    ("makerOrderId", Json::str("product-maker-odd")),
                    ("takerOrderId", Json::str("product-taker-odd")),
                    ("house", Json::str("market-maker")),
                    ("product", Json::str("not-a-known-product")),
                ]),
                vec![
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "USDT",
                        "hold",
                        "order:product-taker-odd",
                        "credit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "10",
                    ),
                    h_e(
                        "house",
                        "market-maker",
                        "BTC",
                        "hold",
                        "order:product-maker-odd",
                        "credit",
                        "0.001",
                    ),
                    h_e(
                        "user",
                        "75555555-5555-4555-8555-555555555555",
                        "BTC",
                        "available",
                        "",
                        "debit",
                        "0.001",
                    ),
                ],
            ),
        ],
        "withdrawals" => vec![
            h_dep(
                "crypto-native",
                "wd-dep",
                "76666666-6666-4666-8666-666666666666",
                "USDT",
                "50",
            ),
            h_p(
                "withdraw.hold:7a7a7a7a-0000-4000-8000-000000000001:0",
                "ledger",
                "withdraw.held",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    (
                        "withdrawalId",
                        Json::str("7a7a7a7a-0000-4000-8000-000000000001:0"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "76666666-6666-4666-8666-666666666666",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "5",
                    ),
                    h_e(
                        "user",
                        "76666666-6666-4666-8666-666666666666",
                        "USDT",
                        "hold",
                        "withdraw:7a7a7a7a-0000-4000-8000-000000000001:0",
                        "debit",
                        "5",
                    ),
                ],
            ),
            h_p(
                "withdraw.reverse:7a7a7a7a-0000-4000-8000-000000000001:0",
                "ledger",
                "withdraw.reversed",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    (
                        "withdrawalId",
                        Json::str("7a7a7a7a-0000-4000-8000-000000000001:0"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "76666666-6666-4666-8666-666666666666",
                        "USDT",
                        "hold",
                        "withdraw:7a7a7a7a-0000-4000-8000-000000000001:0",
                        "credit",
                        "5",
                    ),
                    h_e(
                        "user",
                        "76666666-6666-4666-8666-666666666666",
                        "USDT",
                        "available",
                        "",
                        "debit",
                        "5",
                    ),
                ],
            ),
            h_p(
                "withdraw.hold:7a7a7a7a-0000-4000-8000-000000000001:1",
                "ledger",
                "withdraw.held",
                Json::obj([
                    ("rail", Json::str("crypto-native")),
                    (
                        "withdrawalId",
                        Json::str("7a7a7a7a-0000-4000-8000-000000000001:1"),
                    ),
                ]),
                vec![
                    h_e(
                        "user",
                        "76666666-6666-4666-8666-666666666666",
                        "USDT",
                        "available",
                        "",
                        "credit",
                        "5",
                    ),
                    h_e(
                        "user",
                        "76666666-6666-4666-8666-666666666666",
                        "USDT",
                        "hold",
                        "withdraw:7a7a7a7a-0000-4000-8000-000000000001:1",
                        "debit",
                        "5",
                    ),
                ],
            ),
        ],
        other => panic!("no book {other}"),
    }
}

fn s(v: &Json, k: &str) -> String {
    match v.get(k) {
        Some(Json::String(t)) => t.clone(),
        other => panic!("{k}: {other:?}"),
    }
}

fn amt(text: &str) -> Amount {
    parse_amount(text).unwrap()
}

fn migrated() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

fn post(c: &mut Client, p: &Json) {
    let mut tx = c.transaction().unwrap();
    let key = s(p, "idempotency");
    let meta = p.get("meta").unwrap().compact();
    let tx_id: String = tx
        .query_one(
            "INSERT INTO ledger.ledger_tx (idempotency_key, module, reason, meta, hash, previous_hash)
             VALUES ($1, $2, $3, $4::text::jsonb, 'book:' || $1, NULL) RETURNING id::text",
            &[&key, &s(p, "module"), &s(p, "reason"), &meta],
        )
        .unwrap()
        .get(0);
    let Some(Json::Array(entries)) = p.get("entries") else {
        panic!("{key}: no entries")
    };
    for e in entries {
        let ident = [
            s(e, "ownerType"),
            s(e, "ownerId"),
            s(e, "assetId"),
            s(e, "kind"),
            s(e, "purpose"),
        ];
        tx.execute(
            "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind, purpose)
             VALUES ($1::text::ledger.owner_type, $2, $3, $4::text::ledger.account_kind, $5) ON CONFLICT DO NOTHING",
            &[&ident[0], &ident[1], &ident[2], &ident[3], &ident[4]],
        )
        .unwrap();
        let row = tx
            .query_one(
                "UPDATE ledger.accounts
                    SET balance = balance + (CASE WHEN $6 = 'debit' THEN 1 ELSE -1 END) * $7::text::numeric
                  WHERE owner_type = $1::text::ledger.owner_type AND owner_id = $2 AND asset_id = $3
                    AND kind = $4::text::ledger.account_kind AND purpose = $5
              RETURNING id::text, balance::text",
                &[
                    &ident[0],
                    &ident[1],
                    &ident[2],
                    &ident[3],
                    &ident[4],
                    &s(e, "direction"),
                    &s(e, "amount"),
                ],
            )
            .unwrap();
        let (account_id, after): (String, String) = (row.get(0), row.get(1));
        tx.execute(
            "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
             VALUES ($1::text::uuid, $2::text::uuid, $3, $4::text::ledger.direction, $5::text::numeric, $6::text::numeric)",
            &[&tx_id, &account_id, &ident[2], &s(e, "direction"), &s(e, "amount"), &after],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(3));
}

fn book(db: &TestDb, name: &str) {
    let posts = build_history_book(name);
    let mut c = db.client();
    for p in &posts {
        post(&mut c, p);
    }
}

/// `disableBalanceTrigger`: the raw fixtures below are one-sided on purpose (they test the cap and the order, not the
/// balance, which `journal-immutable.db.test.ts` holds).
fn balance_trigger_off(db: &TestDb) {
    db.client()
        .batch_execute(
            "ALTER TABLE ledger.ledger_entries DISABLE TRIGGER ledger_entries_tx_must_balance",
        )
        .unwrap();
}

fn posted_ms(db: &TestDb, key: &str) -> i64 {
    db.client()
        .query_one(
            "SELECT floor(extract(epoch FROM posted_at) * 1000)::bigint FROM ledger.ledger_tx WHERE idempotency_key = $1",
            &[&key],
        )
        .unwrap()
        .get(0)
}

fn available(owner: &str, asset: &str) -> AccountRef {
    AccountRef {
        owner_type: "user".to_owned(),
        owner_id: owner.to_owned(),
        asset_id: asset.to_owned(),
        kind: "available".to_owned(),
        purpose: None,
    }
}

fn window(from: i64, to: i64) -> HistoryRange {
    HistoryRange {
        from: Instant(from),
        to: Instant(to),
    }
}

fn read(store: &Store, account: &AccountRef, range: HistoryRange) -> Vec<HistoryEntry> {
    history::history(store, account, range).unwrap()
}

fn amounts(entries: &[HistoryEntry]) -> Vec<String> {
    entries.iter().map(|e| format_amount(e.amount)).collect()
}

fn code_of(e: ReadError) -> &'static str {
    match e {
        ReadError::Refused { code, .. } => code,
        ReadError::Store(s) => panic!("the database failed: {s:?}"),
    }
}

struct Doors {
    door: LedgerDoor,
    signers: Vec<(String, ServiceSigner)>,
}

fn pkcs8(seed: &[u8; 32]) -> String {
    let mut der = vec![
        0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04,
        0x20,
    ];
    der.extend_from_slice(seed);
    URL_SAFE_NO_PAD.encode(der)
}

fn doors(db: &TestDb) -> Doors {
    let services = ["svc-bank", "svc-tax", "svc-trade"];
    let seeds: Vec<[u8; 32]> = services
        .iter()
        .map(|svc| Sha256::digest(format!("history-pg:{svc}")).into())
        .collect();
    let keyring: Vec<KeyringEntry> = services
        .iter()
        .zip(&seeds)
        .map(|(svc, seed)| KeyringEntry {
            kid: format!("{svc}.a"),
            svc: (*svc).to_owned(),
            use_: "s2s".to_owned(),
            x: URL_SAFE_NO_PAD.encode(
                ed25519_dalek::SigningKey::from_bytes(seed)
                    .verifying_key()
                    .as_bytes(),
            ),
        })
        .collect();
    let signers = services
        .iter()
        .zip(&seeds)
        .map(|(svc, seed)| {
            (
                (*svc).to_owned(),
                ServiceSigner::new(svc, &format!("{svc}.a"), &pkcs8(seed), &keyring).unwrap(),
            )
        })
        .collect();
    let door = LedgerDoor::new(DoorConfig {
        internal_secret: "placeholder-history-test-internal-secret".to_owned(),
        body_bind: BodyBind::Require,
        keys: Some(Keys {
            verifier: ServiceVerifier::new("svc-ledger", &keyring, system_seconds).unwrap(),
            mode: Mode::Keypair,
        }),
        tokens: TokenConfig {
            secret: "placeholder-history-test-token-secret-long".to_owned(),
            issuer: "intafaced".to_owned(),
            audience: "intafaced.api".to_owned(),
            key_id: None,
            verify_only: Vec::new(),
        },
        clock: system_seconds,
        store: db.store(),
        service_name: "svc-ledger".to_owned(),
        bus: std::sync::Arc::new(svc_ledger::freeze::MemoryBus::default()),
        approvals: Box::new(svc_ledger::approval::Unwired),
        clock_skew_bound_ms: None,
        now_ms: system_ms,
        log: Logger::new("info", Box::new(std::io::sink())),
        reconcile_statement_timeout_ms: svc_ledger::reconcile::DEFAULT_STATEMENT_TIMEOUT_MS,
        reconciliation_evaluation_settle_seconds:
            svc_ledger::ops_reads::RECONCILIATION_EVALUATION_SETTLE_SECONDS,
        posting: support::idle_posting(),
        reconciliation_sources: std::sync::Arc::new(svc_ledger::controls::sources::Unset),
    })
    .unwrap();
    Doors { door, signers }
}

impl Doors {
    fn send(&self, service: &str, door: &str, body: &Json) -> (u16, Json) {
        let path = format!("/trpc/{door}");
        let text = body.compact();
        let signer = &self.signers.iter().find(|(s, _)| s == service).unwrap().1;
        let mut headers = signer
            .headers(
                "svc-ledger",
                "POST",
                &path,
                &text,
                &SignedContext {
                    content_type: Some("application/json".to_owned()),
                    ..SignedContext::default()
                },
            )
            .unwrap();
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let r = self.door.handle_as(
            &Request {
                method: "POST",
                url: &path,
                headers: &headers,
                body: &text,
            },
            "req-1",
        );
        (r.status, json::parse(&r.body).unwrap())
    }
}

fn obj(pairs: &[(&str, Json)]) -> Json {
    Json::Object(
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

const SPENDER: &str = "11111111-1111-4111-8111-111111111111";
const STRANGER: &str = "22222222-2222-4222-8222-222222222222";

fn spender() -> Option<(TestDb, Store, HistoryRange)> {
    let db = migrated()?;
    book(&db, "history");
    let wide = window(
        posted_ms(&db, "hist-deposit-1") - 60_000,
        posted_ms(&db, "hist-refund-1") + 60_000,
    );
    let store = db.store();
    Some((db, store, wide))
}

#[test]
fn history_never_leaks_another_accounts_movements() {
    let Some((_db, store, wide)) = spender() else {
        return;
    };
    let shown = amounts(&read(&store, &available(SPENDER, "USDT"), wide));
    assert!(
        !shown.contains(&"999".to_owned()) && !shown.contains(&"9".to_owned()),
        "{shown:?}"
    );
    assert_eq!(read(&store, &available(STRANGER, "USDT"), wide).len(), 2);
    store.end();
}

fn bulk_entries(db: &TestDb, user: &str, count: i32) {
    let mut c = db.client();
    let id: String = c
        .query_one(
            "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind, purpose)
             VALUES ('user', $1, 'USDT', 'available', '')
             ON CONFLICT (owner_type, owner_id, asset_id, kind, purpose) DO UPDATE SET owner_id = EXCLUDED.owner_id
             RETURNING id::text",
            &[&user],
        )
        .unwrap()
        .get(0);
    c.execute(
        "INSERT INTO ledger.ledger_tx (id, idempotency_key, module, reason, meta, posted_at, hash, previous_hash)
         SELECT gen_random_uuid(), 'bulk-' || $1 || '-' || i, 'bank', 'bank.transfer.in', '{}'::jsonb,
                timestamptz '2026-05-01T00:00:00Z' + (i * interval '1 second'), 'bulk-hash-' || i, NULL
           FROM generate_series(1, $2::int) AS i",
        &[&user, &count],
    )
    .unwrap();
    c.execute(
        "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
         SELECT t.id, $1::text::uuid, 'USDT', 'debit', 1::numeric, 1::numeric
           FROM ledger.ledger_tx t
          WHERE t.idempotency_key LIKE $2
            AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entries e WHERE e.tx_id = t.id)",
        &[&id, &format!("bulk-{user}-%")],
    )
    .unwrap();
}

fn bulk_window() -> HistoryRange {
    window(
        service_kit::time::v8_date_parse("2026-04-01T00:00:00Z").unwrap(),
        service_kit::time::v8_date_parse("2026-06-01T00:00:00Z").unwrap(),
    )
}

#[test]
fn history_refuses_one_row_past_the_cap_and_a_narrower_window_answers() {
    let Some(db) = migrated() else { return };
    balance_trigger_off(&db);
    let user = "66666666-6666-4666-8666-666666666666";
    bulk_entries(&db, user, i32::try_from(HISTORY_MAX_ENTRIES + 1).unwrap());
    let store = db.store();
    let refused = history::history(&store, &available(user, "USDT"), bulk_window()).unwrap_err();
    let ReadError::Refused { code, message } = refused else {
        panic!()
    };
    assert_eq!(code, RANGE_TOO_LARGE);
    assert!(
        message.contains(
            "between 2026-04-01T00:00:00.000Z and 2026-06-01T00:00:00.000Z exceeds 10000 entries"
        ),
        "{message}"
    );
    let (status, body) = doors(&db).send(
        "svc-bank",
        "history",
        &obj(&[
            (
                "account",
                obj(&[
                    ("ownerType", Json::str("user")),
                    ("ownerId", Json::str(user)),
                    ("assetId", Json::str("USDT")),
                    ("kind", Json::str("available")),
                ]),
            ),
            ("from", Json::str("2026-04-01T00:00:00Z")),
            ("to", Json::str("2026-06-01T00:00:00Z")),
        ]),
    );
    assert_eq!(
        (status, s(&body, "code")),
        (400, RANGE_TOO_LARGE.to_owned())
    );
    let half = window(
        service_kit::time::v8_date_parse("2026-05-01T00:00:00Z").unwrap(),
        service_kit::time::v8_date_parse("2026-05-01T01:00:00Z").unwrap(),
    );
    let some = read(&store, &available(user, "USDT"), half).len();
    assert!(some > 0 && some <= HISTORY_MAX_ENTRIES, "{some}");
    store.end();
}

const PAGER: &str = "71111111-1111-4111-8111-111111111111";
const OTHER: &str = "72222222-2222-4222-8222-222222222222";
const RAILER: &str = "74444444-4444-4444-8444-444444444444";
fn scope(owner: &str, limit: i64) -> PageInput {
    PageInput {
        owner_type: "user".to_owned(),
        owner_id: owner.to_owned(),
        kind: "available".to_owned(),
        purpose: None,
        asset_id: None,
        limit,
        cursor: None,
    }
}

fn page(store: &Store, input: &PageInput) -> Page {
    history::history_page(store, input).unwrap()
}

fn pager() -> Option<(TestDb, Store, i64, Vec<String>)> {
    let db = migrated()?;
    balance_trigger_off(&db);
    book(&db, "page");
    let tied_at = system_ms() + 60_000;
    let mut c = db.client();
    let account: String = c
        .query_one(
            "SELECT id::text FROM ledger.accounts WHERE owner_id = $1 AND asset_id = 'USDT' AND kind = 'available'",
            &[&PAGER],
        )
        .unwrap()
        .get(0);
    c.execute(
        "INSERT INTO ledger.ledger_tx (id, idempotency_key, module, reason, meta, posted_at, hash, previous_hash)
         SELECT gen_random_uuid(), 'tied-key-' || i, 'bank', 'bank.tied', '{}'::jsonb,
                timestamptz 'epoch' + $1::bigint * interval '1 millisecond', 'tied-hash-' || i, NULL
           FROM generate_series(1, 7) AS i",
        &[&tied_at],
    )
    .unwrap();
    c.execute(
        "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
         SELECT t.id, $1::text::uuid, 'USDT', 'debit', 1::numeric, 1::numeric
           FROM ledger.ledger_tx t WHERE t.idempotency_key LIKE 'tied-key-%' ORDER BY t.idempotency_key",
        &[&account],
    )
    .unwrap();
    let tied = c
        .query(
            "SELECT e.tx_id::text FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id
              WHERE t.idempotency_key LIKE 'tied-key-%' ORDER BY e.id",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    let store = db.store();
    Some((db, store, tied_at, tied))
}

#[test]
fn page_a_forged_cursor_cannot_read_another_account() {
    let Some((db, store, ..)) = pager() else {
        return;
    };
    let other: String = db
        .client()
        .query_one(
            "SELECT e.id::text FROM ledger.ledger_entries e JOIN ledger.accounts a ON a.id = e.account_id
              WHERE a.owner_id = $1 AND a.asset_id = 'USDT' LIMIT 1",
            &[&OTHER],
        )
        .unwrap()
        .get(0);
    let forged = history::encode_cursor(&(other.parse::<i64>().unwrap() + 1000).to_string());
    let p = page(
        &store,
        &PageInput {
            cursor: Some(forged),
            ..scope(PAGER, 200)
        },
    );
    assert_eq!(p.entries.len(), 10);
    assert!(
        !p.entries
            .iter()
            .any(|e| format_amount(e.entry.amount) == "999")
    );
    store.end();
}

#[test]
fn page_returns_entry_ids_and_an_allow_listed_rail_only() {
    let Some(db) = migrated() else { return };
    book(&db, "rails");
    let store = db.store();
    let p = page(&store, &scope(RAILER, 200));
    assert_eq!(p.entries.len(), 6);
    let db_ids: Vec<String> = db
        .client()
        .query(
            "SELECT e.id::text FROM ledger.ledger_entries e JOIN ledger.accounts a ON a.id = e.account_id
              WHERE a.owner_id = $1 AND a.kind = 'available' ORDER BY e.id DESC",
            &[&RAILER],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    let ids: Vec<String> = p.entries.iter().map(|e| e.entry_id.clone()).collect();
    assert_eq!(ids, db_ids);
    assert!(
        ids.iter()
            .all(|id| !id.starts_with('0') && id.bytes().all(|b| b.is_ascii_digit()))
    );
    let rails: Vec<Option<&str>> = p.entries.iter().rev().map(|e| e.rail.as_deref()).collect();
    assert_eq!(
        rails,
        [
            Some("crypto-native"),
            Some("bank-crypto-ledger"),
            Some("local-test"),
            None,
            None,
            None
        ]
    );
    let (status, wire) = doors(&db).send(
        "svc-bank",
        "historyPage",
        &obj(&[
            ("ownerType", Json::str("user")),
            ("ownerId", Json::str(RAILER)),
            ("kind", Json::str("available")),
            ("limit", Json::int(200)),
        ]),
    );
    assert_eq!(status, 200);
    let wire = wire.compact();
    assert!(
        !wire.contains("must-not-leak") && !wire.contains("not-a-known-rail"),
        "{wire}"
    );
    let first = page(&store, &scope(RAILER, 2));
    let resumed = page(
        &store,
        &PageInput {
            cursor: Some(history::encode_cursor(&first.entries[1].entry_id)),
            ..scope(RAILER, 200)
        },
    );
    let resumed_ids: Vec<String> = resumed.entries.iter().map(|e| e.entry_id.clone()).collect();
    assert_eq!(resumed_ids, ids[2..]);
    store.end();
}

mod oid {
    pub const TAKER: &str = "81111111-1111-4111-8111-111111111111";
    pub const MAKER: &str = "82222222-2222-4222-8222-222222222222";
    pub const FREE: &str = "84444444-4444-4444-8444-444444444444";
    pub const FREE_MAKER: &str = "85555555-5555-4555-8555-555555555555";
    pub const TAKER_ORDER: &str = "d1111111-1111-4111-8111-d11111111111";
}

fn orders() -> Option<(TestDb, Store)> {
    let db = migrated()?;
    book(&db, "orderIds");
    let store = db.store();
    Some((db, store))
}

fn lines(store: &Store, owner: &str) -> Vec<PageEntry> {
    page(store, &scope(owner, 200)).entries
}

fn hold_lines(store: &Store, owner: &str, order: &str) -> Vec<PageEntry> {
    page(
        store,
        &PageInput {
            kind: "hold".to_owned(),
            purpose: Some(format!("order:{order}")),
            ..scope(owner, 200)
        },
    )
    .entries
}

fn by_reason(entries: &[PageEntry], reason: &str) -> Vec<PageEntry> {
    entries
        .iter()
        .filter(|e| e.entry.reason == reason)
        .cloned()
        .collect()
}

#[test]
fn a_fills_receiving_line_names_its_own_fee_and_every_other_line_none() {
    let Some((_db, store)) = orders() else { return };
    let taker = lines(&store, oid::TAKER);
    let fills = by_reason(&taker, "trade.fill");
    assert_eq!(
        fills.iter().map(|f| f.fee).collect::<Vec<_>>(),
        [Some(amt("0.002")); 2]
    );
    assert_eq!(
        fills.iter().map(|f| f.entry.amount).collect::<Vec<_>>(),
        [amt("0.998"); 2]
    );
    let mut maker: Vec<Option<Amount>> = by_reason(&lines(&store, oid::MAKER), "trade.fill")
        .iter()
        .map(|f| f.fee)
        .collect();
    maker.sort_unstable();
    assert_eq!(maker, [Some(amt("0.6")), Some(amt("0.62"))]);
    let mm = by_reason(&taker, "trade.fill.mm_maker");
    assert_eq!(
        (mm[0].entry.amount, mm[0].fee),
        (amt("0.998"), Some(amt("0.002")))
    );
    let free = by_reason(&lines(&store, oid::FREE), "trade.fill");
    assert_eq!(
        (free[0].asset_id.as_str(), free[0].entry.amount, free[0].fee),
        ("BTC", amt("0.5"), Some(Amount::ZERO))
    );
    let free_maker = by_reason(&lines(&store, oid::FREE_MAKER), "trade.fill");
    assert_eq!(
        (
            free_maker[0].asset_id.as_str(),
            free_maker[0].entry.amount,
            free_maker[0].fee
        ),
        ("USDT", amt("300"), Some(Amount::ZERO))
    );
    assert!(
        taker
            .iter()
            .filter(|e| !e.entry.reason.starts_with("trade.fill"))
            .all(|e| e.fee.is_none())
    );
    let hold = hold_lines(&store, oid::TAKER, oid::TAKER_ORDER);
    assert!(hold.iter().any(|e| e.entry.reason == "trade.fill"));
    assert!(hold.iter().all(|e| e.fee.is_none()));
    store.end();
}

const H_TAKER: &str = "91111111-1111-4111-8111-111111111111";
const H_MAKER: &str = "92222222-2222-4222-8222-222222222222";
const DAY_MS: i64 = 86_400_000;

fn day_before() -> i64 {
    (system_ms() / DAY_MS) * DAY_MS - DAY_MS
}

fn holdings_book() -> Option<(TestDb, Store)> {
    let db = migrated()?;
    book(&db, "holdings");
    let left = 60_000 - system_ms() % 60_000;
    if left < 10_000 {
        std::thread::sleep(std::time::Duration::from_millis(
            u64::try_from(left + 50).unwrap(),
        ));
    }
    book(&db, "holdingsMinute");
    let store = db.store();
    Some((db, store))
}

fn ask(owner: &str, from: i64, bucket_seconds: i64) -> HoldingsInput {
    HoldingsInput {
        owner_type: "user".to_owned(),
        owner_id: owner.to_owned(),
        from: Instant(from),
        bucket_seconds,
    }
}

fn holdings(store: &Store, owner: &str) -> HoldingsHistory {
    history::holdings_history(
        store,
        &ask(owner, day_before(), 60),
        HOLDINGS_HISTORY_MAX_ROWS,
    )
    .unwrap()
}

fn net_of(read: &HoldingsHistory, asset: &str) -> Amount {
    read.movements
        .iter()
        .filter(|m| m.asset_id == asset)
        .map(|m| m.inflow - m.outflow)
        .sum()
}

fn held_of(read: &HoldingsHistory, asset: &str) -> Amount {
    read.holdings
        .iter()
        .find(|h| h.asset_id == asset)
        .map_or(Amount::ZERO, |h| h.amount)
}

fn flows(read: &HoldingsHistory, asset: &str, reason: &str) -> Vec<[String; 3]> {
    read.movements
        .iter()
        .filter(|m| m.asset_id == asset && m.reason == reason)
        .map(|m| {
            [
                format_amount(m.inflow),
                format_amount(m.outflow),
                format_amount(m.fee),
            ]
        })
        .collect()
}

#[test]
fn holdings_are_every_account_of_the_owner_locks_included_and_replay_to_nothing() {
    let Some((db, store)) = holdings_book() else {
        return;
    };
    let got = holdings(&store, H_TAKER);
    for asset in ["USDT", "BTC"] {
        let sum: String = db
            .client()
            .query_one(
                "SELECT COALESCE(SUM(balance), 0)::text FROM ledger.accounts WHERE owner_type = 'user' AND owner_id = $1 AND asset_id = $2",
                &[&H_TAKER, &asset],
            )
            .unwrap()
            .get(0);
        assert_eq!(held_of(&got, asset), amt(&sum), "{asset}");
    }
    assert_eq!(format_amount(held_of(&got, "BTC")), "0.00698");
    assert_eq!(format_amount(held_of(&got, "USDT")), "400");
    let maker = holdings(&store, H_MAKER);
    for asset in ["USDT", "BTC"] {
        assert_eq!(
            held_of(&got, asset) - net_of(&got, asset),
            Amount::ZERO,
            "{asset}"
        );
        assert_eq!(
            held_of(&maker, asset) - net_of(&maker, asset),
            Amount::ZERO,
            "{asset}"
        );
    }
    store.end();
}

#[test]
fn holdings_leave_out_moves_between_the_owners_own_accounts() {
    let Some((_db, store)) = holdings_book() else {
        return;
    };
    let got = holdings(&store, H_TAKER);
    let reasons: Vec<String> = got
        .movements
        .iter()
        .map(|m| format!("{} {}", m.asset_id, m.reason))
        .collect();
    for internal in [
        "USDT order.hold",
        "USDT order.hold.released",
        "BTC withdraw.held",
        "BTC withdraw.reversed",
    ] {
        assert!(!reasons.contains(&internal.to_owned()), "{internal}");
    }
    let deposits: Vec<String> = got
        .movements
        .iter()
        .filter(|m| {
            m.asset_id == "USDT"
                && m.module != "trade"
                && m.inflow > Amount::ZERO
                && m.outflow == Amount::ZERO
        })
        .map(|m| format_amount(m.inflow))
        .collect();
    assert_eq!(deposits, ["1000"]);
    let row = |a: &str, b: &str, c: &str| [a.to_owned(), b.to_owned(), c.to_owned()];
    assert_eq!(flows(&got, "USDT", "trade.fill"), [row("0", "600", "0")]);
    assert_eq!(
        flows(&got, "BTC", "trade.fill"),
        [row("0.00998", "0", "0.00002")]
    );
    assert_eq!(
        flows(&got, "BTC", "withdraw.settled"),
        [row("0", "0.003", "0")]
    );
    assert_eq!(
        flows(&got, "USDT", "bank.transfer.manual"),
        [row("50", "50", "0")]
    );
    store.end();
}

#[test]
fn holdings_refuse_more_rows_than_they_may_carry() {
    let Some((_db, store)) = holdings_book() else {
        return;
    };
    let count = holdings(&store, H_TAKER).movements.len();
    assert!(history::holdings_history(&store, &ask(H_TAKER, day_before(), 60), count).is_ok());
    let refused =
        history::holdings_history(&store, &ask(H_TAKER, day_before(), 60), count - 1).unwrap_err();
    assert_eq!(code_of(refused), HOLDINGS_TOO_LARGE);
    store.end();
}

fn holdings_ask(owner: &str, from: &str, bucket: i64) -> Json {
    obj(&[
        ("ownerType", Json::str("user")),
        ("ownerId", Json::str(owner)),
        ("from", Json::str(from)),
        ("bucketSeconds", Json::int(bucket)),
    ])
}

#[test]
fn the_holdings_door_refuses_a_caller_it_does_not_list_and_a_window_or_owner_it_cannot_answer() {
    let Some(db) = migrated() else { return };
    let d = doors(&db);
    let user = "81111111-1111-4111-8111-111111111111";
    let ok = "2026-10-01T00:00:00.000Z";
    let (status, body) = d.send("svc-tax", "holdingsHistory", &holdings_ask(user, ok, 3_600));
    assert_eq!(
        (status, s(&body, "code")),
        (403, "ledger.caller_forbidden".to_owned())
    );
    let (status, body) = d.send(
        "svc-bank",
        "holdingsHistory",
        &holdings_ask(user, "2026-10-01T00:30:00.000Z", 3_600),
    );
    assert_eq!(
        (status, s(&body, "code")),
        (400, HOLDINGS_WINDOW_INVALID.to_owned())
    );
    assert_eq!(
        d.send("svc-bank", "holdingsHistory", &holdings_ask(user, ok, 120))
            .0,
        400
    );
    let house = obj(&[
        ("ownerType", Json::str("house")),
        ("ownerId", Json::str("fees:trade")),
        ("from", Json::str(ok)),
        ("bucketSeconds", Json::int(3_600)),
    ]);
    assert_eq!(d.send("svc-bank", "holdingsHistory", &house).0, 400);
    let (status, body) = d.send(
        "svc-bank",
        "holdingsHistory",
        &holdings_ask(user, ok, 3_600),
    );
    assert_eq!(status, 200, "{body:?}");
    assert_eq!(body.get("holdings"), Some(&Json::Array(Vec::new())));
    assert_eq!(body.get("movements"), Some(&Json::Array(Vec::new())));
    db.store().end();
}

#[test]
fn the_holdings_door_answers_svc_bank_with_decimal_strings_and_iso_bucket_starts() {
    let Some((db, store)) = holdings_book() else {
        return;
    };
    let from = Instant(day_before()).iso();
    let (status, wire) = doors(&db).send(
        "svc-bank",
        "holdingsHistory",
        &holdings_ask(H_TAKER, &from, 60),
    );
    assert_eq!(status, 200, "{wire:?}");
    let Json::Object(fields) = &wire else {
        panic!()
    };
    let keys: Vec<&str> = fields.iter().map(|(k, _)| k.as_str()).collect();
    assert_eq!(
        keys,
        ["asOf", "from", "bucketSeconds", "holdings", "movements"]
    );
    assert_eq!(s(&wire, "from"), from);
    assert_eq!(wire.get("bucketSeconds"), Some(&Json::int(60)));
    assert!(service_kit::time::v8_date_parse(&s(&wire, "asOf")).is_some());
    let decimal = |t: &str| {
        let (whole, frac) = t.split_once('.').unwrap_or((t, "1"));
        !whole.is_empty()
            && whole.bytes().all(|b| b.is_ascii_digit())
            && (1..=18).contains(&frac.len())
            && frac.bytes().all(|b| b.is_ascii_digit())
    };
    let Some(Json::Array(held)) = wire.get("holdings") else {
        panic!()
    };
    assert_eq!(
        held.iter()
            .map(|h| (s(h, "assetId"), s(h, "amount")))
            .collect::<Vec<_>>(),
        [
            ("BTC".to_owned(), "0.00698".to_owned()),
            ("USDT".to_owned(), "400".to_owned())
        ]
    );
    let Some(Json::Array(moved)) = wire.get("movements") else {
        panic!()
    };
    assert!(!moved.is_empty());
    for m in moved {
        assert!(s(m, "bucketStart").ends_with(":00.000Z"), "{m:?}");
        for k in ["inflow", "outflow", "fee"] {
            assert!(decimal(&s(m, k)), "{k} {m:?}");
        }
    }
    let direct = holdings(&store, H_TAKER);
    assert_eq!(moved.len(), direct.movements.len());
    store.end();
}

#[test]
fn page_leaves_the_old_history_as_it_was() {
    let Some((db, store, ..)) = pager() else {
        return;
    };
    let entries = read(
        &store,
        &available(PAGER, "USDT"),
        window(
            service_kit::time::v8_date_parse("2026-01-01T00:00:00Z").unwrap(),
            service_kit::time::v8_date_parse("2099-01-01T00:00:00Z").unwrap(),
        ),
    );
    assert_eq!(entries.len(), 9);
    let times: Vec<i64> = entries.iter().map(|e| e.posted_at.0).collect();
    let mut sorted = times.clone();
    sorted.sort_unstable();
    assert_eq!(times, sorted);
    let (status, body) = doors(&db).send(
        "svc-bank",
        "history",
        &obj(&[
            (
                "account",
                obj(&[
                    ("ownerType", Json::str("user")),
                    ("ownerId", Json::str(PAGER)),
                    ("assetId", Json::str("USDT")),
                    ("kind", Json::str("available")),
                ]),
            ),
            ("from", Json::str("2026-01-01T00:00:00Z")),
            ("to", Json::str("2026-02-01T00:00:00Z")),
            ("cursor", Json::str("x")),
        ]),
    );
    assert_eq!(
        (status, s(&body, "code")),
        (400, history::PAGE_SOCKET.to_owned())
    );
    assert!(s(&body, "message").contains("socket"));
    store.end();
}

#[test]
fn history_includes_a_movement_at_exactly_from_and_excludes_one_at_exactly_to() {
    let Some((db, store, _)) = spender() else {
        return;
    };
    let (deposited, spent) = (
        posted_ms(&db, "hist-deposit-1"),
        posted_ms(&db, "hist-spend-1"),
    );
    let first = read(
        &store,
        &available(SPENDER, "USDT"),
        window(deposited, spent),
    );
    assert_eq!(amounts(&first), ["100.123456789012345678"]);
    assert_eq!(
        read(
            &store,
            &available(SPENDER, "USDT"),
            window(deposited - 60_000, deposited)
        ),
        []
    );
    store.end();
}

#[test]
fn page_walks_newest_first_across_a_boundary_inside_equal_timestamps() {
    let Some((_db, store, tied_at, tied)) = pager() else {
        return;
    };
    let all = page(&store, &scope(PAGER, 200));
    assert_eq!(all.entries.len(), 10);
    assert_eq!(all.next_cursor, None);
    let (seen, pages) = walk(&store, &scope(PAGER, 3), 3);
    assert_eq!(pages, 4);
    assert_eq!(tx_ids(&seen), tx_ids(&all.entries));
    assert_eq!(tx_ids(&seen).into_iter().collect::<BTreeSet<_>>().len(), 10);
    let times: Vec<i64> = seen.iter().map(|e| e.entry.posted_at.0).collect();
    let mut newest_first = times.clone();
    newest_first.sort_unstable_by(|a, b| b.cmp(a));
    assert_eq!(times, newest_first);
    let shown_tied: Vec<String> = seen
        .iter()
        .filter(|e| e.entry.posted_at.0 == tied_at)
        .map(|e| e.entry.tx_id.clone())
        .collect();
    assert_eq!(shown_tied, tied.into_iter().rev().collect::<Vec<_>>());
    store.end();
}

#[test]
fn page_refuses_garbage_cursors_with_a_typed_error() {
    let Some((db, store, ..)) = pager() else {
        return;
    };
    let bad = [
        "not-a-cursor!".to_owned(),
        URL_SAFE_NO_PAD.encode("v2.abc"),
        URL_SAFE_NO_PAD.encode("v1.1.1"),
        URL_SAFE_NO_PAD.encode("v2.1'; DROP TABLE accounts;--"),
        URL_SAFE_NO_PAD.encode("v2.99999999999999999999"),
    ];
    for cursor in &bad {
        let refused = history::history_page(
            &store,
            &PageInput {
                cursor: Some(cursor.clone()),
                ..scope(PAGER, 50)
            },
        );
        assert_eq!(code_of(refused.unwrap_err()), CURSOR_INVALID, "{cursor}");
    }
    let (status, body) = doors(&db).send(
        "svc-trade",
        "historyPage",
        &obj(&[
            ("ownerType", Json::str("user")),
            ("ownerId", Json::str(PAGER)),
            ("kind", Json::str("available")),
            ("cursor", Json::str(&bad[1])),
        ]),
    );
    assert_eq!((status, s(&body, "code")), (400, CURSOR_INVALID.to_owned()));
    store.end();
}

fn walk(store: &Store, base: &PageInput, limit: i64) -> (Vec<PageEntry>, usize) {
    let mut seen = Vec::new();
    let mut cursor = None;
    let mut pages = 0;
    loop {
        let p = page(
            store,
            &PageInput {
                limit,
                cursor: cursor.clone(),
                ..base.clone()
            },
        );
        seen.extend(p.entries);
        pages += 1;
        cursor = p.next_cursor;
        if cursor.is_none() || pages >= 50 {
            return (seen, pages);
        }
    }
}

fn tx_ids(entries: &[PageEntry]) -> Vec<String> {
    entries.iter().map(|e| e.entry.tx_id.clone()).collect()
}

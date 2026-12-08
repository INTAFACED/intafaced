//! What svc-dex's environment loads its owner values as: a blank one is unset, never a number, and a malformed one
//! refuses to boot. It carries `env-internal-book-fee-blank.test.ts` (#4877: a whitespace fee read as 0 bps published
//! a quote; blank now loads as unset and the enabled internal book refuses in `venues_for`, while an explicit 0 still
//! quotes at 0 bps), `env-clob-fee-blank-refuse-closed.test.ts`, `env-quote-depth-refuse-closed.test.ts` and
//! `env-quote-max-age-refuse-closed.test.ts`, each through `env::load` as the binary boots.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::Arc;

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use svc_dex::env::{self, DexEnv};
use svc_dex::quote::set::{INTERNAL_BOOK_FEE_UNSET, venues_for};

/// svc-dex's environment as the TypeScript tests stubbed it (`NODE_ENV=test`, an edge secret), plus `overrides`.
fn load_with(overrides: &[(&str, &str)]) -> Result<DexEnv, String> {
    let mut source: BTreeMap<String, String> = [
        ("NODE_ENV", "test"),
        ("EDGE_PRINCIPAL_SECRET", "ssssssssssssssssssssssssssssssss"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in overrides {
        source.insert((*k).to_owned(), (*v).to_owned());
    }
    env::load(&source).map_err(|e| e.message)
}

/// No venue is read here: building the set never fetches.
struct NoWire;

impl Fetch for NoWire {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        panic!("building the venue set fetched {}", req.url)
    }
}

/// `venueEnv(fee, enabled)`: the loaded fee and switch, with freshness 2000 and depth 50 published and no other venue.
fn venue_env(loaded: &DexEnv) -> DexEnv {
    let mut e = loaded.clone();
    e.quote_max_age_ms = Some(2_000);
    e.dex_quote_depth = Some(50);
    e.external_venues = Vec::new();
    e
}

fn fetch() -> Arc<dyn Fetch> {
    Arc::new(NoWire)
}

// ── env-internal-book-fee-blank.test.ts (#4877) ─────────────────────────────────────────────────────────────────────

#[test]
fn a_blank_internal_book_fee_stays_unset_so_the_quote_refuses() {
    for raw in ["   ", ""] {
        let e = load_with(&[("DEX_INTERNAL_BOOK_FEE_BPS", raw)]).unwrap();
        assert_eq!(e.internal_book_fee_bps, None, "{raw:?} is unset, not 0");
        assert!(e.internal_book_enabled);
        let refused = venues_for(&venue_env(&e), None, &fetch(), "ROW")
            .err()
            .unwrap_or_else(|| panic!("{raw:?}: the enabled internal book quoted with no fee"));
        assert_eq!(refused.code, INTERNAL_BOOK_FEE_UNSET);
        assert_eq!(refused.trpc, "SERVICE_UNAVAILABLE");
    }
}

#[test]
fn an_explicit_internal_book_fee_loads_and_zero_quotes_at_zero() {
    let zero = load_with(&[("DEX_INTERNAL_BOOK_FEE_BPS", "0")]).unwrap();
    assert_eq!(zero.internal_book_fee_bps, Some(0));
    let venues = venues_for(&venue_env(&zero), None, &fetch(), "ROW").unwrap();
    let ids: Vec<&str> = venues.iter().map(|v| v.id()).collect();
    assert_eq!(ids, ["internal-book"]);
    assert_eq!(venues[0].fee_bps(), 0);

    let explicit = load_with(&[("DEX_INTERNAL_BOOK_FEE_BPS", "20")]).unwrap();
    assert_eq!(explicit.internal_book_fee_bps, Some(20));
    let padded = load_with(&[("DEX_INTERNAL_BOOK_FEE_BPS", "  15  ")]).unwrap();
    assert_eq!(padded.internal_book_fee_bps, Some(15));
}

// ── env-clob-fee-blank-refuse-closed.test.ts ────────────────────────────────────────────────────────────────────────

#[test]
fn a_blank_clob_fee_beside_a_settlement_cost_refuses_to_boot() {
    for (fee, cost) in [("   ", "1.25"), ("", "1.25"), ("\t", "0")] {
        let err = load_with(&[
            ("DEX_CLOB_FEE_BPS", fee),
            ("DEX_CLOB_SETTLEMENT_COST", cost),
        ])
        .err()
        .unwrap_or_else(|| panic!("fee {fee:?} with cost {cost}: loaded a 0 bps schedule"));
        assert!(err.contains("DEX_CLOB_FEE_BPS"), "{err}");
    }
}

#[test]
fn an_explicit_clob_fee_still_loads() {
    let explicit = load_with(&[
        ("DEX_CLOB_FEE_BPS", "10"),
        ("DEX_CLOB_SETTLEMENT_COST", "0"),
    ])
    .unwrap();
    assert_eq!(explicit.clob_fee_bps, Some(10));
    assert_eq!(explicit.clob_settlement_cost.as_deref(), Some("0"));
    let zero = load_with(&[("DEX_CLOB_FEE_BPS", "0"), ("DEX_CLOB_SETTLEMENT_COST", "0")]).unwrap();
    assert_eq!(zero.clob_fee_bps, Some(0));
}

// ── env-quote-depth-refuse-closed.test.ts ───────────────────────────────────────────────────────────────────────────

#[test]
fn a_blank_quote_depth_is_unpublished_and_a_bad_one_refuses_to_boot() {
    assert_eq!(
        load_with(&[]).unwrap().dex_quote_depth,
        None,
        "unset is not 50"
    );
    let blank = load_with(&[("DEX_QUOTE_DEPTH", "   ")]).unwrap();
    assert_eq!(blank.dex_quote_depth, None, "whitespace is not 50");
    for raw in ["garbage", "0"] {
        let err = load_with(&[("DEX_QUOTE_DEPTH", raw)])
            .err()
            .unwrap_or_else(|| panic!("DEX_QUOTE_DEPTH={raw:?} loaded"));
        assert!(err.contains("DEX_QUOTE_DEPTH"), "{err}");
    }
    // The owner's explicit 50 is his.
    assert_eq!(
        load_with(&[("DEX_QUOTE_DEPTH", "50")])
            .unwrap()
            .dex_quote_depth,
        Some(50)
    );
    // env.ts: `.min(1)`, inclusive.
    assert_eq!(
        load_with(&[("DEX_QUOTE_DEPTH", "1")])
            .unwrap()
            .dex_quote_depth,
        Some(1)
    );
}

// ── env-quote-max-age-refuse-closed.test.ts ─────────────────────────────────────────────────────────────────────────

#[test]
fn a_blank_quote_max_age_is_unpublished_and_a_bad_one_refuses_to_boot() {
    assert_eq!(
        load_with(&[]).unwrap().quote_max_age_ms,
        None,
        "unset is not 2000"
    );
    let blank = load_with(&[("QUOTE_MAX_AGE_MS", "   ")]).unwrap();
    assert_eq!(blank.quote_max_age_ms, None, "whitespace is not 2000");
    for raw in ["garbage", "99"] {
        let err = load_with(&[("QUOTE_MAX_AGE_MS", raw)])
            .err()
            .unwrap_or_else(|| panic!("QUOTE_MAX_AGE_MS={raw:?} loaded"));
        assert!(err.contains("QUOTE_MAX_AGE_MS"), "{err}");
    }
    assert_eq!(
        load_with(&[("QUOTE_MAX_AGE_MS", "2000")])
            .unwrap()
            .quote_max_age_ms,
        Some(2_000)
    );
    // env.ts: `.min(100)`, inclusive: the published floor itself loads.
    assert_eq!(
        load_with(&[("QUOTE_MAX_AGE_MS", "100")])
            .unwrap()
            .quote_max_age_ms,
        Some(100)
    );
}

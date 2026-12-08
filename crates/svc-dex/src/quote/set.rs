//! The venue set (`quote/venue-set.ts`): built per request from the caller's screened region. The on-chain CLOB only
//! when both its cost knobs are set; the internal book (custodial, and disclosed as such) only with its fee; then the
//! operator's external venues. No quote freshness published: no venue.

use std::sync::Arc;

use service_kit::http::Fetch;

use super::venue::{External, Indexer, Matching, Venue};
use crate::env::DexEnv;
use crate::error::Refusal;

pub const INTERNAL_BOOK_FEE_UNSET: &str = "dex.internal_book_fee_unset";

/// `InternalBookFeeUnconfiguredError`, as the router sends it: the code leads a message that already leads with it.
fn fee_unset() -> Refusal {
    Refusal::new(
        "SERVICE_UNAVAILABLE",
        INTERNAL_BOOK_FEE_UNSET,
        "dex.internal_book_fee_unset — DEX_INTERNAL_BOOK_FEE_BPS must be set when DEX_INTERNAL_BOOK_ENABLED. A default 20 invents the user cost. Internal book is custodial.",
    )
}

/// `venuesFor(env, region)`. The CLOB costs were checked at boot (`clob_costs`).
pub fn venues_for(
    env: &DexEnv,
    clob: Option<(i64, service_kit::money::Amount)>,
    fetch: &Arc<dyn Fetch>,
    region: &str,
) -> Result<Vec<Box<dyn Venue>>, Refusal> {
    if env.internal_book_enabled && env.internal_book_fee_bps.is_none() {
        return Err(fee_unset());
    }
    let Some(max_age) = env.quote_max_age_ms.filter(|m| (100..=30_000).contains(m)) else {
        return Ok(Vec::new());
    };
    let mut venues: Vec<Box<dyn Venue>> = Vec::new();
    if let Some((fee_bps, settlement_cost)) = clob {
        venues.push(Box::new(Indexer {
            fetch: Arc::clone(fetch),
            base_url: env.indexer_url.clone(),
            timeout_ms: max_age,
            fee_bps,
            settlement_cost,
            region: Some(region.to_owned()),
        }));
    }
    if env.internal_book_enabled {
        let Some(fee_bps) = env.internal_book_fee_bps else {
            return Err(fee_unset());
        };
        venues.push(Box::new(Matching {
            fetch: Arc::clone(fetch),
            base_url: env.matching_url.clone(),
            timeout_ms: max_age,
            fee_bps,
        }));
    }
    for config in &env.external_venues {
        venues.push(Box::new(External {
            fetch: Arc::clone(fetch),
            config: config.clone(),
            timeout_ms: max_age,
        }));
    }
    Ok(venues)
}

use std::sync::Arc;

use service_kit::http::Fetch;

use super::venue::{External, Indexer, Venue};
use crate::env::DexEnv;

pub fn venues_for(
    env: &DexEnv,
    clob: Option<(i64, service_kit::money::Amount)>,
    fetch: &Arc<dyn Fetch>,
    region: &str,
) -> Vec<Box<dyn Venue>> {
    let Some(max_age) = env.quote_max_age_ms.filter(|m| (100..=30_000).contains(m)) else {
        return Vec::new();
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
    for config in &env.external_venues {
        venues.push(Box::new(External {
            fetch: Arc::clone(fetch),
            config: config.clone(),
            timeout_ms: max_age,
        }));
    }
    venues
}

use service_kit::metrics::GaugeSample;

use crate::db::Store;
use crate::reconcile::{self, LastVerified};

pub fn reconcile_gauges(last: &LastVerified) -> Vec<GaugeSample> {
    vec![
        GaugeSample {
            name: "ledger_reconcile_last_verified_timestamp_seconds".to_owned(),
            help: "Unix time of the last reconciliation run that proved the book consistent (0 = never).".to_owned(),
            value: last
                .at_ms
                .map_or_else(|| "0".to_owned(), |ms| ms.div_euclid(1000).to_string()),
        },
        GaugeSample {
            name: "ledger_reconcile_last_verified_seq".to_owned(),
            help: "chain_tip seq the last ok reconciliation run covered (0 = never).".to_owned(),
            value: last.seq.clone().unwrap_or_else(|| "0".to_owned()),
        },
    ]
}

pub fn gauges(store: &Store) -> Result<Vec<GaugeSample>, String> {
    reconcile::read_last_verified(store)
        .map(|last| reconcile_gauges(&last))
        .map_err(|e| e.message)
}

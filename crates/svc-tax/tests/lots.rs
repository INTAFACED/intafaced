#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::too_many_arguments,
    reason = "a test: a failure is the point"
)]

use crate::common;

use common::{amt, date};
use svc_tax::lots::{LotMethod, LotMovement, run_lots};
use svc_tax::tax::TAX_LOT_UNDERFLOW;

fn mv(
    asset: &str,
    acquire: bool,
    qty: &str,
    cost: Option<&str>,
    proceeds: Option<&str>,
    tx: &str,
    reason: &str,
    at: &str,
) -> LotMovement {
    LotMovement {
        asset_id: asset.to_owned(),
        acquire,
        qty: amt(qty),
        cost_basis: cost.map(amt),
        proceeds: proceeds.map(amt),
        posted_at: date(at),
        tx_id: tx.to_owned(),
        reason: reason.to_owned(),
    }
}

#[test]
fn a_dispose_beyond_open_lots_is_a_named_underflow() {
    let out = run_lots(
        &[mv(
            "BTC",
            false,
            "1",
            None,
            None,
            "d",
            "trade.fill",
            "2024-01-01T00:00:00.000Z",
        )],
        LotMethod::Fifo,
    );
    assert!(out.lots_closed.is_empty());
    assert!(out.residuals.contains(&TAX_LOT_UNDERFLOW));
    assert_eq!(out.realized, None);
}

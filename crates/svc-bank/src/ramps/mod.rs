//! Slice `ramps` (`PORT.md`): the customer's address book, the on-ramp and add money, and the off-ramp.
//!
//! - `book`: saved withdrawal addresses and everything that guards them (`withdraw-destination.ts`, the address half of
//!   `ramps/customer-ramps.ts`, `address-approval.ts`, `wallet-ownership.ts`, `trusted-devices.ts`, `fraud-list.ts`,
//!   `sanctions-list.ts`, `send-destination.ts`, `withdraw-networks.ts`, `offramp-cooling.ts`), and the desk's fraud
//!   list calls.
//! - `onramp`: the programme, quotes, on-ramps and add money, and their TEST stand-ins (`rails.ts`,
//!   `pay-fiat-adapter.ts`, the quote half of `customer-ramps.ts`, `add-money.ts`, `payin-sim*.ts`, `onramp-sim.ts`,
//!   `ramp-partner-book.ts`, `test-ramp-partner-record.ts`, `ops/ramp-health.ts`, `ramp-metrics.ts`,
//!   `onramp-quotes.ts`), the operator's credit, the pay-in jobs and the TEST pages and record doors.
//! - `offramp`: the customer's off-ramp and withdrawal address (`ramp-service.ts`'s `offramp` and
//!   `setWithdrawDestination`).
//!
//! Money moves only through svc-ledger's recipe door (`deposit`, `withdrawHold`, `withdrawSettle`), never by entries
//! assembled here; with the custodial layer off each of those refuses `bank.no_partner_bank` before svc-ledger is
//! asked, as `custodyGuardedLedger` does.

pub mod book;
pub mod cooling;
pub mod offramp;
pub mod onramp;
pub mod partner_send;
pub mod refs;
pub mod sanctions;

use service_kit::json::Json;
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use crate::db::Store;
use crate::door::Ctx;

#[derive(Debug, Clone, Default)]
pub struct Settings {
    pub ramp_mode: Option<String>,
    pub offramp_cooling_hours: Option<String>,
    pub address_book_cap: Option<String>,
    pub destination_sanctions: Option<String>,
    pub wallet_proof_window_minutes: Option<String>,
    pub wallet_proof_valid_days: Option<String>,
    pub address_approval_link_minutes: Option<String>,
    pub app_env: Option<String>,
    pub node_env: Option<String>,
}

pub struct Wiring {
    pub settings: Settings,
    pub book: book::Wiring,
    pub onramp: onramp::Wiring,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            settings: Settings::default(),
            book: book::Wiring::none(),
            onramp: onramp::Wiring::none(),
        }
    }
}

pub struct Deps<'a> {
    pub store: &'a Store,
    pub ledger: &'a dyn crate::spaces::ports::Ledger,
    pub partner: &'a crate::partner::router::Wiring,
    /// The transfers slice's wiring: the security lock and the operator's approvals.
    pub transfers: &'a crate::transfers::Wiring,
    pub w: &'a Wiring,
    pub now: Instant,
    pub clock: fn() -> Instant,
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    book::answer(d, ctx)
        .or_else(|| onramp::answer(d, ctx))
        .or_else(|| offramp::answer(d, ctx))
        .or_else(|| partner_send::answer(d, ctx))
}

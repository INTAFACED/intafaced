//! svc-dex: the Protocol Plane's front door (§8.6, §17.5). This Rust binary is what compose and the local stack run in
//! place of the TypeScript service (`services/svc-dex`), answering every call byte for byte as it does, about 12x
//! faster at p99 on the same requests (project-state#4572).
//!
//! The same parts as the TypeScript: `quote` (live venues, `quote/`), `routePreview` (`route.rs`), `limitOrder` and the
//! price-trigger book (`order/`), the wallet order session (`auth/`), served through the kit's server (`door.rs`,
//! `main.rs`). It holds no balance and posts nothing; its environment carries no database and no internal service
//! secret. The answers it must give are the TypeScript's own recording, `services/svc-dex/src/wire-replay.golden`
//! (`tests/wire_replay.rs`).

pub mod auth;
pub mod door;
pub mod env;
pub mod error;
pub mod honesty;
pub mod inputs;
pub mod order;
pub mod quote;
pub mod route;

pub use service_kit::{access, edge, http, json, money, server, telemetry, time, trpc, zod};

/// The service this crate mirrors.
pub const SERVICE: &str = "svc-dex";

/// The system clock (`new Date()`).
pub fn now() -> time::Instant {
    time::Instant(quote::venue::now_ms())
}

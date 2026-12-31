//! Test issuer callbacks. Reserve only committed Spending at the test partner.
//! A stored plan survives interruption between partner moves. No provider is enabled by default.
pub(crate) mod backing;
mod journal;
mod life;
mod wire;

pub(crate) use wire::Receiver;

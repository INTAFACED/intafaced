//! Orders (`order/`): `limitOrder` (refused by design: this service places nothing, `limit.rs`), and the price-trigger
//! book (D-limit-dca-02): resting orders signed for the published EIP-712 domain (`signature.rs`), checked
//! (`trigger.rs`), kept in a file beside the process (`book.rs`), and the keeper that watches them (`keeper.rs`). The
//! shipped ports are unwired: no price feed and no chain call.

pub mod book;
pub mod keeper;
pub mod limit;
pub mod math;
pub mod settings;
pub mod signature;
pub mod trigger;

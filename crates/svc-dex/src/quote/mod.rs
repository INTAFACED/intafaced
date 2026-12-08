//! Where prices come from (`quote/`): the venues a quote reads (`venue.rs`), the hide list (`hide_list.rs`), and the
//! quote itself (`service.rs`): fresh books only, no cache, no fallback, a refusal with a code otherwise.

pub mod hide_list;
pub mod service;
pub mod set;
pub mod venue;

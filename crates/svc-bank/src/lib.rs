//! svc-bank: accounts and spaces over the ledger, with transfers, savings, cards, the add-money and send rails, the
//! income sorter, round-ups and pay-yourself.
//!
//! The door (`door`) holds every call and who may make it (held by `tests/guard_grid.rs`), its input check, the timed
//! jobs' doors and the REST doors other services use. Past those checks a call is its slice's (`door::Slice`).
//! `env` is the environment, `errors` the refusals and how the door answers them. The store: `db` (the pool and the
//! schema check), `migrate` (the `bank` schema's migrations), `ready` (`/ready`), `restore_watermark` (svc-ops' restore
//! position), `recovery` (the recovery jobs' lock and pass) and `timers` (what runs on a period); the binary
//! (`main.rs`) puts them together.

pub mod activity;
pub mod automations;
pub mod bills;
pub mod business;
pub mod card_ops_desk;
pub mod cards;
pub mod db;
pub mod door;
pub mod earn;
pub mod env;
pub mod errors;
pub mod errors_table;
pub mod global;
pub mod kyc_gates;
pub mod locks;
pub mod migrate;
pub mod ops_approval;
pub mod ops_desk;
pub mod partner;
pub mod partner_account;
pub mod pay_links;
pub mod ramps;
pub mod ready;
pub mod recovery;
pub mod refines;
pub mod restore_watermark;
pub mod spaces;
pub mod split_pay;
pub mod test_age;
pub mod test_seed;
pub mod timers;
pub mod transfers;

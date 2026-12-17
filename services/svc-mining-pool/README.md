# svc-mining-pool

**Mining pool: share ingest, PPLNS payout planning and epoch payouts.** This service holds no balance: value moves only through svc-ledger.

Mining room reads publish only what the owner set; a blank value refuses with its `mining.*_unset` code. The stratum door opens only when the owner publishes `MINING_STRATUM_LISTEN_PORT`, `MINING_STRATUM_WINDOW_SECONDS` and `MINING_STRATUM_ASSET_ID`; testnet work earns no credit. The probe dials only the published host and port and stores nothing; no mining password is ever returned. A key-signed `POST /submitShare` that fails is never retried against the shared secret (`crates/svc-ledger/CALLER-BINDING.md`).

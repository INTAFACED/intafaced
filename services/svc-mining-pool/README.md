# svc-mining-pool

**Mining pool: share ingest, PPLNS payout planning and epoch payouts.** This service holds no balance: value moves only through svc-ledger.

Signed-in reads for the Mining room (`overview`, `connection`, `probe`) publish only what the owner set. A blank overview, host, port, probe limit or probe timeout refuses with its `mining.*_unset` code. The probe opens a TCP connection to that host and port only and stores nothing. No mining password is returned.

The stratum door opens only when the owner publishes `MINING_STRATUM_LISTEN_PORT`, `MINING_STRATUM_WINDOW_SECONDS` (60 to 2678400; windows count from the Unix epoch) and `MINING_STRATUM_ASSET_ID`; any blank keeps it closed. With no published proof-of-work parameters `mining.authorize` refuses: the door takes only work the pool can check. Testnet work earns no credit.

`POST /submitShare` names the caller from its own service key when `S2S_AUTH_MODE`, `S2S_KEYRING` and the signing pair are set. A key-signed call that fails is refused and never retried against the shared secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.

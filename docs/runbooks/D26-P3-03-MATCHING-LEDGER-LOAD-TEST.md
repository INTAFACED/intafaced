# D26-P3-03 matching and ledger load-test harness

`tooling/scripts/matching-ledger-load-test.mjs` is a fail-closed stub: it sends no HTTP and there is no host, so no load measurement exists; do not present its exit 0 as latency proof or invent a p99. Do not add k6, artillery or autocannon as a money-path dependency.

- Matching rejection is `200` with `accepted: false`, not a 4xx; it posts no ledger transactions, so a matching flood is not a ledger load test.
- Ledger has no user write path; operator `/operator/freeze` and `/operator/reconcile` are not targets; hammering `/health` is not ledger load.
- A measured p99 is not an amendment to doctrine §20 (`< 5ms p99`, Rust-port trigger `>10k/s`); changing §20 is a law edit.

# D26-P3-03 matching and ledger load-test harness

`tooling/scripts/matching-ledger-load-test.mjs` is a fail-closed stub: it sends no HTTP. There is no host, so no load measurement exists; do not present the stub's exit 0 as latency proof or invent a p99.

```bash
LOAD_TEST_ACK=1 node tooling/scripts/matching-ledger-load-test.mjs   # prints loopback targets
node tooling/scripts/matching-ledger-load-test.mjs --self-test
```

Do not add k6, artillery or autocannon as a money-path dependency; no in-repo HTTP generator.

Traps for a future local soak:

- Matching (`svc-matching`) rejection is `200` with `accepted: false`, not a 4xx. Amounts are decimal strings. It posts no ledger transactions, so a matching flood is not a ledger load test.
- Ledger (`svc-ledger`) has no user write path: value moves only through internal `post`. Operator `/operator/freeze` and `/operator/reconcile` are not targets. `/ready` is 503 when frozen. Hammering `/health` is not ledger load.
- A measured p99 is an observation, not an amendment to doctrine §20 (`< 5ms p99` internal match, Rust-port trigger `>10k/s` sustained); changing §20 is a law edit.

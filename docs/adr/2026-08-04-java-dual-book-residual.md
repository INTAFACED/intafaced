# ADR: what the Java dual-book neutering actually guarantees

> Later: custody (OWNER 226). INTAFACED holds no customer money at launch, so this applies when the custodial layer is switched on. Sealed by `2026-08-15-java-vs-ts-money-sot-seal.md`; not re-opened.

Accepted 2026-08-04 (owner decision, D-S-17). Builds on `2026-08-02-adopt-vendored-product-keep-our-ledger.md`.

- The Java balance writes are neutralised by mechanisms of different strength; never describe it as "the Java book is closed".
- No claim about Java runtime safety may cite a source scan. The scan proves what the source says, not what the compose jars (gitignored, stale, not built from scanned source) do. Absent jars mean "runtime UNVERIFIED", not a green tick.
- `decreaseBalance` has no call sites; debits were `setBalance(x.subtract(y))` on managed entities. The "four mutators" seam covers names, not debits.
- Kafka consumers and Spring event listeners are beyond the HTTP 410 door. Delete such sites; do not disable them.
- `admin` has no compose service, so its Grade C 410 doors have never run. Give it the service-level throw or delete the sites.
- Queued recipe redirects (`escrowLock`, `tradeFill`, `withdrawSettle`, `rewardPay`, `deposit`) are not implemented; a throw is a holding position.
- `custody-scan` must open the Java runtime risk surface (money-plane `src/main/java` plus committed classpath jars), fail-closed. The dual-book call-site ratchet stays in `vendor-java-money-scan`.
- The ratchet freezes per file and per rule (`module:file`, `rules: { 'jpa-entity-balance-mutation': N }`). It is not text-exact: within one file and rule, swapping one site for another passes.
- A gate whose walk can be empty fails loudly (exit 1).
- Do not add a jar to make something boot.
- Agents may delete Grade D sites, add service-level throws, implement queued redirects to the money law, and correct jar count, `.gitattributes` and ratchet arithmetic without asking.

## Owner

- Owner only: running `01_wallet_rpc` against real value (its security review is unstarted).
- Owner only: any decision to vendor a prebuilt jar.
- Owner only: retiring the vendored shell, or committing to rebuild its jars in CI.

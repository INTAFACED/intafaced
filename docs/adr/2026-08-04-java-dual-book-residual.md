# ADR: what the Java dual-book neutering actually guarantees

Accepted 2026-08-04, owner decision (D-S-17); builds on `2026-08-02-adopt-vendored-product-keep-our-ledger.md`. Later: custody (OWNER 226); sealed by `2026-08-15-java-vs-ts-money-sot-seal.md`; not re-opened.

- The neutralisations differ in strength; never say "the Java book is closed". No Java runtime-safety claim may cite a source scan: compose jars are gitignored and stale, and absent jars mean "runtime UNVERIFIED", not green. Do not add a jar to make something boot.
- `decreaseBalance` has no call sites; debits were `setBalance(x.subtract(y))` on managed entities, so the "four mutators" seam covers names, not debits.
- Kafka consumers and Spring listeners are beyond the HTTP 410 door: delete them. `admin` has no compose service, so its Grade C 410 doors never ran: add the service-level throw or delete. Queued redirects (`escrowLock`, `tradeFill`, `withdrawSettle`, `rewardPay`, `deposit`) are unimplemented; a throw is a holding position.
- `custody-scan` must open the Java runtime risk surface (money-plane `src/main/java` plus committed jars), fail-closed; the call-site ratchet stays in `vendor-java-money-scan`. The ratchet freezes per file and rule, not text-exact (swapping one site for another passes). A gate whose walk can be empty exits 1.
- Agents may delete Grade D sites, add service-level throws, implement queued redirects, and fix jar count, `.gitattributes` and ratchet arithmetic without asking.
- Owner only: running `01_wallet_rpc` against real value (review unstarted); vendoring a prebuilt jar; retiring the vendored shell or rebuilding its jars in CI.

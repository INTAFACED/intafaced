# ADR: Java vs TypeScript money source of truth

TypeScript `packages/ledger-client` (posted by `svc-ledger`) is the only book. Java gets no new mint, debit, freeze or thaw and no new Maven module holding a balance; frozen money apps keep workflow shape only. A wallet RPC daemon that moves coin still posts through `ledger-client`; only an owner decision that the ledger is not the single book reopens this.

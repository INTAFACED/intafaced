# ADR: Java vs TypeScript money source of truth

`svc-ledger` is the only book (`packages/ledger-client` is its TypeScript client). Java gets no new mint, debit, freeze or thaw and no new Maven module holding a balance. A wallet RPC daemon that moves coin still posts through `svc-ledger`; only an owner decision that the ledger is not the single book reopens this.

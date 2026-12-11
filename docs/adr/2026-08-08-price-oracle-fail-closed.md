# ADR: Fail-closed price oracle (S-A12)

Lending marks (LTV, liquidation) come only from `FailClosedOracle`. Stale or disagreeing feeds revert: no average, no last-good fallback, no read of our AMM (SPEC-LENDING §1.1).

Own-pool TWAP and IFC marks must not be wired as a silent substitute. S-A4 lending does not start before S-A12.

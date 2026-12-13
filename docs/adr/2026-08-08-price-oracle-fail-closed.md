# ADR: Fail-closed price oracle (S-A12)

Lending marks come only from `FailClosedOracle`: stale or disagreeing feeds revert, no average, no last-good, no read of our AMM (SPEC-LENDING §1.1). S-A4 lending waits on S-A12.

# ADR: INTACORE mark port

Decision owner: Nitro. Spec only: no vendor, no INTACORE, no `svc-chain`.

INTACORE margin, liquidation and Predict trading marks come from a typed port. Unset source: refuse the mark, the liquidation and the margin check. Do not invent a vendor, a last-good, or a book mid. Predict resolution is a different port ([`2026-09-18-predict-resolution-stack.md`](2026-09-18-predict-resolution-stack.md)); a clob "likely" is neither mark nor resolution.

Base `FailClosedOracle` / `markFromPair` (`services/svc-protocol/src/oracle/fail-closed.ts`) is the Base lending policy (S-A12). Take its policy, not its address; do not weaken it or import it into a validator.

## Port

`getMark(marketId)` returns `{price: decimal-string, asOf, sourceId}` or refuses.

- `marketId` is an INTACORE id; a Fiat or Base pool id refuses `mark.wrong_plane`.
- `price` is a strictly positive decimal string, never a JS number.
- `asOf` is the reporters' attestation time, not `Date.now()` in the matcher.
- `sourceId` is a named configured source; the house may be a reporter only if named.

Refuse codes: `mark.unset` (no source bound), `mark.missing` (fewer than two independent fresh reports), `mark.stale` (older than the owner-published bound; blank bound refuses), `mark.disagreement` (above the owner-published max bps; blank refuses, never "0 bps means perfect"), `mark.bad_price`, `mark.wrong_plane`.

Success: the minimum of the two fresh agreeing prices. Not average, max or house mid.

## Bans

Last-good; averaging through disagreement; reading our AMM, INTACORE mid or Fiat book as a reporter; a single reporter; inventing Chainlink / Pyth / UMA or a `PYTH_URL` default; using a mark as Predict resolution.

## Unset behaviour

Margin cannot compute IM/MM, liquidation cannot fire, surfaces show an absent mark (never 0). Listing a levered INTACORE market with no bound mark source is illegal. Fiat house marks (`svc-trade`) stay on the house book and do not feed INTACORE.

## Owner holes

Vendor and reporter identities (Class X), staleness bound, max disagreement bps, whether the house is a named reporter, P1 GO.

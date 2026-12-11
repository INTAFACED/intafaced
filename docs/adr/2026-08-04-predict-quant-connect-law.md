# ADR: Connect, Execution, Quant, Predict (D-S-18)

Accepted 2026-08-04, owner decision. Doctrine section numbers (§) refer to the Doctrine.

- §27 Connect is in scope; `packages/venue-contracts` is its seed. §28 Execution and §29 Quant wait on it.
- §32 Predict is Phase 5P: not agent work, owner's lane (the chain owner's), blocked on INTACORE. Every §32 decision needs the owner.
- No third-party connectivity library (e.g. CCXT) in the money path (Doctrine 5).
- Build venues one at a time; a venue not connected is absent and named, never an empty book. One real venue end to end before a second.
- Latency scores are measured, never estimated. An adapter with no measurements has no score and no routing weight.
- Quant: a result without an out-of-sample verdict does not render. Fees, slippage and latency are modelled or the run is refused. The strategy count is displayed. No leaderboard ranked by historical return, in any room. A live strategy's P&L is never shown next to its backtest without both labelled at equal weight.
- Contract-only capabilities may not be specced against.
- Predict: resolution is specced before the market type is built (`2026-09-18-predict-resolution-stack.md`); a market with no resolution source is not listed. Bond and slashing magnitudes are owner-only (D-S-14).
- In a room with no code, an agent may build the contract and the refusal, not the claim: no surface asserts a latency score, backtest return, routing decision or resolution before the thing that makes it true exists.

## Needs the owner

- Which venues we connect, and in what order.
- Whether Quant ships to users at all.
- Every §32 decision.
- Any bond, slashing or fee magnitude (D-S-14).

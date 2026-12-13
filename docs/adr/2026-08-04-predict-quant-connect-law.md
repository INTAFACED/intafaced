# ADR: Connect, Execution, Quant, Predict (D-S-18)

Accepted 2026-08-04, owner decision.

- §32 Predict is Phase 5P: the chain owner's lane, blocked on INTACORE; every §32 decision needs the owner. Bond and slashing magnitudes are owner-only (D-S-14).
- No third-party connectivity library (e.g. CCXT) in the money path. A venue not connected is absent and named, never an empty book. Latency scores are measured, never estimated.
- Quant: no result without an out-of-sample verdict; no leaderboard ranked by historical return; live P&L never beside backtest unless both labelled equally.
- Predict: resolution is specced before the market type (`2026-09-18-predict-resolution-stack.md`); no resolution source, no listing.
- In a room with no code, build the contract and the refusal, not the claim.
- Needs the owner: which venues and order; whether Quant ships to users.

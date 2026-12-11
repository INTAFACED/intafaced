# ADR: D26-P0-02 owner launch seals

Later: custody (OWNER 226), in part. INTAFACED holds no customer money at launch; the futures-profit-pot part applies when the custodial layer is switched on, the rest holds at launch.

- Owner decision (repo owner, 2026-08-13): copy leaders take an owner-set share of our protocol trading fee (not of notional or P&L), capped per follower per period and decaying after an owner-set number of round-trips. Affiliates take owner-set shares of the same fee; `MAX_PAYOUT_TIER_DEPTH` is 5. Figures are set on the host and kept in the private records, not in this repo.
- Owner decision: realised futures profit is paid from `house:fees:trade:available` (`TRADE_FUTURES_PROFIT_SOURCE`); no other pot. `TRADE_FUTURES_ENABLED` stays false and funding stays off until a listed market is enabled.
- Owner decision: copy jurisdictions are published in `.env.example` (D26-P0-15, 2026-08-14); a blank host refuses.
- Unpublished and launch-closed: pay fee and PSP bps (Class X), token emission, buyback, burn and staking magnitudes, DEX venues, insurance target size, D3 rungs, N3 paper-exclude. `MARKET_HOUSE_COMMISSION_BPS` is owner-set on the host (see house-commission-authority).
- Agents must not: change these percentages in callers; seed any `MARKET_HOUSE_COMMISSION_BPS` value or a compose `:-0` default; treat unpublished copy jurisdictions as worldwide; fund the profit pot from treasury or invent an insurance fund.

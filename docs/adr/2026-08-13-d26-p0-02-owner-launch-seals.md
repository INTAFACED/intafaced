# ADR: D26-P0-02 owner launch seals

Later custody (OWNER 226), in part: the futures-profit-pot part applies when the custodial layer is on; the rest holds at launch.

- Owner decision (repo owner, 2026-08-13): copy leaders take an owner-set share of our protocol fee, capped per follower per period and decaying after an owner-set round-trip count; affiliates take owner-set shares, `MAX_PAYOUT_TIER_DEPTH` 5. Figures live on the host, not in this repo.
- Owner decision: realised futures profit is paid from `house:fees:trade:available` (`TRADE_FUTURES_PROFIT_SOURCE`), no other pot; `TRADE_FUTURES_ENABLED` stays false. Copy jurisdictions per D26-P0-15.
- Unpublished and launch-closed: pay fee and PSP bps (Class X), token magnitudes, DEX venues, insurance target, D3 rungs, N3 paper-exclude; `MARKET_HOUSE_COMMISSION_BPS` is owner-set on the host.
- Agents never change these percentages, seed a commission or `:-0` default, fund the pot from treasury, or invent an insurance fund.

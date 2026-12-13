# ADR: listing / delisting policy

Accepted 2026-08-12 (D26-P0-06). Blank fails closed: `2026-08-15-listing-policy-refuse-blank.md`. Later custody (OWNER 226), in part: delist/halt never confiscating open customer holds, and the real-money futures insurance-fund gate, apply when the custodial layer is on; the rest holds at launch.

- `trade.markets` is the only listing registry; the owner decides symbols and assets (DIRECTION §8 item 5); agents never invent a production listing.
- Owner-only: symbol set, fiat settlement go-live for forex and commodity, insurance fund target (D26-P0-17), options fixing content, fee bps, leverage above defaults, sanctions content, "audited/insured/guaranteed" copy.
- Delist and halt stop new risk, never confiscate holds; cancels stay. Re-enabling passes the same gates as a fresh list.
- Real-money futures list needs a positive balance on the one pot `recipeInsuranceAccount` names, and the shortfall bound reads that same pot; `houseFees` is never a substitute, and a higher floor needs an owner ruling, not a second constant (`trade.insurance_fund_empty`).

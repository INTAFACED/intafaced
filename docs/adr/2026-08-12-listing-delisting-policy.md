# ADR: listing / delisting policy

Accepted 2026-08-12 (D26-P0-06). Blank policy fails closed: `2026-08-15-listing-policy-refuse-blank.md`. Later custody (OWNER 226): the insurance-fund gate for real-money futures applies when the custodial layer is switched on; the rest holds at launch.

- `trade.markets` is the only listing registry. Owner decides which symbols and assets list (DIRECTION §8 item 5); agents never invent a production listing to close a tracker item. If a market is not owner-catalogued, stop at model, paper or pending, or write an owner request.
- Owner-only: the symbol set, fiat settlement go-live for forex and commodity, insurance fund target size (D26-P0-17), options settlement fixing content, fee bps, leverage above defaults, sanctions content, "audited/insured/guaranteed" copy.
- A refused gate returns its named code, never a silent list, a 500 or a softened default.
- Delist and halt stop new risk and never confiscate open holds; cancels stay available. Re-enabling to `active` passes the same gates as a fresh list.
- Delisted ids stay known ids that refuse trades; strangers get `NOT_FOUND`.
- When settlement rails, fixing law or insurance are sealed, update the gates and this policy together.

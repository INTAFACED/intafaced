# ADR D26-P0-06: a blank listing policy refuses

Owner decision (repo owner, 2026-08-15, D26-P0-06; DIRECTION section 8 item 5): who lists, and delisting, is the owner's, not an agent's. A blank or unpublished owner listing policy refuses with `trade.listing_policy_unset`, never default-allow. Amends 2026-08-12-listing-delisting-policy.md. Later custody (OWNER 226), in part: holds staying on a halt and the insurance-fund gate apply when the custodial layer is on; the rest holds at launch.

- The refuse is the first gate on `listMarket` and on enable-to-active; it covers new production lists, not existing seed rows. Agents invent no symbols, delist schedules or listed coins. Structural gates (`trade.insurance_fund_empty`, `trade.unsettled_asset_class_listing`, options law, fixing, terms) are necessary, not sufficient; operator-only `listMarket` is not owner policy; blank is a named refusal, not a 500.
- Halt keeps open orders and holds and cancels stay open; delist removes the catalogue entry, not ledger history.

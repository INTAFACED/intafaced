# ADR D26-P0-06: a blank listing policy refuses

Owner decision (repo owner, 2026-08-15, D26-P0-06; DIRECTION section 8 item 5): who lists, and delisting, is the owner's, not an agent's. A blank or unpublished owner listing policy refuses with `trade.listing_policy_unset`; it is never default-allow. Amends 2026-08-12-listing-delisting-policy.md.

- A market becomes production-tradable only if the owner published a non-blank policy, the owner chose the symbol, and the structural gates pass (`trade.unsettled_asset_class_listing`, `trade.insurance_fund_empty`, `trade.options_settlement_law_unset`, `trade.options_fixing_unconfigured`, `trade.options_terms_incomplete`).
- The refuse is the first gate on `listMarket` and on enable-to-active. It covers new production lists, not existing seed rows.
- `listMarket` is operator-only; operator-only is not owner-published policy. Agents wire the refuse and tests; they do not invent symbols or list coins.
- Delisting is owner law. Halt keeps open orders and holds, and cancels stay open. Delist removes the catalogue entry, not ledger history. Agents invent no delist schedules.
- The live instrument set is D26-P0-05, not this ADR.

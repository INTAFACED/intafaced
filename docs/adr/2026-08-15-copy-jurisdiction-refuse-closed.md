# ADR: copy geo stays refuse-closed until counsel supplies the list (D26-P0-15)

Later custody (OWNER 226), in part: the copy fee share paid through a customer balance on our ledger applies when the custodial layer is on; the rest holds at launch. Accepted 2026-08-15. List owner: Nitro + counsel (Class X, `CLASS-X-SANCTIONS`); engineers never draft it.

- Copy trading refuses in all regions until counsel supplies a served-jurisdiction list; blank law refuses, no source default; no `allowedRegions` array in source, compose or env examples. Do not borrow `INTAFACED_SANCTIONS_REGIONS` or the jurisdiction matrix.
- Owner-open: the region set and go-live date; no region in marketing before. `leader_share_bps` is D26-P0-02. Do not mark `trade.copy` launch-complete on geo.

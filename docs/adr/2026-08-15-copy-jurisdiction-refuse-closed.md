# ADR: copy geo stays refuse-closed until counsel supplies the list (D26-P0-15)

> Later: custody (OWNER 226), in part. The copy fee share paid through a customer balance applies when the custodial layer is switched on; the rest holds at launch.

Accepted 2026-08-15. List content owner: Nitro + counsel (Class X, `CLASS-X-SANCTIONS`). Engineers never draft the list.

- Copy trading is refuse-closed in all regions until counsel supplies a served-jurisdiction list. Blank law refuses; there is no source default. Same pattern as `COPY_FEE_SHARE_RESIDUAL` / `COPY_JURISDICTION_RESIDUAL` in `services/svc-trade/src/copy/`.
- No agent-authored country table: no default `allowedRegions` array in source, compose or env examples. An example-file array is not counsel law. Test fixtures may use placeholder codes.
- Do not borrow `INTAFACED_SANCTIONS_REGIONS` or the business jurisdiction matrix as the copy table.
- Owner-open: the counsel region set and go-live date (env/config after counsel); no region named in marketing before then. `leader_share_bps` is D26-P0-02.
- Do not mark `trade.copy` launch-complete on geo while the counsel list is absent.

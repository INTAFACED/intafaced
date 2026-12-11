# ADR: copy served-jurisdiction list — refuse-closed until the owner publishes

Accepted 2026-08-12. Superseded in detail by `2026-08-15-copy-jurisdiction-refuse-closed.md` (D26-P0-15, `CLASS-X-SANCTIONS`); the 2026-08-14 example array is not the list.

- No region list in source, env examples or compose; agents never author a country table. The owner and counsel publish `TRADE_COPY_JURISDICTION_LAW`; regions and go-live are owner content. `leader_share_bps` is D26-P0-02.
- Never infer membership from KYC tier, locale, IP, `INTAFACED_SANCTIONS_REGIONS` or `JURISDICTION_MATRIX`. Do not mark `trade.copy` launch-complete, or name regions in marketing, before the list is live.

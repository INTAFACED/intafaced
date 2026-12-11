# ADR: copy served-jurisdiction list — refuse-closed until the owner publishes

Accepted 2026-08-12. Copy geo stays refuse-closed in all regions until a counsel-supplied list exists (`2026-08-15-copy-jurisdiction-refuse-closed.md`, D26-P0-15, `CLASS-X-SANCTIONS`). The 2026-08-14 example array is not that list.

- No region list in source, env examples or compose. Agents must not author or grow a country table. The owner and counsel publish the list as `TRADE_COPY_JURISDICTION_LAW` (`{ "published": true, "allowedRegions": [...] }`); regions and go-live date are owner content.
- Blank, whitespace or `{ "published": false }` refuses follow with `trade.copy_jurisdiction_blank`. A published empty array serves none. A region off the list refuses `trade.copy_jurisdiction_blocked`.
- Do not infer membership from KYC tier, locale, IP headers, `INTAFACED_SANCTIONS_REGIONS` or `JURISDICTION_MATRIX`.
- Do not mark `trade.copy` launch-complete while the law is unpublished. Marketing may not name regions before the list is live.
- `leader_share_bps` and other fee-share rates are D26-P0-02, not published here.

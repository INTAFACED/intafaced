# ADR: platform pages information architecture (D-S-15)

Accepted 2026-08-04, owner decision. One responsive Vue shell at `vendor/upstream-exchange/05_Web_Front`, no third surface (`adr/2026-08-03-retire-apps-web-port-to-vue-shell.md`).

- A module page rendering only reads over a service that exposes writes is unfinished, never Done; the tracker row states which procedures it exposes. Unreachable is stated, never a zero, dash or 0% bar. No form posts to a nonexistent endpoint. `IxState` is the only honesty idiom on new surfaces.
- Surfaces owned by another lane (svc-dex, svc-protocol): consume only. Craft is Nitro's. Custodial verbs apply when the custodial layer is on (OWNER 226).
- Needs the owner: `/otc` promoted or `/p2p` rebuilt as the desk; anything with no service yet (alerts, PnL, statements, tax export, transfer, deposit addresses); which venue `dex.quote-router` quotes; `web.shell` requires `apps/web`, which the retire ADR removes.

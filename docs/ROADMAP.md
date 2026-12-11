# Roadmap

Where this file disagrees with [`../AGENTS.md`](../AGENTS.md) or the code, they win. Records: `node tooling/scripts/roadmap.mjs`.

- Real-funds day is one named switch only the owner turns on. Before it: every slice titled "Before real money:" (Phantom's fault table, admin acceptance tests, his 2026-10-23 controls: proof of reserves, AML transaction monitoring, 3-D Secure and sanctions screening proven in a journey, production in live mode with no TEST shortcuts reachable), a bought custody signer, ledger idempotency in `refuse` mode, the owner's must-fix list, and an external security audit of the money code. Agents never mark anything audited.
- A PR that builds a slice names its id in the title. One PR may carry one whole journey; ledger-client money recipes and the security services and packages go in their own PR (owner decision 2026-11-06). A lane is one service or app area, so two lanes never edit the same files. A slice's contracts and events land in its one PR and stay frozen once merged while the journey builds on them.
- Look choices go to the owner in one batch per phase, as two or three rendered options; without an answer the default stays.
- Deferred (owner decision 29 Oct: agents run only from a person's own session, never API keys or delegated tokens): J-agents-12 #2; J-copy-bots-otc-01 #6 (owner decision 2026-10-27: no legal or compliance work until launch prep). A deferred step leaves the done count and its slice gets order 0.
- A journey with a `Later: custody` line works only while INTAFACED holds customer money (owner decision 7 Nov 2026: no customer money at launch); it ranks after every launch journey.
- Parked (OWNER 183, 6 Nov 2026): the academy's full-school parts, own-chain extras, shop-floor terminal, multi-processor routing, white-label platforms, mining pool, social extras, and the chain and Predict until the core (67 spine journeys) passes.
- On-chain contracts and Predict are open to agents (owner decision 2026-10-22; @shehzad002 may take a part back); never `audited: true`.

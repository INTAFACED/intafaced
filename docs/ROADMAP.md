# Roadmap

Finished and proven are defined in INTAFACED/project-state `GOAL.md` and `tooling/truth/SCOREBOARD.md`. Where this file disagrees with [`../AGENTS.md`](../AGENTS.md) or the code, they win. The slice and journey records come from `node tooling/scripts/roadmap.mjs` (`--lane "<lane>"` queue, `--progress`, `--finish-line`, `--index <operation-zero folder>` rebuilds `docs/roadmap/slices.json`).

- Real-funds day is one named switch only the owner turns on. Before it: a bought custody signer behind the signer interface, live owner values (`node tooling/scripts/owner-settings.mjs`), service keys only, ledger idempotency in `refuse` mode, the owner's must-fix list, every slice titled "Before real money:" (Phantom's fault table, admin acceptance tests, his 2026-10-23 controls: proof of reserves, AML transaction monitoring, 3-D Secure and sanctions screening proven in a journey, production in live mode with no TEST shortcuts reachable), the first launch unit's readiness review, and an external security audit of the money code. Agents never mark anything audited.
- A lane is one service or one app area; a PR that builds a slice names its id in the title so progress counts from merged PRs. How to build and review a slice: `docs/agents/build-slice.md`.
- One PR may carry one whole journey; ledger-client money recipes and the security services and packages go in their own PR (owner decision 2026-11-06).
- Re-check every cited `file:line` in a spec against today's main before building; the specs were written against main of 2026-10-18.
- Look choices go to the owner in one batch per phase, as two or three rendered options; without an answer the default stays.
- A slice whose rail, vendor or chain is missing is built in full; only the outside call refuses, with the allowlisted notice.
- Deferred (owner decision 29 Oct: agents run only from a person's own session, never API keys or delegated tokens): J-agents-12 #2; J-copy-bots-otc-01 #6 (owner decision 2026-10-27: no legal or compliance work until launch prep). A deferred step leaves the done count and its slice gets order 0.
- Later journeys (custody): a journey with a `Later: custody` line works only while INTAFACED holds customer money (owner decision 7 Nov 2026: no customer money at launch); it stays live, never at Order 1, ranks after every launch journey.
- Parked (OWNER 183, 6 Nov 2026): the academy's full-school parts, own-chain extras, shop-floor terminal, multi-processor routing, white-label platforms, mining pool, social extras, and the chain and Predict until the core (67 spine journeys) passes; kept in the plan, built later, not counted.
- On-chain contracts and Predict are open to agents (owner decision 2026-10-22; @shehzad002 may take a part back); audited libraries; never `audited: true`.
- Merchant webhooks: self-hosted open-source webhook server, no purchase; payout, refund and dispute as explicit state machines first.
- Futures engine: matched traders with a margin book beside matching; svc-ledger stays the only balance, settled through ledger-client recipes.

# INTAFACED

An exchange, a bank and a payments platform on one custodial ledger.
Rules for people and AI agents: [`AGENTS.md`](AGENTS.md). What is where: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). How we work: [`CONTRIBUTING.md`](CONTRIBUTING.md). Services and ports: [`docs/SERVICES.md`](docs/SERVICES.md).
Needs Node 20+ and pnpm 10; Docker only for `pnpm platform:up` and `pnpm infra:up`. `pnpm local:stack` needs none ([`docs/LOCAL-TEST-STACK.md`](docs/LOCAL-TEST-STACK.md)). `cp .env.example .env` and read its header: two secrets must match fleet-wide. `pnpm gate` is the per-service Definition of Done.
Local dev credentials (Postgres `localhost:5433`, Grafana `localhost:3001`) are `intafaced` / `intafaced`, for local development only.
Money moves only through `packages/ledger-client`. Pro trading shapes served to outside software live in `packages/exchange-contract`; routing to outside venues is `packages/venue-adapter`.

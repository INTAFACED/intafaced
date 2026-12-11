# INTAFACED

An exchange, a bank and a payments platform on one custodial ledger.

Rules for people and AI agents: [`AGENTS.md`](AGENTS.md). What is where: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). How we work: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Run it

Needs Node 20 or newer and pnpm 10. Docker is needed only for `pnpm platform:up` and `pnpm infra:up`. `pnpm local:stack`, the stack journeys run on, needs no Docker ([`docs/LOCAL-TEST-STACK.md`](docs/LOCAL-TEST-STACK.md)).

```bash
pnpm install
cp .env.example .env        # read the header: two secrets must match fleet-wide
pnpm platform:up            # whole platform; customer site on :8090, admin on :3100
pnpm infra:up               # infrastructure only, for tests
pnpm build && pnpm test
pnpm gate                   # the per-service Definition of Done
```

Services, ports and settings: [`docs/SERVICES.md`](docs/SERVICES.md). Local dev credentials (Postgres `localhost:5433`, Grafana `localhost:3001`) are `intafaced` / `intafaced`, for local development only.

Money moves only through `packages/ledger-client`. Pro trading shapes served to outside software live in `packages/exchange-contract`; routing to outside venues is `packages/venue-adapter`.

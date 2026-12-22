# INTAFACED

One app for active traders: an exchange desk, a bank and payments. It holds no customer's money: people trade from their own wallets on outside markets, and one ledger (`svc-ledger`) records INTAFACED's own.

- Rules for people and AI agents: [`AGENTS.md`](AGENTS.md). What is where: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Worktrees and branches: [`CONTRIBUTING.md`](CONTRIBUTING.md).
- It needs the Node of `.node-version` and pnpm 10. `pnpm local:stack` runs it without Docker ([`docs/LOCAL-TEST-STACK.md`](docs/LOCAL-TEST-STACK.md)). `pnpm platform:up` runs it in Docker, after `cp .env.example .env` ([`docs/RUNNING.md`](docs/RUNNING.md)).

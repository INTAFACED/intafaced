# INTAFACED Living Feature Map

Behavior-level verification map covering all **84 beta routes** (all beta screens in `apps/customer/src/app/beta-screens.json`) and all **74 launch journeys** (`order === 1` plus `LAUNCH_NAMED` in `docs/roadmap/journeys.json`).

Generated from live repo sources via `pnpm verify:map`. Agents read this map cold to drive the real Customer app with `tooling/verify/control-intafaced.mjs` before pushing.

## Baseline preconditions

- From any git worktree (`.git` is a file), always pass `--checkout` (or explicit `--cdp <url>`). Running without `--checkout` in a worktree is refused to prevent port `9222` / profile collision.
- Run `node tooling/verify/control-intafaced.mjs --checkout doctor` before trusting any capture; clear any `STALE BUILD` warning first.
- Prefer ARIA locators (`aria-click`, `snapshot`) and `data-testid` handles over class selectors or raw coordinates.
- Wait on observable quiescence with `wait-settle`, never blind sleeps.
- Evidence written into `.verify/proofs/` survives `cleanup`. Never mock UI state or ledger balances.

## Feature areas

- [landing-and-auth](landing-and-auth.md): Public entry, sign-in, password reset, email confirmation, and identity verification. (6 beta routes, 7 launch journeys)
- [home-and-navigation](home-and-navigation.md): Authenticated Home overview, More directory, View display settings, and in-app notification inbox. (4 beta routes, 4 launch journeys)
- [trade-spot-and-markets](trade-spot-and-markets.md): Markets overview, spot trading desk, quick buy, convert, screener, analytics, journal, and market downloads. (8 beta routes, 9 launch journeys)
- [trade-futures-and-charts](trade-futures-and-charts.md): Perpetual futures desk, interactive charting workbench, open positions, orders list/detail, trading account, and risk rules. (7 beta routes, 29 launch journeys)
- [money-and-portfolio](money-and-portfolio.md): Money overview, activity ledger, per-asset balance & coin pages, Move money sheet, PnL, and bank spaces/cards/ramps. (12 beta routes, 6 launch journeys)
- [wallet-and-p2p](wallet-and-p2p.md): Wallet management, embedded wallet, external send, venue connection, P2P marketplace, orders, and Pay developer room. (7 beta routes, 8 launch journeys)
- [security-and-api-keys](security-and-api-keys.md): User center account, security controls, API key creation/detail/revocation, compromised-account recovery, PQ keys, and staff access. (8 beta routes, 2 launch journeys)
- [agents-learn-and-mining](agents-learn-and-mining.md): AI agent directory/creation/connection, Academy courses & lessons, and mining pool workers, rewards, and status. (10 beta routes, 4 launch journeys)
- [developers-fees-and-support](developers-fees-and-support.md): Public developer portal, fee tiers, help articles, system status, notices, guest support, and authenticated support tickets. (22 beta routes, 5 launch journeys)
- [multi-surface-journeys](multi-surface-journeys.md): Cross-screen workflows, wallet parity, responsive sweep, and worktree isolation.

## Entry contract

Every feature file uses the same four H2s:

1. `Sub-features`
2. `How to get to it (user POV)`
3. `Driving it with control-intafaced`
4. `Gotchas`

# Multi-surface journeys

Cross-screen workflows that span authentication, navigation chrome, wallets, trading desks, and account security.

## Sub-features

- **Isolated worktree verification**: Parallel worktrees derive distinct CDP ports (`9300..10199`) and user-data-dirs so up to 10+ builders drive live browsers simultaneously without colliding on port `9222`.
- **Sign-in to Desk to Activity**: `/login` -> `/home` -> `/trade/spot/BTC-USDT` -> `/trade/orders` -> `/money/activity`.
- **Wallet Connect Parity**: Connecting a wallet on `/wallet` or `/home` reflects identically on `/trade` and `/trade/futures`.
- **Security Step-Up & Revocation**: Creating and revoking an API key on `/uc/safe/api-keys` invalidates active credentials immediately.
- **Responsive Viewport Sweep**: Every primary screen verified at desktop (`1440x900`) and mobile (`390x844`) with zero horizontal overflow.

## How to get to it (user POV)

Start at `/` or `/login`, move through the top bar doors (`Home`, `Trade`, `Money`, `More`) or press `Cmd/Ctrl+K` to open the room finder, then verify state persistence across reload and route switches.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve --viewport 1440x900
node tooling/verify/control-intafaced.mjs --checkout doctor
for route in / /trade /trade/spot/BTC-USDT /trade/futures /money /wallet /fees /developers /status; do
  node tooling/verify/control-intafaced.mjs --checkout navigate "$route"
  node tooling/verify/control-intafaced.mjs --checkout wait-settle
done
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout perf-metrics
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

## Gotchas

- Never run connect/launch commands without `--checkout` from a git worktree: the CLI refuses to collide with main's CDP port `9222`.
- Always verify side effects via backend APIs or stack state when driving full-stack journeys; static `--serve` verifies real rendered UI bundles with honest 503 API refusal states when no backend stack slot is running.
- Local verification catches UI regressions in seconds before push; CI's Real-app journeys on the PR head remains the merge proof.

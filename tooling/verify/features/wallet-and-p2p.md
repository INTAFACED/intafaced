# Self-Custody Wallet, Embedded Wallet, Venue Bridge, and P2P

Wallet management, embedded wallet, external send, venue connection, P2P marketplace, orders, and Pay developer room.

## Sub-features

### Beta screens in this area

- `/wallet` (**/wallet**)
- `/wallet/embedded` (**/wallet/embedded**)
- `/wallet/send` (**/wallet/send**)
- `/wallet/venue` (**/wallet/venue**)
- `/p2p` (**Person-to-person**) — Offers, orders and counterparties
- `/uc/order` (**Person-to-person orders**) — Your active and past trades
- `/pay/developer` (**/pay/developer**)

### Launch journeys covered

- **J-p2p-21**: Trade with a contract escrow instead of the ledger escrow (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-p2p-21.pw.mjs`)
- **J-wallet-01**: I see what I hold and what I can actually withdraw (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-wallet-01.pw.mjs`)
- **J-wallet-09**: I connect my own wallet and fund my venue account from it (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-wallet-09.pw.mjs`)
- **J-wallet-13**: I freeze everything in an emergency (4 steps, 4 automated — tests: `apps/customer/tests/real-app/J-wallet-13.pw.mjs`)
- **J-wallet-22**: I get my own wallet when I sign up, without a seed phrase (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-wallet-22-first-order.pw.mjs`, `apps/customer/tests/real-app/J-wallet-22.pw.mjs`)
- **J-wallet-24**: My new wallet's first deposit reaches the venue: the right chain, the right asset and gas (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-wallet-24.pw.mjs`)
- **J-wallet-26**: When my week's profit hits my target, I'm offered a withdrawal to my own cold wallet, ready to sign (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-wallet-26.pw.mjs`)
- **J-wallet-27**: I turn on a post-quantum account, so only my post-quantum signature can move my money out (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-wallet-27.pw.mjs`)

## How to get to it (user POV)

- **/wallet** (`/wallet`): Navigate directly to `/wallet`.
- **/wallet/embedded** (`/wallet/embedded`): Navigate directly to `/wallet/embedded`.
- **/wallet/send** (`/wallet/send`): Navigate directly to `/wallet/send`.
- **/wallet/venue** (`/wallet/venue`): Navigate directly to `/wallet/venue`.
- **Person-to-person** (`/p2p`): Open **Pay** > **Person-to-person** or navigate to `/p2p`.
- **Person-to-person orders** (`/uc/order`): Open **Pay** > **Person-to-person orders** or navigate to `/uc/order`.
- **/pay/developer** (`/pay/developer`): Navigate directly to `/pay/developer`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/wallet"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=dialog name='Check before you sign'`
- `role=button name='Continue in wallet'`
- `role=button name=`Connect ${TEST_WALLET.name`
- `role=radio name=/Contract escrow \(TEST\)/`
- `role=button name='Use a passkey'`
- `role=button name='Open and fund the deal in your wallet'`
- `role=main`
- `role=button name='Mark payment sent'`
- `role=dialog`
- `role=checkbox`
- `role=radio name=/Ledger escrow/`
- `role=button name='Release from the contract in your wallet'`
- `role=navigation name='Main navigation'`
- `role=link name='Money'`
- `role=heading name='Money'`
- `role=region name='Totals on Base Sepolia test network'`
- `role=heading name='In your wallet'`
- `role=heading name=/^In your venue account on /`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Chain-dependent wallet steps require anvil (TEST chain id 84532) running on the checkout stack.
- P2P offer caps are owner-unpublished by default; sealed instrument details require LOCAL_TEST_KMS=1.
- Wallet routes /wallet, /wallet/embedded, /wallet/send, and /wallet/venue are aliased into the unified wallet experience.

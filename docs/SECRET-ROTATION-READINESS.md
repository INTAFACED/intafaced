# Secret rotation readiness

Tooling reads this path (`tooling/ci/secret-rotation-readiness-scan.mjs`, `secret-scan.mjs`). Current rules: [`AGENTS.md`](../AGENTS.md). This page does not rotate anything and holds no secret value: names, files and gate ids only. Generating, pasting or deploying a replacement credential is an owner action (Class X). Agents stop at readiness.

Wallet disclosed-literal half: [`OWNER-ACTIONS-WALLET-RPC-SECRETS.md`](OWNER-ACTIONS-WALLET-RPC-SECRETS.md) (A1 first, A2 is a different account, A3/A3b/A4 constraints). Cite it; never duplicate its values or edit it.

## 1 · What must be rotatable

Shapes live in `.env.example` and `services/*/src/env.ts`. Compose wiring is asserted by `compose-secret-parity`.

- `EDGE_PRINCIPAL_SECRET`: one `.env` edit, restart all holders together.
- `INTERNAL_SERVICE_SECRET`: one `.env` edit, restart all callers and svc-ledger together. Verify with a money path (`pnpm order-path-smoke` or a small fill), not a health check. `INTERNAL_SERVICE_BODY_BIND` is not a secret; if it is `require` anywhere, set it everywhere before blaming a rotation 401 on the secret.
- `JWT_ACCESS_SECRET`: every holder together; every existing session dies by design.
- Notify gateway tokens `NOTIFY_EMAIL_GATEWAY_TOKEN`, `NOTIFY_PUSH_GATEWAY_TOKEN`, `NOTIFY_SMS_GATEWAY_TOKEN`: rotate with the vendor console; notify-only blast radius. A gateway URL with no token is fatal at boot.
- A `PAY_*_WEBHOOK_SECRET` also changes at its sender at the same moment, or deliveries fail their signature check.
- Wallet keys: `ECT_WITHDRAW_WALLET_SECRET` (OWNER-ACTIONS A1, first among wallet keys; A2 is a second ECT account in a deleted `main()`, with no env var, and rotating A1 does not cover it), `WALLET_RPC_AUTH_TOKEN`, `ETH_KEYSTORE_PASSWORD` / `ETH_WITHDRAW_WALLET_PASSWORD` (before setting either on an existing keystore read §1.5: an empty password means the files stop decrypting), `PAY_CRYPTO_HOT_WALLET_KEY` / `PAY_CRYPTO_DEPOSIT_MNEMONIC` (never commit a mainnet hot key). A4: do not deploy `01_wallet_rpc` against real value until the owner security review. ACT node RPC in a test `main()` (A3) is evidence, not a fleet env key; the owner decides if that node is ours.
- `.env.example` carries `dev-only-*` placeholders (edge, internal, JWT, both `PAY_*` webhooks). A staging or prod host still running one is a disclosure: rotate it. Confirm off-repo.

### 1.5 · Values disclosed in git history (the deleted vendored exchange tree)

Nothing in HEAD boots these, but each is readable in git history and no rotation is recorded. Only the owner can make an old value worthless, with the provider or on the chain.

| What                                          | Where it was                                                                                     | Owner action                                                                                                                                                                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two ECT withdrawal seeds (A1, A2)             | `01_wallet_rpc/ect` `coin.withdraw-wallet`; a `main()` in `EctApi`                               | Move the value to fresh addresses; the destination must change, not just the seed. OWNER-ACTIONS A1, A2.                                                                                                                                       |
| ACT node RPC credential (A3)                  | `01_wallet_rpc/act` test `ActClientTest`                                                         | Rotate on the node if it is ours; else nothing.                                                                                                                                                                                                |
| Actuator basic-auth password                  | `ucenter-api`, `otc-api` `security.user.password`                                                | Rotate first. It guarded `/monitor/heapdump` on a published port, so treat everything those processes held in memory as exposed.                                                                                                               |
| Cloud access key pairs                        | `admin`, `ucenter-api` `aliyun.accessKeyId` / `accessKeySecret`                                  | Rotate with the provider.                                                                                                                                                                                                                      |
| SMS gateway passwords                         | `admin`, `ucenter-api`, `wallet` `sms.password`                                                  | Rotate with the provider.                                                                                                                                                                                                                      |
| Captcha keys                                  | `ucenter-api` `geetest.privateKey`, `water.proof.app.secret.key`, a pair in `RegisterController` | Rotate with the provider.                                                                                                                                                                                                                      |
| Admin console signing factor                  | `admin` dev properties `spark.system.md5.key`                                                    | Rotate if that console was ever deployed; changing it can invalidate stored admin credentials.                                                                                                                                                 |
| Bytom access token; Etherscan API keys        | `01_wallet_rpc/btm` `client.access.token`; `erc-token`, `erc-eusdt` `etherscan.token`            | Rotate if ever used.                                                                                                                                                                                                                           |
| ETH-family keystores and hot withdraw wallets | `eth`, `erc-token`, `erc-eusdt` `coin.keystore-password`, `coin.withdraw-wallet`                 | Deposit keystores had an empty password: re-encrypt only after a restore-tested snapshot and an unchanged address set. Withdraw wallets' password is disclosed: move the balance to a new wallet and retire the old address; never re-encrypt. |

### 1.6 · Who must move together

Each shared secret must be identical in every `docker-compose.apps.yml` block that holds it (re-count with `grep -n -e '*edge-secret' -e '*internal-secret' -e JWT_ACCESS_SECRET docker-compose.apps.yml`). Load-bearing absences: svc-ws holds neither the edge nor the internal secret (why it may be a second internet-facing port); svc-edge holds no `INTERNAL_SERVICE_SECRET` (the front door cannot reach the money plane); svc-dex and svc-protocol hold none (non-custodial by construction).

| Left on the old value               | Symptom                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| An `EDGE_PRINCIPAL_SECRET` holder   | Its authenticated requests 401; public paths work.                                       |
| An `INTERNAL_SERVICE_SECRET` caller | Its `ledger.post` 401s while `/health` passes; nobody notices until someone trades.      |
| svc-identity (`JWT_ACCESS_SECRET`)  | Logins succeed, every later request is anonymous, no error in any log.                   |
| svc-edge (`JWT_ACCESS_SECRET`)      | Every request 401s.                                                                      |
| svc-ledger (`JWT_ACCESS_SECRET`)    | Users unaffected; the operator console stops authenticating.                             |
| svc-ws (`JWT_ACCESS_SECRET`)        | `/private/stream` refuses upgrades: order and fill updates stop while prices still show. |

### 1.7 · What the dev stack publishes

`docker-compose.yml` publishes its infrastructure on all interfaces and Grafana (`3001`) with anonymous users given the Admin role. Fine on a laptop; on any shared host bind them to loopback first.

## 2 · Order of rotation

Blast radius of value first. Do not skip 1 because the Java modules are not in compose: disclosure is in git history.

1. Wallet disclosed keys (Class X, owner only). Check balances and sweep before issuing replacements (OWNER-ACTIONS A1 steps 1-2). Rotate A1 first, treat A2 as a separate burned account, then `WALLET_RPC_AUTH_TOKEN`. Keep `coin.rpc` off cleartext or off the public network (A1 step 5) or the new seed is disclosed on first use. Never boot `01_wallet_rpc` to test the new key against real value (A4).
2. `EDGE_PRINCIPAL_SECRET`: whole set, one restart.
3. `INTERNAL_SERVICE_SECRET`: whole ledger-caller set, money-path probe.
4. `JWT_ACCESS_SECRET`: every holder together.
5. Notify gateway tokens, with the vendor-side token and URL pairing intact.
6. Per-service pay webhooks (`PAY_CRYPTO_WEBHOOK_SECRET`, `PAY_CARD_SANDBOX_WEBHOOK_SECRET`), and `PAY_CRYPTO_*` signing material only if the live rail is on.

Shared HMAC secrets have no two-key overlap: one env edit, restart the entire affected set. Rolling one container at a time is a mixed fleet.

A rotation recreates containers, so every latent missing `environment:` line becomes a crash-loop at once (#431: svc-ledger on a missing `JWT_ACCESS_SECRET`; #442: svc-academy died at import, leaving no logs). That is why `compose-secret-parity` is a rotation gate.

## 3 · What the gates prove

CI does not rotate; it proves the code cannot quietly reuse a known-bad or unwired secret.

- `secret-scan`: credential-shaped literals in HEAD fail, except a KNOWN_DISCLOSED register that must stay true. A value only in git history is not covered.
- `compose-secret-parity`: every required secret-shaped env field in `services/*/src/env.ts` is passed in that service's compose block. It never reads values, so it cannot tell whether `.env` still holds `dev-only-*`.
- `secrets` / gitleaks: no new secret landed in this tree.
- `secret-rotation-readiness`: fails if this file is deleted. A missing inventory is not "nothing to rotate".

## 4 · Operator checklist

1. Confirm you are the human with wallet, vendor and vault authority. If not, stop.
2. Follow §2. Generate replacements off this repository; never commit them.
3. After each shared-secret step: full affected restart, then probe (login, money path, notify).
4. For A1: verify the old address holds nothing. `pnpm scan:secrets` going quiet is not that proof.
5. Leave `01_wallet_rpc` undeployed until A4 is an owner decision.

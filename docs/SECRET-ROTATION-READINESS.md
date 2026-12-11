# Secret rotation readiness

Tooling reads this path (`tooling/ci/secret-rotation-readiness-scan.mjs`, `secret-scan.mjs`); it must name the env names, phrases and sections it checks. No secret value here. Generating, pasting or deploying a replacement credential is an owner action (Class X); agents stop at readiness.

Wallet disclosed-literal half: [`OWNER-ACTIONS-WALLET-RPC-SECRETS.md`](OWNER-ACTIONS-WALLET-RPC-SECRETS.md) (A1 first, A2 is a different account, A3/A3b/A4 constraints). Cite it; never duplicate its values or edit it.

## 1 · What must be rotatable

- `EDGE_PRINCIPAL_SECRET`: restart all holders together. `INTERNAL_SERVICE_SECRET`: restart all callers and svc-ledger together; verify with a money path (`pnpm order-path-smoke`), not health. If `INTERNAL_SERVICE_BODY_BIND` is `require` anywhere, set it everywhere before blaming the secret. `JWT_ACCESS_SECRET`: every holder together; every session dies.
- Notify gateway tokens `NOTIFY_EMAIL_GATEWAY_TOKEN`, `NOTIFY_PUSH_GATEWAY_TOKEN`, `NOTIFY_SMS_GATEWAY_TOKEN`: a gateway URL with no token is fatal at boot. A `PAY_*_WEBHOOK_SECRET` changes at its sender at the same moment.
- Wallet keys: `ECT_WITHDRAW_WALLET_SECRET` (OWNER-ACTIONS A1; A2 is a second ECT account in a deleted `main()`, no env var, not covered by rotating A1), `WALLET_RPC_AUTH_TOKEN`, `ETH_KEYSTORE_PASSWORD` / `ETH_WITHDRAW_WALLET_PASSWORD` (read §1.5 first: an empty password means files stop decrypting), `PAY_CRYPTO_HOT_WALLET_KEY` / `PAY_CRYPTO_DEPOSIT_MNEMONIC`. A4: do not deploy `01_wallet_rpc` against real value until the owner security review. ACT node RPC (A3) is not a fleet env key; the owner decides if that node is ours.
- `.env.example` `dev-only-*` placeholders still running on a staging or prod host are a disclosure: rotate.

### 1.5 · Values disclosed in git history (the deleted vendored exchange tree)

Nothing in HEAD boots these; only the owner can make an old value worthless, with the provider or on chain.

- Two ECT withdrawal seeds (A1, A2): move the value to fresh addresses; the destination must change.
- Actuator basic-auth password (`ucenter-api`, `otc-api`): rotate first; it guarded `/monitor/heapdump`, so treat those processes' memory as exposed.
- ACT node RPC credential (A3), Bytom token, Etherscan keys: rotate if ours or ever used.
- Aliyun key pairs, SMS gateway passwords, captcha keys (`geetest.privateKey`, `water.proof.app.secret.key`): rotate with the provider. Admin `spark.system.md5.key`: rotate if that console was ever deployed; may invalidate stored admin credentials.
- ETH-family keystores and hot withdraw wallets (`eth`, `erc-token`, `erc-eusdt`): deposit keystores had an empty password, so re-encrypt only after a restore-tested snapshot and unchanged address set; withdraw wallets' password is disclosed, so move the balance to a new wallet and retire the address, never re-encrypt.

### 1.6 · Who must move together

Each shared secret must be identical in every `docker-compose.apps.yml` block holding it. svc-ws holds neither edge nor internal secret; svc-edge holds no `INTERNAL_SERVICE_SECRET`; svc-dex and svc-protocol hold none. Left on the old value: an `INTERNAL_SERVICE_SECRET` caller's `ledger.post` 401s while `/health` passes; svc-identity's `JWT_ACCESS_SECRET` means logins succeed then every request is anonymous with no error; svc-ws means `/private/stream` refuses upgrades; svc-ledger means the operator console stops authenticating.

### 1.7 · What the dev stack publishes

`docker-compose.yml` publishes infrastructure on all interfaces and Grafana (`3001`) with anonymous Admin. On any shared host bind to loopback first.

## 2 · Order of rotation

1. Wallet disclosed keys (Class X, owner only): sweep before replacing (OWNER-ACTIONS A1 steps 1-2); A1 first, A2 a separate burned account, then `WALLET_RPC_AUTH_TOKEN`; keep `coin.rpc` off cleartext (A1 step 5); never boot `01_wallet_rpc` to test against real value (A4).
2. `EDGE_PRINCIPAL_SECRET`, 3. `INTERNAL_SERVICE_SECRET` (money-path probe), 4. `JWT_ACCESS_SECRET`, 5. notify gateway tokens, 6. `PAY_CRYPTO_WEBHOOK_SECRET`, `PAY_CARD_SANDBOX_WEBHOOK_SECRET`, and `PAY_CRYPTO_*` signing material only if the live rail is on.

Shared HMAC secrets have no two-key overlap: one edit, restart the whole set; rolling one container at a time is a mixed fleet. Rotation recreates containers, so a missing `environment:` line becomes a crash-loop (#431, #442); that is why `compose-secret-parity` is a rotation gate.

## 3 · What the gates prove

`secret-scan` fails credential-shaped literals in HEAD except the KNOWN_DISCLOSED register; history is not covered. `compose-secret-parity` checks wiring, never values. `secret-rotation-readiness` fails if this file is deleted.

## 4 · Operator checklist

Only the human with wallet, vendor and vault authority proceeds. Follow §2; generate replacements off this repository. After each shared-secret step restart the affected set and probe (login, money path, notify). For A1 verify the old address holds nothing; a quiet `pnpm scan:secrets` is not that proof. Leave `01_wallet_rpc` undeployed until A4 is an owner decision.

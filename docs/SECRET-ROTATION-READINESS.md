# Secret rotation readiness

Tooling reads this path (`tooling/ci/secret-scan.mjs`). No secret value here. Generating, pasting or deploying a replacement credential is an owner action (Class X); agents stop at readiness.

## 1 · What must be rotatable

- `EDGE_PRINCIPAL_SECRET`: restart all holders together. `INTERNAL_SERVICE_SECRET`: restart all callers and svc-ledger together; verify with a money path (`pnpm order-path-smoke`), not health. If `INTERNAL_SERVICE_BODY_BIND` is `require` anywhere, set it everywhere before blaming the secret. `JWT_ACCESS_SECRET`: every holder together; every session dies.
- Notify gateway tokens `NOTIFY_EMAIL_GATEWAY_TOKEN`, `NOTIFY_PUSH_GATEWAY_TOKEN`, `NOTIFY_SMS_GATEWAY_TOKEN`: a gateway URL with no token is fatal at boot. A `PAY_*_WEBHOOK_SECRET` changes at its sender at the same moment.
- Wallet keys: `PAY_CRYPTO_HOT_WALLET_KEY` / `PAY_CRYPTO_DEPOSIT_MNEMONIC`.
- `.env.example` `dev-only-*` placeholders on a staging or prod host are a disclosure: rotate. `docker-compose.yml` publishes infrastructure on all interfaces and Grafana (`3001`) with anonymous Admin: on any shared host bind to loopback first.

### 1.5 · Who must move together

Each shared secret must be identical in every `docker-compose.apps.yml` block holding it. svc-ws holds neither edge nor internal secret; svc-edge holds no `INTERNAL_SERVICE_SECRET`; svc-dex and svc-protocol hold none. Left on the old value: an `INTERNAL_SERVICE_SECRET` caller's `ledger.post` 401s while `/health` passes; svc-identity's `JWT_ACCESS_SECRET` means logins succeed then every request is anonymous with no error; svc-ws means `/private/stream` refuses upgrades; svc-ledger means the operator console stops authenticating.

## 2 · Order of rotation

1. `EDGE_PRINCIPAL_SECRET`, 2. `INTERNAL_SERVICE_SECRET` (money-path probe), 3. `JWT_ACCESS_SECRET`, 4. notify gateway tokens, 5. `PAY_CRYPTO_WEBHOOK_SECRET`, `PAY_CARD_SANDBOX_WEBHOOK_SECRET`, and `PAY_CRYPTO_*` signing material only if the live rail is on.

Shared HMAC secrets have no two-key overlap: one edit, restart the whole set (rolling one container at a time is a mixed fleet). Rotation recreates containers, so a missing `environment:` line becomes a crash-loop (#431, #442); that is why `compose-secret-parity` is a rotation gate.

## 3 · Operator checklist

Only the human with wallet, vendor and vault authority proceeds, following §2; generate replacements off this repository. After each shared-secret step restart the affected set and probe (login, money path, notify). Gates: `secret-scan` fails credential-shaped literals in HEAD except the KNOWN_DISCLOSED register (history not covered); `compose-secret-parity` checks wiring, never values.

# Account Security, API Keys, Post-Quantum, and Staff Access

User center account, security controls, API key creation/detail/revocation, compromised-account recovery, PQ keys, and staff access.

## Sub-features

### Beta screens in this area

- `/uc/account` (**Account**) — Your profile and account ID
- `/uc/safe` (**Security**) — Passkeys, sign-in checks and your devices
- `/uc/safe/api-keys` (**API keys**) — Keys for your own programs to read and trade
- `/uc/safe/api-keys/new` (**Create an API key**) — A new key with only the permissions it needs
- `/uc/safe/api-keys/:keyId` (**API key**) — One key: its end date, idle expiry and IP policy
- `/uc/safe/compromised` (**My account is compromised**) (alias -> `/uc/safe?at=compromised`)
- `/uc/safe/post-quantum` (**Post-quantum account**) — An account where moving money out needs a post-quantum signature
- `/uc/safe/staff-access` (**Staff access**) (alias -> `/uc/safe?at=staff-access`)

### Launch journeys covered

- **J-developer-03**: Create a live trading key with only the permissions it needs (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-developer-03-detail.pw.mjs`, `apps/customer/tests/real-app/J-developer-03.pw.mjs`)
- **J-developer-05**: Place an order over the API without ever doubling it (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-developer-05.pw.mjs`)

## How to get to it (user POV)

- **Account** (`/uc/account`): Navigate directly to `/uc/account`.
- **Security** (`/uc/safe`): Navigate directly to `/uc/safe`.
- **API keys** (`/uc/safe/api-keys`): Navigate directly to `/uc/safe/api-keys`.
- **Create an API key** (`/uc/safe/api-keys/new`): Navigate directly to `/uc/safe/api-keys/new`.
- **API key** (`/uc/safe/api-keys/:keyId`): Navigate directly to `/uc/safe/api-keys/sample-key`.
- **My account is compromised** (`/uc/safe/compromised`): Navigate directly to `/uc/safe/compromised`.
- **Post-quantum account** (`/uc/safe/post-quantum`): Navigate directly to `/uc/safe/post-quantum`.
- **Staff access** (`/uc/safe/staff-access`): Navigate directly to `/uc/safe/staff-access`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/uc/account"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=checkbox`
- `role=button name='Create with a passkey'`
- `role=button name='Done'`
- `role=status`
- `role=heading name='Keeping a key safe'`
- `role=columnheader`
- `role=rowheader`
- `role=cell`
- `role=button name='Revoke'`
- `role=dialog name='Revoke this key'`
- `role=table name='Permissions and endpoints'`
- `role=row name=/trade:write/`
- `role=heading name='One order per key'`
- `role=heading name='Accepted is not final'`
- `data-testid="venue-open-orders"`
- `data-testid="venue-order-facts"`
- `data-testid="venue-order-row"`
- `data-testid="venue-order-link"`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Revoking an API key must take effect immediately on subsequent authenticated calls.
- Security mutations require fresh step-up authentication; never bypass or weaken step-up challenges.
- Post-quantum room exercises @noble/post-quantum key flows.

# Landing, Sign-In, Recovery, and Verification

Public entry, sign-in, password reset, email confirmation, and identity verification.

## Sub-features

### Beta screens in this area

- `/` (**Home**) — Intafaced
- `/login` (**Sign in**) — Access your account
- `/findPwd` (**Password recovery**) — Recover account access
- `/completePasswordReset` (**Password recovery**) (alias -> `/findPwd`)
- `/confirm-email` (**Confirm email**) — Prove your email address
- `/verification` (**Verification**) — Verification status and documents

### Launch journeys covered

- **J-identity-01**: I sign up with my email or phone and get into the app (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-identity-01.pw.mjs`)
- **J-identity-02**: I sign in, on a new device too (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-identity-02.pw.mjs`)
- **J-identity-03**: I forgot my password or my handle (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-identity-03.pw.mjs`)
- **J-identity-04**: I turn on two-factor sign-in and check my Security centre (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-identity-04.pw.mjs`)
- **J-identity-06**: I see where I am signed in and sign out the rest (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-identity-06-apps.pw.mjs`, `apps/customer/tests/real-app/J-identity-06-limits.pw.mjs`, `apps/customer/tests/real-app/J-identity-06-notices.pw.mjs`, `apps/customer/tests/real-app/J-identity-06-trusted.pw.mjs`, `apps/customer/tests/real-app/J-identity-06.pw.mjs`)
- **J-identity-13**: I think my account was compromised (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-identity-13.pw.mjs`)
- **J-identity-22**: The app lets nobody in until the country list is set (2 steps, 2 automated — tests: `apps/customer/tests/real-app/J-identity-22.pw.mjs`)

## How to get to it (user POV)

- **Home** (`/`): Navigate directly to `/`.
- **Sign in** (`/login`): Navigate directly to `/login`.
- **Password recovery** (`/findPwd`): Navigate directly to `/findPwd`.
- **Password recovery** (`/completePasswordReset`): Navigate directly to `/completePasswordReset`.
- **Confirm email** (`/confirm-email`): Navigate directly to `/confirm-email`.
- **Verification** (`/verification`): Navigate directly to `/verification`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=dialog name='About you'`
- `role=dialog name='Your wallet'`
- `role=banner`
- `role=button name='Account menu'`
- `role=status`
- `role=link name='Sign in to trade'`
- `role=dialog name='Sign in or create your account'`
- `role=button name=/social|google|apple/i`
- `role=form name='Sign in or create your account'`
- `role=button`
- `role=button name='Connect a wallet'`
- `role=button name='Use a passkey'`
- `role=button name=/^sign in$/i`
- `role=heading name='Sign in to continue'`
- `role=main`
- `role=link name='Sign in'`
- `role=region name='Your devices'`
- `role=heading`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Passkeys require http://localhost:<port> rather than 127.0.0.1 because WebAuthn binds to a hostname.
- Signing in against a stack without screening fixture returns edge.screening_unset (503); apply local-test-gates first.
- Self-frozen accounts refuse passkey and authenticator additions with a typed error.

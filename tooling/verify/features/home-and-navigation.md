# Home, Navigation Chrome, View Preferences, and Notifications

Authenticated Home overview, More directory, View display settings, and in-app notification inbox.

## Sub-features

### Beta screens in this area

- `/home` (**Home**) — Your money and markets
- `/more` (**More**) — Explore the rest of Intafaced
- `/view` (**Display**) — Theme, language and display preferences
- `/notifications` (**Notifications**) — Your account notifications

### Launch journeys covered

- **J-home-ia-01**: I open the app and see where I stand (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-home-ia-01-custodial.pw.mjs`, `apps/customer/tests/real-app/J-home-ia-01-venue.pw.mjs`, `apps/customer/tests/real-app/J-home-ia-01.pw.mjs`)
- **J-home-ia-02**: I find any room I need (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-home-ia-02.pw.mjs`)
- **J-home-ia-11**: I bring up a test build and sign in as a founder (tester entry) (5 steps, 5 automated — tests: `apps/customer/tests/real-app/J-home-ia-11-compose.pw.mjs`, `apps/customer/tests/real-app/J-home-ia-11.pw.mjs`)
- **J-more-catalogue-05**: Point my miner at the pool (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-more-catalogue-05.pw.mjs`)

## How to get to it (user POV)

- **Home** (`/home`): Open **Home** > **Home** or navigate to `/home`.
- **More** (`/more`): Open **More** > **More** or navigate to `/more`.
- **Display** (`/view`): Navigate directly to `/view`.
- **Notifications** (`/notifications`): Navigate directly to `/notifications`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/home"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=button name=/Hide balances/`
- `role=row`
- `role=button name=/Show balances/`
- `role=link name='Money'`
- `role=heading name=/Recent activity/`
- `role=link name=/See all/`
- `role=button name=/Try again/`
- `data-testid="hp-markets"`
- `data-testid="home-label"`
- `data-testid="home-activity__row"`
- `data-testid="home-activity__kind"`
- `data-testid="home-started__count"`
- `role=heading name='Sign in to continue'`
- `role=navigation name='Main navigation'`
- `role=navigation name='Main'`
- `role=banner`
- `role=link`
- `role=link name='Trade'`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Home connects the user wallet using the same wallet state as Trade; check both after connecting.
- Notifications uses the in-app inbox on local stacks; external email/push/SMS gateways are intentionally absent.
- Top bar finder chord (Cmd/Ctrl+K or /) searches only non-hidden beta rooms.

# The journey harness rewrite

Cited by code as "piece N" (`apps/customer/tests/real-app/`, `tooling/scripts/local-test-*.mjs`).

- Journeys and their helpers import no CI tooling and no stack tooling. They reach the stack only through `tooling/scripts/local-test-facts.mjs` (plain values and the state-folder rule, node built-ins only; piece 3), files the stack writes in its state folder, and `tool()` in `stack.mjs`.
- `world-restore.mjs` alone puts the shared world back between files. The `declaredWorld` scan lives in `real-app/world-line.mjs` and the CI scan imports it, never the reverse (piece 2).
- A journey waits on what the TEST maker has quoted (the cycle record `run/market-cycle.json`, read by `market.mjs`; piece 1), never on time or the maker's log wording.
- `restartService(name, env)` is the one restart (piece 5); `real-app/totp.mjs` is the only writer of the founder steps file (piece 6); `afterNavigation(page, match)` binds a response wait across a reload or `goto` (piece 7).
- No step's words, assertions or timeouts change in any piece.
- Never in one PR: the harness and the judge's yardstick or seal (`tooling/ci/test-judge*`, `tooling/ci/ci-review/`, `journey-verdict.mjs`, `journey-seal.mjs`, `docs/runbooks/journey-baseline.json`). A piece touching a gate is a `gate:` PR with its own review; `journey.mjs` and `journey-freeze-guard.mjs` are gate files.
- A PR that changes a journey file names one of its steps.

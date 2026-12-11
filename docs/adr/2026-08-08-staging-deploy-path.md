# ADR: staging deploy path

Owner decision (Nitro, axis plan A3), 2026-08-08.

- Staging is a single parameterised host path, not production. It deploys only via `workflow_dispatch`. Deploy-on-merge-to-main is forbidden while the operator and the swarm share one GitHub identity (G5); landing G1 branch protection does not add a `push:` trigger without an explicit PR.
- Consume the existing Docker unit: `Dockerfile` + `docker-compose.apps.yml`. Do not invent a second image strategy.
- `APP_ENV=staging` is a fail-closed policy switch. Sanctions and pay-rail sandbox rules must stay enforced; setting `APP_ENV=dev` on a reachable host to make it boot is forbidden.
- GitHub Actions secrets are a named deviation from vault for staging only. Real staging credentials and host purchase are Class X2 (owner); never put placeholder secrets in the repo.
- Rollback is redeploy of the previous image tag; it is not the kill-switch.
- Threat model: `docs/THREAT-MODEL-STAGING-DEPLOY.md`.

## Beta posture (owner decision, 23 Nov 2026, #10217)

Beta mode is `APP_ENV=staging` plus `INTAFACED_BETA_POSTURE=test-networks`. It keeps every staging protection and opens only TEST networks and labelled TEST stand-ins; nothing is renamed to read as real. It never runs in `prod`, and `APP_ENV=dev` on a reachable host stays forbidden. Plain staging, without the switch, refuses every TEST network. The staging deploy's `posture` input defaults to beta; `posture: staging` clears it. Guard: `assertBetaPosture` (`packages/config/src/beta-posture.ts`).

## Try it (owner decision 48, 23 Oct 2026)

The owner accepted the temporary `Try it` workflow for click-through before any host exists: the random tunnel address shows in the public Actions log, the dev profile is reachable while the run lasts, and protection is the `TRY_PASSWORD` secret (admin-set, no agent sees it). It is not a staging host and not a deploy. It was removed 15 Nov 2026; restore from commit `9ef9844c1d`.

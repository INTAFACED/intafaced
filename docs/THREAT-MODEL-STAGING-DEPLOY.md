# Threat model — the staging deploy workflow

> Not current rules (2026-10-17). Kept because `tooling/scripts/fleet-tip-image.mjs` requires the namesquatting section naming `intafaced/app:dev`, and `.github/workflows/staging-deploy.yml` cites "partial failure". Where it disagrees with `AGENTS.md` or the code, they win.
> No deploy has ever run; there is no staging host. Fleet secrets live only in an owner-provisioned `.env` on the host, never in GitHub Actions. No agent creates secret values. Never run `docker compose config` on the host. A leaked secret is fixed only by rotation, which is Class X and Nitro's.
> The real boundary for `workflow_dispatch` is the `staging` environment's protection rules (main-only branch rule, required reviewers); that environment does not exist yet and creating it is Nitro's. GitHub runs the dispatched ref's copy of the workflow, so in-file checks (ancestry, trigger self-check) can be edited away and are only defence in depth.

## Registry and the unqualified image name (namesquatting)

`intafaced/app:dev` resolves against Docker Hub, which nobody here controls. The deploy must pull by digest from GHCR, tag it `intafaced/app:dev`, assert the local tag resolves to the pulled digest, then `compose up -d --no-build`.

## Partial failure

`migrate` runs before services start, so there is no automatic rollback; rollback is a deliberate human re-dispatch with `image_digest`. `APP_ENV=dev` to force a boot is forbidden. No pre-deploy database backup exists, so a failed migration on staging is recovered by rebuilding staging. Rollback is not a kill switch: that is `docs/runbooks/OPS-KILL-SWITCH-RUNBOOK.md`.

## Open owner decisions

- D1 `staging` environment with reviewers and a main-only branch rule (Nitro); D2 GHCR visibility and host pull auth; D3 whether staging shares any secret with production (recommendation: no); D4 backup and retention before a migration; D5 feature branches on staging, not before D1; D6 a vault for staging secrets.
- Host purchase (Class X), branch protection on `main` (G1), production deploy and rotation are Nitro's.

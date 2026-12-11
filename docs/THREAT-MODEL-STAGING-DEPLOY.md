# Threat model — the staging deploy workflow

> Not current rules (2026-10-17). This file stays only because tooling reads its path (`tooling/scripts/fleet-tip-image.mjs` requires the namesquatting section naming `intafaced/app:dev`; `.github/workflows/staging-deploy.yml` cites "partial failure"). Where it disagrees with [`AGENTS.md`](../AGENTS.md) or the code, they win.

Subject: `.github/workflows/staging-deploy.yml` only, under [`adr/2026-08-08-staging-deploy-path.md`](adr/2026-08-08-staging-deploy-path.md). No deploy has ever run; there is no staging host.

## Secrets

The workflow holds four transport secrets (`STAGING_SSH_HOST`, `_USER`, `_PRIVATE_KEY`, `_KNOWN_HOSTS`) and no fleet runtime secret. Fleet secrets live in an owner-provisioned `.env` on the host and are never put in GitHub Actions, so a compromise yields a host shell, not every platform secret. The four are environment secrets scoped to `staging`. An unset secret expands to the empty string, so the deploy fails on empty values and has no `:-` fallback. No agent creates secret values ("A key that an agent generated is a key an agent had").

## Log exposure

The repository is public and so are its Actions logs; masking loses to any transformation. Never run `docker compose config` on the host: it prints every resolved fleet secret.

A leaked secret is fixed only by rotation, which is Class X and Nitro's.

## Dispatch and branches

Only `workflow_dispatch` may trigger it; forks cannot reach it. `workflow_dispatch` runs the dispatched ref's copy of the file, so anyone who can push a branch can delete every in-file check (ancestry, trigger self-check). The real boundary is the `staging` environment's protection rules (main-only branch rule, required reviewers), held in repository configuration. That environment does not exist yet; creating it is Nitro's and the highest-value open item.

## The registry and the unqualified image name (namesquatting)

`docker-compose.apps.yml` names `intafaced/app:dev`, which docker resolves against Docker Hub, a namespace nobody here controls. If the tag is missing locally, compose pulls a stranger's image. So the deploy must, in this order: pull by digest from GHCR, tag it as `intafaced/app:dev`, assert the local tag resolves to the pulled digest, then `compose up -d --no-build`. The vendored shell image gets the same treatment. Infrastructure images in `docker-compose.yml` are still pulled by tag.

## Transport

`StrictHostKeyChecking=no` and `accept-new` are forbidden; `STAGING_SSH_KNOWN_HOSTS` is required and the owner captures the host key out of band. The rsync sends only the compose files and the paths they bind-mount, not the repository. `01_wallet_rpc` is never built or booted (OWNER-ACTIONS-WALLET-RPC-SECRETS §A4; `wallet-rpc-mainnet-scan` M6/M7).

## Partial failure

`migrate` runs before services start, so the schema has already changed when anything fails. There is no automatic rollback: older code on a newer schema is worse. On failure the workflow stops and leaves the stack; rollback is a deliberate re-dispatch with `image_digest` by a human who has decided the schema tolerates it. Rolling back the vendored shell is not possible, because one digest input cannot name two images. `cancel-in-progress` stays false and the concurrency group is the constant `staging-deploy`, so deploys never overlap across refs. Health is asserted from `docker inspect`: running healthy, running with no healthcheck, or exited with code 0 (`migrate` must exit 0). `APP_ENV=staging` and `INTERNAL_SERVICE_BODY_BIND=require` are forced; `APP_ENV=dev` to force a boot is forbidden. No pre-deploy database backup exists.

## Open owner decisions

- D1: create the `staging` environment with reviewers and a main-only branch rule (Nitro).
- D2: GHCR package visibility and how the host authenticates to pull.
- D3: whether staging shares any secret with production; the recommendation is no.
- D4: backup and retention before a migration runs.
- D5: whether to allow feature branches on staging; not before D1.
- D6: a vault for staging secrets, retiring the Actions-secrets deviation.
- Host purchase (Class X), branch protection on `main` (G1), production deploy and rotation are Nitro's.

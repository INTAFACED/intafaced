# ADR: staging deploy path

Owner decision (Nitro, axis plan A3), 2026-08-08.

- Staging deploys only via `workflow_dispatch`; deploy-on-merge is forbidden while operator and swarm share one GitHub identity (G5). Consume the existing Docker unit: `Dockerfile` + `docker-compose.apps.yml`.
- `APP_ENV=staging` is fail-closed; never `APP_ENV=dev` on a reachable host. Secrets in GitHub Actions are a named deviation for staging only; real credentials and host are Class X2 (owner). Rollback is redeploy, not the kill-switch. The workflow that did this never ran and was removed on 22 Dec 2026; a new one starts from this decision.
- Beta posture (owner decision, 23 Nov 2026, #10217): `APP_ENV=staging` plus `INTAFACED_BETA_POSTURE=test-networks` opens only labelled TEST networks; never in `prod`; the deploy's `posture` input defaults to beta. Guard `assertBetaPosture`.

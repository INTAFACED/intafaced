# Testing

- `*.pw.mjs` stay; older tests: 90d rule (`tooling/ci/ci-review/REVIEW.md`).
- Delete temp tests (`Tests kept: none`).
- Keep bar: catches regression types/lint miss (bugs/money/custody/auth/perms/identity/sanctions/freeze/secrets/data/migrations/proof/seal); lowest layer.
- Annotate: `// Catches: <regression> (#<bug>); <why>` (`tooling/ci/test-delta.mjs`).

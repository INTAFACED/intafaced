---
name: verify-intafaced
description: Drive Customer web app on local test stack in a shared slot (replaces manual restarts/Playwright probes).
---

# Verify INTAFACED

Local passes are not proof (CI Real-app journeys on PR head are). Never dispatch runs.

From root (`tooling/scripts/verify-app.mjs`):

```sh
pnpm local:stack verify map
pnpm local:stack verify launch [<J-id>]
pnpm local:stack verify drive <J-id> '#1' ['#2']
pnpm local:stack verify look <path> [--sign-up] [--selector <css>]
pnpm local:stack verify doctor
pnpm local:stack verify stop
```

- `map`→`features/README.md`, `features/<J-id>.md`; `launch` exit 3=no slot; quote `'#n'`; always `stop`.
- Port 3999 (TEST miner) shared: mining-pool only if `doctor` says `other slots up: none`.
- Persistent DB: `// Stack: fresh` needs new `LOCAL_STACK_STATE` (`docs/LOCAL-TEST-STACK.md`) launch→stop.
- Check `.verify/runs/.../summary.md` + `file:line` assertions (screenshots=viewport); report unrunnable steps (command + precondition).

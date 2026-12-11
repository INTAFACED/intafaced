# docs/

Current rules: [`../AGENTS.md`](../AGENTS.md). Proven and finished: INTAFACED/project-state `tooling/truth/SCOREBOARD.md` and `GOAL.md`. Code layout: [`ARCHITECTURE.md`](ARCHITECTURE.md). Services, ports and required env (generated): [`SERVICES.md`](SERVICES.md). Values blank until the owner publishes them, and the TEST profile: run `node tooling/scripts/owner-settings.mjs`, which writes `docs/OWNER-SETTINGS.md` on your machine (never committed).

A file stays here only if it is current truth or code, tests or CI read it by path. When a kept file disagrees with AGENTS.md or the code, AGENTS.md and the code win. Deleted docs are in git history (`git log --diff-filter=D -- docs/`).

Folders: [`adr/`](adr/) settled decisions; [`runbooks/`](runbooks/) operator procedures; [`refs/`](refs/) measured front-end references; [`agents/`](agents/) issue tracker, labels, domain notes; [`security/`](security/); [`decisions/`](decisions/); [`audit/`](audit/); [`audits/`](audits/); [`pay/`](pay/).

Files kept at this level (each read or cited by path from a CI gate, script or config):

- [`RUNNING.md`](RUNNING.md), [`LOCAL-TEST-STACK.md`](LOCAL-TEST-STACK.md), [`AI-GATEWAY-SOCKET.md`](AI-GATEWAY-SOCKET.md)
- [`LICENCE-POSITION.md`](LICENCE-POSITION.md)
- [`SECRET-ROTATION-READINESS.md`](SECRET-ROTATION-READINESS.md), [`OWNER-ACTIONS-WALLET-RPC-SECRETS.md`](OWNER-ACTIONS-WALLET-RPC-SECRETS.md), [`OWNER-ACTIONS-NOTIFY-GATEWAYS.md`](OWNER-ACTIONS-NOTIFY-GATEWAYS.md)
- [`runbooks/OPS-KILL-SWITCH-RUNBOOK.md`](runbooks/OPS-KILL-SWITCH-RUNBOOK.md), [`THREAT-MODEL-STAGING-DEPLOY.md`](THREAT-MODEL-STAGING-DEPLOY.md), [`THREAT-MODEL-BLUEPRINT-ATTESTATIONS.md`](THREAT-MODEL-BLUEPRINT-ATTESTATIONS.md)

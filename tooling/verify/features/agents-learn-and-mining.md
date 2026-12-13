# Agents, Academy Learn, and Mining Pool

AI agent directory/creation/connection, Academy courses & lessons, and mining pool workers, rewards, and status.

## Sub-features

### Beta screens in this area

- `/agents` (**/agents**)
- `/agents/new` (**New agent**) — Build an agent of your own
- `/agents/connect` (**Connect your assistant**) — Let your own AI assistant trade on a capped account
- `/agents/:agentId` (**Your agent**) — An agent of your own
- `/learn` (**Learn**) (alias -> `/help?at=learn`)
- `/academy/:slug` (**Academy reader**) — Read a learning path
- `/mining` (**/mining**)
- `/mining/workers` (**Mining workers**) — Pool activity and payouts
- `/mining/rewards` (**Mining rewards**) — Pool activity and payouts
- `/mining/status` (**Mining status**) — Pool activity and payouts

### Launch journeys covered

- **J-agents-01**: Find an agent, check what it may do, and run it once (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-agents-01.pw.mjs`)
- **J-agents-02**: Set my spending limits and see that a run I cannot pay for never starts (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-agents-02.pw.mjs`)
- **J-agents-08**: Give an agent an allowance and access I can revoke, and let it place an order I can see (7 steps, 7 automated — tests: `apps/customer/tests/real-app/J-agents-08.pw.mjs`)
- **J-agents-21**: I let my own AI assistant trade on a capped account I can revoke (19 steps, 19 automated — tests: `apps/customer/tests/real-app/J-agents-21.pw.mjs`)

## How to get to it (user POV)

- **/agents** (`/agents`): Navigate directly to `/agents`.
- **New agent** (`/agents/new`): Open **More** > **New agent** or navigate to `/agents/new`.
- **Connect your assistant** (`/agents/connect`): Open **More** > **Connect your assistant** or navigate to `/agents/connect`.
- **Your agent** (`/agents/:agentId`): Open **More** > **Your agent** or navigate to `/agents/sample-agent`.
- **Learn** (`/learn`): Open **More** > **Learn** or navigate to `/learn`.
- **Academy reader** (`/academy/:slug`): Open **More** > **Academy reader** or navigate to `/academy/getting-started`.
- **/mining** (`/mining`): Navigate directly to `/mining`.
- **Mining workers** (`/mining/workers`): Open **More** > **Mining workers** or navigate to `/mining/workers`.
- **Mining rewards** (`/mining/rewards`): Open **More** > **Mining rewards** or navigate to `/mining/rewards`.
- **Mining status** (`/mining/status`): Open **More** > **Mining status** or navigate to `/mining/status`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/agents"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=main`
- `role=region name='Session workspace'`
- `role=region name='Recorded sessions'`
- `role=row`
- `role=button name='Inspect session'`
- `role=region name='Selected session'`
- `role=link name=/^Agents/`
- `role=heading name='Agents'`
- `role=heading name='Agent catalogue'`
- `role=article`
- `role=heading`
- `role=textbox name='Search agents'`
- `role=form name='Spending limits'`
- `role=region name='Session'`
- `role=group name='Agent pages'`
- `role=button name='Build'`
- `role=form name='Agent builder'`
- `role=textbox name=/^Spend cap per session/`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Mining pool TEST miner port 3999 is shared across slots; run mining steps only when doctor shows no other live slots.
- Agents run with AGENTS_PROVIDER=mock on local test stacks; Academy video storage is absent locally.
- /learn and /academy/:slug are beta-shown even when no single journey opens them by direct URL.

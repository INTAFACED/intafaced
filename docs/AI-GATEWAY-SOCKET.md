# The AI gateway socket

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

The gateway is off unless you start the `ai` profile, and will not start without a config file. The repo names no provider, only a URL. Start: `docker compose -f docker-compose.apps.yml --profile ai up -d litellm svc-agents`; stop: `... --profile ai down litellm`, then unset `AGENTS_PROVIDER` or set `mock`. Wiring needs no change to `svc-agents`.

## 2.1 Config, outside the repo

This repo may not name providers or models (`.yaml` is inside the brand scan's extensions), so use `<…>` placeholders. `model_name` is OUR alias (what `AGENTS_UPSTREAM_MODELS` maps onto; keep `primary`, `fallback` stable); `model` is the provider's id and belongs only in this file.

Shape: `model_list` entries `primary` and `fallback`, each `litellm_params: { model: <provider>/<their-model-id>, api_key: os.environ/<KEY> }`; `router_settings: { fallbacks: [{ primary: ['fallback'] }], num_retries: 2 }`; `general_settings: { master_key: os.environ/LITELLM_MASTER_KEY }`.

## 3 Completions path: check, do not assume

`AGENTS_UPSTREAM_COMPLETIONS_PATH` defaults to `/v1/messages`, not verified against a live provider. Test it; a 404 means set it to `/v1/chat/completions`:

```bash
docker compose -f docker-compose.apps.yml --profile ai exec litellm \
  sh -c 'curl -sS -o /dev/null -w "%{http_code}\n" -X POST http://localhost:4400/v1/messages \
    -H "Authorization: Bearer $LITELLM_MASTER_KEY" -H "content-type: application/json" \
    -d "{\"model\":\"primary\",\"max_tokens\":1,\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}"'
```

## 4 What must not change

The gateway never faces the internet (`expose`, never `ports`). Metering is ours (`UsageMeter` via `ledger-client`); the gateway's cost numbers are not a second money book. `mock` stays the default provider. Tool-calling guardrails stay in `svc-agents`, which refuses to boot on `upstream` with no base URL.

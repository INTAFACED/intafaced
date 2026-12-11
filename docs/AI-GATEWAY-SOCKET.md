# The AI gateway socket

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

Operator runbook. The gateway is off unless you start the `ai` profile, and it will not start without a config file. No change to `svc-agents` is needed; the repo names no provider, only a URL.

## 2 · Turn it on

### 2.1 Write a config, outside the repo

Providers and models stay as `<…>` placeholders: this repo may not name them (`.yaml` is inside the brand scan's extensions).

```yaml
model_list:
  # `model_name` is OUR alias, the string AGENTS_UPSTREAM_MODELS maps onto.
  # `model` is the provider's own id and belongs only in this file.
  - model_name: primary
    litellm_params:
      model: <provider>/<their-model-id>
      api_key: os.environ/UPSTREAM_PROVIDER_KEY
  - model_name: fallback
    litellm_params:
      model: <other-provider>/<their-model-id>
      api_key: os.environ/OTHER_PROVIDER_KEY

router_settings:
  fallbacks: [{ primary: ['fallback'] }]
  num_retries: 2

general_settings:
  master_key: os.environ/LITELLM_MASTER_KEY
```

Keep aliases stable (`primary`, `fallback`): they are the only model vocabulary the platform sees.

### 2.2 Point the deployment at it

In `.env` (never committed):

```bash
LITELLM_CONFIG_PATH=/home/you/.intafaced/secrets/litellm.yaml
LITELLM_MASTER_KEY=<a long random string you generate>

AGENTS_PROVIDER=upstream
AGENTS_UPSTREAM_BASE_URL=http://litellm:4400
AGENTS_UPSTREAM_API_KEY=<the same LITELLM_MASTER_KEY>
AGENTS_UPSTREAM_AUTH_HEADER=Authorization
AGENTS_UPSTREAM_AUTH_PREFIX='Bearer '
AGENTS_UPSTREAM_MODELS={"default":"primary"}
```

### 2.3 Start it

```bash
docker compose -f docker-compose.apps.yml --profile ai up -d litellm svc-agents
```

## 3 · The completions path: check this, do not assume

`AGENTS_UPSTREAM_COMPLETIONS_PATH` defaults to `/v1/messages`, which has not been verified end to end against a live provider through LiteLLM. Test it first:

```bash
docker compose -f docker-compose.apps.yml --profile ai exec litellm \
  sh -c 'curl -sS -o /dev/null -w "%{http_code}\n" -X POST http://localhost:4400/v1/messages \
    -H "Authorization: Bearer $LITELLM_MASTER_KEY" -H "content-type: application/json" \
    -d "{\"model\":\"primary\",\"max_tokens\":1,\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}"'
```

A 404 means set `AGENTS_UPSTREAM_COMPLETIONS_PATH=/v1/chat/completions` and re-test.

## 4 · What must not change

- The gateway never faces the internet: `expose`, never `ports`. It holds provider credentials.
- Metering is ours: `UsageMeter` bills through `ledger-client`. The gateway's cost numbers are for the operator, not a second money book.
- `mock` stays the default provider, so bringing the fleet up cannot spend money.
- Tool-calling guardrails stay in `svc-agents`.

## 6 · Turning it off

```bash
docker compose -f docker-compose.apps.yml --profile ai down litellm
```

Then unset `AGENTS_PROVIDER` (or set `mock`). `svc-agents` refuses to boot on `upstream` with no base URL; keep that.

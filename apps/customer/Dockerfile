# Sole customer site; build from the repository root, independently of the
# service/admin image. Only browser assets reach the Nginx runtime stage.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
# The lockfile names these patches; `--frozen-lockfile` fails without them.
COPY patches ./patches
COPY packages ./packages
COPY apps/customer ./apps/customer
# The plugin that a seller downloads in Get paid.
COPY services/svc-get-paid/woocommerce/intafaced-for-woocommerce ./services/svc-get-paid/woocommerce/intafaced-for-woocommerce
# Every package build calls the repo's one compiler entry; CI=true above makes it run tsc.
COPY tooling/scripts/tsc.mjs tooling/scripts/ensure-built.mjs ./tooling/scripts/
# vite.config.ts imports these to start at all.
COPY tooling/scripts/local-jobs.mjs tooling/scripts/local-jobs.d.mts ./tooling/scripts/
COPY tooling/vitest/budget.mjs tooling/vitest/budget.d.mts tooling/vitest/timed-shard.mjs ./tooling/vitest/
COPY tooling/ci/test-results-reporter.mjs ./tooling/ci/
RUN pnpm install --frozen-lockfile --filter '@intafaced/customer...'
# Blank or test: a test-money build, whose page carries the TEST banner. real: a real-money build, which has none.
ARG VITE_MONEY
# Our support address, and the project id a phone's own wallet connects through. Blank leaves each out of the page.
ARG VITE_SUPPORT_EMAIL
ARG VITE_WALLET_RELAY_PROJECT_ID
ENV VITE_MONEY=$VITE_MONEY VITE_SUPPORT_EMAIL=$VITE_SUPPORT_EMAIL VITE_WALLET_RELAY_PROJECT_ID=$VITE_WALLET_RELAY_PROJECT_ID
RUN node apps/customer/deployment/validate-env.mjs \
    && pnpm --filter '@intafaced/customer^...' build \
    && pnpm --filter @intafaced/customer build:image \
    && node apps/customer/deployment/pack-files.mjs apps/customer/dist

FROM emscripten/emsdk:7.0.5@sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1 AS voice-wasm
WORKDIR /src
COPY tooling/voice/whisper-wasm.cpp tooling/voice/build-wasm.sh ./
RUN chmod +x /src/build-wasm.sh && /src/build-wasm.sh /out

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS voice-model
RUN mkdir -p /out && node -e " \
  const fs = require('node:fs'), crypto = require('node:crypto'); \
  const url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin'; \
  const want = 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'; \
  (async () => { \
    const res = await fetch(url, { redirect: 'follow' }); \
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status); \
    const h = crypto.createHash('sha256'), out = fs.createWriteStream('/out/ggml-small-q5_1.bin'); \
    for await (const c of res.body) { const b = Buffer.from(c); h.update(b); out.write(b); } \
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r()))); \
    const got = h.digest('hex'); \
    if (got !== want) throw new Error('SHA mismatch: ' + got); \
  })().catch((e) => { console.error(e); process.exit(1); });"

FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS runtime
COPY apps/customer/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/customer/caller-country.conf /etc/nginx/countries/caller-country.conf
# Security headers. The CSP is rendered at container start (the official image's
# entrypoint runs envsubst over /etc/nginx/templates) from these optional
# variables, all empty by default:
#   CUSTOMER_STORAGE_ORIGIN  origin of presigned video URLs
#   CUSTOMER_MEDIA_ORIGINS   further https origins for <video>/<audio>, space separated
#   CUSTOMER_SANDBOX_API_ORIGIN  the developer sandbox's API origin, which the API explorer calls with a sandbox key
#   CUSTOMER_EXCHANGE_ORIGIN  the exchange's own address, where the page reads the trader's own account
# An invalid value stops the container at start. The filter keeps envsubst away
# from nginx's own $variables.
COPY apps/customer/security-headers.conf.template /etc/nginx/templates/security-headers.conf.template
COPY apps/customer/security-headers-api.conf /etc/nginx/snippets/security-headers-api.conf
COPY apps/customer/security-headers-look.conf /etc/nginx/snippets/security-headers-look.conf
COPY apps/customer/security-headers-voice.conf /etc/nginx/snippets/security-headers-voice.conf
COPY apps/customer/csp-origins.envsh /docker-entrypoint.d/16-customer-csp-origins.envsh
RUN chmod 0755 /docker-entrypoint.d/16-customer-csp-origins.envsh
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/snippets \
    NGINX_ENVSUBST_FILTER=^CUSTOMER_CSP_
COPY --from=build /app/apps/customer/dist /usr/share/nginx/html
COPY --from=voice-wasm /out /usr/share/nginx/html/voice
COPY --from=voice-model /out/ggml-small-q5_1.bin /usr/share/nginx/html/voice/ggml-small-q5_1.bin
EXPOSE 80

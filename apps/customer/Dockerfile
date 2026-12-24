# Sole customer site; build from the repository root, independently of the
# service/admin image. Only browser assets reach the Nginx runtime stage.
FROM node:24-bookworm-slim AS build
ENV CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
# The lockfile names these patches; `--frozen-lockfile` fails without them.
COPY patches ./patches
COPY packages ./packages
COPY apps/customer ./apps/customer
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
    && pnpm --filter @intafaced/customer build:image

FROM nginx:1.30.5-alpine AS runtime
COPY apps/customer/nginx.conf /etc/nginx/conf.d/default.conf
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
COPY apps/customer/security-headers-sign.conf /etc/nginx/snippets/security-headers-sign.conf
COPY apps/customer/security-headers-look.conf /etc/nginx/snippets/security-headers-look.conf
COPY apps/customer/csp-origins.envsh /docker-entrypoint.d/16-customer-csp-origins.envsh
COPY apps/customer/next-front.envsh /docker-entrypoint.d/17-customer-next-front.envsh
RUN chmod 0755 /docker-entrypoint.d/16-customer-csp-origins.envsh /docker-entrypoint.d/17-customer-next-front.envsh
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/snippets \
    NGINX_ENVSUBST_FILTER=^CUSTOMER_CSP_
COPY --from=build /app/apps/customer/dist /usr/share/nginx/html
EXPOSE 80

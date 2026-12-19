#!/usr/bin/env bash
# The test environment, one KEY=value per line: the test-infra action writes it to GITHUB_ENV for the test jobs, and the
# "Typecheck & build" job exports it for its build alone. turbo.json's globalEnv names these keys, so they are part of
# every build's hash: with them only in the test jobs, a test job's build never matched the entries the build job
# saves, and rebuilt every package (#14586).
#
# Residual #9: every money suite must hit real Postgres on CI, not skip.
# Target `intafaced_test`, not `intafaced`: `assertTestDatabase` refuses any database not ending in `_test`,
# so CI satisfies the rule developers live by, and CI is the only place that proves the isolated database
# can be bootstrapped. 127.0.0.1 (not localhost) so Node does not try IPv6 ::1 before Postgres is up.
set -euo pipefail
echo 'CI=true'
echo 'REQUIRE_POSTGRES=1'
echo 'TEST_DATABASE_URL=postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test'
for pair in PAY:svc_pay IDENTITY:svc_identity TOKEN:svc_token TRADE:svc_trade P2P:svc_p2p BANK:svc_bank \
            BLUEPRINT:svc_blueprint AGENTS:svc_agents NOTIFY:svc_notify SUPPORT:svc_support; do
  echo "TEST_DATABASE_URL_${pair%%:*}=postgres://${pair##*:}:${pair##*:}@127.0.0.1:5432/intafaced_test"
done
echo 'TEST_DATABASE_URL_SUPPORT_ADMIN=postgres://intafaced:intafaced@127.0.0.1:5432/postgres'
echo 'REDIS_URL=redis://127.0.0.1:6379'
echo 'NATS_URL=nats://127.0.0.1:4222'
# svc-protocol's CREATE2 cross-check proves an address shown to a user is the one the factory deploys to.
# It skips on a laptop with no chain and must never skip here.
echo 'REQUIRE_EVM_CHAIN=1'
echo 'PROTOCOL_RPC_URL=http://127.0.0.1:8545'
# svc-indexer's adapter suite shares 8545; its reorg suite must not (see the second chain in the test-infra action).
echo 'INDEXER_RPC_URL=http://127.0.0.1:8545'
echo 'INDEXER_REORG_RPC_URL=http://127.0.0.1:8546'

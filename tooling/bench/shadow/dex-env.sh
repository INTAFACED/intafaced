# The owner values svc-dex runs with in the shadow bench (project-state#4572): every one set, labelled TEST, one fake
# upstream (`shadow-drive --serve-upstream`) for the internal book and the hide list. Sourced by the bench workflow and by hand.
export APP_ENV=test OTEL_ENABLED=false LOG_LEVEL=warn INTAFACED_SANCTIONS_REGIONS=KP INTAFACED_SANCTIONS_LIST_SOURCE=TEST-shadow
export EDGE_PRINCIPAL_SECRET=dev-only-dummy-bench-edge-secret-0123456789abcdef0123456789
export MATCHING_URL=http://127.0.0.1:45998 OPS_URL=http://127.0.0.1:45998 INDEXER_URL=http://127.0.0.1:45998
export QUOTE_MAX_AGE_MS=2000 DEX_QUOTE_DEPTH=50 DEX_INTERNAL_BOOK_ENABLED=true DEX_INTERNAL_BOOK_FEE_BPS=20
export DEX_ORDER_MIN_SIZE=1 DEX_ORDER_RESTRICTED_TOKENS='[]' DEX_ORDER_WARN_TOKENS='[]' DEX_ORDER_SLIPPAGE_BPS=50
export DEX_ORDER_ORACLE_MAX_AGE_MS=1000
export DEX_ORDER_DOMAIN='{"name":"TEST INTAFACED","version":"1","chainId":1,"verifyingContract":"0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"}'
export DEX_AUTH_SECRET=dev-only-dummy-bench-dex-auth-secret-0123456789abcdef0123 DEX_AUTH_ACCESS_TTL_SECONDS=900 DEX_AUTH_REFRESH_TTL_SECONDS=86400
export DEX_ORDER_CAP_SCHEDULE='[{"token":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","symbol":"TEST","max":"1000000"}]'

# In line/. TESTS: a commit whose tests are laid over this one's code, to see which of them it fails.
set -e
if [ -n "$TESTS" ]; then (cd repo; git fetch -q --depth 1 origin "$TESTS"; git checkout -q FETCH_HEAD -- $(git ls-tree -r --name-only FETCH_HEAD packages/market-reader/src packages/venue-practice/src | grep -E '\.(test|testkit)\.ts$')); fi
python3 - <<'P'
import json
json.dump({"extends":"./repo/tsconfig.base.json","compilerOptions":{"noEmit":True,"composite":False,"incremental":False,"declaration":False,"declarationMap":False,"skipLibCheck":True,"types":["node"],"typeRoots":["./node_modules/@types"],"paths":{"@intafaced/*/package.json":["./repo/packages/*/package.json"],"@intafaced/venue-hyperliquid/*":["./repo/packages/venue-hyperliquid/src/*.ts"],"@intafaced/ledger-client/*":["./repo/packages/ledger-client/src/*.ts"],"@intafaced/venue-contracts/*":["./repo/packages/venue-contracts/src/*.ts"],"@intafaced/*":["./repo/packages/*/src/index.ts"]}},"include":["repo/packages/market-reader/src/**/*.ts","repo/packages/venue-practice/src/**/*.ts"]},open('tsconfig-t.json','w'))
P
echo "types:"; (node_modules/.bin/tsc -p tsconfig-t.json 2>&1 || true) | grep -E "packages/(market-reader|venue-practice)" | head -20 || true
echo "format:"; (cd repo; ../node_modules/.bin/prettier --check packages/market-reader/src/*.ts packages/market-reader/README.md packages/venue-practice/src/*.ts 2>&1 | tail -5) || true
NO_COLOR=1 node_modules/.bin/vitest run --config vitest.config.mjs packages/market-reader packages/venue-practice > last.log 2>&1 || true
grep -E "^ +[×✗]|^ FAIL|Error: |Tests  |^[-+] |^ ❯ packages|^\s+[0-9]+\| .*expect" last.log | cut -c1-260 | head -150

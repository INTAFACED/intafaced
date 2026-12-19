import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const customerDir = resolve(here, '../..');
const repoRoot = resolve(customerDir, '../..');
const outDir = resolve(
  process.env.OUT_DIR ?? join(process.env.HOME ?? '', 'Documents/From-agents/Desktop-directions-2026-12-19/A-evolution-pro'),
);
const appDir = join(outDir, 'app');
const siteDir = join(appDir, 'site');

mkdirSync(outDir, { recursive: true });
rmSync(appDir, { recursive: true, force: true });
mkdirSync(siteDir, { recursive: true });

execFileSync('npx', ['vite', 'build', '--config', 'proto/direction-a/vite.config.ts', '--outDir', siteDir], {
  cwd: customerDir,
  stdio: 'inherit',
});
execFileSync('npx', ['vite', 'build', '--config', 'proto/direction-a/serve.vite.config.ts', '--outDir', appDir], {
  cwd: customerDir,
  stdio: 'inherit',
});
cpSync(join(repoRoot, 'tooling/shots/recording'), join(appDir, 'recording'), { recursive: true });
for (const name of ['20261213020000_help_topics.sql', '20261213030000_help_answers_drawn.sql']) {
  cpSync(join(repoRoot, 'services/svc-support/drizzle', name), join(appDir, name));
}

const start = `#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "INTAFACED Evolution Pro needs Node.js 22 or newer: https://nodejs.org"
  read -r -p "Press Return to close." _
  exit 1
fi
PORT="\${PORT:-47311}"
while lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; do PORT=$((PORT + 1)); done
echo "INTAFACED · Direction A, Evolution Pro, on http://127.0.0.1:$PORT/trade/futures"
echo "Demo data only: nothing is signed or sent. Close this window to stop."
node "$DIR/app/serve.mjs" "$PORT" &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true' EXIT INT TERM
for _ in $(seq 1 60); do
  curl -fsS "http://127.0.0.1:$PORT/trade/futures" >/dev/null 2>&1 && break
  sleep 0.15
done
if [ -z "\${NO_OPEN:-}" ] && command -v open >/dev/null 2>&1; then open "http://127.0.0.1:$PORT/trade/futures"; fi
wait "$SERVER"
`;
const startPath = join(outDir, 'Start.command');
writeFileSync(startPath, start, 'utf8');
chmodSync(startPath, 0o755);
console.log(startPath);

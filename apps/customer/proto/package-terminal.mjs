import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const customerDir = resolve(here, '..');
const repoRoot = resolve(customerDir, '../..');
const outDir = resolve(
  process.env.OUT_DIR ?? join(process.env.HOME ?? '', 'Documents/From-agents/Desktop-directions-2026-12-19/C-terminal'),
);
const appDir = join(outDir, 'app');
const siteDir = join(appDir, 'site');

mkdirSync(outDir, { recursive: true });
rmSync(appDir, { recursive: true, force: true });
mkdirSync(siteDir, { recursive: true });

console.log('[package] Building Direction C static site...');
execFileSync('npx', ['vite', 'build', '--config', 'proto/demo.vite.config.ts', '--outDir', siteDir], {
  cwd: customerDir,
  stdio: 'inherit',
});

console.log('[package] Building standalone offline demo server...');
execFileSync('npx', ['vite', 'build', '--config', 'proto/terminal-serve.vite.config.ts', '--outDir', appDir], {
  cwd: customerDir,
  stdio: 'inherit',
});

console.log('[package] Copying demo-world recording fixtures & support drizzle SQL...');
cpSync(join(repoRoot, 'tooling/shots/recording'), join(appDir, 'recording'), { recursive: true });
for (const name of ['20261213020000_help_topics.sql', '20261213030000_help_answers_drawn.sql']) {
  cpSync(join(repoRoot, 'services/svc-support/drizzle', name), join(appDir, name));
}

const startScript = `#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required to run INTAFACED Direction C (Terminal)."
  exit 1
fi

PORT="\${PORT:-47313}"
while lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; do
  PORT=$((PORT + 1))
done

echo "Starting INTAFACED · Direction C (Terminal) offline on http://127.0.0.1:$PORT/trade/futures"
echo "Demo data only. Close this window (or press Ctrl+C) to stop."

PORT="$PORT" node "$DIR/app/serve.mjs" &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT INT TERM

for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$PORT/trade/futures" >/dev/null 2>&1; then
    break
  fi
  sleep 0.15
done

if [ -z "\${NO_OPEN:-}" ] && command -v open >/dev/null 2>&1; then
  open "http://127.0.0.1:$PORT/trade/futures"
fi

wait "$SERVER_PID"
`;

const startPath = join(outDir, 'Start.command');
writeFileSync(startPath, startScript, 'utf8');
chmodSync(startPath, 0o755);

const barMeta = {
  desk: '/trade/futures',
  markets: '/trade',
  coin: '/coin/BTC',
  home: '/home',
  money: '/money',
  ticker: true,
};
writeFileSync(join(outDir, 'bar.json'), `${JSON.stringify(barMeta, null, 2)}\n`, 'utf8');

console.log(`[package] Ready: ${startPath}`);

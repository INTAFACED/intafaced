// The types and tests of every package the open changes touch, on all of them together.
import { spawnSync } from 'node:child_process';
const go = (cmd, args, env = {}) => { console.log('RUN', cmd, args.join(' ')); const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } }); console.log('RESULT', r.status === 0 ? 'ok' : `failed ${r.status}`, cmd, args.join(' ').slice(0, 160)); return r.status; };
const names = ['contracts', 'market-reader', 'venue-contracts', 'venue-hyperliquid', 'venue-practice', 'svc-notify', 'svc-trade'];
go('docker', ['run', '-d', '--rm', '-p', '5432:5432', '-e', 'POSTGRES_USER=intafaced', '-e', 'POSTGRES_PASSWORD=intafaced', '-e', 'POSTGRES_DB=intafaced_test', 'postgres:16-alpine', '-c', 'max_connections=300', '-c', 'fsync=off']);
let bad = go('pnpm', ['turbo', 'run', 'build', 'typecheck', ...names.map((n) => `--filter=@intafaced/${n}...`)]);
for (const n of names) bad |= go('pnpm', ['--filter', `@intafaced/${n}`, 'exec', 'vitest', 'run', '--reporter=dot'], { TEST_DATABASE_URL: 'postgres://intafaced:intafaced@localhost:5432/intafaced_test' });
bad |= go('node', ['--test', 'tooling/scripts/local-test-state.test.mjs', 'tooling/scripts/one-file.test.mjs', 'tooling/scripts/local-test-host.test.mjs', 'tooling/scripts/local-test-stack.test.mjs', 'tooling/scripts/stack-switch.test.mjs']);
process.exitCode = bad ? 1 : 0;

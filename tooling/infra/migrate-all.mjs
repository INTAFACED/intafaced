#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const SERVICES = [
  ['svc-identity', 'identity'],
  ['svc-trade', 'trade'],
  ['svc-protocol', 'protocol'],
  ['svc-indexer', 'indexer'],
  ['svc-notify', 'notify'],
  ['svc-support', 'support'],
  ['svc-ops', 'ops', 'src/db/migrate.ts'],
  ['svc-payout-desk', 'payout_desk'],
  ['svc-personal-pay', 'personal_pay'],
  ['svc-get-paid', 'get_paid'],
  ['svc-money', 'money'],
  ['svc-savings', 'savings'],
  ['svc-onchain-desk', 'onchain_desk'],
  ['svc-partner-desk', 'partner_desk'],
  ['svc-strategy-lab', 'strategy_lab'],
  ['svc-trader-record', 'trader_record'],
  ['svc-follow', 'follow'],
];

const host = process.env.POSTGRES_HOST ?? 'postgres';
const port = process.env.POSTGRES_PORT ?? '5432';
const database = process.env.POSTGRES_DB ?? 'intafaced';

// Each schema has its own role, connection and migration table. Keep the files
// within it serial and bound concurrent connections (project-state decision PR #5649).
const concurrency = 4;
const pending = SERVICES.values();
const failures = [];
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^SVC_.*_DB_PASSWORD$/.test(name)));

async function migrate(service, schema, script = 'scripts/migrate.ts') {
  const password = process.env[`SVC_${schema.toUpperCase()}_DB_PASSWORD`] || `svc_${schema}`;
  const url = `postgres://svc_${schema}:${encodeURIComponent(password)}@${host}:${port}/${database}${process.env.DATABASE_LINE ?? ''}`;
  console.log(`\n── ${service} (schema "${schema}", role "svc_${schema}")`);

  const cwd = new URL(`../../services/${service}/`, import.meta.url);
  const tsx = createRequire(new URL('package.json', cwd)).resolve('tsx/cli');
  const child = spawn(process.execPath, [tsx, script], {
    cwd,
    stdio: 'inherit',
    env: { ...env, DATABASE_URL: url },
  });
  const [code, signal] = await once(child, 'close');
  if (code !== 0) failures.push(`${service} (${signal ? 'signal ' + signal : 'exit ' + code})`);
}

async function worker() {
  for (const [service, schema, script] of pending) {
    try {
      await migrate(service, schema, script);
    } catch (error) {
      failures.push(`${service} (${error.code ?? 'could not start migration'})`);
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, worker));

if (failures.length > 0) {
  console.error(`\n✖ migrations failed:\n  - ${failures.join('\n  - ')}\n`);
  process.exit(1);
}

console.log('\n✓ all schemas migrated\n');

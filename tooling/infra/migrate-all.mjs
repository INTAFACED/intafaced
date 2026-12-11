#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const SERVICES = [
  ['svc-identity', 'identity'],
  ['svc-token', 'token'],
  ['svc-trade', 'trade'],
  ['svc-pay', 'pay'],
  ['svc-p2p', 'p2p'],
  ['svc-blueprint', 'blueprint'],
  ['svc-protocol', 'protocol'],
  ['svc-indexer', 'indexer'],
  ['svc-notify', 'notify'],
  ['svc-support', 'support'],
  ['svc-market', 'market'],
  ['svc-mining-pool', 'mining_pool'],
  ['svc-ops', 'ops'],
  ['svc-quant', 'quant'],
  ['svc-campaigns', 'campaigns'],
];

const host = process.env.POSTGRES_HOST ?? 'postgres';
const port = process.env.POSTGRES_PORT ?? '5432';
const database = process.env.POSTGRES_DB ?? 'intafaced';

const failures = [];

for (const [service, schema] of SERVICES) {
  const password = process.env[`SVC_${schema.toUpperCase()}_DB_PASSWORD`] || `svc_${schema}`;
  const url = `postgres://svc_${schema}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
  console.log(`\n── ${service} (schema "${schema}", role "svc_${schema}")`);

  const result = spawnSync('pnpm', ['--filter', `@intafaced/${service}`, 'db:migrate'], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url },
    shell: process.platform === 'win32',
  });

  if (result.status !== 0) failures.push(`${service} (exit ${result.status ?? 'signal ' + result.signal})`);
}

if (failures.length > 0) {
  console.error(`\n✖ migrations failed:\n  - ${failures.join('\n  - ')}\n`);
  process.exit(1);
}

console.log('\n✓ all schemas migrated\n');

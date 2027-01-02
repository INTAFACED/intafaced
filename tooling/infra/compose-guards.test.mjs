import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const compose = readFileSync(fileURLToPath(new URL('../../docker-compose.apps.yml', import.meta.url)), 'utf8');

test('no service connects with a password compose cannot rotate', () => {
  assert.deepEqual(compose.match(/postgres:\/\/(svc_[a-z0-9_]+):\1@/g) ?? [], []);
});

test('the screening list reaches every service, not only the edge', () => {
  const start = compose.indexOf('x-service-env: &service-env');
  assert.ok(start >= 0, 'compose has the shared service settings');
  const block = compose.slice(start, compose.indexOf('\nx-', start + 1));
  for (const name of ['INTAFACED_SANCTIONS_REGIONS', 'INTAFACED_SANCTIONS_LIST_SOURCE'])
    assert.match(block, new RegExp(`\\n  ${name}: \\$\\{${name}:-\\}`));
});

test('svc-bank money-out step-up defaults to required', () => {
  assert.match(compose, /BANK_STEP_UP_MONEY_OUT:\s*\$\{BANK_STEP_UP_MONEY_OUT:-required\}/);
});

// Catches: a service whose settings have no way in, and one that is handed another service's secrets.
test('each service is given its own settings file, and no other', () => {
  const services = compose.split(/\n(?=  [a-z0-9-]+:\n)/).filter((block) => /\n      SERVICE_NAME: /.test(block));
  assert.ok(services.length >= 12, `${services.length} services`);
  for (const block of services) {
    const [, name] = /\n      SERVICE_NAME: (\S+)/.exec(block);
    const files = [...block.matchAll(/SETTINGS_DIR:-\.\/\.env\.d\}\/([a-z0-9-]+)\.env/g)].map((found) => found[1]);
    assert.deepEqual(files, [name]);
  }
});

// Catches: a container whose log grows until the disk is full and the database stops, for everybody.
test('every container that stays up has a limit on its log', () => {
  const services = compose.split(/\n(?=  [a-z0-9-]+:\n)/).filter((block) => /\n    (restart: unless-stopped|<<: \*app)\n/.test(block));
  assert.ok(services.length >= 17, `${services.length} services`);
  assert.match(compose, /\nx-logs: &logs\n  driver: json-file\n  options: \{ max-size: \d+m, max-file: '\d+', compress: 'true' \}\n/);
  assert.match(compose.slice(compose.indexOf('\nx-app: &app'), compose.indexOf('\nx-service-env')), /\n  logging: \*logs\n/);
  for (const block of services) assert.match(block, /\n    (logging: \*logs|<<: \*app)\n/, block.trim().split('\n')[0]);
});

// Catches: a new version that comes up at another address, which leaves everybody with a 502 until somebody restarts nginx.
test('whatever the site passes calls on to has an address that never changes', () => {
  const nginx = readFileSync(fileURLToPath(new URL('../../apps/customer/nginx.conf', import.meta.url)), 'utf8').replace(/#.*$/gm, '');
  const behind = [...new Set([...nginx.matchAll(/\b(svc-[a-z]+):\d+/g)].map((found) => found[1]))];
  assert.deepEqual(behind.sort(), ['svc-edge', 'svc-ws']);
  for (const name of behind) {
    const block = compose.split(/\n(?=  [a-z0-9-]+:\n)/).find((one) => one.startsWith(`  ${name}:\n`));
    assert.match(block, /\n      front: \{ ipv4_address: 172\.30\.0\.\d+ \}\n/, name);
  }
});

// Catches: a schema whose role gets a password of its own on a host, while the migrations still come with the published one. Nothing starts then.
test('the migrations are given the password of every role they sign in with', () => {
  const jobs = readFileSync(fileURLToPath(new URL('./migrate-all.mjs', import.meta.url)), 'utf8');
  const schemas = [...jobs.matchAll(/\['svc-[a-z-]+', '([a-z_]+)'/g)].map((found) => found[1]);
  assert.ok(schemas.length >= 17, `${schemas.length} schemas`);
  const block = compose.split(/\n(?=  [a-z0-9-]+:\n)/).find((one) => one.includes('container_name: intafaced-migrate\n'));
  for (const schema of schemas) assert.ok(block.includes(`SVC_${schema.toUpperCase()}_DB_PASSWORD: \${`), schema);
});

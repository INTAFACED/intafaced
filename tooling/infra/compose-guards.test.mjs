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
  assert.ok(services.length >= 17, `${services.length} services`);
  for (const block of services) {
    const [, name] = /\n      SERVICE_NAME: (\S+)/.exec(block);
    const files = [...block.matchAll(/SETTINGS_DIR:-\.\/\.env\.d\}\/([a-z0-9-]+)\.env/g)].map((found) => found[1]);
    assert.deepEqual(files, [name]);
  }
});

// Catches: a container whose log grows until the disk is full and the database stops, for everybody.
test('every container that stays up has a limit on its log', () => {
  const services = compose.split(/\n(?=  [a-z0-9-]+:\n)/).filter((block) => /\n    (restart: unless-stopped|<<: \*app)\n/.test(block));
  assert.ok(services.length >= 20, `${services.length} services`);
  assert.match(compose, /\nx-logs: &logs\n  driver: json-file\n  options: \{ max-size: \d+m, max-file: '\d+', compress: 'true' \}\n/);
  assert.match(compose.slice(compose.indexOf('\nx-app: &app'), compose.indexOf('\nx-service-env')), /\n  logging: \*logs\n/);
  for (const block of services) assert.match(block, /\n    (logging: \*logs|<<: \*app)\n/, block.trim().split('\n')[0]);
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./run-targeted-tests.mjs', import.meta.url));
const TASKS = JSON.parse(readFileSync(new URL('../../turbo.json', import.meta.url), 'utf8')).tasks;

function commandsFor(dir, name, file) {
  const root = mkdtempSync(join(tmpdir(), 'targeted-tests-'));
  try {
    mkdirSync(join(root, 'bin'));
    mkdirSync(join(root, dir, 'src'), { recursive: true });
    writeFileSync(join(root, 'turbo.json'), JSON.stringify({ tasks: TASKS }));
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ name }));
    writeFileSync(join(root, dir, file), '');
    writeFileSync(join(root, 'bin', 'pnpm'), '#!/bin/sh\necho "$*" >> "$PNPM_LOG"\n');
    chmodSync(join(root, 'bin', 'pnpm'), 0o755);
    const log = join(root, 'pnpm.log');
    const r = spawnSync(process.execPath, [SCRIPT], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`,
        PNPM_LOG: log,
        TARGETED_TESTS: JSON.stringify([`${dir}/${file}`]),
        TARGETED_BUILD_DIRS: '[]',
        TARGETED_SHARD: '1/1',
      },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return readFileSync(log, 'utf8').trim().split('\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Catches: a Customer test that imports a service's source going red on main because @intafaced/db was never built (#16081).
test("a targeted run builds what turbo.json's test task for that package builds first, before its tests", () => {
  const customer = commandsFor('apps/customer', '@intafaced/customer', 'src/a.test.ts');
  const build = customer.findIndex((c) => c.includes('turbo run build') && c.includes('--filter=@intafaced/db...'));
  assert.ok(build >= 0, customer.join('\n'));
  assert.ok(customer.findIndex((c) => c.includes('vitest run')) > build, customer.join('\n'));

  const ws = commandsFor('services/svc-ws', '@intafaced/svc-ws', 'src/a.test.ts');
  const jar = ws.findIndex((c) => c.includes('turbo run @intafaced/sbe-codec#build:jar'));
  assert.ok(jar >= 0, ws.join('\n'));
  assert.ok(ws.findIndex((c) => c.includes('vitest run')) > jar, ws.join('\n'));
});

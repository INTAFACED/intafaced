import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BUILD_SCOPE_SWITCH, buildCommand } from './build-scope.mjs';

const beta = { [BUILD_SCOPE_SWITCH]: 'low', XDG_RUNTIME_DIR: '/run/user/1000' };
const found = () => '/usr/bin/systemd-run';
const missing = () => '';

test('under the beta with systemd-run, a build runs in its own scope at CPU and IO weight 500', () => {
  assert.deepEqual(buildCommand('pnpm', ['--filter', '@intafaced/customer...', 'build'], { env: beta, systemdRun: found }), [
    '/usr/bin/env',
    [
      'XDG_RUNTIME_DIR=/run/user/1000',
      '/usr/bin/systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '-p',
      'CPUWeight=500',
      '-p',
      'IOWeight=500',
      '--',
      'pnpm',
      '--filter',
      '@intafaced/customer...',
      'build',
    ],
  ]);
  assert.deepEqual(buildCommand('/home/x/.cargo/bin/cargo', ['build', '--release'], { env: beta, systemdRun: found }), [
    '/usr/bin/env',
    [
      'XDG_RUNTIME_DIR=/run/user/1000',
      '/usr/bin/systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '-p',
      'CPUWeight=500',
      '-p',
      'IOWeight=500',
      '--',
      '/home/x/.cargo/bin/cargo',
      'build',
      '--release',
    ],
  ]);
});

test('everywhere else the command is untouched, and systemd-run is not even looked for without the switch', () => {
  const asked = [];
  const look = () => (asked.push(1), '/usr/bin/systemd-run');
  const same = ['pnpm', ['build']];
  assert.deepEqual(buildCommand('pnpm', ['build'], { env: {}, systemdRun: look }), same, 'no switch (a journey stack, a laptop)');
  assert.deepEqual(
    buildCommand('pnpm', ['build'], { env: { [BUILD_SCOPE_SWITCH]: 'on', XDG_RUNTIME_DIR: '/run/user/1000' }, systemdRun: look }),
    same,
  );
  assert.deepEqual(buildCommand('pnpm', ['build'], { env: { [BUILD_SCOPE_SWITCH]: 'low' }, systemdRun: look }), same, 'no user manager');
  assert.deepEqual(asked, []);
  assert.deepEqual(buildCommand('pnpm', ['build'], { env: beta, systemdRun: missing }), same, 'no systemd-run (macOS)');
});

test('a wrapped build keeps its exit status, folder and environment, and systemd-run gets the user manager from a bare env', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-scope-'));
  const fake = path.join(dir, 'systemd-run');
  fs.writeFileSync(
    fake,
    `#!/bin/sh\n[ -n "$XDG_RUNTIME_DIR" ] || exit 70\nprintf '%s\\n' "$@" > "${dir}/args"\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`,
    {
      mode: 0o755,
    },
  );
  const [cmd, args] = buildCommand('sh', ['-c', 'pwd > out; printf %s "$BUILD_MARK" >> out; exit 3'], {
    env: beta,
    systemdRun: () => fake,
  });
  const r = spawnSync(cmd, args, { cwd: dir, env: { PATH: process.env.PATH, BUILD_MARK: 'kept' } });
  assert.equal(r.status, 3, 'a failed build still fails');
  assert.equal(fs.readFileSync(path.join(dir, 'out'), 'utf8'), `${fs.realpathSync(dir)}\nkept`);
  assert.match(
    fs.readFileSync(path.join(dir, 'args'), 'utf8'),
    /^--user\n--scope\n--quiet\n--collect\n-p\nCPUWeight=500\n-p\nIOWeight=500\n--\nsh\n/,
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

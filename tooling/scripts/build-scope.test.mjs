import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCommand } from './build-scope.mjs';

const fakeSystemdRun = () => '/usr/bin/systemd-run';

// Catches: local/beta builds spilling onto beta's reserved CPUs (12-15) or starving beta Postgres/WAL I/O (project-state#5643).
test('buildCommand pins AllowedCPUs=0-11 and IOWeight=100 on 16+ CPU hosts', () => {
  const env = {
    LOCAL_STACK_BUILD_SCOPE: 'low',
    XDG_RUNTIME_DIR: '/run/user/1000',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  };
  for (const cpuCount of [16, 32]) {
    const [cmd, args] = buildCommand('pnpm', ['build'], { env, systemdRun: fakeSystemdRun, cpuCount });
    assert.equal(cmd, '/usr/bin/env');
    assert.deepEqual(args, [
      'XDG_RUNTIME_DIR=/run/user/1000',
      'DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus',
      '/usr/bin/systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '-p',
      'CPUWeight=500',
      '-p',
      'IOWeight=100',
      '-p',
      'AllowedCPUs=0-11',
      '--',
      'pnpm',
      'build',
    ]);
  }
});

test('buildCommand omits AllowedCPUs on hosts with fewer than 16 CPUs while keeping CPUWeight=500 and IOWeight=100', () => {
  const env = { LOCAL_STACK_BUILD_SCOPE: 'low', XDG_RUNTIME_DIR: '/run/user/1000' };
  for (const cpuCount of [4, 8, 15]) {
    const [cmd, args] = buildCommand('pnpm', ['build'], { env, systemdRun: fakeSystemdRun, cpuCount });
    assert.equal(cmd, '/usr/bin/env');
    assert.deepEqual(args, [
      'XDG_RUNTIME_DIR=/run/user/1000',
      '/usr/bin/systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '-p',
      'CPUWeight=500',
      '-p',
      'IOWeight=100',
      '--',
      'pnpm',
      'build',
    ]);
    assert.equal(
      args.some((a) => a.startsWith('AllowedCPUs=')),
      false,
    );
  }
});

test('buildCommand honors LOCAL_STACK_BUILD_CPUS override and disables pinning with all', () => {
  const base = { LOCAL_STACK_BUILD_SCOPE: 'low', XDG_RUNTIME_DIR: '/run/user/1000' };

  const [, customOn16] = buildCommand('cargo', ['build'], {
    env: { ...base, LOCAL_STACK_BUILD_CPUS: ' 0-7 ' },
    systemdRun: fakeSystemdRun,
    cpuCount: 16,
  });
  assert.ok(customOn16.includes('AllowedCPUs=0-7'));

  const [, customOn8] = buildCommand('cargo', ['build'], {
    env: { ...base, LOCAL_STACK_BUILD_CPUS: '0-3' },
    systemdRun: fakeSystemdRun,
    cpuCount: 8,
  });
  assert.ok(customOn8.includes('AllowedCPUs=0-3'));

  for (const allValue of ['all', 'ALL', ' All ']) {
    const [, disabled] = buildCommand('cargo', ['build'], {
      env: { ...base, LOCAL_STACK_BUILD_CPUS: allValue },
      systemdRun: fakeSystemdRun,
      cpuCount: 16,
    });
    assert.equal(
      disabled.some((a) => a.startsWith('AllowedCPUs=')),
      false,
    );
  }

  const [, blankFallback] = buildCommand('cargo', ['build'], {
    env: { ...base, LOCAL_STACK_BUILD_CPUS: '   ' },
    systemdRun: fakeSystemdRun,
    cpuCount: 16,
  });
  assert.ok(blankFallback.includes('AllowedCPUs=0-11'));
});

test('buildCommand passes commands through unchanged unless LOCAL_STACK_BUILD_SCOPE=low with runtime dir and systemd-run', () => {
  assert.deepEqual(
    buildCommand('pnpm', ['build'], {
      env: { XDG_RUNTIME_DIR: '/run/user/1000' },
      systemdRun: fakeSystemdRun,
      cpuCount: 16,
    }),
    ['pnpm', ['build']],
  );
  assert.deepEqual(
    buildCommand('pnpm', ['build'], {
      env: { LOCAL_STACK_BUILD_SCOPE: 'normal', XDG_RUNTIME_DIR: '/run/user/1000' },
      systemdRun: fakeSystemdRun,
      cpuCount: 16,
    }),
    ['pnpm', ['build']],
  );
  assert.deepEqual(
    buildCommand('pnpm', ['build'], {
      env: { LOCAL_STACK_BUILD_SCOPE: 'low' },
      systemdRun: fakeSystemdRun,
      cpuCount: 16,
    }),
    ['pnpm', ['build']],
  );
  assert.deepEqual(
    buildCommand('pnpm', ['build'], {
      env: { LOCAL_STACK_BUILD_SCOPE: 'low', XDG_RUNTIME_DIR: '/run/user/1000' },
      systemdRun: () => '',
      cpuCount: 16,
    }),
    ['pnpm', ['build']],
  );
});

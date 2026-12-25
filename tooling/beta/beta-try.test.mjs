import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { buildEnv } from './beta-try.mjs';

// Catches: beta-try stripping TURBO_CACHE_DIR/worker caps (causing cache misses and 15-thread pnpm spikes) or leaking secrets into preview builds (project-state#5643).
test('buildEnv defaults shared Turbo cache and worker caps while keeping zero secrets', () => {
  const home = '/home/tester';
  const out = buildEnv(
    {
      PATH: '/usr/local/bin:/usr/bin',
      GITHUB_TOKEN: 'placeholder-token',
      DATABASE_URL: 'placeholder-db-url',
      AWS_SECRET_ACCESS_KEY: 'placeholder-secret',
      ANTHROPIC_API_KEY: 'placeholder-api-key',
      TURBO_TOKEN: 'placeholder-turbo-token',
      NPM_TOKEN: 'placeholder-npm-token',
      UNRELATED_VAR: 'ignore-me',
    },
    home,
  );

  assert.deepEqual(out, {
    PATH: '/usr/local/bin:/usr/bin',
    HOME: home,
    LANG: 'en_US.UTF-8',
    TURBO_CACHE_DIR: path.join(home, '.cache', 'intafaced', 'turbo'),
    PNPM_MAX_WORKERS: '2',
    ROLLDOWN_WORKER_THREADS: '2',
    RAYON_NUM_THREADS: '2',
    TOKIO_WORKER_THREADS: '2',
    GOMAXPROCS: '2',
  });
});

test('buildEnv inherits explicit cache and worker cap overrides and optional SCCACHE_DIR', () => {
  const out = buildEnv(
    {
      PATH: '/usr/bin',
      TURBO_CACHE_DIR: ' /var/cache/turbo ',
      PNPM_MAX_WORKERS: '4',
      ROLLDOWN_WORKER_THREADS: '3',
      RAYON_NUM_THREADS: '1',
      TOKIO_WORKER_THREADS: '3',
      GOMAXPROCS: '4',
      SCCACHE_DIR: ' /var/cache/sccache ',
      SECRET_KEY: 'placeholder-secret-key',
    },
    '/home/tester',
  );

  assert.deepEqual(out, {
    PATH: '/usr/bin',
    HOME: '/home/tester',
    LANG: 'en_US.UTF-8',
    TURBO_CACHE_DIR: '/var/cache/turbo',
    PNPM_MAX_WORKERS: '4',
    ROLLDOWN_WORKER_THREADS: '3',
    RAYON_NUM_THREADS: '1',
    TOKIO_WORKER_THREADS: '3',
    GOMAXPROCS: '4',
    SCCACHE_DIR: '/var/cache/sccache',
  });
});

test('buildEnv falls back to defaults when overrides are missing or blank', () => {
  const home = '/home/tester';
  const out = buildEnv(
    {
      TURBO_CACHE_DIR: '   ',
      PNPM_MAX_WORKERS: '',
      ROLLDOWN_WORKER_THREADS: ' ',
      SCCACHE_DIR: '  ',
    },
    home,
  );

  assert.equal(out.PATH, '');
  assert.equal(out.TURBO_CACHE_DIR, path.join(home, '.cache', 'intafaced', 'turbo'));
  assert.equal(out.PNPM_MAX_WORKERS, '2');
  assert.equal(out.ROLLDOWN_WORKER_THREADS, '2');
  assert.equal(out.RAYON_NUM_THREADS, '2');
  assert.equal(out.TOKIO_WORKER_THREADS, '2');
  assert.equal(out.GOMAXPROCS, '2');
  assert.equal('SCCACHE_DIR' in out, false);
});

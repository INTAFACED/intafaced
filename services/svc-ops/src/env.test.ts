// Measured before any change: #19404.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BASE = {
  APP_ENV: 'test',
  NODE_ENV: 'test',
  INTERNAL_SERVICE_SECRET: 's'.repeat(32),
  INTERNAL_SERVICE_BODY_BIND: 'require',
  EDGE_PRINCIPAL_PUBLIC_KEY: 'A'.repeat(43),
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
  SERVICE_NAME: 'svc-ops',
};

let loadOpsEnv: (typeof import('./env.js'))['loadOpsEnv'];
let DEFAULT_RECON_POLL_MS: (typeof import('./env.js'))['DEFAULT_RECON_POLL_MS'];
let DEFAULT_RELAY_POLL_MS: (typeof import('./env.js'))['DEFAULT_RELAY_POLL_MS'];
let OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE: (typeof import('./env.js'))['OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE'];

const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const key of [...Object.keys(BASE), 'OPS_RECON_POLL_MS', 'OPS_RELAY_POLL_MS']) {
    savedEnv[key] = process.env[key];
  }
  Object.assign(process.env, BASE);
  delete process.env.OPS_RECON_POLL_MS;
  delete process.env.OPS_RELAY_POLL_MS;
  ({ loadOpsEnv, DEFAULT_RECON_POLL_MS, DEFAULT_RELAY_POLL_MS, OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE } = await import('./env.js'));
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('svc-ops poll interval overrides', () => {
  it('defaults to unset (5000ms recon / 3000ms relay) across every APP_ENV when omitted or blank', () => {
    expect(DEFAULT_RECON_POLL_MS).toBe(5_000);
    expect(DEFAULT_RELAY_POLL_MS).toBe(3_000);
    for (const appEnv of ['dev', 'test', 'staging', 'prod'] as const) {
      const unset = loadOpsEnv({ ...BASE, APP_ENV: appEnv });
      expect(unset.OPS_RECON_POLL_MS, `${appEnv} recon unset`).toBeUndefined();
      expect(unset.OPS_RELAY_POLL_MS, `${appEnv} relay unset`).toBeUndefined();

      const blank = loadOpsEnv({ ...BASE, APP_ENV: appEnv, OPS_RECON_POLL_MS: '   ', OPS_RELAY_POLL_MS: '' });
      expect(blank.OPS_RECON_POLL_MS, `${appEnv} recon blank`).toBeUndefined();
      expect(blank.OPS_RELAY_POLL_MS, `${appEnv} relay blank`).toBeUndefined();
    }
  });

  it('allows valid poll overrides only in explicit dev/test with non-production NODE_ENV', () => {
    for (const appEnv of ['dev', 'test'] as const) {
      const loaded = loadOpsEnv({ ...BASE, APP_ENV: appEnv, OPS_RECON_POLL_MS: '500', OPS_RELAY_POLL_MS: '500' });
      expect(loaded.OPS_RECON_POLL_MS, appEnv).toBe(500);
      expect(loaded.OPS_RELAY_POLL_MS, appEnv).toBe(500);
    }

    for (const key of ['OPS_RECON_POLL_MS', 'OPS_RELAY_POLL_MS'] as const) {
      for (const bad of ['0', '-1', '99', '500.5', '60001', 'fast']) {
        expect(() => loadOpsEnv({ ...BASE, APP_ENV: 'dev', [key]: bad }), `${key}=${bad}`).toThrow(key);
      }
    }
  });

  it('hard-refuses at boot any poll override in production posture or outside explicit dev/test', () => {
    const postures: Array<Record<string, string | undefined>> = [
      { APP_ENV: 'prod' },
      { APP_ENV: 'staging' },
      { APP_ENV: '' },
      { APP_ENV: undefined },
      { APP_ENV: undefined, NODE_ENV: 'production' },
      { APP_ENV: 'dev', NODE_ENV: 'production' },
      { APP_ENV: 'test', NODE_ENV: 'production' },
    ];
    for (const [key, values] of [
      ['OPS_RECON_POLL_MS', ['500', '5000', '0']],
      ['OPS_RELAY_POLL_MS', ['500', '3000', '0']],
    ] as const) {
      for (const value of values) {
        for (const posture of postures) {
          const source: Record<string, unknown> = { ...BASE, ...posture, [key]: value };
          if (posture.APP_ENV === undefined) delete source.APP_ENV;
          expect(() => loadOpsEnv(source), `${key}=${value} posture=${JSON.stringify(posture)}`).toThrow(
            OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE,
          );
        }
      }
    }
  });
});

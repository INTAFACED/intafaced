import { afterEach, describe, expect, it, vi } from 'vitest';
import { register } from './instrumentation';

const REAL = 'q8Vx2mZr7LpT4nBw9KcYh3JdFgA6sUeO1iRtXvNzMoE';
const DEV = 'dev-only-admin-session-secret-xxxxxxxxxx';

describe('admin boot refuses development material in production posture', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exits 1 (not a zombie server) on a dev-only session secret outside dev/test, naming the variable and never the value', async () => {
    const exit = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await register({ NEXT_RUNTIME: 'nodejs', APP_ENV: 'prod', ADMIN_SESSION_SECRET: DEV }, exit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    const printed = String(error.mock.calls[0]?.[0]);
    expect(printed).toMatch(/config\.dev_material_in_production_posture/);
    expect(printed).toContain('ADMIN_SESSION_SECRET');
    expect(printed).not.toContain(DEV);
  });
});

describe('admin boot refuses local-test stand-ins outside explicit dev/test (#4611)', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['staging', 'staging'],
    ['prod', 'prod'],
    ['unset', undefined],
    ['empty', ''],
  ] as const)('exits 1 under APP_ENV=%s on INTAFACED_SCREENING_FAIL_CLOSED=off and ZZ list', async (_label, appEnv) => {
    const base: Record<string, unknown> = { NEXT_RUNTIME: 'nodejs', ADMIN_SESSION_SECRET: REAL };
    if (appEnv !== undefined) base.APP_ENV = appEnv;

    for (const standIn of [
      { INTAFACED_SCREENING_FAIL_CLOSED: 'off' },
      { INTAFACED_SANCTIONS_REGIONS: 'ZZ:local-test-stand-in', INTAFACED_SANCTIONS_LIST_SOURCE: 'counsel-memo' },
    ]) {
      const exit = vi.fn();
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await register({ ...base, ...standIn }, exit);
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
      expect(String(error.mock.calls[0]?.[0])).toContain('config.local_test_fixture_outside_dev_test');
      error.mockRestore();
    }
  });
});

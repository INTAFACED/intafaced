import { afterEach, describe, expect, it, vi } from 'vitest';

const SECRET = 's'.repeat(32);

const BASE_ENV = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: SECRET,
  INTERNAL_SERVICE_SECRET: SECRET,
  JWT_ACCESS_SECRET: SECRET,
};

async function loadWith(overrides: Record<string, string | undefined> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('REGISTRATION_OPEN', undefined);
  vi.stubEnv('REGISTRATION_EMAIL_ALLOWLIST', undefined);
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) {
    vi.stubEnv(key, value);
  }
  const module = await import('./env.js');
  return module.env;
}

afterEach(() => {
  vi.unstubAllEnvs();
});


describe('REGISTRATION_EMAIL_ALLOWLIST at boot (#9167)', () => {
  it('unset or blank is no list; a list parses lowercased; a non-address refuses boot', async () => {
    expect((await loadWith({})).REGISTRATION_EMAIL_ALLOWLIST).toBeUndefined();
    expect((await loadWith({ REGISTRATION_EMAIL_ALLOWLIST: '  ' })).REGISTRATION_EMAIL_ALLOWLIST).toBeUndefined();
    const listed = await loadWith({ REGISTRATION_OPEN: 'false', REGISTRATION_EMAIL_ALLOWLIST: 'A@example.com,b@example.com' });
    expect([...(listed.REGISTRATION_EMAIL_ALLOWLIST ?? [])]).toEqual(['a@example.com', 'b@example.com']);
    await expect(loadWith({ REGISTRATION_EMAIL_ALLOWLIST: 'a@example.com,oops' })).rejects.toThrow(/REGISTRATION_EMAIL_ALLOWLIST/);
  });
});

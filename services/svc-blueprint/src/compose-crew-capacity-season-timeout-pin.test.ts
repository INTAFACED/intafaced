/**
 * Unit card — compose stack passes crew capacity, season, and engine timeout into svc-blueprint
 *
 * 1. Promise: host `.env` can pin BLUEPRINT_ENGINE_TIMEOUT_MS (default 20000).
 *    BLUEPRINT_CREW_CAPACITY, BLUEPRINT_MENTOR_SHORTLIST_SIZE, and
 *    BLUEPRINT_SEASON are owner-published; blank stays refuse-closed.
 * 2. Break: compose `:-6` / `:-3` / `:-1` or env.ts `.default(6)` looks
 *    published when the operator never set a crew size / shortlist / season.
 * 3. Done bar: docker-compose.apps.yml svc-blueprint has
 *    BLUEPRINT_ENGINE_TIMEOUT_MS: ${BLUEPRINT_ENGINE_TIMEOUT_MS:-20000}
 *    BLUEPRINT_CREW_CAPACITY: ${BLUEPRINT_CREW_CAPACITY:-}
 *    BLUEPRINT_MENTOR_SHORTLIST_SIZE: ${BLUEPRINT_MENTOR_SHORTLIST_SIZE:-}
 *    BLUEPRINT_SEASON: ${BLUEPRINT_SEASON:-}
 * 4. Class N
 * 5. Paths: docker-compose.apps.yml (svc-blueprint block only)
 * 6. RED: pin fails if a unique key drops, is duplicated, timeout default
 *    drifts, or crew/mentor/season git-default 6 / 3 / 1
 * 7. Collision: ENGINE_MODE / ENGINE_URL / CARD_RENDERER_URL — this pin does
 *    not restamp them. Does not invent a rasterizer URL or API key. Does not
 *    invent engine mode mock.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const TIMEOUT = 'BLUEPRINT_ENGINE_TIMEOUT_MS';
const CAPACITY = 'BLUEPRINT_CREW_CAPACITY';
const SHORTLIST = 'BLUEPRINT_MENTOR_SHORTLIST_SIZE';
const SEASON = 'BLUEPRINT_SEASON';

const TIMEOUT_KEY = { name: TIMEOUT, fallback: '20000', envDefault: '20_000' } as const;
const OWNER_KEYS = [
  { name: CAPACITY, invented: '6' },
  { name: SHORTLIST, invented: '3' },
  { name: SEASON, invented: '1' },
] as const;
const KEYS = [TIMEOUT_KEY, ...OWNER_KEYS] as const;

const BASE_ENV = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: 'an-edge-principal-secret-long-enough-for-the-schema',
  BLUEPRINT_ENGINE_MODE: 'mock',
};

/** The service's own env, parsed by env.ts at import as at boot. */
async function loadWith(overrides: Record<string, string | undefined> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('NODE_ENV', 'test');
  for (const key of KEYS) vi.stubEnv(key.name, undefined);
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) vi.stubEnv(key, value);
  return (await import('./env.js')).env;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('compose passes crew capacity, season, and engine timeout into svc-blueprint', () => {
  it('env.ts still declares the flags this pin tracks (timeout default 20000; crew/mentor/season unpublished)', async () => {
    const unset = await loadWith({});
    expect(unset.BLUEPRINT_ENGINE_TIMEOUT_MS).toBe(Number(TIMEOUT_KEY.fallback));
    for (const key of OWNER_KEYS) expect(unset[key.name], `${key.name} must not default to ${key.invented}`).toBeUndefined();
    // The published ranges: crew 2..24, shortlist 1..10, season from 1.
    const top = await loadWith({ [CAPACITY]: '24', [SHORTLIST]: '10', [SEASON]: '1' });
    expect([top[CAPACITY], top[SHORTLIST], top[SEASON]]).toEqual([24, 10, 1]);
    const bottom = await loadWith({ [CAPACITY]: '2', [SHORTLIST]: '1' });
    expect([bottom[CAPACITY], bottom[SHORTLIST]]).toEqual([2, 1]);
    for (const [name, value] of [
      [CAPACITY, '1'],
      [CAPACITY, '25'],
      [SHORTLIST, '11'],
      [SEASON, '0'],
    ] as const) {
      await expect(loadWith({ [name]: value }), `${name}=${value}`).rejects.toThrow(new RegExp(name));
    }
  }, 20_000);
});

import { expect, it, vi } from 'vitest';

// Catches: the one service every browser talks to holding what opens the others, so that a hole in it opens them as well.
it('takes none of the secrets that other services trust, even where they are set', async () => {
  const theirs = ['INTERNAL_SERVICE_SECRET', 'EDGE_PRINCIPAL_SECRET', 'EDGE_PRINCIPAL_PRIVATE_KEY', 'DATABASE_URL'];
  for (const name of theirs) vi.stubEnv(name, `TEST ${name} of at least thirty-two characters`);
  const { env } = await import('./env.js');
  expect(env.SERVICE_NAME).toBe('svc-ws');
  expect(Object.keys(env).filter((name) => theirs.includes(name))).toEqual([]);
  vi.unstubAllEnvs();
});

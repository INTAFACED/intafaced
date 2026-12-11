import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, vi } from 'vitest';
import { REGION_FAIL_CLOSED_ENV, SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV } from '@intafaced/config';

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

vi.stubEnv('APP_ENV', 'test');




const apps: FastifyInstance[] = [];

function clearScreeningEnv(): void {
  delete process.env[SANCTIONS_REGIONS_ENV];
  delete process.env[SANCTIONS_SOURCE_ENV];
  delete process.env.DEFAULT_REGION;
  delete process.env[REGION_FAIL_CLOSED_ENV];
}

beforeEach(() => {
  clearScreeningEnv();
});

afterEach(async () => {
  while (apps.length) {
    const a = apps.pop();
    if (a) await a.close();
  }
  clearScreeningEnv();
});




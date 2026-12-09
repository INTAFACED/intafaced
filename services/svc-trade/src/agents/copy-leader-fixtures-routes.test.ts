import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import {
  COPY_LEADER_FIXTURES_PATH,
  COPY_LEADER_FIXTURES_PUBLISH_PATH,
  registerCopyLeaderFixturesRoutes,
} from './copy-leader-fixtures-routes.js';
import type { CopyLeaderFixture, CopyLeaderFixturesStore } from './copy-leader-fixtures-store.js';

const SECRET = 'a-copy-leader-fixtures-internal-secret-long-enough';

function serviceHeaders(body: string = ''): Record<string, string> {
  return {
    ...(body === '' ? {} : { 'content-type': 'application/json' }),
    ...serviceAuthHeadersForBody('svc-agents', SECRET, body),
  };
}

function memoryStore(projected: CopyLeaderFixture[] = []): CopyLeaderFixturesStore {
  const fixtures: CopyLeaderFixture[] = [];
  return {
    async listFixtures() {
      return fixtures;
    },
    async publishFixture(fixture) {
      const idx = fixtures.findIndex((f) => f.leaderId === fixture.leaderId);
      if (idx >= 0) fixtures[idx] = fixture;
      else fixtures.push(fixture);
    },
    async materializeProjectedFixtures() {
      for (const fixture of projected) {
        await this.publishFixture(fixture);
      }
      return projected.length;
    },
  };
}

describe('copy leader fixtures internal route', () => {
  it('publish then GET returns operator-owned fixtures', async () => {
    const app = Fastify();
    const store = memoryStore();
    registerCopyLeaderFixturesRoutes(app, { internalSecret: SECRET, store });
    await app.ready();

    const fixture = {
      leaderId: 'leader-1',
      realisedPnl: '12.50',
      closedTrades: 4,
      winningTrades: 3,
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-31T23:59:59.000Z',
      source: 'trade.copy',
    };

    const publishBody = JSON.stringify(fixture);
    const publish = await app.inject({
      method: 'POST',
      url: COPY_LEADER_FIXTURES_PUBLISH_PATH,
      headers: serviceHeaders(publishBody),
      payload: publishBody,
    });
    expect(publish.statusCode).toBe(200);
    expect(publish.json()).toEqual({ ok: true });

    const res = await app.inject({
      method: 'GET',
      url: COPY_LEADER_FIXTURES_PATH,
      headers: serviceHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, fixtures: [fixture] });
    await app.close();
  });
});

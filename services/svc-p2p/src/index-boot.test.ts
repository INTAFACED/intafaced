import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { P2pService } from './p2p-service.js';

/**
 * svc-p2p's entrypoint, booted in this process: `index.ts` is imported for real, so its own composition runs (its
 * env parse, its sweep at boot, its routes, its HTTP listener). Only the two things a unit run has no server for are
 * stood in: the Postgres client answers every query with no rows, and the JetStream bus is the in-memory one. The
 * sweeps and the affiliate clients are watched, not replaced in what they are handed.
 */

const IDENTITY_URL = 'http://identity.test:4002';
const INTERNAL_SECRET = 'p2p-boot-test-internal-secret-at-least-32';
const MODERATOR = '11111111-1111-4111-8111-111111111111';

vi.mock('postgres', () => {
  const tag = () => Promise.resolve([]);
  const sql = Object.assign(tag, {
    json: (value: unknown) => value,
    begin: async (fn: (tx: unknown) => unknown) => fn(sql),
    end: async () => undefined,
  });
  return { default: () => sql };
});

vi.mock('@intafaced/events', async (original) => {
  const events = await original<typeof import('@intafaced/events')>();
  return {
    ...events,
    JetStreamEventBus: { connect: async () => new events.MemoryEventBus('svc-p2p') },
  };
});

vi.mock('./affiliate-accrue.js', async (original) => {
  const real = await original<typeof import('./affiliate-accrue.js')>();
  return { ...real, createAffiliateAccrueClient: vi.fn(real.createAffiliateAccrueClient) };
});
vi.mock('./affiliate-payout.js', async (original) => {
  const real = await original<typeof import('./affiliate-payout.js')>();
  return { ...real, createAffiliatePayoutClient: vi.fn(real.createAffiliatePayoutClient) };
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

const sweepSettlements = vi.spyOn(P2pService.prototype, 'sweepSettlements');
const sweepDeadlines = vi.spyOn(P2pService.prototype, 'sweepDeadlines');
const purgeExpiredSnapshots = vi.spyOn(InstrumentService.prototype, 'purgeExpiredSnapshots');
let base = '';

beforeAll(async () => {
  sweepSettlements.mockResolvedValue({ settled: 0, failed: 0, failures: [] });
  sweepDeadlines.mockResolvedValue({ expired: 0, escalated: 0, failures: [] } as never);
  purgeExpiredSnapshots.mockResolvedValue({ purged: 0 });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    APP_ENV: 'test',
    LOG_LEVEL: 'fatal',
    OTEL_ENABLED: 'false',
    HTTP_HOST: '127.0.0.1',
    HTTP_PORT: String(port),
    DATABASE_URL: 'postgres://p2p:p2p@127.0.0.1:5432/p2p_test',
    DATABASE_POOL_MAX: '2',
    NATS_URL: 'nats://127.0.0.1:4222',
    REDIS_URL: 'redis://127.0.0.1:6379',
    EDGE_PRINCIPAL_SECRET: 'p2p-boot-test-edge-principal-secret-32-chars',
    INTERNAL_SERVICE_SECRET: INTERNAL_SECRET,
    LEDGER_URL: 'http://ledger.test:4001',
    IDENTITY_URL,
    P2P_MODERATOR_USER_IDS: MODERATOR,
    P2P_ESCROW_DEADLINE_SECONDS: '120',
    P2P_PAYMENT_DEADLINE_SECONDS: '900',
    P2P_RELEASE_DEADLINE_SECONDS: '1800',
    P2P_DISPUTE_SLA_SECONDS: '604800',
    P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600',
    P2P_SWEEP_INTERVAL_SECONDS: '3600',
    P2P_INSTRUMENT_RETENTION_DAYS: '90',
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  await import('./index.js');
}, 60_000);

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('svc-p2p entrypoint', () => {
  it('mounts the TEST age door closed by default: a signed call ages nothing, an unsigned or edge call is refused', async () => {
    const raw = JSON.stringify({ subject: 'take_quote', id: '44444444-4444-4444-8444-444444444444', ms: 121_000 });
    const post = (headers: Record<string, string>) =>
      fetch(`${base}/internal/test/age`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...headers } });
    expect((await post({})).status).toBe(401);
    expect((await post(serviceAuthHeadersForBody('svc-edge', INTERNAL_SECRET, raw))).status).toBe(401);
    const signed = await post(serviceAuthHeadersForBody('local-test-stack', INTERNAL_SECRET, raw));
    expect(signed.status).toBe(403);
    expect(await signed.json()).toMatchObject({ error: 'test_age.door_closed' });
  });
});

import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import {
  VENUE_CONNECTION_EXPIRED,
  VENUE_CONNECTION_NONE,
  VENUE_CONNECTION_TTL_UNSET,
  VenueConnectionRefusedError,
  WALLET_SANCTIONED,
  WALLET_SANCTIONS_UNSET,
  type VenueConnectionRefusalCode,
} from '../venue-wallet/connection.js';
import { registerWalletStands } from './wallet-stands.js';

const [secret, readSecret]: string[] = [randomUUID(), randomUUID()];
const user: string = randomUUID();
const address = `0x${'aB'.repeat(20)}`;
const wallet = address.toLowerCase();
const connectedAt = new Date('2027-01-02T01:00:00.123Z');
const since = vi.fn<(input: { userId: string; address: string }) => Promise<Date | null>>();
const app = Fastify();
registerWalletStands(app, { secret, readSecret, since });
beforeEach(() => void since.mockReset().mockResolvedValue(connectedAt));
afterAll(async () => app.close());
const ask = (key?: string, { service = 'svc-personal-pay', who = user, at = address } = {}) =>
  app.inject({
    method: 'GET',
    url: `/internal/wallet-stands/${who}/${at}`,
    headers: key ? serviceAuthHeadersForBody(service, key, '') : {},
  });
const refuses = (code: VenueConnectionRefusalCode) => since.mockRejectedValueOnce(new VenueConnectionRefusedError(code, 'no'));

it('says of this person and this wallet whether a payment may leave it, with either service setting', async () => {
  for (const key of [secret, readSecret]) {
    const res = await ask(key);
    expect([res.statusCode, res.headers['cache-control'], res.json()]).toEqual([
      200,
      'no-store',
      { userId: user, wallet, stands: true, since: connectedAt.toISOString() },
    ]);
    expect(since).toHaveBeenLastCalledWith({ userId: user, address: wallet });
  }
  for (const code of [VENUE_CONNECTION_NONE, VENUE_CONNECTION_EXPIRED, WALLET_SANCTIONED]) {
    refuses(code);
    expect((await ask(readSecret)).json()).toEqual({ userId: user, wallet, stands: false, since: null });
  }
});

// Catches: a payment thrown away for good because a setting was missing or a database was away, and one that goes because of it.
it('gives no answer where it can’t know', async () => {
  for (const code of [WALLET_SANCTIONS_UNSET, VENUE_CONNECTION_TTL_UNSET]) {
    refuses(code);
    expect((await ask(readSecret)).statusCode).toBe(503);
  }
  since.mockRejectedValueOnce(new Error('away'));
  expect((await ask(readSecret)).statusCode).toBe(500);
});

it('opens for nobody else', async () => {
  expect((await ask()).statusCode).toBe(401);
  expect((await ask(randomUUID())).statusCode).toBe(401);
  expect((await ask(readSecret, { service: 'svc-get-paid' })).statusCode).toBe(403);
  expect((await ask(readSecret, { at: 'unknown' })).statusCode).toBe(400);
  expect((await ask(readSecret, { who: 'unknown' })).statusCode).toBe(400);
  expect(since).not.toHaveBeenCalled();
});

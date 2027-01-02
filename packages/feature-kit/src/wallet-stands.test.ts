import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { walletStandsReader, WalletStandsUnanswered, type WalletStandsReader } from './wallet-stands.js';

const [secret, userId] = [randomUUID(), randomUUID()];
const address = `0x${'aB'.repeat(20)}`;
const wallet = address.toLowerCase();
let reader: WalletStandsReader;
let [body, status]: [unknown, number] = [null, 200];
let heard: { caller: string | null; path: string | undefined };
const server = createServer((req, res) => {
  const rawBody = { retained: true as const, bytes: Buffer.alloc(0) };
  heard = { caller: verifyServiceHeaders(req.headers, secret, { rawBody, mode: 'require' }).service, path: req.url };
  res.writeHead(status).end(JSON.stringify(body));
});
beforeAll(async () => {
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const at = server.address();
  if (!at || typeof at === 'string') throw new Error('No test address');
  reader = walletStandsReader({ s2s: undefined, url: `http://127.0.0.1:${at.port}/`, service: 'svc-personal-pay', secret });
});
afterAll(() => {
  server.close();
  server.closeAllConnections();
});

it('asks anew each time, about this person and this wallet', async () => {
  const since = '2027-01-02T01:00:00.123Z';
  body = { userId, wallet, stands: true, since };
  expect(await reader.stands(userId, address)).toEqual({ stands: true, since: new Date(since) });
  body = { userId, wallet, stands: false, since: null };
  expect(await reader.stands(userId, address)).toEqual({ stands: false, since: null });
  expect(heard).toEqual({ caller: 'svc-personal-pay', path: `/internal/wallet-stands/${userId}/${wallet}` });
});

// Catches: an answer about somebody else, or none, that throws a signed payment away or lets it go.
it('takes nothing but a clear answer for a yes or a no', async () => {
  for (const said of [
    null,
    {},
    { userId, wallet },
    { userId, wallet, stands: true },
    { userId: randomUUID(), wallet, stands: true, since: null },
    { userId, wallet: `0x${'bb'.repeat(20)}`, stands: false, since: null },
  ]) {
    body = said;
    await expect(reader.stands(userId, address)).rejects.toBeInstanceOf(WalletStandsUnanswered);
  }
  [body, status] = [{ userId, wallet, stands: false, since: null }, 503];
  await expect(reader.stands(userId, address)).rejects.toBeInstanceOf(WalletStandsUnanswered);
  status = 200;
});

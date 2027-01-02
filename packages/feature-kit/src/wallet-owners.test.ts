import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { walletOwnersReader, WalletOwnersUnanswered, type WalletOwnersReader } from './wallet-owners.js';

const secret = randomUUID();
const address = `0x${'aB'.repeat(20)}`;
const wallet = address.toLowerCase();
const owners = [randomUUID(), randomUUID()];
let reader: WalletOwnersReader;
let body: unknown;
let status = 200;
let caller: string | null;
let path: string | undefined;
const server = createServer((req, res) => {
  const rawBody = { retained: true as const, bytes: Buffer.alloc(0) };
  caller = verifyServiceHeaders(req.headers, secret, { rawBody, mode: 'require' }).service;
  path = req.url;
  res.writeHead(status).end(JSON.stringify(body));
});
beforeAll(async () => {
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const at = server.address();
  if (!at || typeof at === 'string') throw new Error('No test address');
  reader = walletOwnersReader({ s2s: undefined, url: `http://127.0.0.1:${at.port}/`, service: 'svc-get-paid', secret });
});
afterAll(() => {
  server.close();
  server.closeAllConnections();
});

it('asks again for the same wallet even after an empty answer', async () => {
  body = { wallet, owners: [] };
  expect(await reader.ownersOf(address)).toEqual([]);
  expect(path).toBe('/internal/wallet-owners/' + wallet);
  expect(caller).toBe('svc-get-paid');
  body = { wallet, owners };
  expect(await reader.ownersOf(address)).toEqual(owners);
});

it('says whether the app made it only where svc-protocol says so', async () => {
  for (const made of [true, false]) {
    body = { wallet, owners, made };
    expect(await reader.whose(address)).toEqual({ owners, made });
  }
  expect(path).toBe(`/internal/wallet-owners/${wallet}?made=1`);
  expect(caller).toBe('svc-get-paid');
  body = { wallet, owners };
  await expect(reader.whose(address)).rejects.toBeInstanceOf(WalletOwnersUnanswered);
});

it('does not treat an unclear or different answer as a wallet with no owners', async () => {
  for (const value of [null, { wallet }, { wallet, owners: ['unknown'] }, { wallet: `0x${'bb'.repeat(20)}`, owners: [] }]) {
    body = value;
    await expect(reader.ownersOf(address)).rejects.toBeInstanceOf(WalletOwnersUnanswered);
  }
  body = { wallet, owners: [] };
  status = 503;
  try {
    await expect(reader.ownersOf(address)).rejects.toBeInstanceOf(WalletOwnersUnanswered);
  } finally {
    status = 200;
  }
});

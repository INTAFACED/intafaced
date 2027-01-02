import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { registerWalletOwners } from './wallet-owners.js';

const secret = randomUUID();
const readSecret = randomUUID();
const wallet = `0x${'aB'.repeat(20)}`;
const owners = [randomUUID(), randomUUID()];
const peopleOf = vi.fn(async () => owners);
const app = Fastify();
registerWalletOwners(app, { secret, readSecret, chainId: 84532, peopleOf });
afterAll(async () => app.close());
const ask = (key?: string, service = 'svc-get-paid', address = wallet) =>
  app.inject({
    method: 'GET',
    url: '/internal/wallet-owners/' + address,
    headers: key ? serviceAuthHeadersForBody(service, key, '') : {},
  });

it('reads all the accounts of this wallet for Get paid with either service setting', async () => {
  for (const key of [secret, readSecret]) {
    const res = await ask(key);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({ wallet: wallet.toLowerCase(), owners });
    expect(peopleOf).toHaveBeenLastCalledWith({ account: null, chainId: 84532, signer: wallet.toLowerCase() });
  }
});

it('keeps the list private and distinguishes a missing answer from an empty list', async () => {
  peopleOf.mockClear();
  expect((await ask()).statusCode).toBe(401);
  expect((await ask(readSecret, 'svc-trade')).statusCode).toBe(403);
  expect((await ask(secret, 'svc-get-paid', 'unknown')).statusCode).toBe(400);
  expect(peopleOf).not.toHaveBeenCalled();
  peopleOf.mockRejectedValueOnce(new Error('away'));
  expect((await ask(readSecret)).statusCode).toBe(500);
  peopleOf.mockResolvedValueOnce([]);
  expect((await ask(readSecret)).json()).toEqual({ wallet: wallet.toLowerCase(), owners: [] });
});

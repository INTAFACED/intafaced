import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { expect, it, vi } from 'vitest';
import { registerBankFreezes } from './bank-freezes.js';

it('only the bank can read one person’s pause times, without the reason or device', async () => {
  const app = Fastify();
  retainRawBody(app);
  const internalSecret = randomUUID(),
    userId = randomUUID();
  const reply = {
    userId,
    observedMs: '2000',
    intervals: [
      { sinceMs: '500', untilMs: '501' },
      { sinceMs: '1000', untilMs: null },
    ],
  };
  const read = vi.fn(async (id: string) => (id === userId ? reply : null));
  registerBankFreezes(app, { internalSecret, read });
  const ask = async (service: string, word: string, id: string = userId) =>
    app.inject({ method: 'GET', url: '/internal/bank-freezes/' + id, headers: serviceAuthHeadersForBody(service, word, '') });
  expect((await ask('svc-bank', randomUUID())).statusCode).toBe(401);
  expect((await ask('svc-trade', internalSecret)).statusCode).toBe(403);
  expect((await ask('svc-bank', internalSecret, 'unknown')).statusCode).toBe(404);
  expect(read).not.toHaveBeenCalled();
  const ok = await ask('svc-bank', internalSecret);
  expect(ok.statusCode).toBe(200);
  expect(ok.headers['cache-control']).toBe('no-store');
  expect(ok.json()).toEqual(reply);
  expect((await ask('svc-bank', internalSecret, randomUUID())).statusCode).toBe(404);
  read.mockResolvedValueOnce(reply);
  expect((await ask('svc-bank', internalSecret, randomUUID())).statusCode).toBe(404);
  await app.close();
});

import Fastify from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import type { SelfFreezeState } from '@intafaced/contracts/identity';
import { describe, expect, it } from 'vitest';
import { registerSelfFreezeRead } from './self-freeze-read.js';

const STACK = 'TEST-the-word-of-the-whole-stack-long-enough';
const READ = 'TEST-the-word-that-opens-one-door-long-enough';
const ada = '11111111-1111-4111-8111-111111111111';
const since = '2026-12-31T00:00:00.000Z';

async function door(path: string, readSecret: string | undefined, known: Record<string, SelfFreezeState>) {
  const app = Fastify();
  retainRawBody(app);
  registerSelfFreezeRead(app, {
    internalSecret: STACK,
    bodyBind: 'require',
    readSecret,
    stateOf: async (userId) => known[userId] ?? null,
    pauseOf: async (userId) => (known[userId] ? { userId, now: true, changedAt: since } : null),
  });
  await app.ready();
  return async (headers: Record<string, string>, userId = ada) => {
    const answer = await app.inject({ method: 'GET', url: `/internal/${path}/${userId}`, headers });
    return { status: answer.statusCode, body: answer.json() as unknown };
  };
}
const frozen = { [ada]: { userId: ada, frozen: true, since } };
const as = (secret: string) => serviceAuthHeadersForBody('svc-personal-pay', secret, '');

describe.each([
  ['self-freeze', { userId: ada, frozen: true, since }],
  ['account-pause', { userId: ada, now: true, changedAt: since }],
])('%s', (path, says) => {
  it('says it to a service of ours, by either word', async () => {
    const ask = await door(path, READ, frozen);
    for (const word of [STACK, READ]) expect(await ask(as(word))).toEqual({ status: 200, body: says });
  });

  it('says it to nobody else, and to nobody by a word that isn’t set', async () => {
    const ask = await door(path, READ, frozen);
    const without = await door(path, undefined, frozen);
    expect((await ask({})).status).toBe(401);
    expect((await ask(as('TEST-another-word-that-nobody-here-knows-at-all'))).status).toBe(401);
    // Signed for no content in particular.
    expect((await ask(serviceAuthHeaders('svc-personal-pay', READ))).status).toBe(401);
    expect((await without(as(READ))).status).toBe(401);
  });

  it('knows nothing of an account that isn’t there, and never calls it free', async () => {
    const ask = await door(path, READ, frozen);
    for (const id of ['22222222-2222-4222-8222-222222222222', 'nobody']) expect((await ask(as(READ), id)).status).toBe(404);
  });
});

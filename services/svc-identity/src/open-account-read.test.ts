import Fastify from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { expect, it } from 'vitest';
import { registerOpenAccountRead } from './open-account-read.js';

const STACK = 'TEST-the-word-of-the-whole-stack-long-enough';
const ROOM = 'TEST-the-word-that-opens-one-door-long-enough';
const ada = '11111111-1111-4111-8111-111111111111';

async function door(readSecret: string | undefined) {
  const app = Fastify();
  retainRawBody(app);
  const read = async (userId: string) => (userId === ada ? { userId, handle: 'ada' } : null);
  registerOpenAccountRead(app, { internalSecret: STACK, bodyBind: 'require', readSecret, read });
  await app.ready();
  return async (headers: Record<string, string>, about = ada) => {
    const answer = await app.inject({ method: 'GET', url: `/internal/open-account/${about}`, headers });
    return { status: answer.statusCode, body: answer.json() as unknown };
  };
}
const as = (secret: string, service: 'svc-personal-pay' | 'svc-trade' = 'svc-personal-pay') =>
  serviceAuthHeadersForBody(service, secret, '');

// Catches: payments between people turned away where they hold only the word of a room, so that nobody they know can be paid.
it.each([
  ['of the whole stack', STACK],
  ['of a room', ROOM],
])('says what an open account is called to payments between people, by the word %s, and to nobody else', async (_, word) => {
  const ask = await door(ROOM);
  expect(await ask(as(word))).toEqual({ status: 200, body: { userId: ada, handle: 'ada' } });
  for (const about of ['22222222-2222-4222-8222-222222222222', 'ada']) expect((await ask(as(word), about)).status).toBe(404);
  expect(await ask(as(word, 'svc-trade'))).toMatchObject({ status: 403 });
});

// Catches: anybody else hearing the name of an account whose owner doesn't let others find it.
it('says nothing without a word it knows, and nothing by the word of a room where none is set', async () => {
  const ask = await door(ROOM);
  for (const headers of [{}, as('TEST-another-word-that-nobody-here-knows')]) expect((await ask(headers)).status).toBe(401);
  expect((await (await door(undefined))(as(ROOM))).status).toBe(401);
});

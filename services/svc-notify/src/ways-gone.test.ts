import Fastify from 'fastify';
import { afterAll, expect, it } from 'vitest';
import { NOTIFY_WAY_GONE } from '@intafaced/contracts/notify-ways-procedures';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { registerWaysGone } from './ways-gone.js';

const STACK = 'TEST-the-word-of-the-whole-stack-long-enough';
const ROOM = 'TEST-the-word-that-opens-one-door-long-enough';
const userId = '11111111-1111-4111-8111-111111111111';
const payload = JSON.stringify({ userId, from: '2027-01-02T00:00:00.000Z', to: '2027-01-03T00:00:00.000Z' });

const app = Fastify();
retainRawBody(app);
registerWaysGone(app, {
  sql: (async () => [{ gone: true }]) as never,
  targets: { verified: async () => [], endSignIns: async () => undefined },
  liveSignIns: async () => new Set(),
  chats: () => false,
  auth: { legacySecret: STACK },
  readSecret: ROOM,
});
afterAll(() => app.close());

const asks = async (service: 'svc-money' | 'svc-bank' | 'svc-trade', word: string, signed = payload) => {
  const headers = { 'content-type': 'application/json', ...serviceAuthHeadersForBody(service, word, signed) };
  const said = await app.inject({ method: 'POST', url: NOTIFY_WAY_GONE.path, headers, payload });
  return [said.statusCode, said.json()] as const;
};

// Catches: svc-money turned away where it holds only the word of a room, so that everybody's raise waits two days.
it.each([
  ['of the whole stack', STACK],
  ['of a room', ROOM],
])('answers svc-money by the word %s, and nobody else', async (_, word) => {
  expect(await asks('svc-money', word)).toEqual([200, { userId, gone: true }]);
  expect((await asks('svc-trade', word))[0]).toBe(403);
  expect((await asks('svc-money', word, '{}'))[0]).toBe(401);
});
// Catches: the bank turned away, so that no larger bill to somebody new ever leaves.
it('answers the bank too, by the word of the whole stack', async () => {
  expect(await asks('svc-bank', STACK)).toEqual([200, { userId, gone: true }]);
});
it('refuses another word', async () => {
  expect((await asks('svc-money', 'TEST-a-word-that-nobody-here-knows-long-enough'))[0]).toBe(401);
});

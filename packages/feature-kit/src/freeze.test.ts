import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { freezeReader, FreezeUnanswered } from './freeze.js';

const SECRET = 'TEST-only-a-word-of-at-least-32-letters';
const me = randomUUID();
let server: Server;
let url = '';
let say: (res: ServerResponse) => void;
let asked: { path: string | undefined; service: string | null };
const answer = (body: unknown, status = 200) => (say = (res) => void res.writeHead(status).end(JSON.stringify(body)));
beforeAll(async () => {
  server = createServer((req, res) => {
    const rawBody = { retained: true as const, bytes: Buffer.alloc(0) };
    const { service } = verifyServiceHeaders(req.headers, SECRET, { rawBody, mode: 'require' });
    asked = { path: req.url, service };
    say(res);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.close();
  server.closeAllConnections();
});
const reader = (timeoutMs = 20_000) => freezeReader({ url, service: 'svc-personal-pay', secret: SECRET, timeoutMs });

it('says what svc-identity says about this person, and signs as the service that asks', async () => {
  answer({ userId: me, frozen: true, since: '2026-12-31T00:00:00.000Z' });
  expect(await reader().frozen(me)).toBe(true);
  expect(asked).toEqual({ path: `/internal/self-freeze/${me}`, service: 'svc-personal-pay' });
  answer({ userId: me, frozen: false, since: null });
  expect(await reader().frozen(me)).toBe(false);
});

// Catches: an account that we stopped, or that is locked, taken for an open one because its person didn’t freeze it.
it('says whether anything at all pauses the account, and since when, and guesses nothing', async () => {
  const at = '2026-12-31T00:00:00.000Z';
  const paused = { now: true, changedAt: at };
  answer({ userId: me, frozen: false, since: null, paused });
  expect(await reader().paused(me)).toEqual({ now: true, changedAt: new Date(at) });
  answer({ userId: me, frozen: false, since: null, paused: { now: false, changedAt: null } });
  expect(await reader().paused(me)).toEqual({ now: false, changedAt: null });
  // Frozen a moment after the other half was read.
  answer({ userId: me, frozen: true, since: at, paused: { now: false, changedAt: null } });
  expect((await reader().paused(me)).now).toBe(true);
  answer({ userId: me, frozen: false, since: null });
  await expect(reader().paused(me)).rejects.toBeInstanceOf(FreezeUnanswered);
  expect(await reader().frozen(me)).toBe(false);
});

it.each<[string, () => void]>([
  ['somebody else', () => answer({ userId: randomUUID(), frozen: false, since: null })],
  ['something else', () => answer({ ok: true })],
  ['no words', () => (say = (res) => void res.end('<html>'))],
  ['a refusal that looks like a yes', () => answer({ userId: me, frozen: false, since: null }, 401)],
  ['another place', () => (say = (res) => void res.writeHead(302, { location: url }).end())],
  ['nothing at all', () => (say = () => undefined)],
  ['a line that breaks', () => (say = (res) => void res.destroy())],
])('is no answer: %s', async (what, how) => {
  how();
  await expect(reader(what === 'nothing at all' ? 300 : undefined).frozen(me)).rejects.toBeInstanceOf(FreezeUnanswered);
});

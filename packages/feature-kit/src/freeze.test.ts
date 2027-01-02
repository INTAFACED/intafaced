import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freezeReader, FreezeUnanswered, patiently, stopReader } from './freeze.js';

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
const reader = (timeoutMs = 20_000) => freezeReader({ s2s: undefined, url, service: 'svc-personal-pay', secret: SECRET, timeoutMs });

it('says what svc-identity says about this person, and signs as the service that asks', async () => {
  answer({ userId: me, frozen: true, since: '2026-12-31T00:00:00.000Z' });
  expect(await reader().frozen(me)).toBe(true);
  expect(asked).toEqual({ path: `/internal/self-freeze/${me}`, service: 'svc-personal-pay' });
  answer({ userId: me, frozen: false, since: null });
  expect(await reader().frozen(me)).toBe(false);
});

// Catches: a question that got no clear answer, taken for "payments go".
it('payments go only where svc-ledger says so clearly', async () => {
  const stop = stopReader({ url, timeoutMs: 300 });
  answer({ ok: true, postingEnabled: true });
  expect(await stop.stopped()).toBe(false);
  expect(asked.path).toBe('/health');
  for (const other of [{ postingEnabled: false }, { ok: true }, { postingEnabled: 'true' }, null, [], 'yes']) {
    answer(other);
    expect(await stop.stopped(), JSON.stringify(other)).toBe(true);
  }
  answer({ postingEnabled: true }, 503);
  expect(await stop.stopped()).toBe(true);
  for (const silent of [(res: ServerResponse) => void res.end('<html>'), (res: ServerResponse) => void res.destroy(), () => undefined]) {
    say = silent;
    expect(await stop.stopped()).toBe(true);
  }
});

// Catches: one of the two questions that everybody still waits for one after the other while svc-identity hangs.
it('once a question hung, neither is asked for a while, and a quick no holds up nobody', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let asks = 0;
  const lasting = (ms: number) => {
    const silent = async (): Promise<never> => {
      asks += 1;
      vi.setSystemTime(Date.now() + ms);
      throw new FreezeUnanswered('silent');
    };
    return patiently({ frozen: silent, paused: silent });
  };
  const [quick, slow] = [lasting(0), lasting(1_100)];
  for (const ask of [quick.paused, quick.frozen]) await expect(ask(me)).rejects.toBeInstanceOf(FreezeUnanswered);
  expect(asks).toBe(2);
  for (const ask of [slow.paused, slow.frozen, slow.paused]) await expect(ask(me)).rejects.toBeInstanceOf(FreezeUnanswered);
  expect(asks).toBe(3);
  vi.useRealTimers();
});

// Catches: an account that we stopped, or that is locked, taken for an open one because its person didn’t freeze it.
it('says whether anything at all pauses the account, and since when, and guesses nothing', async () => {
  const at = '2026-12-31T00:00:00.000Z';
  answer({ userId: me, now: true, changedAt: at });
  expect(await reader().paused(me)).toEqual({ now: true, changedAt: new Date(at) });
  expect(asked.path).toBe(`/internal/account-pause/${me}`);
  answer({ userId: me, now: false, changedAt: null });
  expect(await reader().paused(me)).toEqual({ now: false, changedAt: null });
  for (const other of [
    { userId: me, frozen: false, since: null },
    { userId: me, now: false },
    { userId: randomUUID(), now: false, changedAt: null },
  ]) {
    answer(other);
    await expect(reader().paused(me)).rejects.toBeInstanceOf(FreezeUnanswered);
  }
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

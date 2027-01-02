import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { signInReader, SignInUnanswered } from './sign-in.js';

const SECRET = 'TEST-only-a-word-of-at-least-32-letters';
const session = randomUUID();
const state = { userId: randomUUID(), isOpen: true, since: '2026-12-31T00:00:00.000Z' };
let server: Server;
let url = '';
let say: (res: ServerResponse) => void;
let asked: { path: string | undefined; service: string | null };
const answer = (body: unknown, status = 200) => (say = (res) => void res.writeHead(status).end(JSON.stringify(body)));
beforeAll(async () => {
  server = createServer((req, res) => {
    const rawBody = { retained: true as const, bytes: Buffer.alloc(0) };
    asked = { path: req.url, service: verifyServiceHeaders(req.headers, SECRET, { rawBody, mode: 'require' }).service };
    say(res);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/`;
});
afterAll(() => {
  server.close();
  server.closeAllConnections();
});
const reader = (timeoutMs = 20_000) => signInReader({ s2s: undefined, url, service: 'svc-protocol', secret: SECRET, timeoutMs });

it('says what svc-identity says about this sign-in, and signs as the service that asks', async () => {
  answer(state);
  expect(await reader().signInOf(session)).toEqual(state);
  expect(asked).toEqual({ path: `/internal/sign-ins/${session}`, service: 'svc-protocol' });
  answer({ error: 'session not found', code: 'identity.session_not_found' }, 404);
  expect(await reader().signInOf(session)).toBeNull();
});

// Catches: "signed in", or "signed out", guessed from an answer that says neither.
it.each<[string, () => void]>([
  ['something else', () => answer({ ok: true })],
  ['no words', () => (say = (res) => void res.end('<html>'))],
  ['a refusal that looks like a yes', () => answer(state, 401)],
  ['a door that isn’t there', () => answer({ error: 'not found' }, 404)],
  ['another place', () => (say = (res) => void res.writeHead(302, { location: url }).end())],
  ['nothing', () => (say = () => undefined)],
])('guesses nothing from %s', async (_, given) => {
  given();
  await expect(reader(300).signInOf(session)).rejects.toBeInstanceOf(SignInUnanswered);
});

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freezeReader, FreezeUnanswered } from './freeze.js';

const NINA = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const SAM = '9b2d4c7a-1e3f-4a5b-8c6d-7e8f9a0b1c2d';
const secret = 'a-secret-of-this-test-and-of-nothing-else';

describe('whether somebody has frozen everything', () => {
  let say: (() => unknown) | null = null;
  let asked: { path: string; service: string | null }[] = [];
  const server = createServer((req, res) => {
    asked.push({ path: req.url ?? '', service: verifyServiceRequest(Object.assign(req, { body: '' }), { legacySecret: secret }).service });
    const said = say?.();
    if (said === undefined) return;
    const [status, body] = Array.isArray(said) ? said : [200, said];
    res.writeHead(status, { location: '/elsewhere' }).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  beforeAll(() => new Promise<void>((done) => server.listen(0, '127.0.0.1', done)));
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const read = (timeoutMs?: number) =>
    freezeReader({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      service: 'svc-money',
      secret,
      s2s: undefined,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });

  it('is what identity says at that moment, and it is asked each time', async () => {
    asked = [];
    let since: string | null = null;
    say = () => ({ userId: NINA, frozen: since !== null, since });
    expect(await read()(NINA)).toBe(false);
    since = '2026-12-31T12:00:00Z';
    expect(await read()(NINA.toUpperCase())).toBe(true);
    expect(asked).toEqual([
      { path: `/internal/self-freeze/${NINA}`, service: 'svc-money' },
      { path: `/internal/self-freeze/${NINA.toUpperCase()}`, service: 'svc-money' },
    ]);
  });
  // Catches: an answer that isn't one, taken for "no".
  it.each([
    ['of somebody else', () => ({ userId: SAM, frozen: false, since: null })],
    ['without the word', () => ({ userId: NINA, since: null })],
    ['that isn’t one', () => [200, '<html>']],
    ['of an account it doesn’t know', () => [404, { error: 'account not found' }]],
    ['that sends us elsewhere', () => [302, '']],
    ['of a service in trouble', () => [500, { userId: NINA, frozen: false, since: null }]],
  ])('an answer %s is no answer', async (_, wrong) => {
    say = wrong;
    await expect(read()(NINA)).rejects.toThrow(FreezeUnanswered);
  });
  it('and neither is a silence', async () => {
    say = () => undefined;
    await expect(read(60)(NINA)).rejects.toThrow(FreezeUnanswered);
  });
});

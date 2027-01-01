import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { registerClosingApproval } from './closing-approval-door.js';

const SECRET = 'TEST secret of thirty-two letters or more';
const USER = '11111111-1111-4111-8111-1111111c1061';
const [OWNER, DIGEST] = [`0x${'0a'.repeat(20)}`, `0x${'1b'.repeat(32)}`];

// Catches: anybody who can reach the service learning what somebody is about to sign, and an answer that fails read as a yes.
it('answers the service behind our wallets alone, and never says yes when it can’t look', async () => {
  const app = Fastify();
  retainRawBody(app);
  let says: () => Promise<boolean> = async () => true;
  const asked: unknown[] = [];
  registerClosingApproval(app, { secret: SECRET, isClosingApproval: (userId, what) => (asked.push([userId, what]), says()) });
  const ask = async (service: ServiceName | null, digest = DIGEST) => {
    const url = `/internal/venue/closing-approval/${USER}/${OWNER}/${digest}`;
    const at = { method: 'GET', url: new URL(`http://svc-trade${url}`), contentType: '' };
    const headers = service ? serviceCallSigner({ service, audience: 'svc-trade', legacySecret: SECRET, s2s: undefined })('', at) : {};
    const { statusCode, body } = await app.inject({ method: 'GET', url, headers });
    return [statusCode, JSON.parse(body).closes];
  };
  expect(await ask(null)).toEqual([401, undefined]);
  expect(await ask('svc-bank')).toEqual([403, undefined]);
  expect(await ask('svc-protocol', '0x12')).toEqual([400, undefined]);
  expect(asked).toEqual([]);
  expect(await ask('svc-protocol')).toEqual([200, true]);
  expect(asked).toEqual([[USER, { owner: OWNER, digest: DIGEST }]]);
  says = async () => false;
  expect(await ask('svc-protocol')).toEqual([200, false]);
  says = () => Promise.reject(new Error('TEST: the database is away'));
  expect(await ask('svc-protocol')).toEqual([503, undefined]);
  await app.close();
});

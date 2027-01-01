import Fastify from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { expect, it } from 'vitest';
import { registerOpenAccountRead } from './open-account-read.js';

const STACK = 'TEST-the-word-of-the-whole-stack-long-enough';
const ada = '11111111-1111-4111-8111-111111111111';

// Catches: anybody but payments between people hearing the name of an account whose owner doesn't let others find it.
it('says what an open account is called to payments between people, and to nobody else', async () => {
  const app = Fastify();
  retainRawBody(app);
  const read = async (userId: string) => (userId === ada ? { userId, handle: 'ada' } : null);
  registerOpenAccountRead(app, { internalSecret: STACK, bodyBind: 'require', read });
  await app.ready();
  const ask = async (headers: Record<string, string>, about = ada) => {
    const answer = await app.inject({ method: 'GET', url: `/internal/open-account/${about}`, headers });
    return { status: answer.statusCode, body: answer.json() as unknown };
  };
  const pay = serviceAuthHeadersForBody('svc-personal-pay', STACK, '');
  expect(await ask(pay)).toEqual({ status: 200, body: { userId: ada, handle: 'ada' } });
  for (const about of ['22222222-2222-4222-8222-222222222222', 'ada']) expect((await ask(pay, about)).status).toBe(404);
  const no = [{}, serviceAuthHeadersForBody('svc-personal-pay', 'TEST-another-word-that-nobody-here-knows', '')];
  for (const headers of no) expect((await ask(headers)).status).toBe(401);
  expect(await ask(serviceAuthHeadersForBody('svc-trade', STACK, ''))).toMatchObject({ status: 403 });
});

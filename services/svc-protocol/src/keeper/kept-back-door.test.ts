import Fastify from 'fastify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { KEPT_BACK_PATH, registerKeptBackDoor } from './kept-back-door.js';

const SECRET = 'a-secret-of-this-test-and-of-nothing-else';
const ANNA = '44444444-4444-4444-8444-444444444444';
const call = { userId: ANNA, chainId: 84_532, from: `0x${'4'.repeat(40)}`, data: '0x1234' };
const keptBack = vi.fn(async (): Promise<'frozen' | null> => null);
const door = (open: boolean) => {
  const app = Fastify();
  registerKeptBackDoor(app, { open, secret: SECRET, keptBack });
  return app;
};
const [open, shut] = [door(true), door(false)];
beforeAll(() => Promise.all([open.ready(), shut.ready()]));
afterAll(() => Promise.all([open.close(), shut.close()]));
const ask = async (app: typeof open, body: unknown, caller: string | null = 'local-test-stack', signed = body) => {
  const raw = JSON.stringify(body);
  const headers = caller ? serviceAuthHeadersForBody(caller, SECRET, JSON.stringify(signed)) : {};
  const res = await app.inject({
    method: 'POST',
    url: KEPT_BACK_PATH,
    headers: { 'content-type': 'application/json', ...headers },
    payload: raw,
  });
  return res.statusCode === 200 ? res.json<unknown>() : res.statusCode;
};

it('says to the wallet of a test stack whether a call stays here', async () => {
  expect(await ask(open, call)).toEqual({ held: null });
  keptBack.mockResolvedValueOnce('frozen');
  expect(await ask(open, call)).toEqual({ held: 'frozen' });
  const { userId, ...rest } = call;
  expect(keptBack).toHaveBeenLastCalledWith(userId, rest);
});

// Catches: anybody who learns here whether somebody froze their account.
it('says nothing to anybody else, and never a yes where it can’t say', async () => {
  keptBack.mockClear();
  expect(await ask(open, call, null)).toBe(401);
  expect(await ask(open, call, 'svc-trade')).toBe(403);
  expect(await ask(open, call, 'local-test-stack', { ...call, userId: 'somebody else' })).toBe(401);
  expect(await ask(open, { ...call, from: 'nobody' })).toBe(400);
  expect(await ask(shut, call)).toBe(404);
  expect(keptBack).not.toHaveBeenCalled();
  keptBack.mockRejectedValueOnce(new Error('the network is away'));
  expect(await ask(open, call)).toBe(500);
});

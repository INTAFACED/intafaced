import Fastify from 'fastify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { registerSigningDoor, SIGNING_PATH } from './signing-door.js';

const SECRET = 'a-secret-of-this-test-and-of-nothing-else';
const ANNA = '44444444-4444-4444-8444-444444444444';
const act = {
  is: 'transaction',
  chainId: 84_532,
  from: `0x${'4'.repeat(40)}`,
  to: `0x${'5'.repeat(40)}`,
  value: '0x0',
  data: '0x1234',
  nonce: 7,
};
const call = { userId: ANNA, ticket: { at: 1_700_000_000_000, sessionId: '5e551011-0000-4000-8000-000000000001' }, act };
const staysHere = vi.fn(async (): Promise<'frozen' | null> => null);
const door = (secret: string | undefined) => {
  const app = Fastify();
  registerSigningDoor(app, { secret, staysHere });
  return app;
};
const [open, shut] = [door(SECRET), door(undefined)];
beforeAll(() => Promise.all([open.ready(), shut.ready()]));
afterAll(() => Promise.all([open.close(), shut.close()]));
const ask = async (app: typeof open, body: unknown, caller: string | null = 'local-test-stack', signed = body) => {
  const raw = JSON.stringify(body);
  const headers = caller ? serviceAuthHeadersForBody(caller, SECRET, JSON.stringify(signed)) : {};
  const res = await app.inject({
    method: 'POST',
    url: SIGNING_PATH,
    headers: { 'content-type': 'application/json', ...headers },
    payload: raw,
  });
  return res.statusCode === 200 ? res.json<unknown>() : res.statusCode;
};

const typed = {
  is: 'typed',
  from: `0x${'44'.repeat(20)}`,
  primaryType: 'Permit',
  types: { Permit: [] },
  domain: { chainId: 1 },
  message: { value: '1' },
};
it('says to the wallet of a test stack whether something stays here', async () => {
  expect(await ask(open, call)).toEqual({ held: null });
  staysHere.mockResolvedValueOnce('frozen');
  expect(await ask(open, call)).toEqual({ held: 'frozen' });
  expect(staysHere).toHaveBeenLastCalledWith(ANNA, act, { ...call.ticket, at: new Date(call.ticket.at) });
  for (const other of [{ is: 'message', bytes: 32 }, { is: 'key' }, typed]) {
    expect(await ask(open, { ...call, ticket: null, act: other })).toEqual({ held: null });
    expect(staysHere).toHaveBeenLastCalledWith(ANNA, other, null);
  }
});

// Catches: anybody who learns here whether somebody froze their account.
it('says nothing to anybody else, and never a yes where it can’t say', async () => {
  staysHere.mockClear();
  expect(await ask(open, call, null)).toBe(401);
  expect(await ask(open, call, 'svc-trade')).toBe(403);
  expect(await ask(open, call, 'local-test-stack', { ...call, userId: 'somebody else' })).toBe(401);
  expect(await ask(open, { ...call, act: { ...act, from: 'nobody' } })).toBe(400);
  expect(await ask(open, { ...call, act: { is: 'something new' } })).toBe(400);
  expect(await ask(open, { userId: ANNA, act })).toBe(400);
  // Without whom it pays nobody could tell.
  for (const missing of [{ from: undefined }, { message: undefined }])
    expect(await ask(open, { ...call, act: { ...typed, ...missing } })).toBe(400);
  expect(await ask(open, { ...call, ticket: { at: 1 } })).toBe(400);
  expect(await ask(shut, call)).toBe(401);
  expect(staysHere).not.toHaveBeenCalled();
  staysHere.mockRejectedValueOnce(new Error('the network is away'));
  expect(await ask(open, call)).toBe(500);
});

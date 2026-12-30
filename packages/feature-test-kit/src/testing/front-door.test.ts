import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { person, signedInReader, type SignedInOf } from '@intafaced/feature-kit';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { pretendFrontDoor } from '../index.js';

const door = pretendFrontDoor();
const trustOf = (d: typeof door) => ({
  edgePublicKey: d.settings.EDGE_PRINCIPAL_PUBLIC_KEY,
  principalLimits: {
    maxLifetimeSeconds: Number(d.settings.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
    clockSkewSeconds: Number(d.settings.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
  },
});
const read: SignedInOf = signedInReader(trustOf(door), 'svc-test');
let service: Server;
let url: string;
let close: () => Promise<void>;
let seen: IncomingHttpHeaders;

beforeAll(async () => {
  service = createServer((req, res) => {
    seen = req.headers;
    res.end(JSON.stringify({ who: read(req.headers)?.id ?? null }));
  });
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done));
  ({ url, close } = await door.open(`http://127.0.0.1:${(service.address() as AddressInfo).port}`));
});
afterAll(async () => {
  await close?.();
  service?.close();
});
const who = async (headers: Record<string, string> = {}) =>
  ((await (await fetch(`${url}/x`, { headers })).json()) as { who: string | null }).who;

it('signs a person in and out, and two people are two accounts', async () => {
  expect(await who()).toBeNull();
  const answer = await fetch(`${url}/pretend/sign-in?as=anna`, { redirect: 'manual' });
  const cookie = answer.headers.get('set-cookie')!.split(';')[0]!;
  expect(await who({ cookie })).toBe(door.account('anna'));
  expect(await who({ cookie: 'pretend-person=ben' })).toBe(door.account('ben'));
  expect(door.account('ben')).not.toBe(door.account('anna'));
  expect((await fetch(`${url}/pretend/sign-in?as=Anna%20B`, { redirect: 'manual' })).status).toBe(400);
});

it('what a caller says about who they are stays outside, even a good statement', async () => {
  expect(await who(door.says('anna'))).toBeNull();
  await who({ ...door.says('anna'), authorization: 'Bearer x', 'x-forwarded-for': '1.2.3.4', cookie: 'a=1; pretend-person=ben; b=2' });
  expect(seen).toMatchObject({ cookie: 'a=1; b=2' });
  expect(seen).not.toHaveProperty('authorization');
  expect(seen).not.toHaveProperty('x-forwarded-for');
  expect(read(seen)?.id).toBe(door.account('ben'));
});

it("another front door's statement counts for nothing, and without a key there is no reader", () => {
  expect(read(pretendFrontDoor().says('anna'))).toBeNull();
  expect(read(door.says('anna'))?.id).toBe(door.account('anna'));
  expect(() => signedInReader({}, 'svc-test')).toThrow('EDGE_PRINCIPAL_PUBLIC_KEY');
  expect(() => person(read, 'try_me', {})).toThrow('Please sign in first.');
});

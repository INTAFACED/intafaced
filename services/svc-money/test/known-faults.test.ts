import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { sure } from '@intafaced/feature-kit';
import { MONEY_PROMISE_READ, MONEY_PURSE, MoneyUnanswered, moneyDoor, type Terms } from '@intafaced/money-contract';
import { until } from '@intafaced/feature-test-kit';
import { encodeEventTopics, parseAbi } from 'viem';
import { afterEach, expect, it } from 'vitest';
import { Service, type Options } from './support/world.js';

let service: Service | null = null;
const world = async (options?: Options): Promise<Service> => (service = await Service.start(options));
afterEach(async () => {
  await service?.stop();
  service = null;
});

const USER = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
let made = 0;
const terms = (s: Service, amount: string): Terms => {
  const n = ++made;
  return {
    key: `one:${n}`,
    amount,
    to: `0x${'2b'.repeat(20)}`,
    toUser: null,
    nonce: `0x${String(n).padStart(64, '0')}`,
    validFrom: null,
    diesAt: new Date((s.network.seconds + 600) * 1_000).toISOString(),
    what: { kind: 'purchase', title: 'A book', payee: null },
    refunds: null,
  };
};
const [TRANSFER] = encodeEventTopics({ abi: parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']) });

// Catches: a payment that arrived, called stopped for good and without a receipt, because a node showed its number and not yet the transfer.
it('what isn’t shown yet isn’t called stopped', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const one = terms(s, '4');
  await s.door('people-pay').take({ userId: USER, wallet, takes: [one] });
  s.provider.aim = ({ method, params }) =>
    method === 'eth_getLogs' && JSON.stringify(params).includes(TRANSFER) ? { fault: 'noLogs' } : undefined;
  await s.pay(wallet, one);
  await s.network.pass(120);
  for (let round = 0; round < 3; round++) await s.running.watch.look();
  expect(await s.door('people-pay').read({ userId: USER, wallet, key: one.key })).toMatchObject({ state: 'taken', why: null });
  // The one that can't be read holds up nothing: not what is said about the wallet, and not whether the service is there.
  expect(await s.door('people-pay').purse({ userId: USER, wallet })).toMatchObject({ has: '6', promised: '0', free: '6' });
  expect((await fetch(`${s.url}/ready`)).status).toBe(200);
  s.provider.aim = null;
  await s.look();
  expect(await s.door('people-pay').read({ userId: USER, wallet, key: one.key })).toMatchObject({ state: 'final', fact: { amount: '4' } });
});

// Catches: two parts of the app that get a yes for the same dollar, because both looked before either had written.
it('of twenty at once from two parts of the app, only so many get a yes as the wallet can pay', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const asked = Array.from({ length: 20 }, (_, i) => ({ room: i % 2 === 0 ? 'people-pay' : 'get-paid', one: terms(s, '3') }) as const);
  const said = await Promise.all(asked.map(({ room, one }) => s.door(room).take({ userId: USER, wallet, takes: [one] })));
  expect(said.filter(({ ok }) => ok)).toHaveLength(3);
  expect(new Set(said.flatMap((it) => (it.ok ? [] : it.code)))).toEqual(new Set(['money.not_enough']));
  expect((await s.door('get-paid').purse({ userId: USER, wallet })).free).toBe('1');
});

// Catches: a yes for a dollar that another part of the app had promised before anybody kept count.
it('nobody gets a yes before every part of the app has said what it had promised', async () => {
  const s = await world({ notCarried: true });
  const wallet = s.wallet();
  s.give(wallet, '10');
  const [old, one] = [terms(s, '8'), terms(s, '3')];
  const ask = () => s.door('get-paid').take({ userId: USER, wallet, takes: [one] });
  await s.door('get-paid').carry({ rows: [], last: true });
  await expect(ask()).rejects.toThrow(MoneyUnanswered);
  expect(await s.door('get-paid').purse({ userId: USER, wallet })).toMatchObject({ has: null, free: null });
  const signedAt = '2026-12-30T10:00:00.000Z';
  await s.door('people-pay').carry({ rows: [{ ...old, userId: USER, wallet, signedAt }], last: false });
  await expect(ask()).rejects.toThrow(MoneyUnanswered);
  await s.door('people-pay').carry({ rows: [], last: true });
  await expect(ask()).rejects.toThrow(MoneyUnanswered);
  await s.door('save').carry({ rows: [], last: true });
  await expect(ask()).rejects.toThrow(MoneyUnanswered);
  await s.door('payouts').carry({ rows: [], last: true });
  expect(await ask()).toEqual({ ok: false, code: 'money.not_enough' });
  expect(await s.door('people-pay').read({ userId: USER, wallet, key: old.key })).toMatchObject({ state: 'taken', takenAt: signedAt });
});

// Catches: another service, a browser or a wrong secret that reads or takes somebody's money, and one part of the app that reads what another promised.
it('only the parts of the app that pay can ask, and each sees its own', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const one = terms(s, '4');
  await s.door('people-pay').take({ userId: USER, wallet, takes: [one] });
  expect(await s.door('get-paid').read({ userId: USER, wallet, key: one.key })).toBeNull();
  const stranger = moneyDoor({ s2s: undefined, url: s.url, service: 'svc-personal-pay', secret: 'x'.repeat(64), timeoutMs: 20_000 });
  await expect(stranger.read({ userId: USER, wallet, key: one.key })).rejects.toThrow();
  await expect(stranger.take({ userId: USER, wallet, takes: [terms(s, '1')] })).rejects.toThrow();
  // Another service of ours, which signs as well as any.
  const sign = serviceCallSigner({ service: 'svc-notify', audience: 'svc-money', legacySecret: s.secret, s2s: undefined });
  const errorOf = (_path: string, status: number): Error => new Error(`refused with ${status}`);
  for (const [record, input] of [
    [MONEY_PROMISE_READ, { userId: USER, wallet, key: one.key }],
    [MONEY_PURSE, { userId: USER, wallet }],
  ] as const)
    await expect(callHttpRecord(record, { baseUrl: s.url, input, sign, errorOf })).rejects.toThrow('refused with 401');
  for (const path of ['takes', 'purse', 'promises'])
    expect(
      (await fetch(`${s.url}/v1/money/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).ok,
    ).toBe(false);
  expect(await s.door('people-pay').read({ userId: USER, wallet, key: one.key })).toMatchObject({ state: 'taken' });
});

// Catches: a yes that comes from a node which was left behind on a branch that never had what already went out for good.
it('a block that isn’t on the branch of what is final says nothing, and frees no money that is gone', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  await s.network.blocks(30);
  const one = terms(s, '9');
  await s.door('people-pay').take({ userId: USER, wallet, takes: [one] });
  const before = s.network.newest;
  await s.pay(wallet, one);
  await s.network.pass(120);
  await s.look();
  expect(await s.door('people-pay').read({ userId: USER, wallet, key: one.key })).toMatchObject({ state: 'final' });
  // Its newest block is numbered higher than the one the payment is in, and its wallet still has everything.
  const { network } = s.running.app;
  const { newest, taken, has } = network;
  const high = { number: BigInt(s.network.newest.number) + 5n, hash: sure(before.hash), time: BigInt(s.network.seconds) };
  Object.assign(network, {
    newest: () => Promise.resolve(high),
    has: () => Promise.resolve(10_000_000n),
    taken: () => Promise.resolve(new Set()),
  });
  const two = terms(s, '2');
  await expect(s.door('get-paid').take({ userId: USER, wallet, takes: [two] })).rejects.toThrow(MoneyUnanswered);
  expect((await s.door('get-paid').purse({ userId: USER, wallet })).free).toBeNull();
  Object.assign(network, { newest, taken, has });
  // Nobody knew, so nothing was decided about it.
  expect(await s.door('get-paid').take({ userId: USER, wallet, takes: [two] })).toEqual({ ok: false, code: 'money.not_enough' });
  expect((await s.door('get-paid').purse({ userId: USER, wallet })).free).toBe('1');
});

// Catches: a service that calls itself ready while it sees nothing.
it('it isn’t ready before it has seen the network', async () => {
  const s = await world();
  await s.again();
  expect((await fetch(`${s.url}/ready`)).status).toBe(503);
  s.see(false);
  await s.running.watch.look().catch(() => undefined);
  expect((await fetch(`${s.url}/ready`)).status).toBe(503);
  const wallet = s.wallet();
  await expect(s.door('get-paid').take({ userId: USER, wallet, takes: [terms(s, '1')] })).rejects.toThrow(MoneyUnanswered);
  s.see(true);
  await until('it to be ready', async () => (await s.running.watch.look(), (await fetch(`${s.url}/ready`)).status), {
    good: (status) => status === 200,
  });
});

// Catches: no payment out of any wallet for more than a minute at each restart, because the line of somebody who was just being answered stays open.
it('ends as soon as the last one has their answer', async () => {
  const s = await world();
  const { sql } = s.running.app;
  const locked = await sql.reserve();
  await locked`BEGIN`;
  await locked`LOCK TABLE promises IN ACCESS EXCLUSIVE MODE`;
  const asked = fetch(`${s.url}/ready`);
  const waits = async () => (await sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%promises%'`).length;
  await until('somebody waits for an answer', waits, { good: (many) => many > 0 });
  const ended = s.again();
  const away = () =>
    fetch(`${s.url}/health`, { headers: { connection: 'close' } }).then(
      (one) => !one.ok,
      () => true,
    );
  await until('it takes nobody new', away, { good: (is) => is });
  await locked`COMMIT`;
  locked.release();
  expect((await asked).status).toBeLessThan(600);
  const from = Date.now();
  await ended;
  expect(Date.now() - from).toBeLessThan(20_000);
});

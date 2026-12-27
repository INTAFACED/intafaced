/** The practice that the beta's guests have: the service as the beta starts it, on an exchange of our own that remembers. */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';
import { until } from '@intafaced/feature-test-kit';
import { formatAmount, parseAmount, sub } from '@intafaced/money-math';
import { Person, addressOf, call, newWallet } from '../support/client.js';
import { freePort, migrate, startFakeVenue, startService, type Running } from '../support/processes.js';

const folder = mkdtempSync(join(tmpdir(), 'partner-desk-practice-'));
const running: Running[] = [];
const builder = addressOf(newWallet());
let base = '';
let venue = '';
let databaseUrl = '';

async function start(): Promise<void> {
  const [exchange, port] = [await startFakeVenue(0, join(folder, 'exchange')), await freePort()];
  venue = exchange.url;
  const service = startService({
    // As tooling/beta/beta-rooms.mjs starts it.
    APP_ENV: 'staging',
    INTAFACED_BETA_POSTURE: 'test-networks',
    LOG_LEVEL: 'warn',
    HTTP_PORT: String(port),
    PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
    DATABASE_URL: databaseUrl,
    HL_API_URL: venue,
    PARTNER_DESK_PRACTICE: 'on',
    PARTNER_DESK_BUILDER_ADDRESS: builder,
    PARTNER_DESK_APP_FEE_TENTHS_BP: '25',
    PARTNER_DESK_LEADER_SHARE_MAX: '60000',
    PARTNER_DESK_EARLY_SHARE: '70000',
    PARTNER_DESK_EARLY_MOST: '8',
    PARTNER_DESK_EARLY_DAYS: '365',
    VENUE_WEIGHT_PER_MINUTE: '100000',
  });
  running.push(exchange.process, service);
  base = `http://127.0.0.1:${port}`;
  const answers = () =>
    call(base, 'GET', '/health').then(
      () => true,
      () => {
        if (service.ended) throw new Error(service.output);
        return false;
      },
    );
  await until('the practice service to answer', answers, { good: (is) => is, seconds: 60, told: () => service.output });
}
const kill = async () => {
  for (const one of running.splice(0).reverse()) await one.kill();
};

beforeAll(async () => {
  const name = `partner_desk_${process.pid}_practice_test`;
  const admin = postgres(inject('postgresUrl'), { max: 1 });
  // Staging refuses the password that the databases of tests have.
  const password = randomBytes(24).toString('hex');
  await admin.unsafe(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
  await admin.unsafe(`CREATE DATABASE ${name} OWNER ${name}`);
  await admin.end();
  databaseUrl = Object.assign(new URL(inject('postgresUrl')), { username: name, password, pathname: `/${name}` }).href;
  await migrate(databaseUrl);
  await start();
});
afterAll(async () => {
  await kill();
  rmSync(folder, { recursive: true, force: true });
});

const status = async (address: string, body: unknown): Promise<number> =>
  (await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;

it('somebody with nothing but a wallet made in the page leads, joins and trades, and all of it is still there after a crash', async () => {
  const leader = await new Person(base).signIn();
  const desk = await leader.createDesk('Practice', [{ address: leader.address, share: 60_000 }]);
  const member = await new Person(base).signIn();
  await member.joinAndApprove(desk);
  expect(await member.approveAgent(`${base}/practice`)).toMatchObject({ status: 'ok' });
  const price = async () => Number((await call<Record<string, string>>(`${base}/practice`, 'POST', '/info', { type: 'allMids' })).BTC);
  const buy = async (key: string) => {
    const { id } = await member.trade(key, { limitPrice: String(Math.round((await price()) * 1.01)) });
    return until('the trade and its fee', () => member.order(id), { good: (o) => o.fills.length > 0 && o.appFee !== '0', seconds: 60 });
  };
  const first = await buy('order:1');
  expect(first.state).toBe('filled');
  const credited = () =>
    call<{ builderRewards: string }>(venue, 'POST', '/info', { type: 'referral', user: leader.address }).then((r) => r.builderRewards);
  expect(await credited()).toBe(first.paid.find((p) => p.role === 'recipient')?.amount);

  await kill();
  await start();
  for (const one of [leader, member]) one.base = base;
  await Promise.all([leader.signIn(), member.signIn()]);
  expect(await credited()).toBe(first.paid.find((p) => p.role === 'recipient')?.amount);
  expect(await member.order(first.id)).toMatchObject({ state: 'filled', fills: first.fills, paid: first.paid });
  // Joined, allowed and with its key, as before.
  expect((await buy('order:2')).fills[0]!.tradeId).not.toBe(first.fills[0]!.tradeId);
});

it('six made-up people join and trade at one press, and whoever leads closes the day and reads them all, paid to the last digit', async () => {
  const leader = await new Person(base).signIn();
  const desk = await leader.createDesk('Full', [{ address: leader.address, share: 60_000 }]);
  // The page's own code, with nothing of a browser but the way to the service. That it keeps nothing here is part of what is tested.
  const [real, kept] = [fetch, vi.fn()];
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('localStorage', { setItem: kept });
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => real(new URL(path, base), init));
  const through: number[] = [];
  const places = async () => (await leader.desk(desk.id)).madeUp;
  expect(await places()).toEqual({ in: 0, free: [1, 2, 3, 4, 5, 6] });
  try {
    const { bringIn } = await import('../../page/crew.js');
    // The page is loaded again after two of them, and a second window is at it with the places that it saw before.
    await bringIn(desk.inviteCode, [1, 2], (n) => through.push(n));
    expect(await places()).toEqual({ in: 2, free: [3, 4, 5, 6] });
    await bringIn(desk.inviteCode, [1, 2, 3, 4, 5, 6], (n) => through.push(n));
  } finally {
    vi.unstubAllGlobals();
  }
  expect(through).toEqual([0, 1, 0, 1, 2, 3, 4, 5]);
  expect(kept).not.toHaveBeenCalled();
  expect(await places()).toEqual({ in: 6, free: [] });
  const seventh = await new Person(base).signIn();
  for (const madeUp of [1, 6])
    await expect(seventh.join(desk.id, desk.inviteCode, { madeUp }), 'the service itself lets no second set in').rejects.toMatchObject({
      status: 409,
      code: 'member.place_taken',
    });
  // Somebody real buys among them.
  const member = await new Person(base).signIn();
  await member.joinAndApprove(desk);
  await member.approveAgent(`${base}/practice`);
  const { BTC } = await call<{ BTC: string }>(`${base}/practice`, 'POST', '/info', { type: 'allMids' });
  const { id } = await member.trade('order:mine', { size: '0.03', limitPrice: String(Math.round(Number(BTC) * 1.01)) });
  const mine = await until('the trade and its fee', () => member.order(id), { good: (o) => o.paid.length > 0, seconds: 60 });
  const own = parseAmount(mine.paid.find((p) => p.role === 'recipient')!.amount);
  const statement = await until('the close', () => leader.closeToday(desk.id), { good: (s) => s.state === 'closed', seconds: 60 });
  expect(statement).toMatchObject({ result: 'matched', recipients: [{ address: leader.address, difference: '0' }] });
  // About $102,300 were traded in five made-up trades. The app fee is 0.025% of it, and 60% of that is the leader's.
  const { madeUp } = statement.recipients[0]!;
  expect(Number(madeUp)).toBeGreaterThan(15.2);
  expect(Number(madeUp)).toBeLessThan(15.45);
  expect(formatAmount(sub(parseAmount(statement.earned!), parseAmount(madeUp))), 'the rest is the real one’s, to the last digit').toBe(
    formatAmount(own),
  );
  const view = await leader.desk(desk.id);
  expect(view.group).toEqual({ members: 7, feeSigned: 6, trading: 6 });
  expect(view.earned).toMatchObject({ total: statement.earned, madeUp });
  expect(view.members.map((m) => m.madeUp)).toEqual([true, true, true, true, true, true, false]);
  expect(view.joinedFrom, 'nobody made up came by the link').toEqual([{ trade: null, joined: 1 }]);
  const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement?format=csv`);
  expect(csv).toContain(`${leader.address},${statement.earned},${madeUp},`);
});

it('from outside there are prices and the trading key, and none of the switches or anybody’s account', async () => {
  const somebody = addressOf(newWallet());
  for (const [address, body, said] of [
    [`${base}/practice/info`, { type: 'allMids' }, 200],
    [`${base}/practice/info`, { type: 'userFills', user: somebody }, 400],
    [`${base}/practice/info`, { type: 'referral', user: somebody }, 400],
    [`${base}/practice/exchange`, { action: { type: 'usdSend' } }, 400],
    [`${base}/practice/exchange`, { action: { type: 'order' } }, 400],
    [`${base}/_fake/set`, { everybodyHas: '1' }, 404],
    [`${base}/practice/_fake/set`, { everybodyHas: '1' }, 404],
    // And the exchange itself has none while people practise on it.
    [`${venue}/_fake/set`, { everybodyHas: '1' }, 422],
    [`${venue}/_fake/state`, {}, 422],
  ] as const)
    expect(await status(address, body), address).toBe(said);
});

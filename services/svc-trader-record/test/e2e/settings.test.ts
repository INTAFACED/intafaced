/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { throughout } from '@intafaced/feature-test-kit';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';
import { DAY, Trader } from '../support/trader.js';
import { World } from '../support/world.js';

/** What whoever runs the service has to set, what it says while that is blank, and who counts as one caller. */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterAll(() => w?.stop());

const small = (seed: string): Trader =>
  new Trader(seed)
    .deposit(today - 3 * DAY, '1000')
    .trade(today - 2 * DAY + 60_000, 'BTC', 'B', '60000', '0.01')
    .trade(today - 2 * DAY + 120_000, 'BTC', 'A', '60100', '0.01');
const post = (address: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${w.service.url}/v1/records`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...headers },
    body: JSON.stringify({ address }),
  });

it('without a share of the exchange’s limit no request leaves, and it says so by name', async () => {
  const [begun, followed, asked] = ['5e01', '5e02', '5e03'].map(small);
  for (const trader of [begun!, followed!, asked!]) await w.put(trader.account());
  // One was begun before the setting was taken away, and one address is followed.
  await w.sql`INSERT INTO accounts (address) VALUES (${begun!.address}), (${followed!.address})`;
  await w.sql`INSERT INTO records (id, address, caller, state, failure, follows) VALUES (gen_random_uuid(), ${followed!.address}, 'somebody', 'failed', '{}', true)`;
  await w.sql`INSERT INTO records (id, address, caller, state) VALUES (gen_random_uuid(), ${begun!.address}, 'somebody', 'reading')`;
  await w.reads();
  await w.start({ TRADER_RECORD_WEIGHT_PER_MINUTE: '' });
  const no = await post(asked!.address);
  const code = 'trader_record.exchange_share_unset';
  expect([no.status, await no.json()]).toEqual([412, { code, error: { code, message: expect.any(String) } }]);
  // It has gone round, and more than once.
  await w.until(async () => (await w.call('/ready')).body.ready === true, 'the service goes round');
  expect((await throughout(2_000, () => w.reads())).flat()).toEqual([]);
  expect((await w.call('/ready')).body).toMatchObject({ ready: true, exchangeShare: 'not set' });
  expect((await w.call('/v1/pace')).body).toEqual({ pointsPerMinute: null, small: null, middle: null, keepDays: null });
  expect((await w.call('/v1/verify')).status).toBe(200);
  await w.service.kill();

  // With one it goes on from there.
  await w.start();
  const [row] = await w.sql`SELECT id FROM records WHERE address = ${begun!.address}`;
  expect((await w.finished(String(row!.id))).result?.signable).toBe(true);
  await w.sql`UPDATE records SET follows = false`;
  await w.service.kill();
});

it('with a small share it says how long it takes, and nobody waits with an open call', async () => {
  const [first, second] = ['5e21', '5e22'].map(small);
  for (const trader of [first!, second!]) await w.put(trader.account());
  await w.start({ TRADER_RECORD_WEIGHT_PER_MINUTE: '50' });
  // What the tests before have asked.
  await w.reads();
  await w.asked();
  expect((await w.call('/v1/pace')).body).toEqual({ pointsPerMinute: 50, small: 20, middle: 48, keepDays: null });
  const begun = (await w.call('/v1/records', { address: first!.address })).body;
  // Nobody knows how many pages there are before every list is read.
  expect(begun.progress).toMatchObject({ minutesLeft: null, readTo: null });
  // By now the share of this minute is used up: a list nobody knows the length of counts as a full page.
  await w.until(async () => (await w.asked()).some((line) => line.startsWith('delegatorHistory')), 'the first one is being read');
  const late = await w.call('/v1/records', { address: second!.address, from: new Date(today - 2 * DAY).toISOString() });
  expect(late.status).toBe(200);
  // Whatever the first one needs next has to wait for the next minute. The answer didn't.
  expect((await w.reads()).filter((type) => type.startsWith('userFills'))).toEqual([]);
  // Two share the points now, so for both it takes longer.
  expect(late.body.progress).toMatchObject({ minutesLeft: null, isBesideOthers: true });
  await w.service.kill();
  await w.sql`UPDATE records SET state = 'failed', failure = '{"code":"trader_record.internal","says":"over"}' WHERE state = 'reading'`;
});

it('behind the front door each person has a limit of their own, and without one nobody gets a new one by a header', async () => {
  const from = (address: string) => ({ 'x-forwarded-for': address });
  const [one, two, three] = ['5e11', '5e12', '5e13'].map(small);
  for (const trader of [one!, two!, three!]) await w.put(trader.account());
  await w.start({ TRADER_RECORD_RECORDS_PER_HOUR: '1', TRADER_RECORD_FRONT_DOOR: '127.0.0.1' });
  expect((await post(one!.address, from('203.0.113.1'))).status).toBe(200);
  expect((await post(two!.address, from('203.0.113.1'))).status).toBe(429);
  expect((await post(two!.address, from('203.0.113.2'))).status).toBe(200);
  await w.service.kill();

  await w.start({ TRADER_RECORD_RECORDS_PER_HOUR: '1' });
  expect((await post(three!.address, from('203.0.113.3'))).status).toBe(200);
  expect((await post(small('5e14').address, from('203.0.113.4'))).status).toBe(429);
  await w.service.kill();
  await w.sql`UPDATE records SET state = 'failed', failure = '{"code":"trader_record.internal","says":"over"}' WHERE state = 'reading'`;
});

it('every refusal has its name at the top, also outside a written call', async () => {
  await w.start();
  const refused = async (response: Response, status: number, code: string): Promise<void> =>
    expect([response.status, await response.json()]).toEqual([status, { code, error: { code, message: expect.any(String) } }]);
  await refused(await post('0x12'), 400, 'trader_record.input_invalid');
  // What people read has neither the name of a field nor a pattern in it, also not from the part of it that others wrote.
  const says = async (path: string, body: unknown): Promise<string> =>
    (
      (await (
        await fetch(w.service.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      ).json()) as any
    ).error.message;
  expect(await says('/v1/records', { address: '0x12' })).toBe('After the 0x there are 2 characters. A whole address has 40.');
  expect(await says('/v1/records', {})).toBe('Paste an address first.');
  expect(await says('/v1/records', [])).toBe('We did not understand this request.');
  expect(await says('/v1/verify', { fileBase64: '' })).toBe('This file is empty.');
  await refused(
    await fetch(`${w.service.url}/v1/records`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }),
    400,
    'trader_record.input_invalid',
  );
  await refused(await fetch(`${w.service.url}/v1/records/none`), 404, 'trader_record.record_not_found');
  await refused(await fetch(`${w.service.url}/nowhere`), 404, 'trader_record.not_found');
  await w.service.kill();
});

it('a large file is checked alone, a small one beside it, and somebody who hangs up makes room', async () => {
  await w.start();
  const large = { fileBase64: 'A'.repeat(5 * 1024 * 1024) };
  const upload = request(`${w.service.url}/v1/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': 90 * 1024 * 1024 },
  });
  upload.on('error', () => undefined);
  upload.write('{"fileBase64":"');
  const statusOf = async (body: object): Promise<number> => (await w.call('/v1/verify', body)).status;
  await vi.waitFor(async () => expect(await statusOf(large)).toBe(503), { timeout: 20_000 });
  expect(await statusOf({ fileBase64: 'aGVsbG8=' })).toBe(200);
  upload.destroy();
  await vi.waitFor(async () => expect(await statusOf(large)).toBe(200), { timeout: 20_000 });
  await w.service.kill();
});

it.each([
  ['a smaller share than was ever tried', { TRADER_RECORD_WEIGHT_PER_MINUTE: '49' }, 'trader_record.exchange_share_invalid'],
  [
    'more than the real exchange allows',
    { TRADER_RECORD_VENUE_URL: null, TRADER_RECORD_WEIGHT_PER_MINUTE: '1201' },
    'trader_record.exchange_share_invalid',
  ],
  ['another exchange', { TRADER_RECORD_EXPLORER_URL: 'https://example.com' }, 'trader_record.venue_not_allowed'],
  ['another Arbitrum', { TRADER_RECORD_ARBITRUM_URL: 'https://example.com' }, 'trader_record.venue_not_allowed'],
  ['a front door that is no address', { TRADER_RECORD_FRONT_DOOR: 'edge' }, 'the front door "edge"'],
])('%s: it does not start', async (_, env, says) => {
  await expect(w.start(env)).rejects.toThrow(says);
});

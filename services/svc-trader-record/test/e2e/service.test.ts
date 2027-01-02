import { sleep } from '@intafaced/contracts/sleep';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { DAY, Trader } from '../support/trader.js';
import { World } from '../support/world.js';

/** One caller must not hold up the others, and a "no" must leave nothing behind. */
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

it('four addresses of one caller that get no answer do not hold up somebody else', async () => {
  await w.start();
  const slow = ['e001', 'e002', 'e003', 'e004'].map(small);
  for (const trader of slow) await w.put(trader.account());
  const quick = small('e005');
  await w.put(quick.account());
  // They cannot finish, however long the other one takes: nothing about them is answered.
  await w.hold(...slow.map((trader) => trader.address));
  const asked = await Promise.all(slow.map((trader) => w.ask(trader.address)));
  const states = () => Promise.all(asked.map(async (id) => (await w.call(`/v1/records/${id}`)).body));
  await w.heldUp(2);
  // Two callers: the service listens on this computer only, and it has more than one address.
  const record = await w.finished(await w.askAs('127.0.0.2', quick.address));
  expect(record.result?.signable, record.result?.says).toBe(true);
  expect((await states()).map((s) => s.state)).toEqual(Array(4).fill('reading'));
  // Never more than two at a time for one caller.
  expect((await w.held()).most).toBe(2);
  await w.release();
  for (const id of asked) expect((await w.finished(id)).result?.signable).toBe(true);
  await w.service.kill();
});

it('a refused "follow" starts nothing and costs nothing', async () => {
  // Other tests share this database, and one of them follows an address.
  await w.sql`UPDATE records SET follows = false`;
  await w.start({ TRADER_RECORD_MAX_FOLLOWED: '1', TRADER_RECORD_RECORDS_PER_HOUR: '2' });
  const [one, two] = [small('e011'), small('e012')];
  for (const trader of [one, two]) await w.put(trader!.account());
  expect((await w.call('/v1/records', { address: one!.address, follow: true })).status).toBe(200);
  const no = await w.call('/v1/records', { address: two!.address, follow: true });
  expect(no).toMatchObject({ status: 409, body: { error: { code: 'trader_record.too_many_followed' } } });
  expect(await w.sql`SELECT 1 FROM records WHERE address = ${two!.address}`).toHaveLength(0);
  expect(await w.sql`SELECT 1 FROM accounts WHERE address = ${two!.address}`).toHaveLength(0);
  // The second of the two an hour is still there.
  const r = await w.result(two!.address);
  expect(r.signable, r.says).toBe(true);
  expect((await w.call('/v1/records', { address: two!.address })).status).toBe(429);
  await w.service.kill();
});

it('many ask for the same address at the same moment, again and again: never an error', async () => {
  await w.start();
  const trader = small('e021');
  await w.put(trader.account());
  for (let round = 0; round < 6; round++) {
    const answers = await Promise.all([...Array(12)].map(() => w.call('/v1/records', { address: trader.address })));
    expect(answers.map((a) => a.status)).toEqual(Array(12).fill(200));
    await sleep(60 * round);
  }
  for (const { id } of await w.sql`SELECT id FROM records WHERE address = ${trader.address}`)
    expect((await w.finished(String(id))).result?.signable).toBe(true);
  await w.service.kill();
});

// Catches: one of these goes, and each stretch of a reading goes through every row of the address, which holds up a long record (#19670);
// every other test passes without them, because its tables are small.
it('a stretch of time of an address has an index, for trades and for funding', async () => {
  const rows = await w.sql`SELECT indexdef FROM pg_indexes WHERE schemaname = 'trader_record'`;
  expect(rows.map((row) => row.indexdef)).toEqual(
    expect.arrayContaining([
      'CREATE INDEX fills_by_time ON trader_record.fills USING btree (address, time_ms)',
      'CREATE INDEX funding_by_time ON trader_record.funding USING btree (address, time_ms)',
    ]),
  );
});

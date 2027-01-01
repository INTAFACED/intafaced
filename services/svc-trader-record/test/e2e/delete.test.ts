import { sleep } from '@intafaced/contracts/sleep';
import { throughout } from '@intafaced/feature-test-kit';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { StopPoint } from '../../src/stop-point.js';
import { DAY, hashAt, Trader } from '../support/trader.js';
import { World } from '../support/world.js';

/** A record can be deleted, and what nobody asks for goes by itself. With the last one of an address nothing of it is left in any table. */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
let n = 0;
const small = (): Trader =>
  new Trader(`de${(++n).toString(16).padStart(4, '0')}`)
    .deposit(today - 4 * DAY, '1000')
    .trade(today - 3 * DAY + 60_000, 'BTC', 'B', '60000', '0.01')
    .trade(today - 3 * DAY + 120_000, 'BTC', 'A', '60100', '0.01');
const NOTHING = { left: 'nothing', says: 'Deleted. We keep nothing about this address.' };
const remove = async (id: string, sent: object = { deleteKey: w.deleteKeys.get(id) }) => {
  const { status, body } = await w.call(`/v1/records/${id}/delete`, sent, null);
  return status === 200 ? body : [status, body.code];
};
const GONE = [404, 'trader_record.record_not_found'];

/** Every row of every table that names it, as text or in the bytes of a file. */
async function named(address: string): Promise<string[]> {
  const tables = await w.sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'trader_record' ORDER BY 1`;
  const found: string[] = [];
  for (const { name } of tables) {
    const [row] = await w.sql`SELECT count(*)::int AS n FROM ${w.sql(String(name))} t WHERE lower(to_jsonb(t)::text) LIKE ${`%${address}%`}
      OR to_jsonb(t)::text LIKE ${`%${Buffer.from(address).toString('hex')}%`}`;
    if (row!.n > 0) found.push(String(name));
  }
  return found;
}
/** Rows and files that no record leads to. */
const orphans = async (): Promise<number> => {
  const [row] =
    await w.sql`SELECT ((SELECT count(*) FROM contents WHERE id NOT IN (SELECT content_id FROM records WHERE content_id IS NOT NULL))
    + (SELECT count(*) FROM record_events WHERE content_id NOT IN (SELECT id FROM contents))
    + (SELECT count(*) FROM record_files WHERE content_id NOT IN (SELECT id FROM contents)))::int AS n`;
  return row!.n as number;
};

beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
beforeEach(async () => {
  await w.service?.kill();
});
afterAll(async () => {
  await w?.stop();
});

it('the last record of an address: nothing of it is left anywhere, its file stays genuine, and a new one can be made', async () => {
  await w.start();
  const [trader, friend] = [small(), small()];
  // A transfer, so that the other side of it is looked up as well.
  const at = today - 2 * DAY;
  trader.withTrader(at, friend.address, '50', hashAt(at, 1), true);
  friend.withTrader(at, trader.address, '50', hashAt(at, 1), false);
  for (const t of [trader, friend]) await w.put(t.account());
  const { id } = await w.result(trader.address, { follow: true });
  const file = await w.file(id, 'csv');
  // The search does find it, and in more than the obvious places.
  expect(await named(trader.address)).toEqual(
    expect.arrayContaining([
      'accounts',
      'bridge_proofs',
      'counterparts',
      'fills',
      'ledger_updates',
      'read_progress',
      'record_files',
      'records',
    ]),
  );

  expect(await remove(id)).toEqual(NOTHING);
  expect(await named(trader.address)).toEqual([]);
  expect(await named(friend.address)).toEqual([]);
  expect(await orphans()).toBe(0);
  for (const path of ['', '/events', '/file?format=csv']) expect((await w.call(`/v1/records/${id}${path}`)).status).toBe(404);
  expect(await remove(id)).toEqual(GONE);
  expect((await w.verify(file)).genuine).toBe(true);
  expect((await w.result(trader.address)).signable).toBe(true);
});

it('somebody who had a transfer with it has a record of their own: that one stays whole, and it is said that it names the address', async () => {
  await w.start();
  const [trader, friend] = [small(), small()];
  const at = today - 2 * DAY;
  trader.withTrader(at, friend.address, '50', hashAt(at, 2), true);
  friend.withTrader(at, trader.address, '50', hashAt(at, 2), false);
  for (const t of [trader, friend]) await w.put(t.account());
  const [mine, theirs] = [await w.result(trader.address), await w.result(friend.address)];
  const before = await w.file(theirs.id, 'csv');
  expect(await remove(mine.id)).toMatchObject({ left: 'named_elsewhere', says: expect.stringContaining('still names it') });
  // Only where the friend's own transfer names it.
  for (const table of ['accounts', 'fills', 'read_progress', 'bridge_proofs']) expect(await named(trader.address)).not.toContain(table);
  expect(await w.file(theirs.id, 'csv')).toEqual(before);
  expect(await remove(theirs.id)).toEqual(NOTHING);
  expect([await named(trader.address), await named(friend.address)]).toEqual([[], []]);
});

const REFUSED = [403, 'trader_record.delete_key_wrong'];
it('only the browser that made a record can delete it: everybody else with the link reads', async () => {
  await w.start();
  const [trader, other] = [small(), small()];
  for (const t of [trader, other]) await w.put(t.account());
  const request = randomUUID();
  const made = await w.call('/v1/records', { address: trader.address }, request);
  const { id, deleteKey } = made.body;
  expect(deleteKey).toMatch(/^[0-9a-f]{64}$/);
  // The answer was lost on its way, and the same request is sent again: the same record, and the same key.
  const again = await w.call('/v1/records', { address: trader.address }, request);
  expect([again.body.id, again.body.deleteKey]).toEqual([id, deleteKey]);
  await w.finished(id);
  const another = await w.ask(other.address);
  await w.finished(another);

  // Whoever opens the link is never told the key, in whatever they ask for, and neither is the log or any table.
  const seen = await Promise.all(['', '/events'].map((path) => w.call(`/v1/records/${id}${path}`)));
  expect(seen[0]!.body.deletedBy).toBe('key');
  expect(JSON.stringify(seen)).not.toMatch(/deleteKey/);
  for (const secret of [deleteKey, request]) {
    expect(JSON.stringify(seen)).not.toContain(secret);
    expect(w.service.log()).not.toContain(secret);
    expect(await named(secret)).toEqual([]);
  }
  const flipped = deleteKey.replace(/.$/, (c: string) => (c === '0' ? '1' : '0'));
  for (const sent of [
    {},
    { deleteKey: flipped },
    { deleteKey: w.deleteKeys.get(another) },
    { deleteKey: id.padEnd(64, '0').replaceAll('-', '0') },
  ])
    expect(await remove(id, sent)).toEqual(REFUSED);
  expect((await w.call(`/v1/records/${id}`)).body.state).toBe('ready');
  expect(await remove(id, { deleteKey })).toEqual(NOTHING);
});

it('whoever asks for the same address gets a record and a key of their own, and cannot end the first one with it', async () => {
  await w.start();
  const trader = small();
  await w.put(trader.account());
  // The same address and the same first day, once while the first record is being read and once after it.
  const body = { address: trader.address, from: new Date(today - 4 * DAY).toISOString() };
  const ask = async () => (await w.call('/v1/records', body, randomUUID())).body as { id: string; deleteKey: string };
  await w.hold(trader.address);
  const [first, beside] = [await ask(), await ask()];
  await w.release();
  for (const { id } of [first, beside]) await w.finished(id);
  const later = await ask();
  await w.finished(later.id);
  expect(new Set([first.id, beside.id, later.id]).size).toBe(3);
  expect(new Set([first.deleteKey, beside.deleteKey, later.deleteKey]).size).toBe(3);
  const file = await w.file(first.id, 'csv');
  for (const { id, deleteKey } of [beside, later]) {
    expect(await remove(first.id, { deleteKey })).toEqual(REFUSED);
    expect(await remove(id, { deleteKey })).toMatchObject({ left: 'same_address' });
  }
  expect(await w.file(first.id, 'csv')).toEqual(file);
  expect(await remove(first.id, { deleteKey: first.deleteKey })).toEqual(NOTHING);
});

it('a record from before there were keys is still deleted by its link', async () => {
  await w.start();
  const trader = small();
  await w.put(trader.account());
  const id = await w.ask(trader.address);
  await w.finished(id);
  await w.sql`UPDATE records SET delete_key_hash = NULL WHERE id = ${id}`;
  expect((await w.call(`/v1/records/${id}`)).body.deletedBy).toBe('link');
  expect(await remove(id, {})).toEqual(NOTHING);
  expect([await named(trader.address), await orphans()]).toEqual([[], 0]);
});

describe('two records of one address', () => {
  it('of one reading: the other one loses nothing, and what was read goes with the last', async () => {
    await w.start();
    const trader = small();
    await w.put(trader.account());
    await w.hold(trader.address);
    const [one, two] = [await w.ask(trader.address), await w.ask(trader.address)];
    await w.release();
    await Promise.all([w.finished(one), w.finished(two)]);
    const [before, rows] = [await w.file(two, 'pdf'), await w.events(two)];
    expect(await remove(one)).toMatchObject({ left: 'same_address' });
    expect([await w.file(two, 'pdf'), await w.events(two)]).toEqual([before, rows]);
    expect((await named(trader.address)).length).toBeGreaterThan(3);
    expect(await remove(two)).toEqual(NOTHING);
    expect([await named(trader.address), await orphans()]).toEqual([[], 0]);
  });

  it('while both wait for one reading: it goes on for the other, and does not begin again', async () => {
    await w.start();
    /** What is asked about somebody until their record is there. */
    const read = async (isOneDeleted: boolean): Promise<string[]> => {
      const trader = small();
      await w.put(trader.account());
      await w.hold(trader.address);
      const [one, two] = [await w.ask(trader.address), await w.ask(trader.address)];
      await w.heldUp();
      if (isOneDeleted) expect(await remove(one)).toMatchObject({ left: 'same_address' });
      await w.release();
      expect((await w.finished(two)).result?.signable).toBe(true);
      const asked = (await w.asked()).filter((line) => line.includes(trader.address)).map((line) => line.split(' ')[0]!);
      if (!isOneDeleted) await remove(one);
      expect(await remove(two)).toEqual(NOTHING);
      return asked;
    };
    await w.asked();
    expect(await read(true)).toEqual(await read(false));
  });
});

describe('while it is being read', () => {
  it.each(['at its first question', 'half way'])('it stops at once, nothing more is asked and nothing comes after: %s', async (where) => {
    await w.start();
    const [trader, other] = [small(), small()];
    for (const t of [trader, other]) await w.put(t.account());
    if (where === 'half way') await w.put(trader.account(), { late: 40 });
    else await w.hold(trader.address);
    const [id, stays] = [await w.ask(trader.address, { follow: true }), await w.ask(other.address)];
    if (where === 'at its first question') await w.heldUp();
    else
      // What is kept so that a restart goes on is of this address too.
      await w.until(
        async () => (await w.sql`SELECT 1 FROM reading_answers WHERE address = ${trader.address}`).length > 0,
        'it holds the figures against each other',
      );
    const before = Date.now();
    expect(await remove(id)).toEqual(NOTHING);
    expect(Date.now() - before).toBeLessThan(20_000);
    await w.asked();
    await w.release();
    expect((await w.finished(stays)).state).toBe('ready');
    expect((await w.asked()).filter((line) => line.includes(trader.address))).toEqual([]);
    expect([await named(trader.address), await orphans()]).toEqual([[], 0]);
    // Asked for again it is read from the beginning, and whole.
    await w.put(trader.account());
    expect((await w.result(trader.address)).completeness).toBe('complete');
  });

  it('deleted and asked for again at the same moment, over and over: whoever gets a record gets a whole one', async () => {
    await w.start();
    const trader = small();
    await w.put(trader.account(), { late: 5 });
    for (let i = 0; i < 12; i++) {
      const id = await w.ask(trader.address);
      await sleep(i * 15);
      const [said, next] = await Promise.all([remove(id), w.ask(trader.address)]);
      expect(['nothing', 'same_address']).toContain(said.left);
      const { result, failure } = await w.finished(next);
      expect(failure).toBeNull();
      expect(result?.completeness).toBe('complete');
      await remove(next);
    }
    expect([await named(trader.address), await orphans()]).toEqual([[], 0]);
  });
});

it('following ends with the record that wanted it, and not for somebody else who does', async () => {
  await w.start({ TRADER_RECORD_FOLLOW_SECONDS: '1' });
  const [ends, stays] = [small(), small()];
  for (const t of [ends, stays]) await w.put(t.account());
  const [one, two, plain] = [
    await w.ask(ends.address, { follow: true }),
    await w.ask(stays.address, { follow: true }),
    await w.ask(stays.address, { follow: true }),
  ];
  for (const id of [one, two, plain]) await w.finished(id);
  expect(await remove(one)).toEqual(NOTHING);
  expect(await remove(two)).toMatchObject({ left: 'same_address' });
  await w.asked();
  const all: string[] = [];
  await w.until(
    async () => all.push(...(await w.asked())) >= 0 && all.filter((line) => line === `userFillsByTime ${stays.address}`).length >= 3,
    'the other one is read on',
  );
  expect(all.filter((line) => line.includes(ends.address))).toEqual([]);
  expect(await remove(plain)).toEqual(NOTHING);
  expect([await named(ends.address), await named(stays.address)]).toEqual([[], []]);
});

it.each<StopPoint>(['delete.begun', 'delete.done'])('killed in the middle of deleting (%s) all of it is still there', async (point) => {
  const trader = small();
  await w.put(trader.account());
  await w.start({ TRADER_RECORD_STOP_AT: point });
  const { id } = await w.result(trader.address);
  const [file, rows, where] = [await w.file(id, 'csv'), await w.events(id), await named(trader.address)];
  void remove(id).catch(() => undefined);
  await w.service.stoppedAt(point);
  await w.service.kill();
  await w.start();
  expect([await w.file(id, 'csv'), await w.events(id), await named(trader.address)]).toEqual([file, rows, where]);
  expect(await remove(id)).toEqual(NOTHING);
  expect([await named(trader.address), await orphans()]).toEqual([[], 0]);
});

describe('what nobody has asked for', () => {
  const age = async (id: string, days: number): Promise<void> =>
    void (await w.sql`UPDATE records SET last_asked_at = now() - make_interval(days => ${days}) WHERE id = ${id}`);
  const isThere = async (id: string): Promise<boolean> => (await w.sql`SELECT 1 FROM records WHERE id = ${id}`).length === 1;

  it('goes after the days that are set, and not before; opening it or taking a file keeps it, following alone does not', async () => {
    await w.start();
    const people = [...Array(5)].map(small);
    for (const t of people) await w.put(t.account());
    const ids: string[] = [];
    for (const [i, t] of people.entries()) ids.push((await w.result(t.address, i === 1 ? { follow: true } : {})).id);
    const [old, followed, young, opened, taken] = ids as [string, string, string, string, string];
    for (const id of ids) await age(id, 91);
    await age(young, 89);
    await w.call(`/v1/records/${opened}`);
    await w.file(taken, 'csv');
    await w.service.kill();

    // More days are set than any of them is old: nothing goes.
    await w.start({ TRADER_RECORD_KEEP_DAYS: '92' });
    await w.until(async () => (await w.call('/ready')).body.ready === true, 'the service goes round');
    const there = await throughout(1_500, () => Promise.all(ids.map(isThere)));
    expect(there.flat()).not.toContain(false);
    expect((await w.call('/v1/pace')).body.keepDays).toBe(92);
    await w.service.kill();

    // Nothing is set, as on a server that nobody gave a file of settings: the 90 that people are promised. Also while nobody has set a share.
    await w.start({ TRADER_RECORD_KEEP_DAYS: '', TRADER_RECORD_WEIGHT_PER_MINUTE: '' });
    await w.until(async () => !(await isThere(old)) && !(await isThere(followed)), 'the old ones are gone');
    expect(await Promise.all([young, opened, taken].map(isThere))).toEqual([true, true, true]);
    expect([await named(people[0]!.address), await named(people[1]!.address), await orphans()]).toEqual([[], [], 0]);
    expect((await w.call('/v1/pace')).body.keepDays).toBe(90);
  });

  it('never goes in the middle of a reading', async () => {
    const [reading, old] = [small(), small()];
    for (const t of [reading, old]) await w.put(t.account());
    await w.start();
    const { id: gone } = await w.result(old.address);
    await w.hold(reading.address);
    const id = await w.ask(reading.address);
    await w.heldUp();
    await w.service.kill();
    await Promise.all([age(id, 400), age(gone, 400)]);
    await w.start({ TRADER_RECORD_KEEP_DAYS: '90' });
    await w.until(async () => !(await isThere(gone)), 'the old one is gone');
    expect(await isThere(id)).toBe(true);
    await w.release();
    expect((await w.finished(id)).result?.signable).toBe(true);
  });
});

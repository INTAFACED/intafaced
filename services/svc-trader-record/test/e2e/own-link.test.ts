import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '@intafaced/db';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { CLOSES } from '../support/answers.js';
import { DAY, endOf, Trader } from '../support/trader.js';
import { compare } from '../support/truth.js';
import { World } from '../support/world.js';

/**
 * Everybody who asks has a record and a link of their own, and whoever has one learns nothing of the others. The reading behind it is done
 * once, whoever asks meanwhile.
 */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
let n = 0;
const small = (seed = `0c${(++n).toString(16).padStart(4, '0')}`, now?: number): Trader =>
  new Trader(seed, now)
    .deposit(today - 4 * DAY, '1000')
    .trade(today - 3 * DAY + 60_000, 'BTC', 'B', '60000', '0.01')
    .trade(today - 3 * DAY + 120_000, 'BTC', 'A', '60100', '0.01');
/** How often an account was looked at. A small one that is well needs one look. */
const looks = async (): Promise<number> => (await w.reads()).filter((type) => type === 'webData2').length;
const recordsOf = async (address: string): Promise<number> => (await w.sql`SELECT 1 FROM records WHERE address = ${address}`).length;
/** What a person sees behind their link. */
const seen = async (id: string) => {
  const { result, state } = await w.finished(id);
  return {
    state,
    result,
    events: await w.events(id),
    csv: (await w.file(id, 'csv')).toString('hex'),
    pdf: (await w.file(id, 'pdf')).toString('hex'),
  };
};
const isFollowed = async (id: string): Promise<boolean> => (await w.call(`/v1/records/${id}`)).body.followed;

beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
beforeEach(async () => {
  await w.service?.kill();
});
afterAll(() => w?.stop());

describe('two people ask for the same', () => {
  it('at the same moment: two links, one reading, the same content', async () => {
    await w.start();
    const trader = small();
    await w.put(trader.account());
    await w.reads();
    // The reading cannot be over before both have asked.
    await w.hold(trader.address);
    const [one, two] = await Promise.all([w.ask(trader.address), w.ask(trader.address)]);
    expect(one).not.toBe(two);
    await w.release();
    const [a, b] = await Promise.all([seen(one!), seen(two!)]);
    expect(await looks()).toBe(1);
    expect(b).toEqual(a);
    expect(compare({ result: a.result!, rows: a.events }, trader, CLOSES)).toEqual({ wrong: [], stated: [] });
  });

  it('while it is being read: the second one waits for the same', async () => {
    await w.start();
    const trader = small();
    await w.put(trader.account());
    await w.reads();
    await w.hold(trader.address);
    const one = await w.ask(trader.address);
    await w.heldUp();
    const two = await w.ask(trader.address);
    expect(two).not.toBe(one);
    expect((await w.call(`/v1/records/${two}`)).body.progress.step).not.toBe('waiting');
    await w.release();
    expect(await seen(two)).toEqual(await seen(one));
    expect(await looks()).toBe(1);
  });

  it('a hundred and more of them take one place, so there is room for somebody else', async () => {
    await w.start();
    const [wanted, other] = [small(), small()];
    for (const t of [wanted, other]) await w.put(t.account());
    await w.hold(wanted.address);
    const ids = await Promise.all([...Array(110)].map(() => w.ask(wanted.address)));
    expect(new Set(ids).size).toBe(110);
    expect((await w.call('/v1/records', { address: other.address })).status).toBe(200);
    await w.release();
    expect((await w.finished(ids[109]!)).result?.signable).toBe(true);
  });
});

it('when the queue is full, whoever waits for what is in it is still let in', async () => {
  await w.start();
  const queue = [...Array(100)].map((_, i) => `0x${(0xfee000 + i).toString(16).padStart(40, '0')}`);
  await w.hold(...queue);
  await w.sql.begin(async (tx) => {
    await tx`INSERT INTO accounts (address) SELECT unnest(${queue}::text[])`;
    await tx`INSERT INTO records (id, address, caller, state) SELECT gen_random_uuid(), unnest(${queue}::text[]), 'somebody', 'reading'`;
  });
  const [last, somebody] = await Promise.all([
    w.call('/v1/records', { address: queue[99]! }),
    w.call('/v1/records', { address: small().address }),
  ]);
  expect([last.status, somebody.status, somebody.body.code]).toEqual([200, 503, 'trader_record.busy']);
  await w.service.kill();
  await w.release();
  await w.sql`UPDATE records SET state = 'failed', failure = '{"code":"trader_record.internal","says":"over"}' WHERE state = 'reading'`;
});

describe('the same request again', () => {
  it('is one record: at once, later, and when it is finished', async () => {
    await w.start();
    const trader = small();
    await w.put(trader.account());
    const key = randomUUID();
    const again = async () => (await w.call('/v1/records', { address: trader.address }, key)).body.id;
    const ids = await Promise.all([again(), again(), again()]);
    await w.finished(ids[0]);
    expect(new Set([...ids, await again()]).size).toBe(1);
    expect(await recordsOf(trader.address)).toBe(1);
  });

  it('survives a server that is killed after the answer was lost', async () => {
    const trader = small();
    await w.put(trader.account());
    const key = randomUUID();
    await w.start({ TRADER_RECORD_STOP_AT: 'ledger.read:1' });
    const first = (await w.call('/v1/records', { address: trader.address }, key)).body.id;
    await w.service.stoppedAt('ledger.read');
    await w.service.kill();
    await w.start();
    expect((await w.call('/v1/records', { address: trader.address }, key)).body.id).toBe(first);
    expect(await recordsOf(trader.address)).toBe(1);
  });

  it('counts once for the hour, and a new one counts again', async () => {
    await w.start({ TRADER_RECORD_RECORDS_PER_HOUR: '2' });
    const trader = small();
    await w.put(trader.account());
    const key = randomUUID();
    const ask = async (with_ = randomUUID()) => (await w.call('/v1/records', { address: trader.address }, with_)).status;
    expect(await Promise.all([ask(key), ask(key), ask(key)])).toEqual([200, 200, 200]);
    expect([await ask(), await ask(), await ask(key)]).toEqual([200, 429, 200]);
  });

  it('a key for something else is refused, and so is none, or one that somebody could guess', async () => {
    await w.start();
    const [trader, other] = [small(), small()];
    for (const t of [trader, other]) await w.put(t.account());
    const key = randomUUID();
    const no = async (body: object, with_: string | null) => {
      const { status, body: said } = await w.call('/v1/records', body, with_);
      return [status, said.code];
    };
    expect((await w.call('/v1/records', { address: trader.address }, key)).status).toBe(200);
    for (const body of [
      { address: other.address },
      { address: trader.address, follow: true },
      { address: trader.address, from: new Date(today - 2 * DAY).toISOString() },
    ])
      expect(await no(body, key)).toEqual([409, 'trader_record.idempotency_key_reused']);
    for (const bad of [null, '1', 'x'.repeat(31), 'x'.repeat(129)])
      expect(await no({ address: other.address }, bad)).toEqual([400, 'trader_record.idempotency_key_missing']);
    expect(await recordsOf(other.address)).toBe(0);
  });
});

describe('following', () => {
  beforeEach(async () => {
    await w.sql`UPDATE records SET follows = false`;
  });

  it('is of one record: the other one is not told, and the address takes one place', async () => {
    await w.start({ TRADER_RECORD_MAX_FOLLOWED: '2' });
    const [trader, other, third] = [small(), small(), small()];
    for (const t of [trader, other, third]) await w.put(t.account());
    const [follows, not, too] = [
      await w.ask(trader.address, { follow: true }),
      await w.ask(trader.address),
      await w.ask(trader.address, { follow: true }),
    ];
    expect([await isFollowed(follows), await isFollowed(not), await isFollowed(too)]).toEqual([true, false, true]);
    // Two marks, one place.
    await w.ask(other.address, { follow: true });
    const more = async () => (await w.call('/v1/records', { address: third.address, follow: true })).body.code;
    expect(await more()).toBe('trader_record.too_many_followed');
    for (const id of [follows, not, too]) expect((await w.finished(id)).result?.signable).toBe(true);
    // As long as one of them wants it.
    await w.sql`UPDATE records SET follows = false WHERE id = ${follows}`;
    expect(await more()).toBe('trader_record.too_many_followed');
    await w.sql`UPDATE records SET follows = false WHERE id = ${too}`;
    expect(await more()).toBeUndefined();
  });

  it('when one of two fails only its own mark goes', async () => {
    await w.start();
    // Its server says that the record would still end a day earlier, so a start then is too late.
    const end = endOf(Date.now());
    const trader = small(undefined, end - 60_000);
    await w.put(trader.account());
    const [fails, holds] = await Promise.all([
      w.ask(trader.address, { from: new Date(end - DAY).toISOString(), follow: true }),
      w.ask(trader.address, { follow: true }),
    ]);
    expect((await w.finished(fails)).failure?.code).toBe('trader_record.from_in_future');
    expect((await w.finished(holds)).state).toBe('ready');
    expect([await isFollowed(fails), await isFollowed(holds)]).toEqual([false, true]);
    expect(await w.sql`SELECT DISTINCT address FROM records WHERE follows`).toHaveLength(1);
  });

  it('when both fail nobody is followed, and what fails for one person takes it from nobody else', async () => {
    await w.start();
    const trader = small();
    await w.put(trader.account());
    const before = await w.ask(trader.address, { follow: true });
    await w.finished(before);
    // The venue has nothing about this one.
    const nobody = small();
    await w.put(new Trader(nobody.address.slice(2)).account());
    const both = await Promise.all([w.ask(nobody.address, { follow: true }), w.ask(nobody.address, { follow: true })]);
    for (const id of both) expect((await w.finished(id)).failure?.code).toBe('trader_record.nothing_found');
    expect((await w.sql`SELECT id FROM records WHERE follows`).map((r) => r.id)).toEqual([before]);
  });

  it('a followed address is read again, for as long as somebody wants it', async () => {
    await w.start({ TRADER_RECORD_FOLLOW_SECONDS: '1' });
    const [ends, stays] = [small(), small()];
    for (const t of [ends, stays]) await w.put(t.account());
    const [id] = [await w.ask(ends.address, { follow: true }), await w.ask(stays.address, { follow: true })];
    await w.until(async () => (await w.call(`/v1/records/${id}`)).body.state === 'ready', 'the record is ready');
    /** Until this one has been read so many times more, and who else was read meanwhile. */
    const read = async (trader: Trader, times: number): Promise<string[]> => {
      const all: string[] = [];
      const isOf = (line: string): boolean => line === `userFillsByTime ${trader.address}`;
      await w.until(async () => all.push(...(await w.asked())) >= 0 && all.filter(isOf).length >= times, 'it is read again');
      return all;
    };
    await w.asked();
    await read(ends, 3);
    await w.sql`UPDATE records SET follows = false WHERE id = ${id}`;
    // What was being read at that moment may still end. After two more rounds of the other one it is over.
    await read(stays, 3);
    expect((await read(stays, 4)).filter((line) => line.includes(ends.address))).toEqual([]);
  });
});

describe('the server is killed', () => {
  it('between the two of them', async () => {
    const trader = small();
    await w.put(trader.account());
    await w.reads();
    await w.start({ TRADER_RECORD_STOP_AT: 'funding.read:1' });
    const one = await w.ask(trader.address);
    await w.service.stoppedAt('funding.read');
    await w.service.kill();
    await w.start();
    const two = await w.ask(trader.address);
    expect(two).not.toBe(one);
    expect(await seen(two)).toEqual(await seen(one));
    expect(await looks()).toBe(1);
  });

  it.each(['ledger.written', 'fills.read', 'record.built', 'record.stored'] as const)(
    'while they share a reading, at %s',
    async (point) => {
      const trader = small();
      await w.put(trader.account());
      // Nothing is read before both have asked.
      await w.hold(trader.address);
      await w.start({ TRADER_RECORD_STOP_AT: `${point}:1` });
      const ids = await Promise.all([w.ask(trader.address), w.ask(trader.address)]);
      await w.release();
      await w.service.stoppedAt(point);
      await w.service.kill();
      await w.start();
      const [a, b] = [await seen(ids[0]!), await seen(ids[1]!)];
      expect(a.state).toBe('ready');
      expect(b).toEqual(a);
      expect(compare({ result: a.result!, rows: a.events }, trader, CLOSES)).toEqual({ wrong: [], stated: [] });
      // One content for both, and nothing left of the one that was not finished.
      const [kept] =
        await w.sql`SELECT count(DISTINCT content_id)::int AS contents, count(*)::int AS records FROM records WHERE address = ${trader.address}`;
      expect({ ...kept }).toEqual({ contents: 1, records: 2 });
      expect(await w.sql`SELECT 1 FROM contents c WHERE NOT EXISTS (SELECT 1 FROM records r WHERE r.content_id = c.id)`).toHaveLength(0);
    },
  );
});

it('a database from before: what was being made is finished, what was ready stays, and who was followed still is', async () => {
  const drizzle = fileURLToPath(new URL('../../drizzle', import.meta.url));
  const old = mkdtempSync(join(tmpdir(), 'trader-record-test-'));
  const [first] = readdirSync(drizzle).sort();
  copyFileSync(join(drizzle, first!), join(old, first!));
  const base = inject('postgres');
  const name = `trader_record_before_${Date.now()}`;
  const admin = postgres(base, { infer: true, max: 1 });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  const url = base.replace(/\/[^/]+$/, `/${name}`);
  const sql = postgres(url, { infer: true, max: 1, connection: { search_path: 'trader_record' }, onnotice: () => undefined });
  const options = { schema: 'trader_record', log: () => undefined };
  let there: World | undefined;
  try {
    await applyMigrations(sql, { ...options, dir: old });
    const [reading, done, gone] = [small(), small(), small()].map((t) => t.address) as [string, string, string];
    const ids = { reading: randomUUID(), done: randomUUID(), later: randomUUID(), failed: randomUUID() };
    const at = (minute: number): string => new Date(today + minute * 60_000).toISOString();
    await sql`INSERT INTO accounts (address, followed_at) VALUES (${reading}, NULL), (${done}, ${at(1)}), (${gone}, NULL)`;
    await sql`INSERT INTO records (id, address, caller, state, created_at) VALUES (${ids.reading}, ${reading}, 'a', 'reading', ${at(1)})`;
    for (const [id, minute] of [
      [ids.done, 1],
      [ids.later, 2],
    ] as const)
      await sql`INSERT INTO records (id, address, caller, state, step, created_at, content_hash, result) VALUES (${id}, ${done}, 'a', 'ready', 'ready', ${at(minute)}, 'x', '{}')`;
    await sql`INSERT INTO records (id, address, caller, state, step, created_at, failure) VALUES (${ids.failed}, ${gone}, 'a', 'failed', 'failed', ${at(1)}, '{}')`;
    await sql`INSERT INTO record_events (record_id, seq, event) VALUES (${ids.done}, 1, '{"seq":1}'), (${ids.later}, 1, '{"seq":1}')`;
    await sql`INSERT INTO record_files (record_id, format, bytes, sha256) VALUES (${ids.done}, 'csv', 'one', 'x'), (${ids.later}, 'csv', 'two', 'x')`;

    await applyMigrations(sql, { ...options, dir: drizzle });
    expect((await sql`SELECT id FROM records WHERE follows`).map((r) => r.id)).toEqual([ids.done]);
    const files =
      await sql`SELECT r.id, convert_from(f.bytes, 'UTF8') AS bytes, (SELECT count(*)::int FROM record_events e WHERE e.content_id = r.content_id) AS events
      FROM records r JOIN record_files f USING (content_id) ORDER BY r.created_at`;
    expect(files.map((r) => ({ ...r }))).toEqual([
      { id: ids.done, bytes: 'one', events: 1 },
      { id: ids.later, bytes: 'two', events: 1 },
    ]);

    there = await World.create(url);
    const trader = new Trader(reading.slice(2))
      .deposit(today - 4 * DAY, '1000')
      .trade(today - 3 * DAY + 60_000, 'BTC', 'B', '60000', '0.01')
      .trade(today - 3 * DAY + 120_000, 'BTC', 'A', '60100', '0.01');
    await there.put(trader.account());
    await there.start();
    expect((await there.finished(ids.reading)).result?.signable).toBe(true);
    expect((await there.verify(await there.file(ids.reading, 'csv'))).genuine).toBe(true);
  } finally {
    await there?.stop();
    await sql.end({ timeout: 1 });
    await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
    rmSync(old, { recursive: true, force: true });
  }
});

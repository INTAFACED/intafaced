import { fileURLToPath } from 'node:url';
import { applyMigrations } from '@intafaced/db';
import { edgeTrustFromEnv } from '@intafaced/config';
import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { signedInReader } from '@intafaced/feature-kit';
import { pretendFrontDoor, startPostgres, until, type LocalPostgres } from '@intafaced/feature-test-kit';
import { DRAWN_LIST, LOOK_READ, LOOKS_LIST, lookSchema, type Look } from '@intafaced/follow-contract';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { parseAmount } from '@intafaced/ledger-client/money';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DrawnReader } from '../src/drawn-reader.js';
import { Follows } from '../src/follows.js';
import { Looks } from '../src/looks.js';
import { Source } from '../src/source.js';
import { openDatabase, Store, type Sql } from '../src/store.js';
import { Teller } from '../src/tell.js';
import { pretendExchange } from './pretend-exchange.js';
import { holder, machine, NOW, scalper, seldom, unexplained, type Past } from './traders.js';

const {
  holder: HOLDER,
  scalper: SCALPER,
  machine: MACHINE,
} = Object.fromEntries(Object.entries(EXAMPLES).map(([name, { address }]) => [name, address])) as Record<keyof typeof EXAMPLES, string>;
const NOBODY = `0x${'9'.repeat(40)}`;

const accountIdOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const accountOf = (n: number) => `0x${String(n).padStart(40, '0')}`;
/** Many who trade the same few times, for somebody who asks about all of them. */
const crowd = new Map(Array.from({ length: 25 }, (_, n) => [accountOf(n + 1), seldom()] as const));

let pasts: Map<string, Past>;
let postgres: LocalPostgres;
let sql: Sql;
let exchange: Awaited<ReturnType<typeof pretendExchange>>;
const door = pretendFrontDoor();
const signedIn = signedInReader(
  edgeTrustFromEnv({
    EDGE_PRINCIPAL_PUBLIC_KEY: door.settings.EDGE_PRINCIPAL_PUBLIC_KEY,
    EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: Number(door.settings.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
    EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: Number(door.settings.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
  }),
  'svc-follow',
);

beforeAll(async () => {
  postgres = await startPostgres('follow');
  const url = await postgres.database('follow');
  sql = openDatabase(url, 3);
  await applyMigrations(sql, { schema: 'follow', dir: fileURLToPath(new URL('../drizzle', import.meta.url)), log: () => undefined });
});
afterAll(async () => {
  await sql?.end({ timeout: 5 });
  await postgres?.stop();
});

const running: { stop(): Promise<void> }[] = [];
let log = '';
/** What left for whoever tells people, and whether nobody hears it just now. */
let told: PayloadOf<'followLookCompleted'>[] = [];
let isDeaf = false;
/** How often they were asked for, and what has to be over before they are there. */
let reached = 0;
let connecting: Promise<void> | null = null;
beforeEach(async () => {
  pasts = new Map([[HOLDER, holder()], [SCALPER, scalper()], [MACHINE, machine()], ...crowd]);
  exchange = await pretendExchange(pasts);
  log = '';
  told = [];
  isDeaf = false;
  reached = 0;
  connecting = null;
  justAfter = null;
  lookedAhead = 0;
});
afterEach(async () => {
  exchange.letGo();
  for (const one of running.splice(0)) await one.stop();
  await exchange.close();
  await sql`TRUNCATE looks, first_readings, readings, bars, took, follows, heard`;
});

/** A busy database: whoever asks when somebody is tried again is answered only once that time has come. */
class Busy extends Store {
  override async nextTryMs(quick: boolean): Promise<number | null> {
    if ((await sql`SELECT 1 FROM looks WHERE try_at IS NOT NULL AND quick = ${quick}`).length > 0)
      await until('the time of the next try', async () => (await sql`SELECT 1 FROM looks WHERE try_at <= now()`).length, {
        good: Boolean,
        seconds: 20,
        everyMs: 5,
      });
    return super.nextTryMs(quick);
  }
}
/** The slow line is through before somebody has looked ahead, and finds nothing to do. */
class Early extends Store {
  override async next(quick: boolean) {
    if (!quick && (await sql`SELECT 1 FROM looks WHERE try_at IS NOT NULL`).length === 0) return null;
    return super.next(quick);
  }
}
/** Both lines take the same look, and whoever looks ahead comes to it only when the slow one has answered it. */
let lookedAhead = 0;
class Overtaken extends Store {
  override async next(quick: boolean) {
    if (!quick) await until('somebody who looks ahead', () => lookedAhead, { good: Boolean, seconds: 20, everyMs: 5 });
    return super.next(quick);
  }
  override async untold(freshSince: Date) {
    const one = await super.untold(freshSince);
    lookedAhead += 1;
    if (one)
      await until(
        'the answer of the slow line',
        async () => (await sql`SELECT 1 FROM looks WHERE id = ${one.id} AND state = 'ready'`).length,
        {
          good: Boolean,
          seconds: 20,
          everyMs: 5,
        },
      );
    return one;
  }
}
/** Something is over right after nothing more to tell was found. */
let justAfter: (() => Promise<void>) | null = null;
class Late extends Store {
  override async toTell() {
    const one = await super.toTell();
    const now = justAfter;
    if (one === null && now) {
      justAfter = null;
      await now();
    }
    return one;
  }
}
function service({
  perHour = 60,
  unset = null as 'follow.app_fee_unset' | null,
  againMs = 15_000,
  Kept = Store,
  clock = () => NOW,
  drawn = [] as readonly string[],
} = {}) {
  const store = new Kept(sql);
  const teller = new Teller({
    store,
    againMs: 50,
    warn: (what) => (log += `${what}\n`),
    bus: async () => {
      reached += 1;
      await connecting;
      if (isDeaf) throw new Error('no events');
      const bus = new MemoryEventBus('svc-follow');
      await bus.subscribe('followLookCompleted', async (what) => void told.push(what), { durable: 'test' });
      return bus;
    },
  });
  const looks = new Looks({
    over: () => teller.wake(),
    store,
    source: new Source(exchange.url),
    appFeeBps: parseAmount('2.5'),
    warn: (what) => (log += `${what}\n`),
    clock,
    againMs,
  });
  const app = buildApp({
    store,
    looks,
    follows: new Follows({ sql, source: new Source(exchange.url), appFeeBps: parseAmount('2.5'), warn: (what) => (log += `${what}\n`) }),
    besides: null,
    unset,
    signedIn,
    perHour,
    drawn,
    logLevel: 'trace',
    logTo: { write: (line) => (log += line) },
    isUp: async () => true,
  });
  const reader = new DrawnReader({ store, looks, drawn, warn: (what) => (log += `${what}\n`), everyMs: 3_600_000 });
  const stop = async () => {
    await reader.stop();
    await looks.stop();
    await teller.stop();
    await app.close();
  };
  running.push({ stop });
  const ask = async (name: string | null, method: 'GET' | 'POST', url: string, body?: object) => {
    const got = await app.inject({ method, url, headers: name === null ? {} : door.says(name), ...(body ? { payload: body } : {}) });
    return { status: got.statusCode, body: got.json() as Record<string, never> & { code?: string } };
  };
  const create = async (name: string, address: string, more: object = {}): Promise<Look> => {
    const got = await ask(name, 'POST', '/v1/looks', { address, ...more });
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    return lookSchema.parse(got.body);
  };
  const ready = (name: string, id: string): Promise<Look> =>
    until('the answer', async () => lookSchema.parse((await ask(name, 'GET', `/v1/looks/${id}`)).body), {
      good: ({ state }) => state !== 'reading',
      seconds: 60,
      everyMs: 20,
    });
  const inside = async (url: string, payload: object, headers = {}) => {
    const got = await app.inject({ method: 'POST', url: `/internal/${url}`, payload, headers });
    return { status: got.statusCode, body: got.json() as Record<string, unknown> };
  };
  return { ask, create, ready, looks, teller, reader, stop, inside };
}

// Catches: a fixture a screen is built on that the service would never give.
it('the three examples of the contract are what the service answers', async () => {
  const { create, ready } = service();
  for (const example of Object.values(EXAMPLES)) {
    const look = await ready('anna', (await create('anna', example.address)).id);
    expect({ ...look, id: example.id, askedAt: example.askedAt }).toEqual(example);
  }
});

// Catches: a second question that waits for the exchange again.
it('reads a trader once: another question, and another person with the same markets, need no new prices', async () => {
  const { create, ready } = service();
  const first = await create('anna', HOLDER);
  expect(first.state).toBe('reading');
  await ready('anna', first.id);
  expect((await create('anna', HOLDER.toUpperCase().replace('0X', '0x'))).id).toBe(first.id);
  const asked = exchange.asked.length;
  const more = await ready('anna', (await create('anna', HOLDER, { terms: { money: '5000', delaySeconds: 60 } })).id);
  expect(more.answer?.money).toBe('5000');
  expect(exchange.asked.slice(asked)).toEqual([]);
  await ready('boris', (await create('boris', HOLDER)).id);
  expect(exchange.asked.slice(asked).filter((one) => one !== 'funding')).toEqual([`account ${HOLDER}`]);
  await ready('anna', (await create('anna', HOLDER, { again: true })).id);
  expect(exchange.asked.filter((one) => one.startsWith('account'))).toHaveLength(3);
});

// Catches: an answer somebody was given last week that can't be opened any more, because answers say more now.
it('an answer from before Bitcoin stood in it still opens, alone and in the list', async () => {
  const { ask, create, ready } = service();
  const { id } = await create('anna', HOLDER);
  const { answer } = await ready('anna', id);
  await sql`UPDATE looks SET answer = answer - 'inBitcoin' WHERE id = ${id}`;
  expect(lookSchema.parse((await ask('anna', 'GET', `/v1/looks/${id}`)).body).answer).toEqual({ ...answer, inBitcoin: null });
  expect(await ask('anna', 'GET', '/v1/looks')).toMatchObject({ status: 200, body: { looks: [{ id }] } });
});

// Catches: "$474.05 to $371,444.85" on the page and in the list, for as long as somebody keeps an answer from before nobody could say that any more.
it('an old answer that rests on a guess about their money says that nobody can say, without a new reading', async () => {
  const { ask, create, ready } = service();
  const { id } = await create('anna', HOLDER);
  const { answer, soFar } = await ready('anna', id);
  const page = async () => lookSchema.parse((await ask('anna', 'GET', `/v1/looks/${id}`)).body);
  const keep = (more: object) => sql`UPDATE looks SET answer = answer || ${sql.json(JSON.parse(JSON.stringify(more)))} WHERE id = ${id}`;
  expect(soFar).toBeNull();
  const asked = exchange.asked.length;
  const between = { least: '474.05', most: '371444.85' };
  // The control: whose money is known had just this range.
  await keep({ verdict: 'unclear', left: '474.05', between, guessed: null });
  expect((await page()).answer).toMatchObject({ verdict: 'unclear', between });
  await keep({ guessed: { positions: 345, otherLeft: '491.2' } });
  const now = await page();
  expect(now.answer).toMatchObject({ verdict: 'cannot', cannot: 'no_worth', left: null, between: null, delays: [], starts: [], worth: [] });
  // What they made themselves is certain, and still told beside it.
  expect(now.soFar?.trader).toEqual(answer?.trader);
  expect(JSON.stringify([now, (await ask('anna', 'GET', '/v1/looks')).body])).not.toContain('371444');
  expect((await ask('anna', 'GET', '/v1/looks')).body).toMatchObject({ looks: [{ id, short: { verdict: 'cannot', between: null } }] });
  expect(exchange.asked).toHaveLength(asked);
});

// Catches: a sum that still counts with borrowed money, shown or followed beside copies that have only their own.
it('an answer that was worked out by an older rule is told nowhere, and is read again once its person opens it', async () => {
  const { ask, create, ready } = service();
  const { id } = await create('anna', HOLDER, { terms: { stop: '0.1' } });
  const today = await ready('anna', id);
  // As it was kept: with borrowed money, and with a stop farther away than anybody may have now.
  const before = { ...today.terms, mostLeverage: '3', stop: '0.9' };
  await sql`UPDATE looks SET rule = 1, terms = ${sql.json(before)} WHERE id = ${id}`;
  const [row] = LOOKS_LIST.output.parse((await ask('anna', 'GET', '/v1/looks')).body).looks;
  expect(row).toMatchObject({ id, state: 'ready', isOld: true, says: null, short: null });
  const yes = { verdict: 'more', few: false };
  expect((await ask('anna', 'POST', '/v1/follows', { id: accountIdOf(1), lookId: id, yes })).body.code).toBe('follow.look_not_ready');
  // The same question isn't answered with it either.
  const { id: other } = await create('anna', HOLDER, { terms: { stop: '0.5' } });
  expect(other).not.toBe(id);
  // Somebody else changes nothing about it.
  expect((await ask('boris', 'GET', `/v1/looks/${id}`)).status).toBe(404);
  expect(await sql`SELECT 1 FROM looks WHERE id = ${id} AND state = 'ready'`).toHaveLength(1);
  const opened = lookSchema.parse((await ask('anna', 'GET', `/v1/looks/${id}`)).body);
  expect(opened).toMatchObject({ state: 'reading', answer: null, terms: { mostLeverage: '1', mostPerMarket: '1', stop: '0.5' } });
  const again = await ready('anna', id);
  expect([again.state, again.isOld, again.answer]).toEqual(['ready', undefined, (await ready('anna', other)).answer]);
});

// Catches: "Nobody can say", and four lines further down "By the other possible amount you would have been left with $1,747.19" (on the beta, 31 Dec 2026).
it('an answer that nobody can say has no figure in its notes, whether it is new or was kept with them', async () => {
  const { ask, create, ready } = service();
  pasts.set(accountOf(99), unexplained());
  const { id } = await create('anna', accountOf(99), { terms: { mostPerMarket: '10', mostLeverage: '10' } });
  const { answer } = await ready('anna', id);
  expect(answer).toMatchObject({ verdict: 'cannot', cannot: 'no_worth', left: null, guessed: null });
  const theirMoney = {
    what: 'their_money',
    count: 1,
    words: 'Their account size when they opened 1 position: money moved without a record, or much of it was in coins or elsewhere.',
  };
  expect(answer?.unknown).toContainEqual(theirMoney);
  const notes = JSON.stringify(answer?.unknown);
  for (const wrong of [/\$\d/, /\d%/, /\bends?\b/, /\brange\b/, /At worst/]) expect(notes).not.toMatch(wrong);

  // As it was kept until now, word for word.
  const others = (answer?.unknown ?? []).filter(({ what }) => what !== 'their_money');
  const kept = [
    ...others,
    {
      what: 'forced',
      count: null,
      words:
        'Whether the exchange closed everything by force on the way. With the worst prices of an hour all at once too little money was left, so the lower end is nothing.',
    },
    { ...theirMoney, words: `${theirMoney.words} By the other possible amount you would have been left with $1,747.19.` },
  ];
  const fell = {
    what: 'falls_between',
    count: null,
    words:
      'How deep you were down between two looks. We look every hour, after every order and after every payment. With every price in between at its worst at once it was 52.6%.',
  };
  const keep = (more: object) => sql`UPDATE looks SET answer = answer || ${sql.json(JSON.parse(JSON.stringify(more)))} WHERE id = ${id}`;
  const page = async () => lookSchema.parse((await ask('anna', 'GET', `/v1/looks/${id}`)).body).answer;
  const told = [
    ...others,
    { what: 'forced', count: null, words: 'Whether the exchange closed everything by force on the way.' },
    theirMoney,
  ];
  // Kept since nobody can say it any more.
  await keep({ unknown: kept });
  expect((await page())?.unknown).toEqual(told);
  // Kept before that, with its range.
  const unknown = [...kept, fell];
  const range = { verdict: 'unclear', cannot: null, left: '3990', between: { least: '474.05', most: '4000' } };
  await keep({ ...range, guessed: { positions: 1, otherLeft: '1747.19' }, unknown });
  expect(await page()).toMatchObject({ verdict: 'cannot', cannot: 'no_worth', unknown: told });
  // The control: where somebody can say, both figures stay.
  await keep({ ...range, guessed: null, unknown });
  expect(await page()).toMatchObject({ verdict: 'unclear', unknown });
});

// Catches: one person finding out what another one looked at, or that they did.
it('a look belongs to one person, and to everybody else it is not there', async () => {
  const { ask, create, ready } = service();
  const { id } = await create('anna', HOLDER);
  await ready('anna', id);
  const unknown = '00000000-0000-4000-8000-000000000000';
  for (const [method, end] of [
    ['GET', ''],
    ['POST', '/forget'],
  ] as const) {
    const hers = await ask('boris', method, `/v1/looks/${id}${end}`);
    expect(hers).toEqual(await ask('boris', method, `/v1/looks/${unknown}${end}`));
    expect(hers).toMatchObject({ status: 404, body: { code: 'follow.look_not_found' } });
    expect(await ask(null, method, `/v1/looks/${id}${end}`)).toMatchObject({ status: 401 });
  }
  expect((await ask('boris', 'GET', '/v1/looks')).body).toEqual({ looks: [] });
  expect(await ask(null, 'GET', '/v1/looks')).toMatchObject({ status: 401, body: { code: 'follow.sign_in' } });
  expect(await ask(null, 'POST', '/v1/looks', { address: HOLDER })).toMatchObject({ status: 401, body: { code: 'follow.sign_in' } });
  // A person's own request can't name somebody else.
  const forged = await ask('boris', 'POST', '/v1/looks', { address: HOLDER, person: door.account('anna') });
  expect(forged.body).not.toMatchObject({ id });
  expect(await ready('anna', id)).toMatchObject({ state: 'ready' });
});

// Catches: an address in the log, whatever goes wrong on the way.
it('no address reaches the log', async () => {
  const { ask, create, ready } = service();
  await ready('anna', (await create('anna', HOLDER)).id);
  await ask('anna', 'POST', '/v1/looks', { address: `${HOLDER}00` });
  await ask('anna', 'GET', `/v1/looks/${HOLDER}`);
  await ask('anna', 'GET', `/nothing/${HOLDER}`);
  exchange.refuse('account');
  await create('anna', SCALPER);
  await until('the refusal', () => log.includes('HTTP 503'), { good: Boolean, seconds: 20, everyMs: 20 });
  expect(log).toContain('/v1/looks/:id');
  for (const address of [HOLDER, SCALPER]) expect(log.toLowerCase()).not.toContain(address.slice(2, 20));
});

// Catches: minutes in which somebody sees nothing, and an early figure that the answer then takes back.
it('tells what is certain of the trader as soon as their trades are read, and the answer says the same', async () => {
  const { ask, create, ready } = service();
  // Neither what holding cost nor a price is there yet.
  exchange.hold('funding');
  const { id, soFar } = await create('anna', HOLDER);
  expect(soFar).toBeNull();
  const early = await until('the first part', async () => lookSchema.parse((await ask('anna', 'GET', `/v1/looks/${id}`)).body), {
    good: (look) => look.soFar !== null && look.progress?.percent !== 5,
    seconds: 20,
    everyMs: 10,
  });
  expect(exchange.asked.some((one) => one.startsWith('bars'))).toBe(false);
  expect(early).toMatchObject({
    state: 'reading',
    progress: { percent: 10, words: 'Reading what holding them cost.' },
    answer: null,
    soFar: { trader: EXAMPLES.holder.answer?.trader, from: EXAMPLES.holder.answer?.from },
  });
  const since = Date.parse(EXAMPLES.holder.answer?.from ?? '');
  expect(early.soFar?.trades).toBe(holder().reading.fills.filter(({ atMs }) => atMs >= since).length);
  exchange.letGo();
  const done = await ready('anna', id);
  expect(done.soFar).toBeNull();
  expect((await ask('anna', 'GET', '/v1/looks')).body).toMatchObject({
    looks: [{ short: { verdict: 'more', money: '1000', between: EXAMPLES.holder.answer?.between, few: false } }],
  });
});

// Catches: whoever stands behind others waiting many minutes without one word, and a trader read twice for the early one.
it('whoever waits in line sees what is certain, and a wrong address its answer, before the first one is done', async () => {
  const { ask, create, ready } = service();
  exchange.hold('funding');
  const [first, second, nobody] = [await create('anna', HOLDER), await create('anna', SCALPER), await create('boris', NOBODY)];
  expect((await ready('boris', nobody.id)).answer).toMatchObject({ verdict: 'cannot', cannot: 'never_used' });
  const waits = await until('the second', async () => lookSchema.parse((await ask('anna', 'GET', `/v1/looks/${second.id}`)).body), {
    good: (look) => look.soFar !== null,
    seconds: 20,
    everyMs: 10,
  });
  expect(waits).toMatchObject({
    state: 'reading',
    progress: { percent: 0, before: 1 },
    soFar: { trader: EXAMPLES.scalper.answer?.trader },
  });
  exchange.letGo();
  expect((await ready('anna', second.id)).answer).toEqual(EXAMPLES.scalper.answer);
  expect((await ready('anna', first.id)).answer).toEqual(EXAMPLES.holder.answer);
  expect(exchange.asked.filter((one) => one.startsWith('account'))).toHaveLength(3);
});

// Catches: "it usually takes 3 to 10 minutes", whatever the last ones took, and a moment's answer counted as if it had been read.
it('whoever waits is told how long the last ones took to be read, and nothing where nobody knows', async () => {
  const { ask, create, ready } = service();
  const scalpers = await create('anna', SCALPER);
  expect(scalpers.progress?.lately).toBeNull();
  await ready('anna', scalpers.id);
  // Neither a trader whom nobody can say anything about nor another question about one who is read tells how long a reading takes.
  await ready('anna', (await create('anna', NOBODY)).id);
  const again = await create('anna', SCALPER, { terms: { money: '5000' } });
  expect(again.progress).toMatchObject({ lately: null });
  await ready('anna', again.id);
  expect(await sql`SELECT * FROM took`).toHaveLength(1);
  // What went before it, a day ago and longer ago than the newest five.
  await sql`UPDATE took SET ms = 61_000`;
  await sql`INSERT INTO took (at, ms) SELECT now() - make_interval(hours => h), ms FROM (VALUES (1, 245_100), (2, 90_000), (3, 90_000), (4, 200_000), (5, 900_000), (25, 5)) t (h, ms)`;
  exchange.hold('funding');
  const waits = await create('boris', HOLDER);
  expect(waits.progress).toMatchObject({ before: 0, lately: { looks: 5, least: 61, most: 246 } });
  await sql`DELETE FROM took WHERE at > now() - interval '1 day'`;
  expect(lookSchema.parse((await ask('boris', 'GET', `/v1/looks/${waits.id}`)).body).progress?.lately).toBeNull();
  // Whose it was stands nowhere.
  expect(
    (await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'follow' AND table_name = 'took'`)
      .map((one) => one.column_name)
      .sort(),
  ).toEqual(['at', 'ms']);
});

// Catches: somebody who went on with something else and never hears that their answer is there, or hears it twice, or of one that lies open before them.
it('whoever waited and isn’t looking is told once that it is over', async () => {
  const { ask, create, ready, teller } = service();
  exchange.hold('funding');
  const [left, open] = [await create('anna', HOLDER), await create('anna', SCALPER)];
  const early = await create('boris', NOBODY);
  await ready('boris', early.id);
  await sql`UPDATE looks SET asked_at = asked_at - interval '1 minute' WHERE person = ${door.account('anna')}`;
  isDeaf = true;
  exchange.letGo();
  // One of the two lies open: its page asks again and again.
  await ready('anna', open.id);
  await until('the other one', async () => (await sql`SELECT 1 FROM looks WHERE state = 'ready' AND id = ${left.id}`).length, {
    good: Boolean,
    seconds: 30,
    everyMs: 20,
  });
  // Nobody hears it yet, so it waits, and the service may stop in between.
  await until('a try', () => log.includes('a notice did not get away'), { good: Boolean, seconds: 5, everyMs: 5 });
  expect(told).toEqual([]);
  isDeaf = false;
  await until('the notice', () => told.length, { good: Boolean, seconds: 5, everyMs: 5 });
  teller.wake();
  await until('nothing more to tell', async () => (await sql`SELECT 1 FROM looks WHERE tell`).length, {
    good: (left) => left === 0,
    seconds: 5,
    everyMs: 5,
  });
  const [{ asked_at: askedAt } = { asked_at: new Date(0) }] = await sql<
    { asked_at: Date }[]
  >`SELECT asked_at FROM looks WHERE id = ${left.id}`;
  // At whom they looked is told to nobody.
  expect(told).toEqual([{ lookId: left.id, userId: door.account('anna'), outcome: 'answered', askedAt: askedAt.toISOString() }]);
  expect((await ask('anna', 'GET', `/v1/looks/${left.id}`)).body).toMatchObject({ state: 'ready' });
});

// Catches: a notice about an answer they have read meanwhile, and silence about one that never came.
it('what they opened themselves is told no more, and one that could not be read is told as that', async () => {
  const { ask, create, teller } = service({ againMs: 1 });
  isDeaf = true;
  exchange.refuse(`account ${NOBODY}`);
  exchange.hold('funding');
  const [seen, broken] = [await create('anna', HOLDER), await create('boris', NOBODY)];
  await sql`UPDATE looks SET asked_at = asked_at - interval '1 minute'`;
  exchange.letGo();
  await until('both to be over', async () => (await sql`SELECT 1 FROM looks WHERE tell`).length, {
    good: (n) => n === 2,
    seconds: 30,
    everyMs: 20,
  });
  await ask('anna', 'GET', `/v1/looks/${seen.id}`);
  isDeaf = false;
  teller.wake();
  // A notice is noted as told only after it left.
  await until('nothing more to tell', async () => (await sql`SELECT 1 FROM looks WHERE tell`).length, {
    good: (left) => left === 0,
    seconds: 5,
    everyMs: 5,
  });
  expect(told.map(({ lookId, outcome }) => ({ lookId, outcome }))).toEqual([{ lookId: broken.id, outcome: 'failed' }]);
});

// Catches: a notice about an answer they opened, or a look they deleted, while the events were still being reached.
it('what they opened or deleted while the events were being reached is told no more', async () => {
  const { ask, create, teller } = service();
  let areThere = () => {};
  connecting = new Promise((go) => (areThere = go));
  exchange.hold('funding');
  const [seen, gone, left] = [await create('anna', HOLDER), await create('clara', HOLDER), await create('boris', HOLDER)];
  // Over, with nobody looking, in the order in which they asked.
  await sql`UPDATE looks SET state = 'failed', why = 'x', tell = true`;
  teller.wake();
  await until('the events to be asked for', () => reached, { good: Boolean, seconds: 5, everyMs: 5 });
  await ask('anna', 'GET', `/v1/looks/${seen.id}`);
  await ask('clara', 'POST', `/v1/looks/${gone.id}/forget`);
  areThere();
  await until('nothing more to tell', async () => (await sql`SELECT 1 FROM looks WHERE tell`).length, {
    good: (n) => n === 0,
    seconds: 5,
    everyMs: 5,
  });
  expect(told.map(({ lookId }) => lookId)).toEqual([left.id]);
});

// Catches: a notice that waits for the next look of anybody, because its look was over just when the last notice had left.
it('one that is over just when nothing more was to be told is told as well', async () => {
  const { create, teller } = service({ Kept: Late });
  exchange.hold('funding');
  const { id } = await create('anna', HOLDER);
  justAfter = async () => {
    await sql`UPDATE looks SET state = 'failed', why = 'x', tell = true`;
    teller.wake();
  };
  teller.wake();
  await until('the notice', () => told.length, { good: Boolean, seconds: 5, everyMs: 5 });
  expect(told.map(({ lookId }) => lookId)).toEqual([id]);
});

// Catches: ten minutes of prices read for a machine about which nothing can be said anyway, with everybody else waiting behind it.
it('what the trades alone settle is answered at once, before anything slow is read', async () => {
  const { create, ready } = service();
  exchange.hold('funding');
  await create('anna', HOLDER);
  const settled = await ready('boris', (await create('boris', MACHINE)).id);
  expect(settled.answer).toEqual(EXAMPLES.machine.answer);
  expect(settled.soFar).toEqual(EXAMPLES.machine.soFar);
  exchange.letGo();
  await ready('anna', (await create('anna', HOLDER)).id);
  const asked = exchange.asked.length;
  await ready('anna', (await create('anna', MACHINE)).id);
  expect(exchange.asked.slice(asked)).toEqual([`account ${MACHINE}`]);
});

// Catches: a look that hangs for ever after a stop, and a trader read twice for it.
it('goes on after a stop in the middle, with what it had read', async () => {
  const before = service();
  exchange.hold();
  const { id } = await before.create('anna', HOLDER);
  await until('the first prices to be asked for', () => exchange.asked.some((one) => one.startsWith('bars')), {
    good: Boolean,
    seconds: 20,
    everyMs: 10,
  });
  await before.stop();
  exchange.letGo();
  const after = service();
  expect((await after.ask('anna', 'GET', `/v1/looks/${id}`)).body).toMatchObject({ state: 'reading' });
  after.looks.wake();
  const done = await after.ready('anna', id);
  expect(done.answer).toEqual(EXAMPLES.holder.answer);
  expect(exchange.asked.filter((one) => one.startsWith('account'))).toHaveLength(1);
});

// Catches: what was deleted coming back, and somebody waiting behind a look nobody wants any more.
it('deleting takes the reading with it, also in the middle, and lets the next one go on', async () => {
  const { ask, create, ready } = service();
  exchange.hold();
  const [hers, his] = [await create('anna', HOLDER), await create('boris', SCALPER)];
  expect(his.progress?.before).toBe(1);
  await until('the first prices to be asked for', () => exchange.asked.some((one) => one.startsWith('bars')), {
    good: Boolean,
    seconds: 20,
    everyMs: 10,
  });
  expect(await ask('anna', 'POST', `/v1/looks/${hers.id}/forget`)).toEqual({ status: 200, body: { forgotten: 1 } });
  exchange.letGo();
  expect((await ready('boris', his.id)).answer?.verdict).toBe('less');
  const people = await sql<{ person: string }[]>`SELECT person FROM looks UNION ALL SELECT person FROM readings`;
  expect(new Set(people.map(({ person }) => person))).toEqual(new Set([door.account('boris')]));
});

// Catches: a second question that takes minutes, because somebody else's trader is being read just then.
it('another question about a trader who was read already waits for nobody', async () => {
  const { create, ready } = service();
  await ready('anna', (await create('anna', HOLDER)).id);
  exchange.hold();
  await create('boris', SCALPER);
  await until('the other trader to be read', () => exchange.asked.includes('bars DOGE 1h'), { good: Boolean, seconds: 20, everyMs: 10 });
  const other = await create('anna', HOLDER, { terms: { money: '5000' } });
  expect(other.progress?.before).toBe(0);
  expect((await ready('anna', other.id)).answer?.money).toBe('5000');
});

// Catches: a question that was taken for a quick one and never gets the prices it needs, or holds up the quick ones behind it.
it('a quick question that needs more prices after all gets them in the other line', async () => {
  const { create, ready } = service();
  await ready('anna', (await create('anna', HOLDER, { terms: { days: 20 } })).id);
  exchange.hold();
  const more = await create('anna', HOLDER);
  await until('its prices to be asked for', async () => (await sql`SELECT 1 FROM looks WHERE id = ${more.id} AND NOT quick`).length, {
    good: Boolean,
    seconds: 20,
    everyMs: 10,
  });
  const quick = await ready('anna', (await create('anna', HOLDER, { terms: { days: 20, money: '3000' } })).id);
  expect(quick.answer?.money).toBe('3000');
  exchange.letGo();
  expect((await ready('anna', more.id)).answer).toEqual(EXAMPLES.holder.answer);
});

// Catches: one person filling the line for all the others.
it('somebody with many looks holds up nobody with one', async () => {
  const { create } = service();
  exchange.hold();
  for (const days of [90, 80, 70, 60]) await create('anna', HOLDER, { terms: { days } });
  expect((await create('boris', SCALPER)).progress?.before).toBeLessThanOrEqual(1);
});

// Catches: one person's twenty-five questions read twice, because what was read for the first ones was dropped before their turn came.
it('reads each trader once, however many wait in the line', async () => {
  const { create, ready } = service();
  exchange.hold('funding');
  const all: Look[] = [];
  for (const address of crowd.keys()) all.push(await create('anna', address, { terms: { days: 14 } }));
  await until('all of them to be told', async () => (await sql`SELECT 1 FROM looks WHERE state = 'reading' AND so_far IS NULL`).length, {
    good: (left) => left === 0,
    seconds: 40,
    everyMs: 20,
  });
  // Nobody has had their turn: the first of them is still being read.
  expect((await sql`SELECT 1 FROM looks WHERE state = 'reading'`).length).toBe(crowd.size);
  exchange.letGo();
  for (const { id } of all) await ready('anna', id);
  const accounts = exchange.asked.filter((one) => one.startsWith('account'));
  expect(new Set(accounts).size).toBe(crowd.size);
  expect(accounts).toHaveLength(crowd.size);
});

// Catches: one trader who can't be read just now, and everybody behind them seeing nothing until they are.
it('a look that breaks steps aside, and those behind it are read meanwhile', async () => {
  const { ask, create, ready } = service({ againMs: 60_000 });
  exchange.refuse(`account ${SCALPER}`);
  const broken = await create('anna', SCALPER);
  await until('the refusal', () => log.includes('HTTP 503'), { good: Boolean, seconds: 20, everyMs: 10 });
  expect((await ready('boris', (await create('boris', HOLDER)).id)).answer).toEqual(EXAMPLES.holder.answer);
  expect((await ready('anna', (await create('anna', HOLDER)).id)).answer).toEqual(EXAMPLES.holder.answer);
  // Both lines came by it, and it was asked for no more than once in each.
  expect(exchange.asked.filter((one) => one === `account ${SCALPER}`).length).toBeLessThanOrEqual(2);
  expect((await ask('anna', 'GET', `/v1/looks/${broken.id}`)).body).toMatchObject({ state: 'reading', why: null });
});

it('one that broke is tried again by itself, and after some tries it says that it could not be read', async () => {
  const { create, ready } = service({ againMs: 20 });
  exchange.refuse(`account ${SCALPER}`);
  const { id } = await create('anna', SCALPER);
  await until('a second try', () => exchange.asked.filter((one) => one === `account ${SCALPER}`).length, {
    good: (tries) => tries >= 2,
    seconds: 20,
    everyMs: 5,
  });
  exchange.refuse(null);
  expect((await ready('anna', id)).answer).toEqual(EXAMPLES.scalper.answer);
  exchange.refuse(`account ${NOBODY}`);
  expect(await ready('anna', (await create('anna', NOBODY)).id)).toMatchObject({
    state: 'failed',
    why: expect.stringContaining('Try again'),
  });
});

// Catches: an answer that never comes on a day with many new versions, told as a trader who could not be read, or begun again in the next hour.
it('while the program that reads starts again nothing is counted as a try, and the reading goes on with the same span', async () => {
  let now = NOW;
  const { create, ready } = service({ againMs: 5, clock: () => now });
  exchange.away(true);
  const { id } = await create('anna', SCALPER);
  await until('many tries', () => exchange.upTo.length, { good: (tries) => tries >= 8, seconds: 20, everyMs: 5 });
  // It is back a while later, in the next hour, and an hour after that nothing of it stands any more.
  now += 20 * 60_000;
  await until('more of them', () => exchange.upTo.length, { good: (tries) => tries >= 12, seconds: 20, everyMs: 5 });
  expect(new Set(exchange.upTo).size).toBe(1);
  now += 60 * 60_000;
  await until('a new span', () => new Set(exchange.upTo).size, { good: (spans) => spans === 2, seconds: 20, everyMs: 5 });
  now = NOW;
  exchange.away(false);
  expect(await ready('anna', id)).toMatchObject({ state: 'ready' });
});

// Catches: a look that stands still for ever, because the time of its next try came while the line was being closed.
it.each([Busy, Early])('one whose next try comes just when the line is found empty is tried all the same', async (Kept) => {
  const { create, ready } = service({ againMs: 400, Kept });
  exchange.refuse(`account ${NOBODY}`);
  const { id } = await create('anna', NOBODY);
  await until('it to step aside', async () => (await sql`SELECT 1 FROM looks WHERE try_at IS NOT NULL`).length, {
    good: Boolean,
    seconds: 20,
    everyMs: 50,
  });
  exchange.refuse(null);
  expect((await ready('anna', id)).answer).toMatchObject({ cannot: 'never_used' });
});

// Catches: a vault with the money of a thousand people told as one trader, and somebody with five accounts of whom one is looked at.
it('refuses a vault in plain words, and says it when the same person has other accounts', async () => {
  const [vault, sub, main] = [accountOf(901), accountOf(902), accountOf(903)];
  const { reading, ...rest } = scalper();
  const own = holder();
  pasts.set(vault, { ...rest, reading: { ...reading, role: 'vault' } });
  pasts.set(sub, { ...own, reading: { ...own.reading, role: 'sub-account' } });
  pasts.set(main, { ...own, reading: { ...own.reading, others: 3 } });
  const { create, ready } = service();
  const refused = await ready('anna', (await create('anna', vault)).id);
  expect(refused.answer).toMatchObject({ verdict: 'cannot', cannot: 'vault', left: null });
  expect(refused.answer?.says.join(' ')).toContain('This is a vault');
  expect(exchange.asked).toEqual([`account ${vault}`]);
  for (const address of [sub, main]) {
    const { answer } = await ready('anna', (await create('anna', address)).id);
    expect(answer).toMatchObject({ verdict: 'unclear', unsure: ['sub_accounts'], left: EXAMPLES.holder.answer?.left });
    expect(answer?.unknown.find(({ what }) => what === 'sub_accounts')?.words).toContain('other accounts');
  }
});

// Catches: the exchange asked once more for a trader whose look the other line has answered a moment before.
it('asks for a trader once, also when one line comes to a look that the other has just answered', async () => {
  const vault = accountOf(901);
  const { reading, ...rest } = scalper();
  pasts.set(vault, { ...rest, reading: { ...reading, role: 'vault' } });
  const { create, ready } = service({ Kept: Overtaken });
  expect((await ready('anna', (await create('anna', vault)).id)).answer).toMatchObject({ cannot: 'vault' });
  await until('the end of that look ahead', () => lookedAhead, { good: (n) => n > 1, seconds: 20, everyMs: 5 });
  expect(exchange.asked).toEqual([`account ${vault}`]);
});

// Catches: "nobody can say" and "not sure" about traders of whose payments the exchange dropped some, though it tells everybody what those hours cost.
it('hours that their own payments don’t tell are read from the rates for everybody, and stay unknown only without those', async () => {
  const [some, none] = [accountOf(911), accountOf(912)];
  const own = holder();
  const funding = (own.reading.funding ?? []).filter(({ atMs }, n) => atMs < NOW - 35 * 86_400_000 || n % 9 !== 0);
  for (const address of [some, none]) pasts.set(address, { ...own, reading: { ...own.reading, funding } });
  const { create, ready } = service();
  const { answer } = await ready('anna', (await create('anna', some)).id);
  const whole = EXAMPLES.holder.answer;
  expect(answer?.unknown.filter(({ what }) => what === 'funding')).toEqual([]);
  expect(answer).toMatchObject({ verdict: whole?.verdict, unsure: whole?.unsure });
  expect(Number(answer?.paid?.funding)).toBeCloseTo(Number(whole?.paid?.funding), 2);
  const asked = exchange.asked.filter((one) => one.startsWith('rates'));
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.length).toBeLessThanOrEqual(12);
  // Another question about the same trader needs none of it again.
  await ready('anna', (await create('anna', some, { money: '2000' })).id);
  expect(exchange.asked.filter((one) => one.startsWith('rates'))).toEqual(asked);

  exchange.tellsNo('rates');
  const blind = await ready('anna', (await create('anna', none)).id);
  expect(blind.state).toBe('ready');
  expect(blind.answer?.unknown.find(({ what }) => what === 'funding')?.count).toBeGreaterThan(0);
  expect(blind.answer?.unsure).toContain('funding');
});

// Catches: everybody behind a trader on a hundred markets waiting until all of those are read, half an hour or more.
it('a trader on many markets is read in rounds, and those behind them go in between', async () => {
  const many = accountOf(904);
  const past = holder();
  // They hold sixty more markets, so what holding cost comes in pieces of three days.
  const open = Array.from({ length: 60 }, (_, n) => ({ coin: `xyz:C${n}`, size: '1' }));
  pasts.set(many, { ...past, reading: { ...past.reading, open: [...past.reading.open, ...open] } });
  const { create, ready } = service();
  exchange.hold('funding');
  const first = await create('anna', many);
  await until('the first piece to be asked for', () => exchange.asked.includes('funding'), { good: Boolean, seconds: 20, everyMs: 5 });
  const second = await create('boris', HOLDER);
  exchange.letGo();
  await ready('boris', second.id);
  // The control: the first one isn't done, so without rounds the second one would still wait.
  expect((await sql`SELECT state FROM looks WHERE id = ${first.id}`)[0]).toEqual({ state: 'reading' });
  expect((await ready('anna', first.id)).answer?.left).toBe(EXAMPLES.holder.answer?.left);
  // All its rounds count, and not only the last one.
  const [spent] = await sql<
    { ms: number; longest: number }[]
  >`SELECT spent_ms AS ms, (SELECT max(ms) FROM took) AS longest FROM looks WHERE id = ${first.id}`;
  expect(spent?.ms).toBeGreaterThan(0);
  expect(spent?.longest).toBeGreaterThan(spent?.ms ?? 0);
  // Every piece was asked for once.
  expect(exchange.asked.filter((one) => one === 'funding')).toHaveLength(31 + 10);
});

// Catches: months of what holding cost read from the beginning again after every fault near their end.
it('a fault in the middle leaves what was read, and only the rest is asked for again', async () => {
  const { create, ready } = service({ againMs: 20 });
  exchange.refuse('markets');
  const { id } = await create('anna', HOLDER);
  await until('the prices to be refused', () => exchange.asked.filter((one) => one === 'markets').length, {
    good: (times) => times >= 2,
    seconds: 20,
    everyMs: 5,
  });
  const before = exchange.asked.filter((one) => one === 'funding').length;
  exchange.refuse('funding');
  const second = await create('boris', HOLDER);
  exchange.refuse(null);
  expect((await ready('anna', id)).answer).toEqual(EXAMPLES.holder.answer);
  expect((await ready('boris', second.id)).answer).toEqual(EXAMPLES.holder.answer);
  // Once for each of the two people, and the one refusal at most in between.
  expect(exchange.asked.filter((one) => one === 'funding').length).toBeLessThanOrEqual(2 * before + 1);
  expect(exchange.asked.filter((one) => one.startsWith('account'))).toHaveLength(2);
});

// Catches: pages that go on being asked for, one after the other, for somebody who has deleted the look.
it('deleting a look ends the question that is out for it at once', async () => {
  const { ask, create } = service();
  exchange.hold('account');
  const { id } = await create('anna', HOLDER);
  await until('the trader to be asked for', () => exchange.asked.length, { good: Boolean, seconds: 20, everyMs: 5 });
  expect(exchange.left()).toBe(0);
  await ask('anna', 'POST', `/v1/looks/${id}/forget`);
  await until('the question to end', () => exchange.left(), { good: (n) => n === 1, seconds: 5, everyMs: 5 });
  expect(await sql`SELECT 1 FROM first_readings`).toHaveLength(0);
});

// Catches: somebody who asks once too often to read it anew, and loses what was read for them on top.
it('asking to read it anew takes nothing away when it is refused', async () => {
  const { ask, create, ready } = service({ perHour: 1 });
  await ready('anna', (await create('anna', HOLDER)).id);
  expect(await ask('anna', 'POST', '/v1/looks', { address: HOLDER, again: true })).toMatchObject({ status: 429 });
  expect(await sql`SELECT 1 FROM readings`).toHaveLength(1);
  // The control: one more is allowed, so it is read anew. Only one service works at a time, as it does where it runs.
  await running.pop()?.stop();
  const more = service({ perHour: 2 });
  await more.ready('anna', (await more.create('anna', HOLDER, { again: true })).id);
  expect(exchange.asked.filter((one) => one.startsWith('account'))).toHaveLength(2);
});

it('says no in words when it asks too much, and when our fee is not set', async () => {
  const { ask, create } = service({ perHour: 1 });
  exchange.hold();
  await create('anna', HOLDER);
  expect(await ask('anna', 'POST', '/v1/looks', { address: SCALPER })).toMatchObject({
    status: 429,
    body: { code: 'follow.too_many_requests' },
  });
  await create('boris', SCALPER);
  expect(await service({ unset: 'follow.app_fee_unset' }).ask('anna', 'POST', '/v1/looks', { address: HOLDER })).toMatchObject({
    status: 412,
    body: { code: 'follow.app_fee_unset' },
  });
});

it('an address nobody ever used gets an answer and not an error', async () => {
  const { create, ready } = service();
  const { answer } = await ready('anna', (await create('anna', NOBODY)).id);
  expect(answer).toMatchObject({ verdict: 'cannot', cannot: 'never_used', left: null });
});

// Catches: a follow begun by a yes to something else than the answer says, by somebody else's answer, or a second one out of a repeated call.
it('somebody follows only by a yes to exactly what they were shown', async () => {
  const { ask, create, ready, inside } = service();
  const { id: lookId, answer, terms } = await ready('anna', (await create('anna', HOLDER, { terms: { stop: '0.1' } })).id);
  // The stop belongs to what they were shown.
  expect(terms).toMatchObject({ stop: '0.1' });
  expect(answer?.assumed.find(({ what }) => what === 'stop')).toMatchObject({
    value: '0.1',
    words: expect.stringContaining('10% from its price'),
  });
  expect(answer?.orders?.stopped).toBeGreaterThanOrEqual(0);
  const few = answer?.unknown.some(({ what }) => what === 'few_trades') ?? false;
  const yes = { verdict: answer?.verdict, few };
  const id = '0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11';
  const make = (name: string, body: object) => ask(name, 'POST', '/v1/follows', { id, lookId, yes, ...body });
  for (const wrong of [{ yes: { verdict: 'cannot', few } }, { yes: { ...yes, few: !few } }])
    expect(await make('anna', wrong)).toMatchObject({ status: 409, body: { code: 'follow.yes_differs' } });
  expect(await make('boris', {})).toMatchObject({ status: 404, body: { code: 'follow.look_not_found' } });
  const made = await make('anna', {});
  expect(made).toMatchObject({ status: 200, body: { id, lookId, address: HOLDER, verdict: yes.verdict, asOf: null, trades: [] } });
  expect((await make('anna', {})).body).toEqual(made.body);
  // The same number for another trader isn't the same follow.
  const other = await ready('anna', (await create('anna', HOLDER, { terms: { money: '5000', stop: '0.1' } })).id);
  expect(await make('anna', { lookId: other.id })).toMatchObject({ status: 409, body: { code: 'follow.follow_differs' } });
  // A vault holds the money of many, and whoever trades every few minutes is gone before a copy arrives.
  const shown = lookSchema.parse(other);
  expect(Follows.cannot(shown)).toBeNull();
  const often = shown.answer?.orders && { ...shown.answer, orders: { ...shown.answer.orders, tooSmall: 90 * 301 } };
  expect(Follows.cannot({ ...shown, answer: often ?? null })).toContain('always be late');
  expect(Follows.cannot({ ...shown, terms: { ...shown.terms, atStart: 'join' } })).toContain('next trades');
  // Without a stop nobody knows what one trade can lose.
  expect(Follows.cannot({ ...shown, terms: { ...shown.terms, stop: undefined } })).toContain('no stop loss');
  const from = new Date(Date.parse(shown.readAt ?? '') - 5 * 86_400_000).toISOString();
  const trader = { made: null, onYourMoney: null };
  const soFar = { from, madeSince: from, trades: 5 * 301, markets: 1, lastTradeAt: null, trader };
  expect(Follows.cannot({ ...shown, soFar })).toContain('always be late');
  expect(Follows.cannot({ ...shown, answer: shown.answer && { ...shown.answer, cannot: 'vault' } })).not.toBeNull();
  // Under "This trader can’t be copied" stands no button that starts a copy.
  expect(Follows.cannot({ ...shown, answer: shown.answer && { ...shown.answer, cannot: 'not_here' } })).toContain('aren’t available here');
  // Nobody else finds out that it exists, and a run of somebody else can't be fed by it.
  expect(await ask('boris', 'GET', `/v1/follows/${id}`)).toMatchObject({ status: 404, body: { code: 'follow.follow_not_found' } });
  expect((await ask('anna', 'GET', `/v1/follows/${id}`)).body).toEqual(made.body);
  expect((await inside('follow-stands', { followId: id, userId: door.account('boris') })).body).toEqual({ is: 'not_theirs', shown: null });
  expect((await inside('follow-stands', { followId: id, userId: door.account('anna') })).body).toMatchObject({
    is: 'may_run',
    shown: { verdict: yes.verdict, few, says: answer?.says[0], terms },
  });
});

// Catches: what a trader holds, or whom somebody follows, told to whoever comes through a door.
it('only a program on this machine is told what to hold', async () => {
  const { inside } = service();
  const asked = { followId: '0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11', worth: '1000', own: '1000', stays: '1', held: [] };
  expect(await inside('wants', asked)).toMatchObject({ status: 404, body: { code: 'follow.follow_not_found' } });
  expect(await inside('wants', { ...asked, worth: 1000 })).toMatchObject({ status: 400 });
  for (const headers of [door.says('anna'), { 'x-forwarded-for': '203.0.113.9' }, { origin: 'https://example.com' }])
    for (const url of ['wants', 'follow-stands'])
      expect(await inside(url, asked, headers)).toMatchObject({ status: 404, body: { code: 'follow.not_found' } });
});

// Catches: a list of winners: one that leaves out who lost, or puts first who did best. And a reading of strangers that somebody has to wait for.
it('reads the traders that were drawn one after the other, behind every person, and lists them in the order of the lot', async () => {
  const drawn = [SCALPER, HOLDER, MACHINE];
  const { ask, create, ready, reader } = service({ drawn });
  const list = async () => DRAWN_LIST.output.parse((await ask('anna', 'GET', '/v1/drawn')).body);
  expect((await list()).looks).toEqual([]);
  exchange.hold('funding');
  await reader.turn();
  // One is being read, so a second turn asks for nobody.
  await reader.turn();
  expect((await sql`SELECT address FROM looks`).map((row) => row.address)).toEqual([SCALPER]);
  const [own] = [await create('anna', accountOf(1))];
  expect(own.progress?.before).toBe(0);
  exchange.letGo();
  expect((await ready('anna', own.id)).state).toBe('ready');
  for (const n of [1, 2, 3]) {
    await until('the next one', async () => (await list()).looks.length, { good: (is) => is >= n, seconds: 60, everyMs: 20 });
    await reader.turn();
  }
  // All of them have an answer, so nothing more is asked for.
  expect(await sql`SELECT 1 FROM looks WHERE state = 'reading'`).toHaveLength(0);
  const { from, of, looks } = await list();
  expect([from > of, of, looks.map(({ address }) => address)]).toEqual([true, 3, drawn]);
  // A week later the first one is read anew, and until then its old answer stands.
  await sql`UPDATE looks SET asked_at = asked_at - interval '8 days' WHERE address = ${SCALPER}`;
  exchange.hold('funding');
  await reader.turn();
  expect((await sql`SELECT address FROM looks WHERE state = 'reading'`).map((row) => row.address)).toEqual([SCALPER]);
  expect((await list()).looks).toHaveLength(3);
  exchange.letGo();
  await until('its new answer', async () => (await sql`SELECT 1 FROM looks WHERE state = 'reading'`).length, {
    good: (is) => is === 0,
    seconds: 60,
    everyMs: 20,
  });
  // One that was worked out by an older rule isn't told to anybody, and is the next to be read.
  const old = (await list()).looks[1];
  expect(old?.address).toBe(HOLDER);
  await sql`UPDATE looks SET rule = 1 WHERE address = ${HOLDER}`;
  expect((await list()).looks.map(({ address }) => address)).toEqual([SCALPER, MACHINE]);
  expect((await ask('anna', 'GET', `/v1/looks/${old!.id}`)).status).toBe(404);
  exchange.hold('funding');
  await reader.turn();
  expect((await sql`SELECT address FROM looks WHERE state = 'reading'`).map((row) => row.address)).toEqual([HOLDER]);
});

// Catches: somebody's own look shown to others through the same door, a stranger's answer deleted for everybody, and a copy that begins at a list.
it('everybody may read what was drawn, and nobody can delete it or follow from it', async () => {
  const { ask, create, ready, reader } = service({ drawn: [HOLDER] });
  await reader.turn();
  const list = async () => DRAWN_LIST.output.parse((await ask('anna', 'GET', '/v1/drawn')).body);
  const { looks } = await until('the answer', list, { good: (is) => is.looks.length > 0, seconds: 60, everyMs: 20 });
  const [one] = looks;
  for (const name of ['anna', 'boris']) {
    const { body } = await ask(name, 'GET', `/v1/looks/${one!.id}`);
    const { isDrawn, address, answer } = LOOK_READ.output.parse(body);
    expect([isDrawn, address, answer?.verdict]).toEqual([true, HOLDER, one?.verdict]);
  }
  expect((await ask('anna', 'POST', `/v1/looks/${one!.id}/forget`)).status).toBe(404);
  const yes = { verdict: 'more', few: false };
  expect((await ask('anna', 'POST', '/v1/follows', { id: accountIdOf(1), lookId: one!.id, yes })).body.code).toBe('follow.look_not_found');
  expect((await ask(null, 'GET', '/v1/drawn')).status).toBe(401);
  // Nobody is told that it is ready, for nobody asked.
  expect(await sql`SELECT 1 FROM looks WHERE tell`).toHaveLength(0);
  // And what somebody asked for themselves stays theirs, also at the same trader.
  const own = await create('anna', HOLDER);
  expect((await ready('anna', own.id)).isDrawn).toBeUndefined();
  expect((await ask('boris', 'GET', `/v1/looks/${own.id}`)).status).toBe(404);
});

/** A trader followed as they trade: a made-up exchange that remembers every trade, asked by a stand-in for the run in svc-trade. */
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '@intafaced/db';
import { startPostgres, until, type LocalPostgres } from '@intafaced/feature-test-kit';
import { termsSchema, wantsSchema, type BesideAsked, type FollowBeside, type Terms, type Wants } from '@intafaced/follow-contract';
import { isTurn } from '@intafaced/follow-sum';
import { formatAmount, mul, parseAmount as $, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { Besides } from '../src/beside.js';
import { Follows, FULL, NoSuchFollow, TRADERS_MOST, Unread } from '../src/follows.js';
import { Source } from '../src/source.js';
import { openDatabase, Store, type Sql } from '../src/store.js';

const ADDRESS = `0x${'12'.repeat(20)}`;
const START = Date.UTC(2026, 11, 30, 8);
const read = async (req: AsyncIterable<unknown>): Promise<Record<string, unknown>> => {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return JSON.parse(text);
};
interface Made {
  id: string;
  coin: string;
  side: 'buy' | 'sell';
  price: string;
  size: string;
  before: string;
  fee: string;
  atMs: number;
}
/** What packages/venue-practice says of a trader now (`standing`, `trades`), from trades made one after the other. */
class World {
  nowMs = START;
  money: Amount = $('10000');
  readonly held = new Map<string, Amount>();
  readonly fills: Made[] = [];
  readonly moves: { atMs: number; futures: string; dollars: string }[] = [];
  down = new Set<string>();
  /** Trades that the list doesn't tell yet, or never. */
  hides = 0;
  asked: string[] = [];

  trade(coin: string, change: string, price = '100'): void {
    const before = this.held.get(coin) ?? ZERO;
    const size = $(change);
    this.held.set(coin, before + size);
    this.fills.push({
      id: `${this.fills.length}:t`,
      coin,
      side: size > ZERO ? 'buy' : 'sell',
      price,
      size: formatAmount(size < ZERO ? -size : size),
      before: formatAmount(before),
      fee: '0',
      atMs: this.nowMs,
    });
  }
  /** Up for five hours and down for five, a tenth of a dollar each minute. */
  static price(atMs: number): string {
    const minute = Math.floor(atMs / 60_000) % 600;
    return formatAmount($('100') + (BigInt(minute < 300 ? minute : 600 - minute) * $('1')) / 10n);
  }
  move(dollars: string): void {
    this.money += $(dollars);
    this.moves.push({ atMs: this.nowMs, futures: dollars, dollars });
  }
  answer(name: string, body: Record<string, unknown>): unknown {
    this.asked.push(name);
    if (name === 'standing')
      return {
        atMs: this.nowMs,
        kept: 'apart',
        dollars: '0',
        futures: formatAmount(this.money),
        open: [...this.held].filter(([, size]) => size !== ZERO).map(([coin, size]) => ({ coin, size: formatAmount(size), price: '100' })),
      };
    if (name === 'account')
      return {
        knownFromMs: null,
        role: 'account',
        others: 0,
        fills: this.fills,
        open: [...this.held].map(([coin, size]) => ({ coin, size: formatAmount(size) })),
        openAtMs: this.nowMs,
        funding: [],
        worth: [{ atMs: START - 86_400_000, worth: '10000', made: '0' }],
        moves: [],
        purse: { kept: 'apart', dollars: null, futures: [{ atMs: START - 86_400_000, worth: '10000', made: '0' }], moves: [] },
      };
    if (name === 'funding') return [];
    if (name === 'rates') return [];
    if (name === 'bars') {
      const [barMs, from, until] = [body.interval === '1m' ? 60_000 : 3_600_000, Number(body.startMs), Number(body.endMs)];
      const rows: [number, string, string, string, string][] = [];
      for (let at = Math.ceil(from / barMs) * barMs; at + barMs <= until; at += barMs) {
        const [open, close] = [World.price(at), World.price(at + barMs)];
        rows.push([at, open, $(open) > $(close) ? open : close, $(open) > $(close) ? close : open, close]);
      }
      return rows;
    }
    if (name === 'trades')
      return {
        fills: this.fills.slice(0, this.fills.length - this.hides).filter(({ atMs }) => atMs >= Number(body.fromMs)),
        moves: this.moves.filter(({ atMs }) => atMs >= Number(body.movesFromMs)),
      };
    return (Array.isArray(body.coins) ? body.coins : []).map((coin) => ({
      coin,
      lotDecimals: 2,
      exchangeFeeBps: coin === 'NOPE' ? null : '4.5',
      gapBps: '1',
      gone: false,
      margin: 'shared',
      steps: [{ from: '0', mostLeverage: '20', keep: '0.025', less: '0' }],
    }));
  }
}

let postgres: LocalPostgres, sql: Sql, server: Server, url: string, world: World;
const running: Follows[] = [];
beforeAll(async () => {
  postgres = await startPostgres('follows');
  sql = openDatabase(await postgres.database('follows'), 4);
  await applyMigrations(sql, { schema: 'follow', dir: fileURLToPath(new URL('../drizzle', import.meta.url)), log: () => undefined });
  server = createServer((req, res) => {
    void read(req).then((body) => {
      const name = (req.url ?? '').split('/').at(-1) ?? '';
      if (world.down.has(name)) return res.writeHead(503).end('{}');
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(world.answer(name, body)));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  url = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await sql?.end({ timeout: 5 });
  await postgres?.stop();
});
beforeEach(() => void (world = new World()));
afterEach(async () => {
  for (const one of running.splice(0)) await one.stop();
  await sql`TRUNCATE follows, heard, bars`;
});

const follows = (): Follows => {
  const one = new Follows({ sql, source: new Source(url), appFeeBps: $('2.5'), warn: () => undefined, clock: () => world.nowMs });
  running.push(one);
  return one;
};
async function begun(terms: Partial<Terms> = {}): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO follows (id, person, address, look, terms, verdict, few, says)
    VALUES (${id}, ${randomUUID()}, ${ADDRESS}, ${randomUUID()}, ${sql.json({ ...termsSchema.parse({}), ...terms })}, 'less', false, 'x')`;
  return id;
}
const person = async (id: string): Promise<string> => {
  const [row] = await sql<{ person: string }[]>`SELECT person FROM follows WHERE id = ${id}`;
  return row!.person;
};
/** The run in svc-trade: it does what it is told, inside the rules written at `wantsSchema`. */
class Copy {
  readonly held = new Map<string, Amount>();
  readonly opened = new Map<string, number>();
  says: Wants | null = null;
  left: string | undefined;
  /** What of its worth may open something. Undefined: all of it. */
  own: string | undefined;
  /** The part of what it holds that its money still carries. */
  stays = '1';
  /** The newest trade of theirs for which an order left, by market, as svc-trade tells it. Undefined: it doesn't tell. */
  tells = false;
  private readonly sent = new Map<string, number>();
  constructor(
    readonly id: string,
    public service: Follows,
    public worth = '1000',
  ) {}
  async look(): Promise<Wants> {
    // The made-up exchange fills everything at $100.
    const held = [...this.held].map(([market, size]) => ({
      market,
      size: formatAmount(size),
      opened: formatAmount(mul(size < ZERO ? -size : size, $('100'))),
    }));
    const opened = this.tells ? { opened: [...this.sent].map(([market, n]) => ({ market, n })) } : {};
    const { id: followId, worth, own = worth, stays, left } = this;
    this.says = wantsSchema.parse(await this.service.wants({ followId, worth, own, stays, left, held, ...opened }));
    return this.says;
  }
  async step(): Promise<Wants> {
    const { wants, over } = await this.look();
    let isTurned = false;
    for (const market of this.held.keys()) expect(wants.map((one) => one.market)).toContain(market);
    for (const { market, size, id, opensUntil } of wants) {
      const [has, want] = [this.held.get(market) ?? ZERO, $(size)];
      const isBigger =
        (want > ZERO ? want : -want) > (has > ZERO ? has : -has) || (has !== ZERO && want !== ZERO && has > ZERO !== want > ZERO);
      if (isBigger) {
        expect(world.nowMs, `${id} opens too late`).toBeLessThan(Date.parse(opensUntil));
        this.opened.set(id, (this.opened.get(id) ?? 0) + 1);
        this.sent.set(market, Number(id.split(':').at(-1)));
      }
      if (over) expect(want).toBe(ZERO);
      isTurned ||= want === ZERO && isTurn(has, world.held.get(market) ?? ZERO);
      if (want === ZERO) this.held.delete(market);
      else this.held.set(market, want);
    }
    // As svc-trade does it: the old side goes, and then it asks again for the other half of the turn.
    if (isTurned && !over) return this.step();
    return { ...(this.says ?? (await this.look())) };
  }
  has(market: string): string {
    return formatAmount(this.held.get(market) ?? ZERO);
  }
}
const later = (seconds: number): void => void (world.nowMs += seconds * 1_000);

// Catches: a trader too many, so that every copy hears of its trader too late, two who take the last place at once, and a copy that is refused what runs.
it('takes no more traders at once than it can see in time, and always one that is followed already', async () => {
  const service = follows();
  const answered = { terms: termsSchema.parse({}), answer: { verdict: 'less' as const, unknown: [], says: ['x'] } };
  const who = (n: number): string => `0x${n.toString(16).padStart(40, '0')}`;
  const make = (n: number) => service.make(randomUUID(), randomUUID(), { ...answered, id: randomUUID(), address: who(n) });
  for (let n = 1; n < TRADERS_MOST; n += 1) expect(await make(n)).toMatchObject({ address: who(n) });
  expect(await service.isFull(who(77))).toBe(false);
  const last = await Promise.all([make(77), make(78)]);
  expect(last.filter((one) => one === 'full')).toHaveLength(1);
  expect(await service.isFull(who(79))).toBe(true);
  expect(await service.isFull(who(3))).toBe(false);
  expect(await make(3)).toMatchObject({ address: who(3) });
  // Whoever said yes and never began holds no place for long.
  later(16 * 60);
  expect(await service.isFull(who(79))).toBe(false);
});

// Catches: ten copies that rest, ten new ones in their places, and then twenty traders to be seen at once.
it('keeps the place of a copy that rests, and gives it to somebody else once the copy is over', async () => {
  const service = follows();
  const answered = { terms: termsSchema.parse({ stop: '0.1' }), answer: { verdict: 'less' as const, unknown: [], says: ['x'] } };
  const who = (n: number): string => `0x${n.toString(16).padStart(40, '0')}`;
  const make = async (n: number) => {
    const [person, id] = [randomUUID(), randomUUID()];
    return { person, id, made: await service.make(person, id, { ...answered, id: randomUUID(), address: who(n) }) };
  };
  const asks = (id: string) => service.wants({ followId: id, worth: '1000', own: '1000', stays: '1', held: [] });
  const all = [];
  for (let n = 1; n <= TRADERS_MOST; n += 1) all.push(await make(n));
  for (const { id } of all) await asks(id);
  // They rest for hours: whoever comes now finds no place, and each of them can go on.
  later(20 * 60 * 60);
  expect((await make(99)).made).toBe('full');
  for (const { id } of all) expect((await asks(id)).followId).toBe(id);
  // One is over. A question that was still on its way doesn't take the place back.
  await service.letGo(all[0]!.id);
  await service.letGo(all[0]!.id);
  const next = await make(99);
  expect(next.made).toMatchObject({ address: who(99) });
  await expect(asks(all[0]!.id)).rejects.toThrow(FULL);
  // One that nobody ever ended and nobody asks for gives it back after a day, and may neither go on nor begin while there is no room.
  later(23 * 60 * 60);
  for (const { id } of [next, ...all.slice(2)]) await asks(id);
  later(2 * 60 * 60);
  expect((await make(98)).made).toMatchObject({ address: who(98) });
  await expect(asks(all[1]!.id)).rejects.toThrow(FULL);
  await expect(service.stands(all[1]!.person, all[1]!.id)).rejects.toThrow(FULL);
  await service.letGo(next.id);
  expect(await service.stands(all[1]!.person, all[1]!.id)).toMatchObject({ is: 'may_run' });
});

// Catches: a copy that takes over what the trader held before, or that misses their next trade, their adding, their taking half off, their end.
it('goes along with every trade of theirs after the beginning, with the same part of its money', async () => {
  world.trade('ETH', '10');
  later(60);
  const copy = new Copy(await begun(), follows());
  await copy.step();
  expect(copy.has('ETH')).toBe('0');
  for (const [coin, change, has] of [
    ['BTC', '20', '2'],
    ['BTC', '10', '3'],
    ['BTC', '-15', '1.5'],
    ['BTC', '-30', '-1.5'],
    ['BTC', '15', '0'],
    ['ETH', '5', '0'],
    ['ETH', '-15', '0'],
    ['ETH', '30', '3'],
  ] as const) {
    later(5);
    world.trade(coin, change);
    later(5);
    await copy.step();
    expect([coin, copy.has(coin)]).toEqual([coin, has]);
  }
  const { trades } = (await follows().show((await sql<{ person: string }[]>`SELECT person FROM follows`)[0]!.person, copy.id))!;
  expect(
    trades
      .map(({ hold, why }) => [hold, why])
      .reverse()
      .slice(5, 7),
  ).toEqual([
    ['0', 'before_you'],
    ['0', null],
  ]);
});

// Catches: somebody who gets in and out between two looks, whose trades are told only when something else of theirs changes, or never.
it('hears of a position that was opened and closed again between two looks', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(2);
  world.trade('BTC', '20');
  later(1);
  world.trade('BTC', '-20');
  later(3);
  await copy.step();
  expect(copy.has('BTC')).toBe('0');
  const [one] = await sql<{ person: string }[]>`SELECT person FROM follows`;
  expect((await follows().show(one!.person, copy.id))!.trades).toHaveLength(2);
});

// Catches: an answer that changes with the price or with a second question, so that the copy buys the same trade again and again.
it('says the same about the same trade, however often it is asked and whatever became of the money', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  const [first, second] = await Promise.all([copy.look(), copy.look()]);
  expect(second).toEqual(first);
  await copy.step();
  for (const worth of ['4000', '20']) {
    copy.worth = worth;
    later(20);
    expect((await copy.step()).wants).toEqual(first.wants);
  }
  expect([...copy.opened.values()]).toEqual([1]);
});

// Catches: a market given up for good as "yours was closed already" although no order ever left, because whoever sends them was started again just then.
it('still gets in when it was away between hearing of their trade and sending the order', async () => {
  const copy = new Copy(await begun(), follows());
  copy.tells = true;
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  // Heard, and then it is gone before anything is sent.
  expect((await copy.look()).wants).toMatchObject([{ market: 'BTC', size: '2' }]);
  world.trade('BTC', '10');
  later(5);
  await copy.step();
  await copy.step();
  expect(copy.has('BTC')).toBe('3');
  expect(copy.says?.wants[0]?.why).toBeNull();
  // Whatever was really there and is gone isn't opened again behind its person's back.
  copy.held.clear();
  later(5);
  world.trade('BTC', '10');
  later(5);
  await copy.step();
  expect(copy.has('BTC')).toBe('0');
  expect((await copy.service.show(await person(copy.id), copy.id))?.trades[0]?.why).toBe('closed_here');
});

// Catches: the same, but it comes back only after a copy would be late: then it isn't opened, and the reason is that and not a stop.
it('says too late, and not closed, when nothing ever left for a trade', async () => {
  const copy = new Copy(await begun(), follows());
  copy.tells = true;
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  await copy.look();
  later(300);
  world.trade('BTC', '10');
  later(5);
  await copy.step();
  expect(copy.has('BTC')).toBe('0');
  expect((await copy.service.show(await person(copy.id), copy.id))?.trades[0]?.why).toBe('too_late');
});

// Catches: a turn from long to short that closes the long and never opens the short, because the stop of what is just being closed still takes the room.
it.each(['one trade', 'two trades'])('goes along when they turn in %s, with next to no room left for stops', async (how) => {
  const copy = new Copy(await begun({ stop: '0.1' }), follows());
  copy.left = '100';
  await copy.step();
  later(5);
  world.trade('BTC', '90');
  later(5);
  await copy.step();
  const long = Number(copy.has('BTC'));
  expect(long).toBeGreaterThan(8);
  // Nearly all of what it may lose stands behind the long.
  copy.left = '1';
  later(20);
  for (const change of how === 'one trade' ? ['-180'] : ['-90', '-90']) world.trade('BTC', change);
  later(5);
  await copy.look();
  expect(copy.says?.wants).toMatchObject([{ market: 'BTC', size: '0' }]);
  // The long is gone, and with it its stop.
  copy.held.clear();
  copy.left = '100';
  await copy.step();
  expect(Number(copy.has('BTC'))).toBeCloseTo(-long, 0);
});

// Catches: a trade that the engine refuses because its stop could take more than the person allowed, so the copy misses it and the page doesn't.
it('opens only so much that all stops together stay inside the limit, also for two trades of the same moment', async () => {
  const copy = new Copy(await begun({ stop: '0.1' }), follows());
  copy.left = '30';
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  world.trade('SOL', '20');
  later(5);
  await copy.step();
  // Two for $200, of which the stop, a worse price and the fees of both ways can take a little over a tenth. The other gets what is left.
  const [btc, sol] = [Number(copy.has('BTC')), Number(copy.has('SOL'))];
  expect(btc).toBe(2);
  expect(sol).toBeGreaterThan(0.7);
  expect((btc + sol) * 100 * 0.1043).toBeLessThanOrEqual(30);
  expect(copy.says?.wants.map(({ why }) => why)).toEqual([null, 'limited']);
});

// Catches: a restart in the middle of their trade that opens it a second time, late, or not at all.
it('goes on after a restart where it was', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  await copy.look();
  copy.service = follows();
  await copy.step();
  expect(copy.has('BTC')).toBe('2');
  later(3_600);
  world.trade('BTC', '-20');
  later(1);
  world.trade('SOL', '20');
  later(300);
  copy.service = follows();
  await copy.step();
  // Out at once, also after an hour. What they opened five minutes ago isn't followed any more.
  expect([copy.has('BTC'), copy.has('SOL')]).toEqual(['0', '0']);
  later(5);
  world.trade('SOL', '10');
  later(5);
  await copy.step();
  expect(copy.has('SOL')).toBe('0');
});

// Catches: a hole in their history read as "nothing happened".
it('answers nothing while a trade is missing, and then lets go of that market and of no other', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  world.trade('SOL', '20');
  later(5);
  await copy.step();
  later(5);
  world.trade('BTC', '-5');
  world.hides = 1;
  later(5);
  await copy.look();
  later(6);
  await expect(copy.look()).rejects.toThrow(Unread);
  later(20);
  await copy.step();
  expect([copy.has('BTC'), copy.has('SOL')]).toEqual(['0', '2']);
  expect(copy.says?.wants.find(({ market }) => market === 'BTC')?.why).toBe('missed');
});

// Catches: a trade sold at the market because the first answer after a silence came a moment before the list of trades: the silence itself counted as if
// nobody could explain it. And one that is never given up, because each restart begins to count anew.
it('counts from when a trade is first missing, not from the silence before it, and through a restart', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  await copy.step();
  world.trade('BTC', '10');
  world.hides = 1;
  later(300);
  await expect(copy.look()).rejects.toThrow(Unread);
  world.hides = 0;
  later(2);
  await copy.step();
  // Still theirs, and nothing more: what they added minutes ago isn't followed any more.
  expect(copy.has('BTC')).toBe('2');
  world.trade('BTC', '10');
  world.hides = 1;
  later(300);
  for (const seconds of [0, 8, 8]) {
    later(seconds);
    copy.service = follows();
    await expect(copy.look()).rejects.toThrow(Unread);
  }
  later(5);
  copy.service = follows();
  await copy.step();
  expect([copy.has('BTC'), copy.says?.wants.find(({ market }) => market === 'BTC')?.why]).toEqual(['0', 'missed']);
});

// Catches: a way out in one market held up because a trade in another one, given up long ago, is told late and taken for a new one.
it('goes on in the other markets when a missing trade is told after all', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('SOL', '20');
  later(5);
  await copy.step();
  world.trade('BTC', '20');
  world.hides = 1;
  later(5);
  await copy.look();
  later(21);
  await copy.step();
  expect(copy.has('SOL')).toBe('2');
  world.hides = 0;
  world.trade('SOL', '-20');
  later(8);
  await copy.step();
  expect(copy.has('SOL')).toBe('0');
});

// Catches: a copy on the wrong side, because what they held before they turned twice looks the same as what they hold now.
it('waits when they turned twice and only the first turn is told', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  await copy.step();
  later(1);
  world.trade('BTC', '-40');
  world.trade('SOL', '10');
  later(2);
  world.trade('BTC', '40');
  world.hides = 1;
  later(8);
  await expect(copy.look()).rejects.toThrow(Unread);
  world.hides = 0;
  later(5);
  await copy.step();
  expect([copy.has('BTC'), copy.has('SOL')]).toEqual(['2', '1']);
});

// Catches: an old reading given out as the present one, and a trader who can't be read taken for one who holds nothing.
it('says that it does not know when the exchange is silent', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  await copy.step();
  world.down.add('standing');
  later(30);
  await expect(copy.look()).rejects.toThrow(Unread);
  world.down.clear();
  later(5);
  world.trade('BTC', '-20');
  later(5);
  await copy.step();
  expect(copy.has('BTC')).toBe('0');
  await expect(follows().wants({ followId: randomUUID(), worth: '1', own: '1', stays: '1', held: [] })).rejects.toThrow(NoSuchFollow);
});

// Catches: a copy that waits for ever for somebody who took their money elsewhere.
it('ends when they take all of their money out, and not for a minute without it', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(30);
  world.move('-10000');
  for (let minute = 0; minute < 9; minute += 1) {
    later(60);
    expect((await copy.step()).over).toBeNull();
  }
  later(120);
  await copy.step();
  expect((await copy.look()).over?.why).toBe('emptied');
});

// Catches: money that came to them and makes the copy of their next trade twice as large as it should be.
it('works out what they add after a deposit with all the money they have then', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('BTC', '20');
  later(5);
  await copy.step();
  later(5);
  world.move('30000');
  later(5);
  await copy.step();
  world.trade('BTC', '20');
  later(7);
  await copy.step();
  expect([copy.has('BTC'), copy.says?.wants[0]?.why]).toEqual(['2.5', null]);
});

it('copies nothing in a market that nobody can trade here', async () => {
  const copy = new Copy(await begun(), follows());
  await copy.step();
  later(5);
  world.trade('NOPE', '20');
  later(5);
  await copy.step();
  expect(copy.held.size).toBe(0);
});

type Did = BesideAsked['orders'][number];
/** Somebody follows for a day and a half, and the made-up exchange fills each order at the price of that moment. */
async function dayAndHalf(goesWrong: (n: number, did: Did[], held: Map<string, Amount>) => void = () => undefined) {
  const service = follows();
  const copy = new Copy(await begun(), service);
  const did: Did[] = [];
  const note = (order: Omit<Did, 'price' | 'fee' | 'at'>): void => {
    const price = World.price(world.nowMs);
    const fee = formatAmount(mul(mul($(order.size), $(price)), $('0.0007'), 'ceil'));
    did.push({ ...order, price, fee, at: new Date(world.nowMs).toISOString() });
  };
  later(20 * 60);
  await copy.step();
  for (const [n, [coin, change]] of (
    [
      ['BTC', '20'],
      ['SOL', '-10'],
      ['BTC', '15'],
      ['BTC', '-20'],
      ['SOL', '10'],
      ['BTC', '-15'],
      ['SOL', '30'],
      ['BTC', '-10'],
    ] as const
  ).entries()) {
    later(4 * 3_600);
    world.trade(coin, change, World.price(world.nowMs));
    later(6);
    const before = new Map(copy.held);
    const { wants } = await copy.step();
    for (const { market, id } of wants) {
      const by = (copy.held.get(market) ?? ZERO) - (before.get(market) ?? ZERO);
      if (by !== ZERO) note({ id, market, side: by > ZERO ? 'buy' : 'sell', size: formatAmount(by > ZERO ? by : -by), why: null });
    }
    goesWrong(n, did, copy.held);
  }
  later(4 * 3_600);
  const [{ person } = { person: '' }] = await sql<{ person: string }[]>`SELECT person FROM follows`;
  const besides = new Besides({
    store: new Store(sql),
    source: new Source(url),
    appFeeBps: $('2.5'),
    warn: () => undefined,
    clock: () => world.nowMs,
  });
  const ask = async (more: Partial<BesideAsked> = {}): Promise<FollowBeside> => {
    const followed = await service.followed(person, copy.id);
    return until('both sides', () => besides.of(followed!, { money: '1000', orders: did, funding: [], unsent: [], ...more }), {
      good: ({ state }) => state !== 'reading',
      seconds: 20,
      everyMs: 20,
    });
  };
  expect(await service.followed(randomUUID(), copy.id)).toBeNull();
  return { ask, did, besides };
}
const between = ({ page, copy, reasons }: FollowBeside): Amount => {
  const all = reasons.reduce((sum, { amount }) => sum + $(amount), ZERO);
  expect(all).toBe($(copy ?? '0') - $(page ?? '0'));
  return all;
};

// Catches: a page that says something else about the same days than the copy that did just what it was told.
it('the page and a copy that did as it was told end within a dollar of each other', async () => {
  const { ask, did } = await dayAndHalf();
  const got = await ask();
  expect(got).toMatchObject({ state: 'ready', money: '1000', from: new Date(START + 20 * 60_000).toISOString() });
  expect(did.length).toBeGreaterThan(7);
  // They did make something, so that being close means something.
  expect($(got.page!) < $('990') || $(got.page!) > $('1010'), got.page!).toBe(true);
  const apart = between(got);
  expect(apart < $('1') && apart > $('-1'), JSON.stringify(got)).toBe(true);
  expect(
    got.reasons.every(({ why }) => ['price', 'size', 'fees'].includes(why)),
    JSON.stringify(got.reasons),
  ).toBe(true);
});

// Catches: a stop or a refused order whose loss is told as a bad price.
it('names the stop and the trade that was never sent', async () => {
  let refused: Did | undefined;
  const { ask } = await dayAndHalf((n, did, held) => {
    if (n === 1) {
      refused = did.pop();
      held.delete('SOL');
    }
    if (n !== 2) return;
    did.push({ ...did.at(-1)!, id: null, side: 'sell', size: formatAmount(held.get('BTC') ?? ZERO), why: 'stop' });
    held.delete('BTC');
  });
  const got = await ask({ unsent: [refused!.id!] });
  between(got);
  const of = (name: string): Amount => $(got.reasons.find(({ why }) => why === name)?.amount ?? '0');
  // They went on to lose with what the stop had closed at 110, and won with the short that was never sent.
  expect(of('stop') > $('3') && of('unsent') < $('-3'), JSON.stringify(got.reasons)).toBe(true);
  for (const small of ['price', 'size']) expect(of(small) < $('2') && of(small) > $('-2'), JSON.stringify(got.reasons)).toBe(true);
});

// Catches: a wait without an end, and a question that asks the exchange again each time somebody looks.
it('says when it can’t compare yet, and reads once an hour', async () => {
  const { ask, besides } = await dayAndHalf();
  await ask();
  const asked = world.asked.length;
  await ask();
  expect(world.asked).toHaveLength(asked);
  later(3_600);
  await ask();
  await until('the next hour', async () => world.asked.length > asked, { good: Boolean, seconds: 10, everyMs: 10 });
  const fresh = { id: 'x', address: ADDRESS, terms: termsSchema.parse({}), sinceMs: world.nowMs - 60_000, fills: new Map() };
  expect(await besides.of(fresh, { money: '1000', orders: [], funding: [], unsent: [] })).toMatchObject({ state: 'cannot', page: null });
  await besides.stop();
});

/** A number from 0 to 1, the same ones for the same seed. */
const dice = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const SMALLEST = $('0.1');
const size = (amount: Amount): Amount => (amount < ZERO ? -amount : amount);

// Catches: a copy that keeps or opens what the trader isn't in, on the wrong side, larger than its part or twice for one trade, in whatever order the
// exchange goes silent, a trade is missing, the service starts anew, an order fills by half and the copy's own stop closes something.
it('never means more than their part of what they hold, in forty made-up stories full of trouble', async () => {
  let [opened, silent, letGo] = [0, 0, 0];
  for (let seed = 1; seed <= 40; seed += 1) {
    world = new World();
    const next = dice(seed);
    const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!;
    const some = (): Amount => BigInt(1 + Math.floor(next() * 30)) * $('1');
    if (next() < 0.5) world.trade('ETH', '12');
    const id = await begun({ stop: '0.1' });
    let service = follows();
    const held = new Map<string, Amount>();
    const done = new Set<string>();
    /** What they held at a moment, and after each trade since then: their trades are read after what they hold, so they may tell of more. */
    const theirs = (coin: string, atMs: number): readonly Amount[] => {
      const mine = world.fills.filter((one) => one.coin === coin);
      const last = mine.findLastIndex((one) => one.atMs <= atMs);
      const after = mine.map((one) => $(one.before) + (one.side === 'buy' ? $(one.size) : -$(one.size)));
      return [...(last < 0 ? [ZERO] : []), ...after.slice(Math.max(0, last))];
    };
    const step = async (): Promise<boolean> => {
      const asked = [...held].map(([market, one]) => ({ market, size: formatAmount(one), opened: formatAmount(mul(size(one), $('100'))) }));
      const said = await service
        .wants({ followId: id, worth: '1000', own: '1000', stays: '1', left: '500', held: asked })
        .catch((error: unknown) => {
          if (error instanceof Unread) return null;
          throw error;
        });
      if (!said) return false;
      const { wants, asOf, over } = wantsSchema.parse(said);
      const where = `seed ${seed}, second ${(world.nowMs - START) / 1_000}`;
      expect(over, where).toBeNull();
      for (const market of held.keys()) expect(wants.map((one) => one.market)).toContain(market);
      for (const one of wants) {
        const [want, has, real] = [$(one.size), held.get(one.market) ?? ZERO, theirs(one.market, Date.parse(asOf))];
        // On their side, and a tenth of it, because they have ten times as much money. The exchange takes no order below $10 that leaves something.
        const isTheirs = real.some((all) => want === ZERO || (want > ZERO === all > ZERO && (size(want) - SMALLEST) * 10n <= size(all)));
        expect(isTheirs, `${where}, ${one.market}: ${one.size} of ${real.map(formatAmount).join(' or ')}`).toBe(true);
        if (one.why === 'missed') letGo += 1;
        const turns = has !== ZERO && want !== ZERO && has > ZERO !== want > ZERO;
        const kept = want === ZERO || turns ? ZERO : size(want) < size(has) ? want : has;
        const isOpening = size(want) > size(kept) && !done.has(one.id) && world.nowMs < Date.parse(one.opensUntil);
        if (isOpening) {
          done.add(one.id);
          opened += 1;
        }
        const now = isOpening ? (next() < 0.2 ? kept + (want - kept) / 2n : want) : kept;
        if (now === ZERO) held.delete(one.market);
        else held.set(one.market, now);
      }
      return true;
    };
    for (let turn = 0; turn < 40; turn += 1) {
      later(1 + Math.floor(next() * next() * 90));
      const [coin, event] = [pick(['BTC', 'ETH', 'SOL']), next()];
      const has = world.held.get(coin) ?? ZERO;
      if (event < 0.45) {
        const change = has === ZERO ? pick([some(), -some()]) : pick([-has, -has / 2n, has / 2n, -2n * has, has > ZERO ? some() : -some()]);
        world.trade(coin, formatAmount(change));
      } else if (event < 0.5) world.down.add(pick(['standing', 'trades']));
      else if (event < 0.55 && world.fills.length > 0) world.hides = 1;
      else if (event < 0.62) service = follows();
      else if (event < 0.68) held.delete(coin);
      else if (event < 0.8) {
        world.down.clear();
        world.hides = 0;
      }
      if (!(await step())) silent += 1;
    }
    // In the end they are out of everything and can be read: then so is the copy.
    world.down.clear();
    world.hides = 0;
    later(1);
    for (const [coin, has] of world.held) if (has !== ZERO) world.trade(coin, formatAmount(-has));
    for (let turn = 0; turn < 3; turn += 1) {
      later(6);
      await step();
    }
    expect([...held], `seed ${seed}`).toEqual([]);
    for (const one of running.splice(0)) await one.stop();
  }
  // A story in which nothing happens proves nothing.
  expect(Math.min(opened / 40, silent / 40, letGo)).toBeGreaterThan(1);
}, 60_000);

/** A trader followed as they trade: a made-up exchange that remembers every trade, asked by a stand-in for the run in svc-trade. */
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '@intafaced/db';
import { startPostgres, type LocalPostgres } from '@intafaced/feature-test-kit';
import { termsSchema, wantsSchema, type Terms, type Wants } from '@intafaced/follow-contract';
import { formatAmount, parseAmount as $, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { Follows, NoSuchFollow, Unread } from '../src/follows.js';
import { Source } from '../src/source.js';
import { openDatabase, type Sql } from '../src/store.js';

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
  await sql`TRUNCATE follows, heard`;
});

const follows = (): Follows => {
  const one = new Follows({ sql, source: new Source(url), warn: () => undefined, clock: () => world.nowMs });
  running.push(one);
  return one;
};
async function begun(terms: Partial<Terms> = {}): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO follows (id, person, address, look, terms, verdict, few, says)
    VALUES (${id}, ${randomUUID()}, ${ADDRESS}, ${randomUUID()}, ${sql.json({ ...termsSchema.parse({}), ...terms })}, 'less', false, 'x')`;
  return id;
}
/** The run in svc-trade: it does what it is told, inside the rules written at `wantsSchema`. */
class Copy {
  readonly held = new Map<string, Amount>();
  readonly opened = new Map<string, number>();
  says: Wants | null = null;
  constructor(
    readonly id: string,
    public service: Follows,
    public worth = '1000',
  ) {}
  async look(): Promise<Wants> {
    const held = [...this.held].map(([market, size]) => ({ market, size: formatAmount(size) }));
    this.says = wantsSchema.parse(await this.service.wants({ followId: this.id, worth: this.worth, held }));
    return this.says;
  }
  async step(): Promise<Wants> {
    const { wants, over } = await this.look();
    for (const market of this.held.keys()) expect(wants.map((one) => one.market)).toContain(market);
    for (const { market, size, id, opensUntil } of wants) {
      const [has, want] = [this.held.get(market) ?? ZERO, $(size)];
      const isBigger =
        (want > ZERO ? want : -want) > (has > ZERO ? has : -has) || (has !== ZERO && want !== ZERO && has > ZERO !== want > ZERO);
      if (isBigger) {
        expect(world.nowMs, `${id} opens too late`).toBeLessThan(Date.parse(opensUntil));
        this.opened.set(id, (this.opened.get(id) ?? 0) + 1);
      }
      if (over) expect(want).toBe(ZERO);
      if (want === ZERO) this.held.delete(market);
      else this.held.set(market, want);
    }
    return { ...(this.says ?? (await this.look())) };
  }
  has(market: string): string {
    return formatAmount(this.held.get(market) ?? ZERO);
  }
}
const later = (seconds: number): void => void (world.nowMs += seconds * 1_000);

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
  await expect(follows().wants({ followId: randomUUID(), worth: '1', held: [] })).rejects.toThrow(NoSuchFollow);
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

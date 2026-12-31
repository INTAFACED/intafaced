import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import { formatAmount } from '@intafaced/ledger-client/money';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AddressSocket } from './door.js';
import { AddressReader } from './index.js';

const START = 1_800_000_000_000;
const who = (n: number): string => `0x${String(n).padStart(2, '0').repeat(20)}`;
const NAMES: Readonly<Record<string, string>> = {
  webData3: 'about',
  allDexsClearinghouseState: 'places',
  spotState: 'coins',
  userFills: 'fills',
  userTwapSliceFills: 'slices',
  userNonFundingLedgerUpdates: 'moves',
};

/** What one trader does, told as the exchange tells it: what they hold every five seconds, and each trade when it is made. */
class Exchange {
  readonly trades = new Map<string, { [name: string]: Json }[]>();
  readonly sockets: { readonly socket: AddressSocket; readonly hears: Set<string> }[] = [];
  readonly asked: string[] = [];
  /** How long until a line that begins tells everything. */
  tellsAfterMs = 0;
  private readonly saidAt: number[] = [];
  mostSaidInAMinute(): number {
    return Math.max(...this.saidAt.map((from) => this.saidAt.filter((at) => at >= from && at < from + 60_000).length));
  }
  /** At any moment, over all lines. */
  mostListened = 0;
  /** The next trades are not told on the line. */
  isDeaf = false;
  /** And whoever asks isn't told of them either. */
  isHiding = false;
  /** Nothing at all is told. */
  isSilent = false;
  isAway = false;
  /** What they hold is told as it was so long ago, by a machine that is behind. */
  isBehindMs = 0;
  /** What they hold is told again and again as it was at that moment. */
  stuckAtMs: number | null = null;
  /** What becomes of a question about trades. `nearly fits`: of all that time but its last fifth. */
  answers: 'whole' | 'more than fits' | 'nearly fits' | 'not' = 'whole';
  /** Since when each question about trades wanted to know, counted back from when it was asked. */
  readonly spans: number[] = [];
  readonly moves: { [name: string]: Json }[] = [];
  /** How long an answer takes. */
  answersAfterMs = 0;
  private waiting: { readonly atMs: number; readonly answer: () => void }[] = [];
  /** Whom the exchange is being asked about right now, and the most of them at once. */
  readonly answering: string[] = [];
  mostAnswering = 0;
  private n = 0;

  constructor() {
    setInterval(() => this.push(), 5_000);
    setInterval(() => {
      const due = this.waiting.filter(({ atMs }) => atMs <= Date.now());
      this.waiting = this.waiting.filter((one) => !due.includes(one));
      for (const { answer } of due) answer();
    }, 100);
  }
  size(address: string): number {
    return (this.trades.get(address) ?? []).reduce((all, { side, sz }) => all + (side === 'B' ? 1 : -1) * Number(sz), 0);
  }
  trade(address: string, size: number, agoMs = 0): void {
    const fill = this.fill({ size, before: this.size(address), time: Date.now() - agoMs, tid: ++this.n });
    this.trades.set(address, [...(this.trades.get(address) ?? []), fill]);
    if (!this.isDeaf) this.say(address, 'userFills', { isSnapshot: false, fills: [fill] });
  }
  private fill({ size, before, time, tid }: Record<'size' | 'before' | 'time' | 'tid', number>): { [name: string]: Json } {
    return {
      tid,
      oid: tid,
      coin: 'BTC',
      side: size > 0 ? 'B' : 'A',
      px: '100000',
      sz: String(Math.abs(size)),
      startPosition: String(before),
      dir: 'Open Long',
      closedPnl: '0',
      crossed: true,
      fee: '1',
      feeToken: 'USDC',
      time,
    };
  }
  push(address?: string): void {
    for (const one of address ? [address] : new Set(this.sockets.flatMap(({ hears }) => [...hears].map((key) => key.slice(-42))))) {
      const size = this.size(one);
      const open = size === 0 ? [] : [{ position: { coin: 'BTC', szi: String(size), leverage: { type: 'cross', value: 5 }, positionValue: String(Math.abs(size) * 100_000), unrealizedPnl: '0', marginUsed: '0' } }]; // prettier-ignore
      this.say(one, 'allDexsClearinghouseState', {
        clearinghouseStates: [
          ['', { time: this.stuckAtMs ?? Date.now() - this.isBehindMs, marginSummary: { accountValue: '1000' }, assetPositions: open }],
        ],
      });
    }
  }
  drop(): void {
    for (const { socket } of this.sockets.splice(0)) socket.onclose?.();
  }
  say(address: string, channel: string, data: { [name: string]: Json }): void {
    if (this.isSilent) return;
    for (const { socket, hears } of this.sockets)
      if (hears.has(channel + address)) socket.onmessage?.({ data: JSON.stringify({ channel, data: { user: address, ...data } }) });
  }

  readonly connect = (): AddressSocket => {
    const hears = new Set<string>();
    const socket: AddressSocket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      close: () => {
        const at = this.sockets.findIndex((one) => one.socket === socket);
        if (at >= 0) this.sockets.splice(at, 1);
      },
      send: (text) => {
        const { method, subscription } = JSON.parse(text);
        const { type, user } = subscription;
        this.saidAt.push(Date.now());
        if (method === 'unsubscribe') return void hears.delete(type + user);
        hears.add(type + user);
        const users = new Set(this.sockets.flatMap((one) => [...one.hears].map((key) => key.slice(-42))));
        this.mostListened = Math.max(this.mostListened, users.size);
        const newest = this.isHiding ? [] : [...(this.trades.get(user) ?? [])].reverse().slice(0, 30);
        const soon = (tell: () => void): unknown => (this.tellsAfterMs ? setTimeout(tell, this.tellsAfterMs) : setImmediate(tell));
        soon(() => {
          if (!hears.has(type + user)) return;
          if (NAMES[type] === 'about' && !this.isSilent)
            socket.onmessage?.({ data: JSON.stringify({ channel: type, data: { userState: { user, abstraction: 'unifiedAccount' } } }) });
          if (NAMES[type] === 'coins') this.say(user, type, { spotState: { balances: [] } });
          if (NAMES[type] === 'fills') this.say(user, type, { isSnapshot: true, fills: newest });
          if (NAMES[type] === 'slices') this.say(user, type, { isSnapshot: true, twapSliceFills: [] });
          if (NAMES[type] === 'moves')
            this.say(user, type, { isSnapshot: true, nonFundingLedgerUpdates: [...this.moves].reverse().slice(0, 30) });
          if (NAMES[type] === 'places') this.push(user);
        });
      },
    };
    if (this.isAway) setImmediate(() => socket.onclose?.());
    else {
      this.sockets.push({ socket, hears });
      setImmediate(() => socket.onopen?.());
    }
    return socket;
  };
  readonly fetch = async (_url: string, { body }: { readonly body: string }) => {
    const { type, user, startTime = 0 } = JSON.parse(body);
    this.asked.push(type);
    this.answering.push(user);
    this.mostAnswering = Math.max(this.mostAnswering, new Set(this.answering).size);
    // What it knows when it is asked.
    const known = type === 'userFillsByTime' ? (this.trades.get(user) ?? []) : type === 'userNonFundingLedgerUpdates' ? this.moves : [];
    let rows = (this.isHiding ? [] : known).filter(({ time }) => Number(time) >= startTime);
    if (type === 'userFillsByTime') this.spans.push(Date.now() - startTime);
    // Of more than one answer tells, the oldest come.
    if (type === 'userFillsByTime' && (this.answers === 'more than fits' || this.answers === 'nearly fits')) {
      const each = this.answers === 'nearly fits' ? Math.floor(((Date.now() - startTime) * 0.8) / 2_000) : 1;
      rows = Array.from({ length: 2_000 }, (_, n) =>
        this.fill({ size: n % 2 ? -1 : 1, before: n % 2, time: startTime + n * each, tid: startTime + n * each }),
      );
    }
    if (this.answersAfterMs) await new Promise<void>((answer) => this.waiting.push({ atMs: Date.now() + this.answersAfterMs, answer }));
    this.answering.splice(this.answering.indexOf(user), 1);
    if (type === 'userFillsByTime' && this.answers === 'not') return { ok: false, status: 500, text: async () => '' };
    return { ok: true, status: 200, text: async () => JSON.stringify(rows) };
  };
}

let exchange: Exchange;
let reader: AddressReader;
const notes: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'Date'] });
  notes.length = 0;
  exchange = new Exchange();
  reader = new AddressReader({
    connect: exchange.connect,
    fetch: exchange.fetch,
    allowance: { room: async () => undefined, held: () => undefined },
    note: (what) => notes.push(what),
  });
});
afterEach(() => {
  reader.close();
  vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Null: it said that it can't see them. */
async function look(address = who(1)): Promise<{ readonly size: string; readonly atMs: number } | null> {
  let isOver = false;
  const seen = reader.followed
    .now(address)
    .then(
      ({ open, atMs }) => ({ size: open.map(({ size }) => formatAmount(size)).join() || '0', atMs }),
      () => null,
    )
    .finally(() => (isOver = true));
  do await pass(1);
  while (!isOver);
  return seen;
}
async function trades(fromMs = START - 60_000, address = who(1)): Promise<string[]> {
  const told = reader.followed.trades(address, { fromMs, movesFromMs: fromMs });
  await pass(1);
  return ((await told).fills ?? []).map(({ size, side }) => (side === 'buy' ? '' : '-') + formatAmount(size));
}
/** As somebody who follows asks: every second. */
async function goesOn(seconds: number, address = who(1), every = 1): Promise<void> {
  for (let n = 0; n < seconds; n += every) {
    await look(address);
    await pass(every * 1_000 - 1);
  }
}

// Catches: a copy that learns of a trade only with the next word about what they hold, five seconds later, and pays for asking.
it('a trade is in what they hold the moment the line tells it, and nothing was asked for it', async () => {
  exchange.trade(who(1), 2, 90_000);
  expect((await look())?.size).toBe('2');
  await pass(1_000);
  exchange.trade(who(1), 1);
  expect(await look()).toEqual({ size: '3', atMs: Date.now() - 1 });
  exchange.trade(who(1), -3);
  expect((await look())?.size).toBe('0');
  // What they hold comes again, now with both trades in it.
  await pass(5_000);
  expect((await look())?.size).toBe('0');
  expect(await trades(START)).toEqual(['1', '-3']);
  expect(exchange.asked).toEqual([]);
});

// Catches: a person who holds twice what they should because the line and the question both told of one trade.
it('a trade the line left out comes from the question, and one that both tell of counts once', async () => {
  await look();
  exchange.trade(who(1), 1);
  exchange.isDeaf = true;
  exchange.trade(who(1), 4);
  exchange.isDeaf = false;
  await goesOn(8);
  expect(notes).toEqual(['a position changed without a trade', 'asked for 2 trades, 1 of them had not come']);
  expect((await look())?.size).toBe('5');
  expect(await trades()).toEqual(['1', '4']);
});

// Catches: a trade that nobody told of and that changes nothing in what they hold, unseen for good.
it('asks every five minutes whether it was told everything', async () => {
  await look();
  await goesOn(60);
  exchange.isDeaf = true;
  exchange.trade(who(1), 1);
  exchange.trade(who(1), -1);
  await goesOn(300);
  expect(exchange.asked).toEqual(['userFillsByTime', 'userTwapSliceFillsByTime']);
  expect(await trades(START)).toEqual(['1', '-1']);
});

// Catches: ten traders followed since the same moment, asked about all at once every five minutes, and a trade that is missing behind them in the line.
it('asks about one trader after the other, and at once about whoever a trade is missing of', async () => {
  const all = Array.from({ length: 9 }, (_, n) => who(n + 1));
  const together = async (seconds: number) => {
    for (let n = 0; n < seconds; n += 1) {
      const seen = Promise.all(all.map((one) => reader.followed.now(one)));
      await pass(1_000);
      await seen;
    }
  };
  exchange.answersAfterMs = 3_000;
  await together(290);
  expect(exchange.asked).toEqual([]);
  await together(20);
  expect(exchange.answering).toHaveLength(2);
  expect(exchange.mostAnswering).toBe(1);
  exchange.isDeaf = true;
  exchange.trade(who(9), 4);
  exchange.isDeaf = false;
  await together(11);
  expect(await trades(Date.now() - 20_000, who(9))).toEqual(['4']);
  expect(exchange.mostAnswering).toBe(2);
  // And everybody had their turn.
  await together(20);
  expect(notes.filter((note) => note.startsWith('asked for'))).toHaveLength(10);
});

// Catches: a second hole that opens while the exchange answers about the first, unseen until the next five minutes.
it('asks once more when another trade is missing before the answer is there', async () => {
  await look();
  exchange.isDeaf = true;
  exchange.answersAfterMs = 12_000;
  exchange.trade(who(1), 1);
  await goesOn(10);
  exchange.trade(who(1), 2);
  await goesOn(30);
  expect(await trades()).toEqual(['1', '2']);
});

// Catches: a hole while the connection was gone that looks like a quiet trader.
it('after the connection broke it says that it can’t see them, and then has every trade of the hole', async () => {
  exchange.trade(who(1), 3, 90_000);
  await look();
  exchange.isAway = true;
  exchange.drop();
  exchange.trade(who(1), 1);
  expect(await look()).toBeNull();
  await pass(1_500);
  expect(await look()).toBeNull();
  exchange.trade(who(1), 1);
  exchange.isAway = false;
  await pass(4_000);
  expect((await look())?.size).toBe('5');
  expect(await trades(START - 1)).toEqual(['1', '1']);
  expect(exchange.asked).toEqual([]);
  // More trades than a new line begins with: the exchange is asked for those before.
  exchange.drop();
  for (let n = 0; n < 40; n += 1) {
    exchange.trade(who(1), 1);
    await pass(100);
  }
  expect((await look())?.size).toBe('45');
  expect(await trades(START - 1)).toHaveLength(42);
  expect(exchange.asked).toEqual(['userFillsByTime', 'userTwapSliceFillsByTime']);
});

// Catches: a line that is open and dead, and a copy that takes its last word for what is true now.
it('a line that says nothing any more is opened anew', async () => {
  await look();
  exchange.isSilent = true;
  await goesOn(14);
  expect(notes).toContain('a line said nothing any more');
  expect(await look()).toBeNull();
  exchange.isSilent = false;
  exchange.trade(who(1), 7);
  await goesOn(10);
  expect((await look())?.size).toBe('7');
});

// Catches: the exchange refusing the eleventh account, and with it whoever wants to see one once.
it('never listens to more than ten at once, and still sees the eleventh and twelfth', async () => {
  const all = Array.from({ length: 12 }, (_, n) => who(n + 1));
  for (const one of all) exchange.trade(one, 1, 90_000);
  const together = () => Promise.all(all.map((one) => reader.followed.now(one)));
  for (let n = 0; n < 6; n += 1) {
    const seen = together();
    await pass(2_000);
    for (const { atMs, open } of await seen) {
      expect(open).toHaveLength(1);
      expect(Date.now() - atMs).toBeLessThan(9_000);
    }
  }
  exchange.trade(who(12), 5);
  await pass(4_000);
  expect((await look(who(12)))?.size).toBe('6');
  expect(await trades(Date.now() - 5_000, who(12))).toEqual(['5']);
  expect(exchange.mostListened).toBe(10);
});

// Catches: whoever is followed beyond the tenth waiting in line until nobody can say what they hold, and a copy that gives up on them.
it('sees each of twenty within the ten seconds a copy may take, though a look takes over a second', async () => {
  exchange.tellsAfterMs = 1_100;
  const all = Array.from({ length: 20 }, (_, n) => who(n + 1));
  const [asOf, seenAt] = [new Map<string, number>(), new Map<string, number>()];
  const asked = new Map<string, Promise<void>>();
  const see = async (one: string): Promise<void> => {
    const { atMs, open } = await reader.followed.now(one);
    asOf.set(one, atMs);
    if (open.length > 0 && !seenAt.has(one)) seenAt.set(one, Date.now());
    asked.delete(one);
  };
  /** Each copy asks once a second, and never again before its last question was answered. */
  const second = async (): Promise<void> => {
    for (const one of all) if (!asked.has(one)) asked.set(one, see(one));
    await pass(1_000);
  };
  for (let n = 0; n < 30; n += 1) await second();
  let oldest = 0;
  const tradedAt = new Map<string, number>();
  for (let n = 0; n < 120; n += 1) {
    if (n % 3 === 0 && all[n / 3]) {
      exchange.trade(all[n / 3]!, 1);
      tradedAt.set(all[n / 3]!, Date.now());
    }
    await second();
    for (const one of all) oldest = Math.max(oldest, Date.now() - asOf.get(one)!);
  }
  await pass(20_000);
  await Promise.all(asked.values());
  expect(oldest).toBeLessThan(10_000);
  expect(Math.max(...all.map((one) => seenAt.get(one)! - tradedAt.get(one)!))).toBeLessThan(9_000);
  expect(exchange.mostListened).toBe(10);
  // It may say 2,000 things a minute.
  expect(exchange.mostSaidInAMinute()).toBeLessThan(1_700);
});

// Catches: the exchange being asked anew for every first trade of somebody without a line of their own.
it('needs no question for the first trade of somebody who takes turns', async () => {
  const all = Array.from({ length: 12 }, (_, n) => who(n + 1));
  const together = async () => {
    const seen = Promise.all(all.map((one) => reader.followed.now(one)));
    await pass(200);
    return seen;
  };
  await together();
  await pass(5_000);
  await together();
  const asked = exchange.asked.length;
  exchange.trade(who(12), 2);
  await pass(5_000);
  await together();
  expect(await trades(Date.now() - 10_000, who(12))).toEqual(['2']);
  expect(exchange.asked.slice(asked)).toEqual([]);
});

// Catches: ten lines that stay cut down after most of them are followed no more.
it('gives everybody a line of their own again once they are few', async () => {
  const all = Array.from({ length: 12 }, (_, n) => who(n + 1));
  const some = async (these: string[]) => {
    const seen = Promise.all(these.map((one) => reader.followed.now(one)));
    await pass(500);
    await seen;
  };
  await some(all);
  for (let n = 0; n < 40; n += 1) await some(all.slice(4)).then(() => pass(2_500));
  expect(new Set(exchange.sockets.flatMap(({ hears }) => [...hears].map((key) => key.slice(-42)))).size).toBe(8);
});

// Catches: a line that stays open for a trader nobody follows any more, until no place is left.
it('gives up the line of whoever nobody asks for', async () => {
  await look();
  expect(exchange.sockets).toHaveLength(1);
  await pass(90_000);
  expect(exchange.sockets).toHaveLength(0);
  expect((await look())?.size).toBe('0');
});

/** Twelve, so that the last of them take turns. Each is asked about once every five seconds. */
const TWELVE = Array.from({ length: 12 }, (_, n) => who(n + 1));
async function fiveSeconds(): Promise<void> {
  const seen = Promise.allSettled(TWELVE.map((one) => reader.followed.now(one)));
  await pass(200);
  await seen;
  await pass(4_800);
}

// Catches: a copy that never hears of a trade because an empty list, told right after the position it made, counted as its explanation.
it.each(['one who takes turns', 'one with a line of their own'])(
  'asks for the trade behind a position until it is there: %s',
  async (which) => {
    const one = which === 'one who takes turns' ? who(12) : who(1);
    await fiveSeconds();
    exchange.isDeaf = true;
    exchange.trade(one, 1);
    // Neither the line nor the exchange tells it at first.
    exchange.isHiding = true;
    await fiveSeconds();
    await fiveSeconds();
    expect(await trades(START, one)).toEqual([]);
    exchange.isHiding = false;
    await fiveSeconds();
    await fiveSeconds();
    expect(await trades(START, one)).toEqual(['1']);
    // Once it is there nobody asks any more.
    const asked = exchange.asked.length;
    for (let n = 0; n < 6; n += 1) await fiveSeconds();
    expect(exchange.asked).toHaveLength(asked);
  },
);

// Catches: two trades of which the line told only the second. What it leaves them with is right, so nothing seems to be missing.
it('asks for the trade before one that doesn’t begin where the last one ended', async () => {
  await look();
  await pass(1_000);
  exchange.isDeaf = true;
  exchange.trade(who(1), 1);
  exchange.isDeaf = false;
  exchange.trade(who(1), 2);
  await goesOn(4);
  expect(await trades(START)).toEqual(['1', '2']);
});

// Catches: a position that is what it was before, taken for the proof that nothing was traded in between.
it('asks for two trades nobody told of that took back what the other did', async () => {
  await look();
  await pass(1_000);
  exchange.isDeaf = true;
  exchange.trade(who(1), 1);
  exchange.push();
  await pass(500);
  exchange.trade(who(1), -1);
  await pass(500);
  exchange.push();
  expect((await look())?.size).toBe('0');
  await goesOn(4);
  expect(await trades(START)).toEqual(['1', '-1']);
});

// Catches: the one trade that was told, whose size happens to be all that changed, taken for the only one there was.
it('asks for the trades around one that doesn’t begin where the last one ended, though its size alone would explain all', async () => {
  await look();
  await pass(1_000);
  exchange.isDeaf = true;
  exchange.trade(who(1), 1);
  await pass(300);
  exchange.isDeaf = false;
  exchange.trade(who(1), 2);
  await pass(300);
  exchange.isDeaf = true;
  exchange.trade(who(1), -1);
  await pass(300);
  exchange.push();
  expect((await look())?.size).toBe('2');
  await goesOn(4);
  expect(await trades(START)).toEqual(['1', '2', '-1']);
});

// Catches: a missing trade in a second market that waits a minute because one nobody can explain came before it.
it('goes on asking about a position nobody explains ever more rarely, and ends when nothing of it is kept', async () => {
  await look();
  exchange.isHiding = true;
  exchange.isDeaf = true;
  exchange.trade(who(1), 1);
  await goesOn(20);
  expect(exchange.spans).toHaveLength(3);
  await goesOn(15 * 60);
  const asked = exchange.spans.length;
  expect(asked).toBeLessThan(25);
  await goesOn(4 * 60);
  // Only what is asked every five minutes anyway.
  expect(exchange.spans.length - asked).toBeLessThanOrEqual(1);
});

// Catches: one question that failed, or one with more than an answer tells, after which every later one asks for all since then, for hours.
it.each(['more than fits', 'not'] as const)('asks no further back than it keeps when the answer is: %s', async (answers) => {
  await look();
  exchange.answers = answers;
  await goesOn(70 * 60, who(1), 30);
  expect(exchange.spans.length).toBeGreaterThanOrEqual(13);
  expect(Math.max(...exchange.spans)).toBeLessThan(16 * 60_000);
  // And once it answers again, only since the last time.
  exchange.answers = 'whole';
  await goesOn(11 * 60, who(1), 30);
  expect(exchange.spans.at(-1)).toBeLessThan(6 * 60_000);
});

// Catches: a trader with more trades than one answer tells, of whom every question asks for all of that time again.
it('goes on from where the last answer was whole', async () => {
  await look();
  exchange.answers = 'nearly fits';
  await goesOn(45 * 60, who(1), 30);
  expect(exchange.spans.length).toBeGreaterThanOrEqual(8);
  expect(Math.max(...exchange.spans)).toBeLessThan(8 * 60_000);
});

// Catches: a list of all that ever came in or went out that grows for as long as somebody is followed.
it('forgets what came in and went out as it forgets trades, and still has all of it for whoever asks', async () => {
  await look();
  for (let n = 1; n <= 40; n += 1) {
    exchange.moves.push({ hash: `0x${String(n).padStart(64, '0')}`, time: Date.now(), delta: { type: 'deposit', usdc: '5' } });
    exchange.say(who(1), 'userNonFundingLedgerUpdates', { isSnapshot: false, nonFundingLedgerUpdates: exchange.moves.slice(-1) });
    await goesOn(60);
  }
  const kept = (Reflect.get(reader.followed, 'all') as Map<string, { moves: { lines: Map<string, unknown> } }>).get(who(1))!;
  expect(kept.moves.lines.size).toBeLessThanOrEqual(16);
  const all = reader.followed.trades(who(1), { fromMs: Date.now(), movesFromMs: START });
  await pass(1);
  expect((await all).moves).toHaveLength(40);
});

// Catches: an answer of a machine that is behind, taken for news of them, after which nobody looks for as long as if they had just been seen.
it('looks again soon when what came was older than what is known', async () => {
  for (let n = 0; n < 3; n += 1) await fiveSeconds();
  exchange.isBehindMs = 20_000;
  const known = (await look(who(12)))!.atMs;
  await pass(4_000);
  expect((await look(who(12)))!.atMs).toBe(known);
  exchange.isBehindMs = 0;
  await pass(4_100);
  expect(Date.now() - (await look(who(12)))!.atMs).toBeLessThan(200);
});

// Catches: a line that repeats the same moment for ever, taken for one that tells what is so now. And one that is then begun anew with every question,
// until the exchange listens to nobody here any more.
it('takes what is told once more for no news, and tries another line only now and then', async () => {
  await look();
  exchange.stuckAtMs = Date.now();
  await goesOn(11);
  expect(notes).toEqual([]);
  await goesOn(60);
  expect(notes).toContain('a line said nothing any more');
  expect(exchange.mostSaidInAMinute()).toBeLessThan(80);
  exchange.stuckAtMs = null;
  await goesOn(20);
  expect(Date.now() - (await look())!.atMs).toBeLessThan(6_000);
});

import { formatAmount, parseAmount as $, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { wantsAskedSchema, wantsSchema } from '@intafaced/follow-contract';
import { expect, it } from 'vitest';
import { fitting, traderSteps, UNREAD_MS, type TraderRunNow, type TraderStep, type TraderWants } from './trader-runs.js';
import { traderWants } from './trader-wants.js';

const NOW = Date.UTC(2026, 11, 30, 12);
const FOLLOW = '0b0e7d52-7c0f-4d0e-9d2f-1f6f3c1f9a11';
type Want = TraderWants['wants'][number];
const want = (symbol: string, size: string, n = 1, more: Partial<Want> = {}): Want => ({
  symbol,
  size: $(size),
  id: `follow:${FOLLOW}:${n}`,
  opensUntilMs: NOW + 50_000,
  why: null,
  ...more,
});
const says = (wants: readonly Want[], more: Partial<TraderWants> = {}): TraderWants => ({
  followId: FOLLOW,
  asOfMs: NOW - 2_000,
  wants,
  over: null,
  ...more,
});
const now = (held: Record<string, string>, said: TraderWants | null, more: Partial<TraderRunNow> = {}): TraderRunNow => ({
  followId: FOLLOW,
  nowMs: NOW,
  held: new Map(Object.entries(held).map(([symbol, size]) => [symbol, $(size)])),
  says: said,
  askedMs: NOW - 3_600_000,
  answered: new Set(),
  markets: ['BTC', 'ETH', 'SOL', 'HYPE'],
  smallest: () => ({ dollars: $('10'), price: $('100') }),
  ...more,
});
const brief = (steps: readonly TraderStep[]) =>
  steps.map((step) =>
    step.does === 'end'
      ? `end ${step.why}`
      : step.does === 'skip'
        ? `skip ${step.symbol}`
        : `${step.does} ${step.symbol} ${step.side} ${formatAmount(step.size)}`,
  );

// Catches: a new position that takes the room of an old one, an order that turns a position in one go, and a newer trade before an older one.
it('goes out first, then makes smaller, then opens by the age of their trades', () => {
  const steps = traderSteps(
    now(
      { BTC: '1', ETH: '-2', HYPE: '3' },
      says([
        want('SOL', '4', 9, { opensUntilMs: NOW + 40_000 }),
        want('BTC', '1.5', 5, { opensUntilMs: NOW + 20_000 }),
        want('ETH', '1', 7),
        want('HYPE', '1', 8),
      ]),
    ),
  );
  expect(brief(steps)).toEqual(['close ETH buy 2', 'close HYPE sell 2', 'open BTC buy 0.5', 'open SOL buy 4']);
  // Once the short is gone the other half of the turn follows, for the same trade of theirs.
  expect(brief(traderSteps(now({}, says([want('ETH', '1', 7)]))))).toEqual(['open ETH buy 1']);
  expect(brief(traderSteps(now({ ETH: '1' }, says([want('ETH', '1', 7)]))))).toEqual([]);
});

// Catches: one trade of theirs bought twice, after half a fill, after a stop of the run or after a refusal.
it('opens once for a trade, whatever became of it', () => {
  const [said, answered] = [says([want('BTC', '2', 3)]), new Set([`follow:${FOLLOW}:3`])];
  const some: Record<string, string>[] = [{}, { BTC: '0.7' }];
  for (const held of some) expect(traderSteps(now(held, said, { answered }))).toEqual([]);
  // More than it should be goes all the same.
  expect(brief(traderSteps(now({ BTC: '2.5' }, said, { answered })))).toEqual(['close BTC sell 0.5']);
});

// Catches: an opening by an old reading or long after the trade, and a way out held back for the same reason.
it('opens nothing late, and closes at any time', () => {
  const late = [want('BTC', '2', 3, { opensUntilMs: NOW }), want('ETH', '0', 4, { opensUntilMs: NOW - 900_000 })];
  expect(brief(traderSteps(now({ ETH: '1' }, says(late))))).toEqual(['close ETH sell 1', 'skip BTC']);
  const old = says([want('BTC', '2', 3), want('ETH', '0.5', 4)], { asOfMs: NOW - 61_000 });
  expect(brief(traderSteps(now({ ETH: '1' }, old)))).toEqual(['close ETH sell 0.5']);
});

// Catches: a copy that waits for ever for somebody nobody can see any more, or that ends although it holds nothing.
it('closes and ends when nobody has seen them for five minutes, and waits while nothing is open', () => {
  const old = says([want('BTC', '2', 3)], { asOfMs: NOW - UNREAD_MS });
  expect(traderSteps(now({ BTC: '2' }, old))).toEqual([expect.objectContaining({ does: 'end', why: 'trader_unread' })]);
  expect(traderSteps(now({ BTC: '0' }, old, { answered: new Set([`follow:${FOLLOW}:3`]) }))).toEqual([]);
  expect(brief(traderSteps(now({ BTC: '2' }, null)))).toEqual(['end trader_unread']);
  expect(traderSteps(now({ BTC: '2' }, null, { askedMs: NOW - 1_000 }))).toEqual([]);
  expect(brief(traderSteps(now({}, says([], { over: 'They took their money out.' }))))).toEqual(['end trader_over']);
});

// Catches: an order the exchange refuses each second, and a market the person never allowed.
it('leaves out what is too small or not allowed, and says so once', () => {
  const said = says([want('BTC', '0.05', 3), want('DOGE', '5', 4), want('ETH', '0.95', 5)]);
  const steps = traderSteps(now({ ETH: '1' }, said));
  expect(brief(steps)).toEqual(['skip ETH', 'skip BTC', 'skip DOGE']);
  const answered = new Set(steps.flatMap((step) => ('id' in step ? [step.id] : [])));
  expect(traderSteps(now({ ETH: '1' }, said, { answered }))).toEqual([]);
  // The last of it always goes, however little it is.
  expect(brief(traderSteps(now({ ETH: '0.01' }, says([want('ETH', '0', 6)]))))).toEqual(['close ETH sell 0.01']);
});

// Catches: a market that is missing in the answer taken for one the trader has left, and an answer about somebody else.
it('takes an answer that does not fit the question for none', () => {
  const asked = now({ BTC: '1', SOL: '0' }, null);
  expect(fitting(says([want('BTC', '1')]), asked)).not.toBeNull();
  expect(fitting(says([want('ETH', '1')]), asked)).toBeNull();
  expect(fitting(says([want('BTC', '1'), want('BTC', '0', 2)]), asked)).toBeNull();
  expect(fitting(says([want('BTC', '1')], { followId: 'another' }), asked)).toBeNull();
});

// Catches: the two sides of the question drifting apart, and an answer in another shape read as "nothing to hold".
it('asks and understands what svc-follow does', async () => {
  const reply = wantsSchema.parse({
    followId: FOLLOW,
    asOf: new Date(NOW).toISOString(),
    wants: [{ market: 'BTC', size: '-0.25', id: `follow:${FOLLOW}:3`, opensUntil: new Date(NOW + 1).toISOString(), why: 'limited' }],
    over: null,
  });
  let [status, body, asked]: [number, unknown, unknown] = [200, reply, null];
  const ask = traderWants('http://127.0.0.1:4061/', async (url, init) => {
    asked = [String(url), wantsAskedSchema.parse(JSON.parse(String(init?.body)))];
    return new Response(JSON.stringify(body), { status });
  })!;
  const question = {
    followId: FOLLOW,
    worth: $('1000.5'),
    own: $('900'),
    stays: $('1'),
    left: $('200'),
    held: new Map([['BTC', { size: $('-1'), dollars: $('700') }]]),
    opened: new Map([['BTC', 3]]),
  };
  expect(await ask(question)).toEqual({ ...says([want('BTC', '-0.25', 3, { opensUntilMs: NOW + 1, why: 'limited' })]), asOfMs: NOW });
  expect(asked).toEqual([
    'http://127.0.0.1:4061/internal/wants',
    {
      followId: FOLLOW,
      worth: '1000.5',
      own: '900',
      stays: '1',
      left: '200',
      held: [{ market: 'BTC', size: '-1', opened: '700' }],
      opened: [{ market: 'BTC', n: 3 }],
    },
  ]);
  for (const wrong of [{}, { ...reply, wants: [{ ...reply.wants[0], size: 1 }] }, { ...reply, asOf: 'now' }]) {
    body = wrong;
    await expect(ask(question)).rejects.toThrow('shape');
  }
  [status, body] = [503, reply];
  await expect(ask(question)).rejects.toThrow('nobody can say');
  expect(traderWants(' ')).toBeNull();
});

/** The same number always tells the same story. */
const dice = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
};
/**
 * A made-up trader, a made-up exchange that fills halves, refuses and takes positions by stops, readings that stay away, and a run that forgets
 * everything but what it wrote down. After each step what is held is read again from the exchange.
 */
function story(seed: number) {
  const roll = dice(seed);
  const symbols = ['BTC', 'ETH', 'SOL'];
  const held = new Map<string, Amount>();
  const meant = new Map<string, Want>();
  const answered = new Set<string>();
  const opened = new Map<string, number>();
  /** Those markets in which the copy can't be the trader's part any more until their next trade. */
  const apart = new Set<string>();
  let [nowMs, n, said, over, ended]: [number, number, TraderWants | null, boolean, string | null] = [NOW, 0, null, false, null];
  let did = 0;
  const log: string[] = [];
  const has = (symbol: string): Amount => held.get(symbol) ?? ZERO;
  const size = (amount: Amount): Amount => (amount < ZERO ? -amount : amount);
  const run = (): TraderRunNow => now({}, said, { nowMs, held: new Map(held), answered, markets: symbols, askedMs: NOW });
  for (let turn = 0; turn < 60 && ended === null; turn += 1) {
    nowMs += 1_000 * (1 + roll(20)) * (roll(12) === 0 ? 20 : 1);
    const symbol = symbols[roll(symbols.length)]!;
    if (roll(3) === 0) {
      n += 1;
      const size = BigInt(roll(7) - 3) * $('0.5');
      meant.set(symbol, { symbol, size, id: `${n}`, opensUntilMs: nowMs + 70_000, why: null });
      apart.delete(symbol);
    }
    if (roll(9) === 0 && has(symbol) !== ZERO) {
      held.delete(symbol);
      apart.add(symbol);
      log.push(`stop took ${symbol}`);
    }
    if (roll(150) === 0) over = true;
    const isRead = roll(4) !== 0;
    if (isRead)
      said = {
        followId: FOLLOW,
        asOfMs: nowMs - 1_000 * roll(9),
        wants: symbols.map((one) => meant.get(one) ?? { symbol: one, size: ZERO, id: `none ${one}`, opensUntilMs: 0, why: null }),
        over: over ? 'over' : null,
      };
    for (let step = traderSteps(run())[0], tries = 0; step; step = traderSteps(run())[0]) {
      expect((tries += 1), `${seed}: it never comes to rest\n${log.join('\n')}`).toBeLessThan(20);
      did += 1;
      log.push(JSON.stringify(step, (_, value: unknown) => (typeof value === 'bigint' ? formatAmount(value) : value)));
      if (step.does === 'end') {
        ended = step.why;
        held.clear();
        break;
      }
      if (step.does === 'skip') {
        answered.add(step.id);
        apart.add(step.symbol);
        continue;
      }
      const before = has(step.symbol);
      const change = step.side === 'buy' ? step.size : -step.size;
      if (step.does === 'close') {
        expect(before !== ZERO && size(before + change) < size(before), `${seed}: a way out that isn't one`).toBe(true);
        // A close that fills by half, or not at all, is only tried again.
        const filled = roll(4) === 0 ? change / 2n : change;
        held.set(step.symbol, before + filled);
        continue;
      }
      opened.set(step.id, (opened.get(step.id) ?? 0) + 1);
      expect(nowMs, `${seed}: opened too late`).toBeLessThan(step.untilMs);
      expect(size(before + change), `${seed}: opened a smaller one`).toBeGreaterThan(size(before));
      answered.add(step.id);
      const luck = roll(6);
      if (luck < 2) apart.add(step.symbol);
      if (luck > 0) held.set(step.symbol, before + (luck === 1 ? change / 2n : change));
    }
    const isOpen = [...held.values()].some((one) => one !== ZERO);
    expect(isOpen && said !== null && nowMs - said.asOfMs >= UNREAD_MS, `${seed}: held while blind`).toBe(false);
    if (ended !== null || !isRead || said === null) continue;
    for (const { symbol: one, size: should } of said.wants) {
      // Never on the other side, all of it wherever nothing went wrong, and never more but for a rest below the smallest order.
      const is = has(one);
      const text = `${seed} ${one}: holds ${formatAmount(is)}, should ${formatAmount(should)}\n${log.join('\n')}`;
      expect(size(is) - size(should) < $('0.1') && (is === ZERO || is < ZERO === should < ZERO), text).toBe(true);
      if (!apart.has(one)) expect(is, text).toBe(should);
    }
  }
  expect(
    [...opened].filter(([, times]) => times > 1),
    `${seed}: one trade was opened twice`,
  ).toEqual([]);
  return { did, ended, opened: opened.size };
}

// Catches: whatever nobody thought of. The made-up exchange is the judge after every reading.
it.each([0, 500, 1_000, 1_500])('ends each of 500 made-up stories after %i holding what the trader means, or less', (after) => {
  const all = Array.from({ length: 500 }, (_, seed) => story(after + seed + 1));
  expect(all.reduce((sum, { opened }) => sum + opened, 0)).toBeGreaterThan(2_500);
  for (const why of ['trader_over', 'trader_unread']) expect(all.some(({ ended }) => ended === why)).toBe(true);
});

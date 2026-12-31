/** A whole morning in one sentence: how it is taken apart, what each part would do, and that one press does exactly that. TEST figures. */
import { describe, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Position, Preview, Quote, Said } from '../../plug.ts';
import type { Alert, AlertAsk, Alerts } from '../../plug/markets.ts';
import type { Rules } from '../../plug/rest.ts';
import { morningAsked } from './morning-said.ts';
import { beginOf, morningOf, partsOf, setMorning, type Ran } from './morning.ts';
import type { Host, Place, Seen } from './rows.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const DAY = 86_400_000,
  // A Thursday, 7:00 on the clock of whoever runs this.
  NOW = new Date(2026, 11, 31, 7, 0).getTime(),
  TODAY = Math.floor(NOW / DAY) * DAY;
const market = (base: string): Market =>
  partial<Market>({ id: `${base}-PERP`, base, quote: 'USDC', kind: 'perp', group: 'crypto', name: base, priceStep: () => '1' });

function person(more: { positions?: readonly Position[]; mark?: string; high?: number } = {}) {
  const asks: AlertAsk[] = [],
    done: unknown[] = [],
    went: string[] = [],
    lists: (readonly string[])[] = [],
    alerts = partial<NonNullable<Plug['daily']>['alerts']>({
      ...live(partial<Alerts>({ watched: 'always', list: [] })),
      look: () => ({ way: 'up' as const, away: '0.01', problem: null }),
      make: async (ask: AlertAsk) => {
        asks.push(ask);
        return partial<Alert>({ id: `a${asks.length}`, price: ask.price });
      },
      remove: async () => partial({}),
    }),
    candles = live<readonly Candle[]>([
      { t: TODAY - DAY, o: 90_000, h: more.high ?? 95_000, l: 88_000, c: 91_000, v: 1 },
      { t: TODAY, o: 91_000, h: 99_000, l: 90_500, c: 91_500, v: 1 },
    ]);
  const plug = partial<Plug>({
    mode: 'practice',
    markets: live(['BTC', 'ETH', 'SOL'].map(market)),
    positions: live(more.positions ?? []),
    orders: live([]),
    dangers: live([]),
    account: { read: () => ({ is: 'unknown', why: '' }), watch: () => () => {} },
    watchlist: Object.assign(live(['BTC-PERP']), { set: (next: readonly string[]) => void lists.push(next) }),
    quote: () => live(partial<Quote>({ mark: more.mark ?? '91500' })),
    candles: () => Object.assign(candles, { older: async () => false }),
    daily: partial<NonNullable<Plug['daily']>>({ alerts }),
    rest: partial<NonNullable<Plug['rest']>>({
      rules: live(partial<Rules>({ done: null })),
      before: () => partial<ReturnType<NonNullable<NonNullable<Plug['rest']>['before']>>>({ takes: ['It can’t be made shorter.'] }),
      do: async (order: unknown) => {
        done.push(order);
        return { result: 'done', words: 'No new trades.' };
      },
    }),
    say: (line: string): Said => ({ draft: { do: 'open', line } as never, parts: [], problems: [], next: [] }),
    preview: (): Preview => partial<Preview>({ problems: [], value: '5000', size: '2.5' }),
  });
  const host = partial<Host>({
    here: () => null,
    says: (text) =>
      /^(?:eth|sol|btc)(?: (?:eth|sol|btc))*(?: 15m| charts)$/.test(text)
        ? partial<Place>({ id: 'said', title: text, now: () => 'charts', go: () => void went.push(text) })
        : null,
  });
  const seen = partial<Seen>({ plug, host, here: null, now: () => NOW, places: () => [], volume: new Map() });
  return { seen, asks, done, went, lists };
}
const WHOLE = 'ETH and SOL, risk 1% stop 2%, alert me if BTC breaks yesterday’s high, no trades before 9';

describe('taken apart', () => {
  it.each([
    ['set up my morning: ETH and SOL, risk 1%', 'ETH and SOL, risk 1%'],
    ['please prepare my day eth', 'eth'],
    ['good morning', ''],
    ['my morning', ''],
    ['morning routine: btc', 'btc'],
    ['same morning as yesterday', 'same morning as yesterday'],
  ])('“%s”', (text, tail) => expect(morningAsked(text)).toBe(tail));
  it.each([
    'how was my morning',
    'buy eth tomorrow morning',
    'same as yesterday',
    'set up my desk',
    'my day',
    'morning',
    'morning breakouts',
    'alert me in the morning',
  ])('“%s” is something else', (text) => expect(morningAsked(text)).toBeNull());
  it.each<[string, string[]]>([
    [WHOLE, ['ETH and SOL', 'risk 1% stop 2%', 'alert me if BTC breaks yesterday’s high', 'no trades before 9']],
    ['eth, sol and btc and risk $1,000, stop 2%', ['eth, sol and btc', 'risk $1,000 stop 2%']],
    [
      'alert me if btc breaks yesterday’s high or low',
      ['alert me if btc breaks yesterday’s high', 'alert me if btc breaks yesterday’s low'],
    ],
    [
      'alert me if btc hits 90,000 and eth hits 3000. no trading until 9:30',
      ['alert me if btc hits 90,000', 'alert me if eth hits 3000', 'no trading until 9:30'],
    ],
    ['risk 0.5% stop 1.5%', ['risk 0.5% stop 1.5%']],
  ])('“%s”', (text, parts) => expect(partsOf(text)).toEqual(parts));
});

it('says what each part would do, and sets nothing by saying it', () => {
  const { seen, asks, done, went, lists } = person(),
    m = morningOf(seen, partsOf(WHOLE));
  expect(m.holds).toBeNull();
  expect(m.lines.map((l) => [l.title, l.off])).toEqual([
    ['Charts: ETH, SOL', null],
    ['Watchlist: ETH, SOL', null],
    ['Size of a trade', null],
    [expect.stringMatching(/^Tell me when BTC rises to 95,000/), null],
    [expect.stringMatching(/^No new trades until .*9:00/), null],
    ['Nothing is open from before', null],
  ]);
  expect(m.lines[2]!.sizes?.map((x) => [x.name, x.says, x.line])).toEqual([
    ['ETH', '5,000.00 USDC · 2.5 ETH', 'long eth risk 1% stop 2%'],
    ['SOL', '5,000.00 USDC · 2.5 SOL', 'long sol risk 1% stop 2%'],
  ]);
  // What can't be taken back stands there without a press.
  expect(m.lines[4]!.note).toMatch(/can’t be made shorter/);
  expect([asks, done, went, lists]).toEqual([[], [], [], []]);
});
it('does exactly what stands there with one press, and leaves the page last', async () => {
  const { seen, asks, done, went, lists } = person(),
    ran: [string, Ran][] = [];
  expect(await setMorning(morningOf(seen, partsOf(WHOLE)), (id, r) => void ran.push([id, r]))).toEqual({ good: true, left: true });
  expect(asks).toEqual([{ market: 'BTC-PERP', price: '95000', again: false }]);
  expect(done).toEqual([{ do: 'done', until: NOW + 2 * 3_600_000 }]);
  expect(lists).toEqual([['BTC-PERP', 'ETH-PERP', 'SOL-PERP']]);
  expect(went).toEqual(['eth sol charts']);
  expect(ran.at(-1)![0]).toMatch(/^charts:/);
  expect(ran.every(([, r]) => r.good)).toBe(true);
});
// Catches: a page that closes over a line that wasn't set, or that calls it set.
it('stays when one of them fails, and says which', async () => {
  const { seen, went, done } = person();
  vi.spyOn(seen.plug.daily!.alerts, 'make').mockRejectedValue(new Error('gone'));
  const ran = new Map<string, Ran>();
  expect(await setMorning(morningOf(seen, partsOf(WHOLE)), (id, r) => void ran.set(id, r))).toEqual({ good: false, left: false });
  expect(ran.get('alert me if BTC breaks yesterday’s high')).toMatchObject({ good: false });
  expect(done).toHaveLength(1);
  expect(went).toEqual([]);
});
// Catches: a part nobody could read, left out in silence while the rest is set.
it('holds everything back for a part it can’t read', () => {
  const { seen } = person(),
    m = morningOf(seen, partsOf('eth, dance on the table, risk 1%'));
  expect(m.lines.find((l) => l.title.includes('dance'))?.off).toMatch(/can’t read this part/);
  expect(m.holds).toMatch(/isn’t clear yet/);
  // A stop that wasn't said is asked, never made up.
  expect(m.lines.find((l) => l.title === 'Size of a trade')).toMatchObject({
    off: 'How far away is your stop?',
    next: expect.arrayContaining(['risk 1% stop 2%']),
  });
});
// Catches: an alert at a level that is broken already, which would ring on the way back.
it('sets no alert at a high that is broken, and goes on without it', () => {
  const m = morningOf(person({ mark: '96000' }).seen, partsOf('sol, alert me if btc breaks yesterday’s high'));
  expect(m.lines.find((l) => l.title.includes('yesterday'))).toMatchObject({
    off: 'BTC is already above yesterday’s high of 95,000.',
    skips: true,
  });
  expect(m.holds).toBeNull();
});
// Catches: "no stop" said of a trade whose stops couldn't be read.
it('says what is still open from before', () => {
  const held = (base: string, guardsRead: Position['guardsRead']): Position =>
      partial<Position>({ market: `${base}-PERP`, side: 'long', stop: null, target: null, guardsRead }),
    m = morningOf(person({ positions: [held('BTC', 'known'), held('ETH', 'unknown')] }).seen, []);
  expect(m.lines).toMatchObject([{ title: 'Still open from before: BTC long, ETH long', note: 'No stop on BTC' }]);
});
it('knows an hour that still comes today, however far it is', () => {
  const { seen } = person();
  for (const said of ['no trades before 9pm', 'no trades before 22:30'])
    expect(morningOf(seen, [said]).lines[0], said).toMatchObject({
      off: null,
      title: expect.stringMatching(/^No new trades until .*2[12]:/),
    });
});
// Catches: "risk 5" taken for five percent by somebody who meant five dollars.
it('asks whether a bare risk is dollars or percent', () => {
  const { seen } = person(),
    size = (said: string) => morningOf(seen, partsOf(said)).lines.find((l) => l.title === 'Size of a trade');
  expect(size('eth, risk 5 stop 2%')).toMatchObject({ off: 'Dollars or percent?', next: ['risk $5 stop 2%', 'risk 5% stop 2%'] });
  expect(size('eth, risk 5 stop 2%')?.sizes).toBeUndefined();
  expect(size('eth, risk $5 stop 2%')?.sizes?.[0]?.line).toBe('long eth risk $5 stop 2%');
  expect(size('eth, risk 5 dollars stop 2%')?.sizes?.[0]?.line).toBe('long eth risk $5 stop 2%');
});
it('begins with the last one when that is asked', () => {
  const { seen } = person(),
    last = { parts: ['eth', 'risk 1% stop 2%'], struck: ['charts:eth'] },
    again: Seen = { ...seen, plug: { ...seen.plug, kept: (() => ({ ...live(last), set: () => {} })) as never } };
  expect(beginOf(again, 'same morning as yesterday')).toEqual(last);
  expect(beginOf(again, 'sol, no trades before 9')).toEqual({ parts: ['sol', 'no trades before 9'], struck: [] });
});
// Catches: "no trades before 9", set again at ten, that keeps somebody out until the next morning.
it('sets no pause for an hour that is over today', () => {
  const { seen } = person(),
    late: Seen = { ...seen, now: () => NOW + 3 * 3_600_000 },
    [line] = morningOf(late, ['no trades before 9']).lines;
  expect(line).toMatchObject({ off: 'It is past 9 already.', skips: true });
  expect(line!.run).toBeUndefined();
  expect(morningOf(late, ['no trades until 9']).lines[0]).toMatchObject({ off: null });
});
// Catches: "same as yesterday" that makes an alert on an indicator a second time, so that it rings twice.
it('makes no alert twice', async () => {
  const { seen, asks } = person(),
    text = ['alert me if eth rsi below 30'],
    first = morningOf(seen, text);
  expect(first.lines[0]).toMatchObject({ off: null });
  await setMorning(first, () => {});
  const { on } = asks[0]!;
  vi.spyOn(seen.plug.daily!.alerts, 'read').mockReturnValue({
    is: 'known',
    at: 0,
    value: partial<Alerts>({ list: [partial<Alert>({ market: 'ETH-PERP', state: 'watching', again: false, on: on! })] }),
  });
  expect(morningOf(seen, text).lines[0]).toMatchObject({ off: 'You have this alert already.', skips: true });
  expect(morningOf(seen, ['alert me if eth rsi below 25']).lines[0]).toMatchObject({ off: null });
});
it('takes off a line and keeps the rest of its part', () => {
  const { seen } = person();
  expect(morningOf(seen, ['eth 15m'], new Set(['charts:eth 15m'])).lines.map((l) => l.id)).toEqual(['watch:eth 15m', 'before']);
});

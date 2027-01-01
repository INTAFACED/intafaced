import { askTrades, takeBack } from '../../base/command/copied.ts';
import { resting, withWaits, ifMoved } from '../../base/if-moved.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { accountChanged, accountHeard, UNCONNECTED } from '../../../shared/account-stands';
import type { CopyNow } from '../../plug/copy';
import { cell } from '../cell';
import { createCopy } from './index';
import { worthOf } from './line';
import { lookOnly } from './look-only';
import { ALL_HERE, historyOf, NONE_YET, type Reading, type View } from './words';

/** Made up, like every account here. */
const ME = `0x${'a1'.repeat(20)}`;
const THERE = `0x${'c0'.repeat(20)}`;
const source = {
  address: THERE,
  at: '2026-12-24T12:00:00.000Z',
  steady: true,
  there: '7050',
  here: '7050',
  elsewhere: null,
  left: [
    { what: 'position', name: 'km:US500', side: 'long', size: '2', worth: '1400', why: 'not_here' },
    { what: 'order', name: '@999', side: 'buy', size: '3', worth: null, why: 'not_here' },
    { what: 'coin', name: 'PURR', side: null, size: '1200.5', worth: '4.105', why: 'not_here' },
  ],
  leftInAll: 3,
  turned: [
    { coin: 'USDH', amount: '3200', dollars: '3195.84', why: 'other_dollar' },
    { coin: 'BTC', amount: '-0.5', dollars: '-50000', why: 'loan' },
  ],
} satisfies Partial<NonNullable<View['copy']>>;
const line = [
  { at: '2026-12-20T12:00:00.000Z', worth: '5000' },
  { at: source.at, worth: '7050' },
];
const found: Reading['found'] = { ...source, history: line, dollars: '7000', positions: [], orders: [], coins: [] };
const reading: Reading = { id: '1-1', state: 'reading', ahead: 0, failure: null, byKey: false, others: [], found: null };
const done: Reading = { ...reading, state: 'done', found };
const none: View = { reading: null, stands: '1', traded: false, copy: null, refused: null };
const copy = { ...source, reading: '1-1', copiedAt: '2026-12-24T12:00:01.000Z', positions: 0, orders: 0, coins: 0, past: null };

/** Everything here is from 2026, and a date from another year is written with its year. */
beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 11, 31, 12) }));
afterEach(() => vi.useRealTimers());

/** `says`: what our service answers one after the other, the last one again and again. Null: the answer is lost. 'no': it isn't allowed. */
function page(
  says: (View | null | 'no' | 'venue_down')[],
  address: string | null = ME,
  pendingElsewhere = (_address: string, _stands: string, _paid: readonly string[]) => false,
) {
  const sent: { path: string; input: Record<string, unknown> }[] = [];
  const [changed, grew] = [vi.fn(), vi.fn()];
  const waits: number[] = [];
  const call = async ({ path }: { path: string }, input: Record<string, unknown>) => {
    sent.push({ path, input });
    const data = says.length > 1 ? says.shift() : says[0];
    if (data === 'venue_down')
      return { ok: false, reason: 'unreachable', status: 503, code: 'trade.account_copy_unavailable', message: '' };
    if (data === 'no') return { ok: false, reason: 'forbidden', message: '', status: 403 };
    return data ? { ok: true, data } : { ok: false, reason: 'unreachable', message: '' };
  };
  const part = createCopy({
    pendingElsewhere,
    api: () => ({ call }) as never,
    owner: { read: () => ({ address, unknown: false }), watch: () => () => undefined },
    changed,
    coming: (from) => void (waits.at(-1) !== from && waits.push(from)),
    grew,
    whole: (from) => [1, 7, 30].filter((days) => from <= Date.now() - days * 86_400_000).length + (from === ALL_HERE ? 1 : 0),
  });
  const seen: CopyNow[] = [];
  part.now.watch(() => {
    const one = part.now.read();
    if ('value' in one) seen.push(one.value);
  });
  return { part, sent, seen, changed, grew, waits, at: () => seen.map(({ at }) => at) };
}
const pass = (ms = 3_000) => vi.advanceTimersByTimeAsync(ms);

// Catches: a person pressing once and looking at a reading that never ends, or at trades that belong to the account from before.
it('one press reads, shows what was found, and the copy comes behind it', async () => {
  const made = { ...none, reading: done, stands: '2', copy };
  const { part, sent, seen, changed, at } = page([none, { ...none, reading }, { ...none, reading: done }, made]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  expect(at()).toEqual(['none', 'reading', 'read', 'copied']);
  expect(seen[2]).toMatchObject({ asks: null, refused: null, found: { dollars: '7000' } });
  expect(changed).toHaveBeenCalledTimes(1);
  const last = seen.at(-1);
  if (last?.at !== 'copied') throw new Error('nothing was copied');
  expect(last.made).toMatchObject({ line: '1 trade, 1 order and 1 coin left out; USDH, BTC counted as dollars' });
  expect([...last.made.left, ...last.made.turned].map(({ words }) => words)).toEqual([
    'Your US500 long isn’t here: we don’t have that market. $1,400.00 in size. Its result so far is in the dollars.',
    'Your order to buy a coin isn’t here: we don’t have that market.',
    '1,200.5 PURR aren’t here: we don’t have that coin. Worth $4.10.',
    '3,200 USDH became $3,195.84.',
    'The 0.5 BTC you owe there were paid back: $50,000.00 less in dollars.',
  ]);
  const calls = sent.length;
  await pass();
  expect(sent).toHaveLength(calls);
});

// Catches: "293 +14881 aren't here", or a prediction called a coin.
it('calls one side of a prediction market a prediction', async () => {
  const side = { what: 'coin' as const, name: '+14881', side: null, size: '293', worth: '267.6555', why: 'not_here' as const };
  const left = [{ ...side, what: 'order' as const, name: '#14881', side: 'buy' as const, size: '10', worth: null }, side];
  const { part, seen } = page([none, { ...none, reading: done, stands: '2', copy: { ...copy, left, leftInAll: 2, turned: [] } }]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  const last = seen.at(-1);
  if (last?.at !== 'copied') throw new Error('nothing was copied');
  expect([last.made.line, ...last.made.left.map(({ words }) => words)]).toEqual([
    '1 order and 1 prediction left out',
    'Your order to buy a prediction isn’t here: we don’t have that market.',
    '293 shares of a prediction aren’t here: we don’t have those markets. Worth $267.65.',
  ]);
});

// Catches: somebody's own practice trades gone because they pressed once.
it('who has traded is asked, and only their yes and their "Clear" name the account that goes', async () => {
  const asked: View = { ...none, traded: true, refused: 'has_traded', reading: done };
  const mine: View = { ...none, reading: done, stands: '2', copy };
  // They trade on the copy after the page last looked: only the service knows it when they press "Clear".
  const traded: View = { ...mine, traded: true, refused: 'has_traded' };
  const { part, sent, seen, at } = page([none, asked, mine, traded, traded, none]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  expect(at()).toEqual(['none', 'reading', 'read']);
  expect(seen.at(-1)).toMatchObject({ asks: expect.stringContaining('already traded here') });
  expect(await part.copy()).toMatchObject({ at: 'copied', asks: null });
  expect(await part.clear()).toMatchObject({ at: 'copied', asks: expect.stringContaining('takes that back too') });
  // They leave it at that. Later the same press asks again, and only the yes to that question takes their trades away.
  expect(await part.clear()).toMatchObject({ at: 'copied', asks: expect.any(String) });
  expect(await part.clear(true)).toEqual({ at: 'none' });
  expect(sent.slice(-4)).toEqual([
    { path: 'accountCopy.take', input: { owner: ME, reading: '1-1', over: '1' } },
    { path: 'accountCopy.clear', input: { owner: ME, stands: '2', evenTraded: false } },
    { path: 'accountCopy.clear', input: { owner: ME, stands: '2', evenTraded: false } },
    { path: 'accountCopy.clear', input: { owner: ME, stands: '2', evenTraded: true } },
  ]);
});

// Catches: "the copy is gone" or "here is your copy" for a press that was refused, and a copy nobody can clear any more after a mistyped address.
it('a refused press says so, and the copy that stands stays theirs to clear', async () => {
  const mine: View = { ...none, reading: done, stands: '2', copy };
  const moving: View = { ...mine, refused: 'money_on_its_way' };
  const wrong: Reading = { ...reading, id: '1-2', state: 'failed', failure: 'not_an_address' };
  const { part } = page([mine, moving, moving, 'no', mine, { ...mine, reading: wrong }]);
  await pass();
  for (const _ of [1, 2]) expect(await part.clear()).toMatchObject({ at: 'copied', refused: expect.stringContaining('on its way') });
  expect(await part.clear()).toMatchObject({ at: 'copied', refused: expect.stringContaining('Nothing has changed') });
  expect(await part.read({ address: 'nobody' })).toMatchObject({ why: 'not an address', made: { there: '7050' } });

  const kept = page([mine, 'no', mine, { ...mine, reading: null, copy: { ...copy, address: null } }]);
  await pass();
  expect(await kept.part.forget()).toMatchObject({ refused: expect.stringContaining('Nothing has changed'), made: { address: THERE } });
  expect(await kept.part.forget()).toMatchObject({ at: 'copied', refused: null, made: { address: null, trades: copy.positions } });

  const late = page([
    { ...none, traded: true, refused: 'has_traded', reading: done },
    { ...none, traded: true, refused: 'read_again' },
  ]);
  await pass();
  expect(await late.part.copy()).toMatchObject({ at: 'failed', why: 'too long ago' });
});

// Catches: "here is your copy", with the numbers of the account from before, for a press that never arrived.
it('a press that got lost says so, and of two presses the newer one counts', async () => {
  const mine: View = { ...none, reading: done, stands: '2', copy };
  const { part } = page([mine, null, mine]);
  await pass();
  expect(await part.read({ address: ME })).toMatchObject({ why: 'not sent', made: { there: '7050' } });
  const [older, newer] = [part.read({ address: ME }), part.read({ address: THERE })];
  expect(await older).toBeNull();
  expect(await newer).toMatchObject({ at: 'copied' });

  const asked: View = { ...none, traded: true, refused: 'has_traded', reading: done };
  const yes = page([asked, 'no', asked]);
  await pass();
  expect(await yes.part.copy()).toMatchObject({ at: 'read', asks: expect.any(String), refused: expect.stringContaining('own server') });
});

// Catches: "Try again" for a "Clear" that was pressed in the seconds in which our service started anew, and a copy that stood there still.
it('one press is enough while our service is away for some seconds, and it says that it goes on', async () => {
  const mine: View = { ...none, reading: done, stands: '2', copy };
  const { part, sent, seen, changed } = page([mine, null, null, null, null, null, mine, none]);
  await pass();
  const cleared = part.clear();
  await pass(1_500);
  expect(seen.at(-1)).toMatchObject({ at: 'copied', made: { address: THERE }, refused: expect.stringContaining('keep trying') });
  await pass();
  expect(await cleared).toEqual({ at: 'none' });
  expect(seen.at(-1)).toEqual({ at: 'none' });
  expect(changed).toHaveBeenCalledTimes(1);
  // each of them names the copy that it is about, so none can take another one away
  const clears = sent.filter(({ path }) => path === 'accountCopy.clear');
  expect(clears).toEqual(
    Array.from({ length: 4 }, () => ({ path: 'accountCopy.clear', input: { owner: ME, stands: '2', evenTraded: false } })),
  );

  // it had arrived, and only the answer was lost
  const once = page([mine, null, none]);
  await pass();
  expect(await once.part.clear()).toEqual({ at: 'none' });
  expect(once.sent.filter(({ path }) => path === 'accountCopy.clear')).toHaveLength(1);

  // the yes to a copy goes on as well, for the same reading
  const asked: View = { ...none, traded: true, refused: 'has_traded', reading: done };
  const yes = page([asked, null, asked, mine]);
  await pass();
  expect(await yes.part.copy()).toMatchObject({ at: 'copied', refused: null });
  const takes = yes.sent.filter(({ path }) => path === 'accountCopy.take');
  expect(takes.map(({ input }) => input)).toEqual([1, 2].map(() => ({ owner: ME, reading: '1-1', over: '1' })));
});

// Catches: "Nothing has changed here" from a page that never got an answer, a press that goes on for ever, and a copy with no "Clear" left.
it('while our service stays away it says that nobody knows, and the next press still counts', async () => {
  const mine: View = { ...none, reading: done, stands: '2', copy };
  const says: (View | null)[] = [mine, null];
  const { part, sent, waits } = page(says);
  await pass();
  const cleared = part.clear();
  await pass(60_000);
  expect(await cleared).toMatchObject({ at: 'copied', refused: expect.stringContaining('don’t know whether that worked') });
  expect(waits.at(-1)).toBe(ALL_HERE);
  const calls = sent.length;
  await pass(60_000);
  expect(sent).toHaveLength(calls);
  says.splice(0, 1, none);
  expect(await part.clear()).toEqual({ at: 'none' });
});

// Catches: "this account is empty" for an answer that never came, or a second copy because the first answer was lost.
it('a lost answer is looked up and never sent again, and it is never "empty"', async () => {
  const { part, sent, at } = page([none, null, { ...none, reading: done, stands: '2', copy }]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  expect(at()).toEqual(['none', 'reading', 'copied']);
  expect(sent.map(({ path }) => path)).toEqual(['accountCopy.get', 'accountCopy.read', 'accountCopy.get']);

  const away = page([none, null]);
  await pass();
  void away.part.read({ address: THERE });
  await pass(5_000);
  expect(away.seen.at(-1)).toMatchObject({ at: 'failed', why: 'not sent' });

  const empty: Reading = { ...reading, state: 'failed', failure: 'nothing_there', others: [{ name: 'second', address: ME }] };
  const said = page([none, { ...none, reading: empty }]);
  await pass();
  void said.part.read({ address: THERE });
  await pass();
  expect(said.seen.at(-1)).toMatchObject({ why: 'nothing there', words: expect.stringContaining('1 other account') });
});

// Catches: Activity without somebody's old trades until they open the page again, or a page that asks for them for ever.
it('the past comes behind the copy, and once it is there everything is read again', async () => {
  const coming = { state: 'coming' as const, trades: 0, tradesFrom: null, fundingFrom: null, older: false, left: 0 };
  const here = { ...coming, state: 'here' as const, trades: 1612, tradesFrom: '2026-10-29T12:00:00.000Z', left: 3 };
  const made = (past: NonNullable<View['copy']>['past']): View => ({ ...none, reading: done, stands: '2', copy: { ...copy, past } });
  const { part, sent, seen, changed, waits } = page([
    none,
    { ...made(coming), reading: done },
    { ...made(coming), reading: null },
    { ...made(here), reading: null },
  ]);
  await pass();
  expect(await part.read({ address: THERE })).toMatchObject({ made: { past: { state: 'coming' } } });
  await pass(30_000);
  expect(seen.at(-1)).toMatchObject({
    found: { history: { points: [{ v: 5000 }, { v: 7050 }] } },
    made: { past: { trades: 1612, words: '1,612 past trades came along, from 29 Oct on. 3 in markets we don’t have yet didn’t.' } },
  });
  expect(changed).toHaveBeenCalledTimes(2);
  expect(sent).toHaveLength(4);
  // meanwhile nobody can say what the last 24 hours brought
  expect(waits).toEqual([ALL_HERE, NONE_YET, ALL_HERE]);
});

// Catches: the first screen of a copy that waits for years of funding, or those years never read again (seen on the beta, 25 Dec 2026).
it('the last days are there with the copy, and the oldest funding is read alone once it came', async () => {
  vi.setSystemTime('2026-12-24T12:00:02.000Z');
  const from = '2026-12-17T12:00:00.000Z';
  const here = { state: 'here' as const, trades: 1612, tradesFrom: null, fundingFrom: from, older: true, left: 0 };
  const made = (past: NonNullable<View['copy']>['past']): View => ({ ...none, reading: done, stands: '2', copy: { ...copy, past } });
  const { part, sent, seen, changed, grew, waits } = page([
    none,
    made(here),
    made({ ...here, fundingFrom: '2026-11-17T12:00:00.000Z' }),
    made({ ...here, fundingFrom: '2026-10-17T12:00:00.000Z', older: false }),
  ]);
  await pass();
  expect(await part.read({ address: THERE })).toMatchObject({
    made: { past: { state: 'here', older: true, words: '1,612 past trades came along. Its older funding is still being read.' } },
  });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(waits).toEqual([ALL_HERE, Date.parse(from)]);
  await pass(30_000);
  expect(seen.at(-1)).toMatchObject({ made: { past: { older: false, words: '1,612 past trades came along.' } } });
  expect(waits.at(-1)).toBe(ALL_HERE);
  // nothing that stood there is thrown away for a whole month and then for the rest, and once it is there nobody asks again
  expect([changed.mock.calls.length, grew.mock.calls.length, sent.length]).toEqual([1, 2, 4]);
});

// Catches: a week that is told only once the funding of a whole year is there, or a list that is read again for every hour that came.
it('a week is whole as soon as its funding is there, and the page reads that list again only when another one is', async () => {
  vi.setSystemTime('2026-12-24T12:00:02.000Z');
  const since = (day: string, older = true) => ({
    ...none,
    reading: done,
    stands: '2',
    copy: {
      ...copy,
      past: { state: 'here' as const, trades: 9, tradesFrom: null, fundingFrom: `2026-${day}T00:00:00.000Z`, older, left: 0 },
    },
  });
  const { part, changed, grew, waits } = page([
    none,
    since('12-22'),
    ...['12-20', '12-18', '12-16', '12-10', '11-30', '11-20', '11-10'].map((day) => since(day)),
    since('10-20', false),
  ]);
  await pass();
  await part.read({ address: THERE });
  await pass(30_000);
  expect(waits).toEqual([ALL_HERE, ...['12-22', '12-16', '11-20'].map((day) => Date.parse(`2026-${day}T00:00:00Z`)), ALL_HERE]);
  expect([changed.mock.calls.length, grew.mock.calls.length]).toEqual([1, 3]);
});

// Catches: an account that waits for a yes without its line, because the exchange gave it a few seconds after the rest and nobody asked again.
it('a late line joins a pending read, including a borrowed one, and requests stop on arrival', async () => {
  const asked = (more: Partial<NonNullable<Reading['found']>>): View => ({
    ...none,
    traded: true,
    refused: 'has_traded',
    reading: { ...done, found: { ...found!, ...more } },
  });
  const { part, sent, seen, changed } = page([none, asked({ history: null }), asked({ history: null }), asked({})]);
  await pass();
  void part.read({ address: THERE });
  await pass(250);
  expect(seen.at(-1)).toMatchObject({ at: 'read', found: { history: null }, asks: expect.any(String) });
  await pass(4_000);
  expect(seen.at(-1)).toMatchObject({ at: 'read', found: { history: { points: [{ v: 5000 }, { v: 7050 }] } }, asks: expect.any(String) });
  const calls = sent.length;
  await pass(10_000);
  expect(sent).toHaveLength(calls);
  expect(changed).not.toHaveBeenCalled();
  const other = page([none, asked({ address: null, history: null }), asked({ address: null })]);
  await pass();
  void other.part.read({ book: '1' });
  await pass(10_000);
  expect(other.seen.at(-1)).toMatchObject({ at: 'read', found: { address: null, history: { points: [{ v: 5000 }, { v: 7050 }] } } });
  expect(other.sent).toHaveLength(3);
});

it('a return to a borrowed copy gets its chart even when the reading has expired', async () => {
  const returned = page([{ ...none, copy: { ...copy, address: null }, chart: line }]);
  await pass();
  expect(returned.seen.at(-1)).toMatchObject({
    at: 'copied',
    made: { chart: { points: [{ v: 5000 }, { v: 7050 }] } },
    found: null,
  });
});

it('the public line may follow an automatically copied book and never survives forgetting it', async () => {
  const book = (history: typeof line | null): View => ({
    ...none,
    stands: '2',
    copy: { ...copy, address: null },
    reading: { ...done, found: { ...found!, address: null, history } },
  });
  const other = page([none, book(null), book(line), { ...book(null), reading: null }]);
  await pass();
  void other.part.read({ book: '1' });
  await pass(4_000);
  expect(other.seen.at(-1)).toMatchObject({ at: 'copied', found: { address: null, history: { points: [{ v: 5000 }, { v: 7050 }] } } });
  expect(other.sent).toHaveLength(3);
  expect(await other.part.forget()).toMatchObject({ at: 'copied', found: null });
});

// Catches: a line drawn across a time nobody knows, or an account's whole life called its last week.
it('an account that was only read has its own line, with what is in it', () => {
  const day = (ago: number, worth: string) => ({ at: new Date(Date.parse(source.at) - ago * 86_400_000).toISOString(), worth });
  const history = [day(60, '0'), day(40, '900.5'), day(8, '7000'), day(3, '7100'), day(0, '7050')];
  const others = [{ name: 'second', address: ME }];
  const read = historyOf({ found: { ...found!, elsewhere: '120', history }, others })!;
  expect(read.words).toBe('Deposits and withdrawals affect this line. Includes vaults and staking. Excludes other accounts.');
  expect(historyOf({ found: { ...found!, elsewhere: '0', history }, others })?.words).toBe(
    'Deposits and withdrawals affect this line. Excludes other accounts.',
  );
  expect(read.points.map(({ v, gap }) => [v, gap ?? false])).toEqual([
    [0, false],
    [900.5, true],
    [7000, true],
    [7100, false],
    [7050, false],
  ]);
  const worth = worthOf({ history: read, at: Date.parse(source.at) });
  expect(worth('1W', 'everything').read()).toMatchObject({ is: 'known', value: [{ v: 7000 }, { v: 7100 }, { v: 7050 }] });
  expect(worth('ALL', 'everything')).toBe(worth('ALL', 'everything'));
  expect(worthOf({ history: null, at: 0 })('ALL', 'everything').read()).toMatchObject({ is: 'unknown' });
});

// A null price from the copy means the position cannot liquidate on its own. Unknown margin must not stand in for it.
it('keeps a known absence of a liquidation price distinct from missing margin data on a read', async () => {
  const { part, seen } = page([none, { ...none, reading }, { ...none, reading: done, traded: true, refused: 'has_traded' }]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  const state = seen.find((s) => s.at === 'read');
  if (!state || state.at !== 'read') throw new Error('no account read');
  const view = part.view({} as never, {
    ...state.found,
    left: [],
    leftInAll: 0,
    turned: [],
    trades: [
      {
        market: 'SOL-PERP',
        side: 'long',
        entry: '100',
        size: '10',
        value: '1000',
        leverage: '2',
        isolated: false,
        margin: '500',
        result: '0',
        liquidation: null,
      },
    ],
  });
  const move = view.whatIf({ 'SOL-PERP': '98' });
  expect(move.change).toBe('-20');
  expect(move.unsure).toBeUndefined();
  expect(move.positions[0]?.ends).toBeNull();
});

// Catches: "Your BTC long is open" on the read and "has no stop" on its copy a second later, because of an order that was left out in another market.
it('only an order that was left out on the trade’s own coin could be its stop', async () => {
  const { part, seen } = page([none, { ...none, reading }, { ...none, reading: done, traded: true, refused: 'has_traded' }]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  const state = seen.find((s) => s.at === 'read');
  if (!state || state.at !== 'read') throw new Error('no account read');
  const { found } = state;
  const about = { side: 'long', entry: '100', size: '10', value: '1000', leverage: '2', isolated: false } as const;
  const trade = { ...about, margin: '500', result: '0', liquidation: null };
  const left = (name: string) => [{ what: 'order' as const, name, worth: null, words: '' }];
  const guards = (more: Partial<typeof found>) => {
    const trades = ['BTC-PERP', 'SOL-PERP'].map((market) => ({ ...trade, market }));
    const now = part.view({} as never, { ...found, trades, orders: [], left: [], leftInAll: 0, ...more }).positions.read();
    return now.is === 'known' ? now.value.map((one) => one.guardsRead) : null;
  };
  expect(guards({ left: left('a coin'), leftInAll: 1 })).toEqual(['known', 'known']);
  expect(guards({ left: left('SOL'), leftInAll: 1 })).toEqual(['known', 'unknown']);
  // more was left out than is named, so it could be any of them
  expect(guards({ leftInAll: 1 })).toEqual(['unknown', 'unknown']);
});

// Catches: "Your BTC long has no stop loss" about an account with more than a hundred orders, whose stop is among those nobody was told of (#19580).
it('of an account whose orders were named only in part, no trade is said to have no stop, and the page says why', async () => {
  const about = { side: 'long', entry: '100', size: '10', value: '1000', leverage: 2, isolated: false } as const;
  const waiting = { symbol: 'BTC-PERP', side: 'buy', kind: 'limit', trigger: null, price: '50', limit: true, size: '1' } as const;
  const rest = { closesOnly: false, placedAt: source.at, behind: null } as const;
  const whole = {
    ...found,
    left: [],
    leftInAll: 0,
    turned: [],
    positions: [{ ...about, symbol: 'BTC-PERP', margin: '500', result: '0', liquidation: null }],
    orders: Array.from({ length: 100 }, (_, i) => ({ ...waiting, ...rest, id: String(i) })),
  };
  const told = async (one: typeof whole & { ordersCut?: true }) => {
    const read = { ...none, reading: { ...done, found: one }, traded: true, refused: 'has_traded' as const };
    const { part, seen } = page([none, { ...none, reading }, read]);
    await pass();
    void part.read({ address: THERE });
    await pass();
    const state = seen.find((s) => s.at === 'read');
    if (state?.at !== 'read') throw new Error('no account read');
    const desk = lookOnly({} as never, state.found, { mayRead: () => false });
    const dangers = desk.dangers.read();
    return { why: state.found.ordersCut, words: 'value' in dangers ? dangers.value.map(({ words }) => words) : null };
  };
  expect(await told({ ...whole, ordersCut: true })).toEqual({
    why: expect.stringContaining('more waiting orders than Hyperliquid names'),
    words: ['BTC: its stop loss couldn’t be read.'],
  });
  expect(await told(whole)).toEqual({ why: null, words: ['BTC has no stop loss.'] });
});

// An account with a sale resting above the mark keeps only the move up to its sale price for the part sold.
it('carries the read account’s resting sale into a price scenario before the copy', async () => {
  const { part, seen } = page([none, { ...none, reading }, { ...none, reading: done, traded: true, refused: 'has_traded' }]);
  await pass();
  void part.read({ address: THERE });
  await pass();
  const state = seen.find((s) => s.at === 'read');
  if (!state || state.at !== 'read') throw new Error('no account read');
  const view = part.view({} as never, {
    ...state.found,
    trades: [],
    coins: [{ coin: 'SOL', size: '3', worth: '300' }],
    orders: [
      {
        id: 'order',
        market: 'SOL-USDC',
        side: 'sell',
        kind: 'limit',
        trigger: null,
        price: '105',
        size: '2',
        closesOnly: false,
        placed: state.found.at,
        behind: null,
      },
    ],
  });
  const orders = view.orders.read(),
    holdings = view.holdings.read();
  if (orders.is !== 'known' || holdings.is !== 'known') throw new Error('missing read orders or holdings');
  const coins = withWaits(
    holdings.value,
    resting(orders.value),
    [],
    (market) => (market === 'SOL-USDC' ? 'SOL' : null),
    () => null,
  );
  expect(ifMoved(view.whatIf, [], coins, '0.10').change).toBe('20');
});

// Catches: no total at all until the page is loaded again, because one answer got lost while it was opened. The total waits for `which`.
it('asks on until it is known whether a copy stands, and says so with the account it means', async () => {
  const { part } = page([null, null, { ...none, stands: '2', copy, paidElsewhere: ['7:0xab:0'] }]);
  const stop = part.which.watch(() => undefined);
  await pass(1_000);
  expect(part.which.read().is).toBe('unknown');
  await pass(15_000);
  expect(part.which.read()).toMatchObject({ is: 'known', value: { account: '2', copy: true, paidElsewhere: ['7:0xab:0'] } });
  stop();
});

// Catches: a brief venue outage at page load hiding the total for five minutes.
it('gets the account at five seconds when the venue comes back after three', async () => {
  const answers: (View | 'venue_down')[] = ['venue_down'];
  const { part, sent } = page(answers);
  await pass(3_000);
  answers[0] = { ...none, stands: '2', copy };
  await pass(1_999);
  expect(part.which.read().is).toBe('unknown');
  expect(sent).toHaveLength(1);
  await pass(1);
  expect(part.which.read()).toMatchObject({ is: 'known', value: { account: '2', copy: true } });
});

// Catches: every open room asking for a copy every five seconds even where the venue offers none.
it('doubles the wait between lost answers up to five minutes', async () => {
  const { sent } = page(['venue_down']);
  for (const [i, delay] of [5, 10, 20, 40, 80, 160, 300, 300].entries()) {
    await pass(delay * 1_000 - 1);
    expect(sent).toHaveLength(i + 1);
    await pass(1);
    expect(sent).toHaveLength(i + 2);
  }
});

it('a good answer starts the wait over if the next read is lost', async () => {
  const { sent } = page(['venue_down', 'venue_down', { ...none, reading }, 'venue_down', none]);
  await pass(20_299);
  expect(sent).toHaveLength(4);
  await pass(1);
  expect(sent).toHaveLength(5);
});

it('a press asks immediately and starts the retries again at five seconds', async () => {
  const { part, sent } = page(['venue_down']);
  await pass(35_000);
  expect(sent).toHaveLength(4);
  await part.read({ address: THERE });
  expect(sent.slice(4).map(({ path }) => path)).toEqual(['accountCopy.read', 'accountCopy.get']);
  await pass(4_999);
  expect(sent).toHaveLength(6);
  await pass(1);
  expect(sent).toHaveLength(7);
  await pass(595_000);
  expect(sent.slice(6).map(({ path }) => path)).toEqual(Array(6).fill('accountCopy.get'));
});

it('a wallet change or sign-out starts afresh, and an account change still tolerates five lost answers', async () => {
  const address = `0x${'b2'.repeat(20)}`;
  const owner = cell<string>({ is: 'known', value: ME, at: 0 });
  const call = vi.fn(async ({ path }: { path: string }, _input: unknown) =>
    path === 'accountCopy.read'
      ? { ok: true, data: { ...none, reading: done, stands: '2', copy } }
      : { ok: false, reason: 'unreachable', status: 503, code: 'trade.account_copy_unavailable', message: '' },
  );
  const part = createCopy({
    api: () => ({ call }) as never,
    owner: {
      read: () => {
        const one = owner.read();
        return { address: 'value' in one ? one.value : null, unknown: false };
      },
      watch: owner.watch,
    },
    changed: vi.fn(),
    coming: vi.fn(),
    grew: vi.fn(),
    whole: () => 0,
  });
  const stop = part.which.watch(() => undefined);
  await pass(15_000);
  owner.set({ is: 'known', value: address, at: Date.now() });
  await pass(0);
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'accountCopy.get' }), { owner: address });
  await pass(5_000);
  expect(call).toHaveBeenCalledTimes(5);
  owner.set({ is: 'loading' });
  expect(part.which.read().is).toBe('loading');
  owner.set({ is: 'known', value: address, at: Date.now() });
  await pass(0);
  expect(call).toHaveBeenCalledTimes(6);
  accountHeard(address, { venueId: 'sim', account: '1', asOf: new Date().toISOString() });
  accountChanged(address, '9');
  await pass(1_199);
  expect(part.which.read().is).toBe('loading');
  await pass(1);
  expect(call).toHaveBeenCalledTimes(11);
  expect(part.which.read().is).toBe('unknown');
  expect(await part.read({ address: THERE })).toMatchObject({ at: 'copied' });
  expect(part.which.read()).toMatchObject({ is: 'known', value: { account: '2', copy: true } });
  await pass(300_000);
  expect(call).toHaveBeenCalledTimes(12);
  stop();
});

// Catches: a yes still on the screen taking a later reading or clearing another copy.
it.each(['copy', 'clear'] as const)('one yes to %s belongs only to the question it answered', async (how) => {
  const asks: View = { ...none, traded: true, refused: 'has_traded', reading: done };
  const made: View = { ...asks, stands: '2', copy };
  const taking = how === 'copy';
  const original = taking ? asks : made;
  // Identical displayed amounts, address and time. Only the service knows this is a different reading or account.
  const newer = taking ? { ...asks, reading: { ...done, id: '1-2' } } : { ...made, stands: '3' };
  const { part, sent } = page([taking ? none : made, original, newer, taking ? made : none]);
  await pass();
  async function question() {
    const start = askTrades(part);
    if (start.to !== 'ask') throw new Error('missing address form');
    const read = taking ? start.ask.done({ address: THERE }) : takeBack(part, 'window');
    if (!('to' in read) || read.to !== 'work') throw new Error('missing request');
    const result = await read.run();
    if (result.to !== 'ask') throw new Error('missing confirmation');
    return async () => {
      const yes = result.ask.done({});
      return 'to' in yes && yes.to === 'work' ? yes.run() : yes;
    };
  }
  const previous = await question(),
    current = await question();
  const count = sent.length;
  expect(await previous()).toMatchObject({ to: 'told', good: false });
  expect(sent).toHaveLength(count);
  await current();
  expect(sent).toHaveLength(count + 1);
  expect(sent.at(-1)?.input).toMatchObject(taking ? { reading: '1-2', over: '1' } : { stands: '3', evenTraded: true });
});

// Catches: the GET that supplies history does not repeat the refusal sent in response to Clear.
it('keeps the same Clear question when only the chart arrives', async () => {
  const made = { ...none, copy, stands: '2', traded: true, reading: done };
  const { part, sent, seen } = page([
    made,
    { ...made, refused: 'has_traded', reading: { ...done, found: { ...found!, history: null } } },
    made,
    none,
  ]);
  await pass();
  const clear = takeBack(part, 'window');
  if (clear.to !== 'work') throw new Error('missing clear');
  const question = await clear.run();
  if (question.to !== 'ask') throw new Error('missing confirmation');
  await pass();
  expect(seen.at(-1)).toMatchObject({ at: 'copied', asks: expect.any(String), found: { history: expect.anything() } });
  const yes = question.ask.done({});
  if (!('to' in yes) || yes.to !== 'work') throw new Error('missing answer');
  await yes.run();
  expect(sent.at(-1)?.input).toMatchObject({ stands: '2', evenTraded: true });
});

it('refreshes a payment into a saved account until it is listed, without another action or reload', async () => {
  const next = { ...none, stands: '2', paidElsewhere: [] };
  const receipt = '7:0xab:0';
  const { part, sent } = page(
    [next, next, { ...next, paidElsewhere: [receipt] }],
    ME,
    (address, stands, paid) => address === ME && stands === '2' && !paid.includes(receipt),
  );
  await pass(4100);
  expect(part.which.read()).toMatchObject({ is: 'known', value: { account: '2', paidElsewhere: [receipt] } });
  await pass(12000);
  expect(sent).toHaveLength(3);
  expect(new Set(sent.map((x) => x.path)).size).toBe(1);
});

// Catches: "Whether this is a copied account can’t be read right now", asked again for ever, for a wallet that was never connected for trading: nothing of
// an account can stand there, copied or not (#21397). And after it was connected, a copy that is only heard of minutes later.
it('knows that no copy stands where the wallet isn’t connected for trading, and asks at once when it is', async () => {
  const mine = `0x${'d4'.repeat(20)}`;
  let isConnected = false;
  const call = vi.fn(async () =>
    isConnected
      ? { ok: true, data: { ...none, stands: '2', reading: done, copy } }
      : {
          ok: false,
          reason: 'refused',
          status: 412,
          code: UNCONNECTED,
          message: 'This wallet is not connected to your account. Connect it first.',
        },
  );
  const part = createCopy({
    api: () => ({ call }) as never,
    owner: { read: () => ({ address: mine, unknown: false }), watch: () => () => undefined },
    changed: vi.fn(),
    coming: vi.fn(),
    grew: vi.fn(),
    whole: () => 0,
  });
  part.which.watch(() => undefined);
  await pass(400_000);
  expect(part.which.read()).toMatchObject({ is: 'known', value: null });
  isConnected = true;
  accountHeard(mine, { venueId: 'sim', account: '2', asOf: new Date().toISOString() });
  await pass(0);
  expect(part.which.read()).toMatchObject({ is: 'known', value: { account: '2', copy: true } });
});

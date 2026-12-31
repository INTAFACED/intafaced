/** What stands between a tested idea and money that moves by itself: who may start, with which limits, and how it is said to do. */
import { describe, expect, it } from 'vitest';
import type { LabResult, LabRow, LabTest, LabTrade } from '../../../plug/lab.ts';
import type { AloneNow, AloneRun } from '../../../plug/alone.ts';
import type { Known } from '../../../plug.ts';
import type { Rules } from '../../../plug/rest.ts';
import type { FromTrading } from '../../../plug/spend.ts';
import { add, cmp, round } from '../../../base/dec.ts';
import { opensAt } from '../../../base/reviews.ts';
import {
  againWith,
  againWords,
  askOf,
  besideWords,
  bigWords,
  dayOver,
  didOf,
  goesNext,
  goesOf,
  goesOn,
  haveWords,
  headOf,
  heldWords,
  isFar,
  keptOf,
  knowOf,
  laneOf,
  lossOf,
  madeOf,
  meanOf,
  missingIn,
  noLane,
  paySays,
  stillPays,
  picksFor,
  roomWords,
  signWords,
  type Around,
  type Form,
  type Room,
  whyNot,
  wrongIn,
} from './words.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const TEST = partial<LabTest>({
  id: 't',
  coin: 'BTC',
  name: 'Buy the dip',
  step: '1h',
  madeUp: false,
  asRun: { stop: '4', target: null, open: [], each: '1000' },
  rates: { fee: '4.5', app: '2.5', spread: '1', slips: '1', lateMs: 1000 },
});
const GOOD = partial<LabResult>({
  net: '12.5',
  trades: 40,
  trust: { verdict: 'nothing_against_it', says: '', checks: [], luckIn100: 3, realCosts: true },
});
const ROOM: Room = { mostEach: '5000', least: '10', leaves: '900', lies: [], times: 40 };
const form = (money: string, each: string, day: string, total: string, agreed: Partial<Form> = {}): Form => ({
  id: 'r',
  typed: { money, each, day, total },
  candle: false,
  knows: false,
  bigger: null,
  ...agreed,
});
const RIGHT = ['500', '200', '20', '100'] as const;

describe('its test, with their amounts', () => {
  // Catches: "would have run to its end" said about limits that its own test would have hit, so somebody signs limits that end it on a normal day.
  it('ends at the first trade that uses up a limit, and a new day begins at nothing', () => {
    const day = 86_400_000,
      trade = (outAt: number, percent: string) => partial<LabTrade>({ outAt, percent }),
      with_ = (...list: LabTrade[]) => againWith(list, { each: '200', day: '20', total: '50' });
    // Nine dollars lost at the end of one day and twelve at the start of the next are no bad day.
    expect(with_(trade(day - 1, '-4.5'), trade(day, '-6')).stopped).toBeNull();
    expect(with_(trade(1, '-4.5'), trade(2, '-6')).stopped).toEqual({ n: 2, at: 2, by: 'day' });
    const all = with_(trade(0, '-9'), trade(day, '-9'), trade(2 * day, '-7'), trade(3 * day, '30'));
    expect(all.stopped).toEqual({ n: 3, at: 2 * day, by: 'total' });
    expect(againWords(all)).toContain('stopped on 3 Jan, after 3 of 4 trades, at about −$50');
  });
});

describe('who may start', () => {
  // Catches: a test on made-up prices, or one that left a cost out, offered as something to trade with.
  it('nothing whose test says nothing about a real trade', () => {
    expect(whyNot(TEST, GOOD)).toBeNull();
    const unreal = { ...GOOD, trust: { ...GOOD.trust!, realCosts: false } },
      broken = { ...GOOD, trust: { ...GOOD.trust!, verdict: 'broken' as const } };
    for (const no of [
      whyNot(TEST, { ...GOOD, trust: null }),
      whyNot(TEST, { ...GOOD, trades: 0 }),
      whyNot(TEST, unreal),
      whyNot(TEST, broken),
      whyNot({ ...TEST, madeUp: true }, GOOD),
      whyNot({ ...TEST, asRun: null }, GOOD),
    ])
      expect(no).not.toBeNull();
  });
  // Catches: an idea that lost, failed its final check or may be luck, trading without somebody having said yes to just that.
  it('what the lab holds something against only after a yes to that', () => {
    const final = partial<LabRow>({ kind: 'final', state: 'done', netPercent: '-1.2' }),
      luck = { ...GOOD, trust: { ...GOOD.trust!, verdict: 'maybe_luck' as const } };
    expect(knowOf(GOOD, [])).toBeNull();
    for (const know of [
      knowOf({ ...GOOD, net: '-0.01' }, []),
      knowOf({ ...GOOD, net: '0' }, []),
      knowOf(GOOD, [final]),
      knowOf(luck, []),
      knowOf({ ...GOOD, trust: null }, []),
    ]) {
      expect(know).not.toBeNull();
      expect(askOf(form(...RIGHT), TEST, ROOM, know)).toBeNull();
      // The service starts nothing before it hears which verdict the yes was for.
      expect(askOf(form(...RIGHT, { knows: true }), TEST, ROOM, know)).toMatchObject({ accepts: know!.verdict });
    }
    expect(knowOf(luck, [])?.verdict).toBe('maybe_luck');
  });
});
describe('trades far larger than those of its test', () => {
  // Catches: trades fifty times as large that start without a word, or a question about amounts that are close to the tested ones.
  it('are asked about, in dollars and against the money', () => {
    const tested = { money: '1000', each: '100' };
    for (const [money, each, far] of [
      ['1000', '100', false],
      ['1000', '200', false],
      ['2000', '200', false],
      ['1000', '200.01', true],
      ['400', '90', true],
      ['5000', '5000', true],
    ] as const)
      expect([each, money, isFar({ money, each }, tested)]).toEqual([each, money, far]);
    expect(isFar({ money: '5000', each: '5000' }, { money: '1000', each: null })).toBe(false);
    expect(bigWords({ money: '5000', each: '5000' }, tested)).toBe(
      'One trade would be $5,000.00 of $5,000.00. In its test it was $100 of $1,000, so the test says little about trades that large.',
    );
  });
  // Catches: a yes to one size that goes along with another one.
  it('are signed only with a yes to exactly these amounts', () => {
    const at = (money: string, each: string, bigger: string | null) =>
      askOf(form(money, each, '20', '100', { bigger }), TEST, ROOM, null)?.bigger;
    expect(at('500', '200', null)).toBe(false);
    expect(at('500', '200', '200/500')).toBe(true);
    expect(at('500', '201', '200/500')).toBe(false);
    expect(missingIn(form(...RIGHT), TEST, null, ROOM, true)).toBe('Say that you want trades that large.');
  });
});
describe('its limits', () => {
  // Catches: a button that can't be pressed, on a phone, with its reason several fields higher and out of sight.
  it('says beside the button which amount can’t be that, and why', () => {
    const said = (room: Room, ...typed: Parameters<typeof form>): string | null => missingIn(form(...typed), TEST, null, room);
    expect(said(ROOM, ...RIGHT)).toBeNull();
    expect(said({ ...ROOM, leaves: '449.5' }, ...RIGHT)).toBe('Change “It gets” first. You have $449.50 free.');
    // Of several the first one on the page, and an empty one before any wrong one.
    expect(said({ ...ROOM, leaves: '449.5' }, '500', '200', '20', '500')).toBe('Change “It gets” first. You have $449.50 free.');
    expect(said(ROOM, '500', '200', '20', '500')).toBe('Change “Stop after losing in all” first. Less than the $500.00 it gets.');
    expect(said({ ...ROOM, leaves: '449.5' }, '500', '200', '20', '')).toBe('Still missing: its limit in all.');
  });
  // Catches: "You have $300.00 free." to $1,100, although $1,000 lies in the account it takes over and only $100 more goes in (#21034).
  it('holds only what really goes in against what is free', () => {
    const wrong = (money: string, lies: Room['lies'], leaves: string | null = '300'): string | undefined =>
      wrongIn(form(money, '200', '20', '100'), TEST, { ...ROOM, leaves, lies }).money;
    expect(wrong('1100', ['1000'])).toBeUndefined();
    expect(wrong('1300', ['1000'])).toBeUndefined();
    expect(askOf(form('1100', '200', '20', '100'), TEST, { ...ROOM, leaves: '300', lies: ['1000'] }, null)).toMatchObject({
      money: '1100',
    });
    expect(wrong('1300.01', ['1000'])).toBe(
      '$1,000.00 is in its account from an earlier idea, so $300.01 more has to go in. You have $300.00 free.',
    );
    // The fullest one that holds no more than this, as our service takes it.
    expect(wrong('1100', ['20', '1000', '1100.01'])).toBeUndefined();
    expect(wrong('900', ['20', '1000'])).toBe(
      '$20.00 is in its account from an earlier idea, so $880.00 more has to go in. You have $300.00 free.',
    );
    // Less than lies there opens a new account, and all of it has to be free.
    expect(wrong('500', ['1000'])).toBe('You have $300.00 free. From $1,000.00 on, what an earlier idea left counts too.');
    // A first start, and one where nobody can say what lies there, are judged by the whole amount.
    for (const lies of [[], ['0'], ['0.004'], null, [null], ['1000', null]]) {
      expect(wrong('300', lies)).toBeUndefined();
      expect(wrong('1100', lies)).toBe('You have $300.00 free.');
    }
    expect(wrong('1100', ['1000'], null)).toBeUndefined();
    // All of it lies there, or all but what the exchange can't move.
    expect(wrong('1000', ['1000'], '0')).toBeUndefined();
    expect(wrong('1000', ['999.9999995'], '0')).toBeUndefined();
    // By a fraction of a cent, and the two amounts still never read as if it were enough.
    expect(wrong('1000', ['699.995'], '300')).toBe(
      '$699.99 is in its account from an earlier idea, so $300.01 more has to go in. You have $300.00 free.',
    );
  });
  // Catches: a thumb offered nothing but shares of the free money, or nothing at all, by somebody whose money lies in the account of an idea that ended.
  it('offers what an earlier idea left, and says from which amount on it counts', () => {
    const picks = (leaves: string, lies: Room['lies']): string[] =>
      picksFor('money', form('', '', '', ''), TEST, { ...ROOM, leaves, lies }, { money: '1000', each: null }).map(
        (one) => `${one.name} ${one.value}`,
      );
    expect(picks('300', [])).toEqual(['A tenth 30', 'A quarter 75', 'Half 150']);
    expect(picks('300', [null, '1000'])).toEqual(picks('300', []));
    expect(picks('300', ['20', '998.401'])).toEqual([...picks('300', []), 'What an earlier idea left 998.41']);
    expect(picks('0', ['1000'])).toEqual(['What an earlier idea left 1000']);
    // The same amount under two names would light up twice.
    expect(picks('300', ['150'])).toEqual(['A tenth 30', 'A quarter 75', 'What an earlier idea left 150']);
    expect(haveWords({ leaves: '300', lies: ['998.401'] })).toBe(
      'You have $300.00 free. From $998.41 on, what an earlier idea left counts too.',
    );
    for (const lies of [[], ['0'], null, [null]]) expect(haveWords({ leaves: '300', lies })).toBe('You have $300.00 free.');
    expect(haveWords({ leaves: null, lies: ['1000'] })).toBe('');
  });
  // Catches: "You have $0.00 free." beside a buy sheet that says $4,104, with no word on the open trade that holds it or on what helps (#21113).
  it('says what holds the money that can’t go in, and what to do about it', () => {
    const told = (some: Partial<FromTrading>): Known<FromTrading> => ({ is: 'known', at: 1, value: partial<FromTrading>(some) }),
      missing = told({ held: 'missing', words: 'Your BTC trade has no auto-sell; a 10% drop would cost $120.' }),
      btc = { name: 'BTC', side: 'long' } as const,
      eth = { name: 'ETH', side: 'short' } as const,
      around = { free: '4104.009', open: 1, bare: [btc], told: missing },
      says = (more: Partial<Around>, leaves: string | null = '0'): string | null => heldWords(leaves, { ...around, ...more });
    expect(says({})).toBe('None of your $4,104.00 can go to it while your BTC trade has no auto-sell. Set one on that trade first.');
    expect(says({ bare: [eth] })).toContain('while your ETH trade has no auto-close.');
    expect(says({ open: 2, bare: [btc, eth] })).toBe(
      'None of your $4,104.00 can go to it while 2 of your trades have no auto-sell or auto-close: BTC, ETH. Set one on each first.',
    );
    // Every trade has one, and one of them comes too late: the check's own words.
    expect(says({ bare: [], told: told({ held: 'missing', words: 'The BTC auto-sell comes too late.' }) })).toBe(
      'None of your $4,104.00 can go to it yet. The BTC auto-sell comes too late. That has to be settled first.',
    );
    // A trade without one is blamed only by the check itself, never because it happens to stand there.
    expect(says({ told: { is: 'loading' } })).toBe('None of your $4,104.00 can go to it right now.');
    for (const other of [told({ held: 'free', words: null }), { is: 'unknown', why: '' } as const])
      expect(says({ told: other })).toBe(
        'None of your $4,104.00 can go to it right now. Your open trades hold it. Closing one, or a part of it, can free some.',
      );
    expect(says({ bare: [] }, '40.009')).toBe('$40.00 can go to it now. Your open trades need the rest of your $4,104.00.');
    // Nothing is held back, or nobody can say: then nothing is blamed.
    expect([says({}, null), says({ free: null }), says({ free: '0' }), says({}, '4104.001'), says({ open: 0 }, '40')]).toEqual(
      Array(5).fill(null),
    );

    const room: Room = { ...ROOM, leaves: '0', held: says({}) };
    expect(haveWords(room)).toBe(room.held);
    expect(wrongIn(form('100', '', '', ''), TEST, room).money).toBe(room.held);
    // Beside the button from the start, because nothing that is typed or agreed to would change it.
    expect(missingIn(form('', '', '', ''), TEST, null, room)).toBe(room.held);
    expect(askOf(form('100', '50', '10', '50'), TEST, room, null)).toBeNull();
    // What an earlier idea left lies in its account already, so that can still trade.
    const left: Room = { ...room, lies: ['1000'] };
    expect(haveWords(left)).toBe(`${room.held} What an earlier idea left can still be used: say $1,000.00.`);
    expect(missingIn(form('1000', '200', '20', '100'), TEST, null, left)).toBeNull();
    expect(wrongIn(form('1000.01', '', '', ''), TEST, left).money).toBe(
      `$1,000.00 is in its account from an earlier idea, so $0.01 more has to go in. ${room.held}`,
    );
  });
  // Catches: a start with an amount nobody typed, or with a day's limit under which the service would let no trade through.
  it('asks for every amount and takes none that can’t work', () => {
    expect(lossOf('200', TEST)).toBe('8.88');
    expect(askOf(form(...RIGHT), TEST, ROOM, null)).toMatchObject({
      money: '500',
      each: '200',
      limits: { open: '200', times: '0.5', day: '20', total: '100' },
      named: [],
    });
    for (const one of [
      form('', '200', '20', '100'),
      form('500', '', '20', '100'),
      form('500', '200', '', '100'),
      form('500', '200', '20', ''),
    ])
      expect(askOf(one, TEST, ROOM, null)).toBeNull();
    expect(wrongIn(form('500', '200', '8.87', '100'), TEST, ROOM)).toHaveProperty('day');
    expect(wrongIn(form('901', '200', '20', '100'), TEST, ROOM)).toHaveProperty('money');
    expect(wrongIn(form('500', '5001', '900', '400'), TEST, ROOM)).toHaveProperty('each');
    expect(wrongIn(form('500', '200', '20', '500'), TEST, ROOM)).toHaveProperty('total');
  });
  // Catches: an amount offered for a press that the form then calls wrong, or a limit named after more losing trades than it lets through.
  it('offers only amounts that work, worked out from what they have', () => {
    const tested = { money: '1000', each: '1000' },
      of = (what: 'money' | 'each' | 'day' | 'total', typed: Form) =>
        Object.fromEntries(picksFor(what, typed, TEST, ROOM, tested).map((one) => [one.name, one.value]));
    expect(of('money', form('', '', '', ''))).toEqual({ 'A tenth': '90', 'A quarter': '225', Half: '450' });
    expect(of('each', form('500', '', '', ''))).toEqual({ 'A quarter': '125', Half: '250', 'As in its test': '500' });
    expect(picksFor('each', form('500', '', '', ''), TEST, ROOM, { money: '1000', each: '250' }).map((one) => one.name)).toEqual([
      'Half',
      'As in its test',
    ]);
    expect(of('day', form('500', '200', '', ''))).toEqual({
      '1 losing trade': '8.88',
      '2 losing trades': '17.76',
      '3 losing trades': '26.64',
    });
    expect(roomWords('26.64', '200', TEST)).toBe('Room for 3 losing trades.');
    // Under the day's limit, and as much as it gets, are no limits in all.
    expect(of('total', form('80', '200', '30', ''))).toEqual({ '5 losing trades': '44.4' });
    for (const what of ['each', 'day', 'total'] as const) expect(of(what, form('', '', '', ''))).toEqual({});
  });
  // Catches: a limit that sounds roomy and lets a single losing trade through, or a count that rounds up to one it doesn't allow.
  it('says how many losing trades they allow', () => {
    // One of $200 that ends at its stop loses $8.88 with fees.
    const says = (limit: string, each = '200'): string | null => roomWords(limit, each, TEST);
    expect(says('20')).toBe('Room for 2 losing trades.');
    expect(says('8.88')).toBe('Room for 1 losing trade.');
    expect(says('17.75')).toBe('Room for 1 losing trade.');
    expect(says('26.63')).toBe('Room for 2 losing trades.');
    expect(says('26.64')).toBe('Room for 3 losing trades.');
    // Nothing is counted before both amounts are there, and none that isn't one.
    for (const [limit, each] of [
      ['', '200'],
      ['20', ''],
      ['x', '200'],
      ['20', '0'],
    ] as const)
      expect(says(limit, each)).toBeNull();
  });
  // Catches: "the new day" read as their own midnight, while nothing of theirs opens before eight in the morning.
  it('says on their own clock when the new day begins', () => {
    const at = (day: number, h: number): number => new Date(2026, 11, day, h).getTime();
    expect(opensAt(at(31, 8), at(30, 20))).toBe('tomorrow 08:00');
    expect(opensAt(at(30, 19), at(30, 11))).toBe('19:00');
    expect(opensAt(at(31, 0), at(30, 11))).toBe('midnight');
  });
  // Catches: somebody who reached their own limit today, starts another idea, and waits for trades that no strategy of theirs may open before the new day.
  it('knows that nothing may open before the new day', () => {
    const until = Date.parse('2026-12-31T00:00:00Z'),
      now = until - 3_600_000,
      rules = (lost: string | null, met: boolean): Rules =>
        partial<Rules>({
          dayLoss: { now: { most: '50', hard: false }, coming: null },
          today: { lost, trades: null, until },
          met: met ? { rule: 'dayLoss', holds: true, words: '', until } : null,
        }),
      stopped = (ended: number, ownLimit = true) => partial<AloneRun>({ state: 'over', ended, ownLimit });
    expect(dayOver(rules('50', false), [], now)).toBe(until);
    // It was reached, and the price came back.
    expect(dayOver(rules('10', true), [], now)).toBe(until);
    expect(dayOver(null, [stopped(now - 60_000)], now)).toBe(until);
    expect(dayOver(rules('49.99', false), [stopped(until - 86_400_001), stopped(now, false)], now)).toBeNull();
    // Nobody knows what was lost today, so nobody says that it was reached.
    expect(dayOver(rules(null, true), null, now)).toBeNull();
  });
  // Catches: a candle or a size that the test filled in going on as if the person had chosen it.
  it('asks for what the test filled in', () => {
    const open: LabTest = { ...TEST, asRun: { stop: '4', target: null, open: ['candle', 'size'], each: '1000' } };
    expect(askOf(form(...RIGHT), open, ROOM, null)).toBeNull();
    expect(askOf(form(...RIGHT, { candle: true }), open, ROOM, null)?.named).toEqual(['candle', 'size']);
  });
});
// Catches: a run that does worse than its test ever did, hidden behind "too early to say", and a lane that is a line because the test has few trades.
it('says behind as plainly as ahead', () => {
  const test = ['2', '-1', '2', '-1', '2', '-1', '2', '-1'],
    all = (n: number, one: string): string[] => Array.from({ length: n }, () => one);
  expect(besideWords([], test).tone).toBe('');
  // Over one that made something the headline says "Too early to say" already (`madeOf`), so there it only counts.
  expect(besideWords(['1'], test)).toEqual({ tone: '', words: `After 1 trade: +1.00% a trade, and its test +0.50%.` });
  expect(besideWords(['-1'], test).words).toBe('After 1 trade: −1.00% a trade, and its test +0.50%. That is too few to judge it by.');
  expect(besideWords(all(6, '-1'), test)).toMatchObject({
    tone: 'down',
    words: expect.stringMatching(/^Much worse than its test/) as string,
  });
  expect(besideWords(all(6, '0.1'), test).words).toMatch(/^Behind its test/);
  expect(besideWords(all(5, '2'), test).words).toMatch(/^Ahead of its test/);
  // Four of ten won, or fewer, happens 38 times in 100, and nine or more once. So its edges lie well apart, on both sides of the usual pace.
  const lane = laneOf(test, 10),
    { low, high, usual } = lane.at(-1)!;
  expect(usual).toBe('5');
  expect([Number(low) <= -1, Number(high) >= 11]).toEqual([true, true]);
  expect(laneOf(test, 10)).toEqual(lane);
});
// Catches: "a bad run +8.3%" out of a few trades that happened to come out well, and a lane from a test that can't carry one.
it('lets a bad run lose, and draws nothing where the test is too small to say', () => {
  const nine = ['8.2', '8.2', '-4.6', '8.2', '-4.6', '8.2', '8.2', '-4.6', '8.2'];
  expect(Number(meanOf(nine))).toBeGreaterThan(3.9);
  expect(
    laneOf(nine, 9)
      .slice(1)
      .every((one) => Number(one.low) < 0),
  ).toBe(true);
  expect(noLane(nine)).toBeNull();
  expect(noLane(nine.slice(0, 7))).toMatch(/only 7 trades/);
  expect(noLane(nine.map(() => '3'))).toMatch(/None of the 9 trades/);
});
// Catches: a green "It has made $4.12" after two trades, over a line that says it is too early to say.
it('begins with the doubt while a run that made money has too few trades', () => {
  expect(madeOf('4.12', 2, false)).toEqual({ tone: '', begins: 'Too early to say: it has' });
  expect(madeOf('4.12', 2, true)).toEqual({ tone: '', begins: 'Too few trades to tell: it' });
  expect(madeOf('4.12', 5, false)).toEqual({ tone: 'up', begins: 'It has' });
  expect(madeOf('-4.12', 2, false)).toEqual({ tone: 'down', begins: 'It has' });
  // How many trades it closed isn't read yet, so nobody can say that a gain is sure.
  expect(madeOf('4.12', null, false)).toEqual({ tone: '', begins: 'Too early to say: it has' });
  expect(madeOf('4.12', null, true)).toEqual({ tone: '', begins: 'Too early to say: it' });
  expect(madeOf('-4.12', null, true)).toEqual({ tone: 'down', begins: 'It' });
});
// Catches: "Everything is off" on the page while a wallet still buys by itself, something is still being closed, or a service didn't answer.
it('says off only when nothing acts and everything was read', () => {
  const now: AloneNow = { off: false, tradesNothing: false, pays: [], acts: [], unread: ['Repeated buys'], wallets: [], stays: [] },
    act = { id: 'a', kind: 'strategy', name: null, wallet: null } as const;
  expect(headOf(now)).toBe('Not everything can be checked right now.');
  expect(headOf({ ...now, unread: [], acts: [{ ...act, kind: 'wallet', state: 'on', wallet: '0x1' }] })).toMatch(/still trades/);
  expect(headOf({ ...now, unread: [], acts: [{ ...act, state: 'closing' }] })).toBe('Stopped, and still closing.');
  const kept = partial<AloneRun>({
    name: 'Buy the dip',
    state: 'over',
    closing: false,
    holds: [{ coin: 'ETH', side: 'long', size: '0.1', stop: null }],
  });
  expect(keptOf([kept])[0]?.state).toContain('you kept 0.1 ETH');
  expect(keptOf([{ ...kept, closing: true }])).toEqual([]);
  expect(headOf({ ...now, unread: [], tradesNothing: true })).toBe('Nothing trades for you any more.');
  expect(headOf({ ...now, off: true, tradesNothing: true, unread: [] })).toBe('Everything is off.');
  // Catches: "Everything is off" over an order at a price that waits in the wallet and trades with nobody there.
  const stays = ['Orders you signed for one price in your wallet'];
  expect(headOf({ ...now, off: true, tradesNothing: true, unread: [], stays })).toBe('Everything is off, except what stays below.');
  expect(headOf({ ...now, unread: [], tradesNothing: true, stays })).toBe('Nothing trades for you any more, except what stays below.');
});

describe('the money of an idea that takes over the account of one before it', () => {
  const NOTED = [
      { at: 3, words: 'Agent permission signed by your wallet; the run is live.' },
      { at: 2, words: 'Your wallet moved 1.6 USDC into the sub-account; the venue lists the move.' },
      { at: 1, words: 'Deployed version 1: restart attempts 0, strategy state kept on a restart, manual control not granted.' },
    ],
    did = (log: AloneRun['log'], money: string | null, began: number | null = 3): string[] =>
      didOf({ signals: [], log, began }, money).map((one) => one.words);

  // Catches: "$1,000.00 goes into that account" for an idea that takes over $998.40 of the one before it (test machine, 31 Dec 2026).
  it('says before the start what lies there and what goes in, and claims nothing that nobody could read', () => {
    const says = (free: readonly (string | null)[] | null): string => signWords('move_money', '$1,000.00', goesNext('1000', free));
    // A first start reads as it always did, and so does one beside accounts that are empty or hold more than was asked for.
    for (const free of [[], ['0'], ['1000.01'], ['0.004', '2500']]) expect(says(free)).toBe('$1,000.00 goes into that account');
    expect(says(['20', '998.4', '1000.000001'])).toBe('$998.40 is in that account from an earlier idea, and $1.60 more goes in');
    expect(says(['1000'])).toBe('$1,000.00 is in that account already, so nothing more goes in');
    // One that can't be read could be the one it gets.
    for (const free of [null, [null], ['998.4', null]]) expect(says(free)).toBe('Whatever that account lacks of $1,000.00 goes in');
  });

  it('writes two amounts that come to what it starts with, whatever lies there', () => {
    for (const money of ['1000', '500.55', '10.005', '0.02'])
      for (const there of ['0', '0.000001', '0.009', '0.01', '9.999999', '10.0049', '412.345678', '500.549999', '999.9999995', '1000']) {
        const goes = goesOf(money, there);
        if (cmp(there, money) > 0) expect(goes).toBeNull();
        else {
          expect(add(goes!.there, goes!.more), `${there} of ${money}`).toBe(round(money, 2, 'half-up'));
          for (const one of [goes!.there, goes!.more]) expect([cmp(one, '0') >= 0, round(one, 2, 'floor')]).toEqual([true, one]);
        }
      }
    // The exchange can't move so little, so nothing is asked for.
    expect(goesOf('1000', '999.9999995')).toEqual({ there: '1000', more: '0' });
    expect(goesOf('1000', '-1')).toBeNull();
  });

  it('goes on saying the same once some of it moved', () => {
    const both = { there: '998.4', more: '1.6' };
    expect(goesOn('1000', { log: [], worth: '998.4' })).toEqual(both);
    // Its worth has the money by then, and the note says what of it was moved.
    expect(goesOn('1000', { log: NOTED, worth: '1000' })).toEqual(both);
    expect(goesOn('1000', { log: [], worth: null })).toBeNull();
  });

  // Catches: "$1.60 went into its account" on the page of an idea that started with $1,000, and nobody says where the rest came from.
  it('says on its page what was there and what went in', () => {
    expect(did(NOTED, '1000')).toContain('$998.40 was in its account from an earlier idea, and $1.60 more went in.');
    expect(did(NOTED, '1.6')).toContain('$1.60 went into its account.');
    // What it started with can't be read: what moved is still true, and nothing else is claimed.
    expect(did(NOTED, null)).toContain('$1.60 went into its account.');
    const without = NOTED.filter((one) => !one.words.startsWith('Your wallet')),
      all = '$1,000.00 was in its account from an earlier idea, so nothing more went in.';
    expect(did(without, '1000')).toContain(all);
    for (const [log, money, began] of [
      [NOTED, '1000', 3],
      [without, null, 3],
      [without, '1000', null],
      // Its first notes are gone, and a move could have stood among them.
      [without.slice(0, 1), '1000', 3],
    ] as const)
      expect(did(log, money, began)).not.toContain(all);
  });
});
// Catches: next month's membership that goes out by itself and stands nowhere on the page that stops everything.
it('says who gets what is signed ahead, when, and how often', () => {
  const repeats = { id: 'r', to: 'ada', amount: '25', every: 'week', stopping: false };
  const signed = {
    id: 's',
    to: 'sam',
    amount: '49',
    every: null,
    stopping: false,
    later: { what: 'A course', from: Date.UTC(2027, 0, 31, 12), more: 2 },
  };
  expect(paySays(signed)).toMatch(
    /^\$49\.00 to sam for “A course”, signed for .*31.* and 2 more times after that\. You end it where you bought it\.$/,
  );
  expect(paySays(repeats)).toBe('$25.00 every week to ada. It ends where you pay people.');
  expect([stillPays([repeats]), stillPays([signed]), stillPays([repeats, signed])]).toEqual([
    'A payment that repeats goes on.',
    'What you signed for later still goes out.',
    'Payments that repeat go on, and what you signed for later still goes out.',
  ]);
});

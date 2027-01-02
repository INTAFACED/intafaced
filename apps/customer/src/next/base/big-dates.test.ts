import { describe, expect, it } from 'vitest';
import type { BigDate, BigDates } from '../plug/big-dates.ts';
import { ALL as SPANISH } from '../speech/app/spanish/all.ts';
import { saidBy } from '../speech/app/says.ts';
import { CALLED, aheadWords, atTime, doubts, fromNow, leftTill, nextOf, touches } from './big-dates.ts';
import { datesAsked } from './command/dates-asked.ts';

const at = (iso: string): number => Date.parse(iso);
const date = (kind: BigDate['kind'], iso: string, more: Partial<BigDate> = {}): BigDate => ({
  kind,
  at: at(iso),
  source: kind === 'cpi' ? 'omb' : 'fed',
  was: null,
  gone: false,
  ...more,
});
const ALL = (
  dates: readonly BigDate[],
  state: 'read' | 'late' | 'changed' = 'read',
  readAt = at(state === 'late' ? '2027-01-02T00:00:00Z' : '2027-01-13T00:00:00Z'),
): BigDates => ({
  dates,
  sources: [
    { id: 'fed', name: 'Federal Reserve', url: 'https://x.example', state, readAt, yearly: false, until: 0 },
    { id: 'omb', name: 'Budget office', url: 'https://x.example', state: 'read', readAt, yearly: true, until: 0 },
  ],
});
const BTC = { base: 'BTC', group: 'crypto' } as const,
  CL = { base: 'CL', group: 'commodity' } as const,
  EUR = { base: 'EUR', group: 'currency' } as const;

describe('what is asked', () => {
  it.each([
    ['fed meeting', ['fed']],
    ['Fed rate decision', ['fed']],
    ['when is the next FOMC?', ['fed']],
    ['cpi', ['cpi']],
    ['When does inflation come out', ['cpi', 'pce']],
    ['jobs report', ['jobs']],
    ['nfp tomorrow', ['jobs']],
    ['interest rate decision', ['fed', 'ecb']],
    ['ecb meeting', ['ecb']],
    ['oil inventories', ['oil']],
    ['reunión de la Fed', ['fed']],
    ['¿cuándo es la próxima reunión del BCE?', ['ecb']],
    ['inflación', ['cpi', 'pce']],
    ['IPC de EE.UU.', ['cpi']],
    ['datos de empleo', ['jobs']],
  ])('%s', (text, kinds) => expect([...(datesAsked(text)?.kinds ?? [])].sort()).toEqual([...kinds].sort()));
  it.each(['what’s today', "What's on today?", 'events today', 'qué hay hoy', '¿Qué hay para hoy?'])('today: %s', (text) =>
    expect(datesAsked(text)).toEqual({ kinds: null, today: true }),
  );
  it.each(['economic calendar', 'events this week', 'calendario económico', 'what’s on tomorrow'])('all of them: %s', (text) =>
    expect(datesAsked(text)).toEqual({ kinds: null, today: false }),
  );
  // Catches: an order, or a question about their own money, answered with a calendar.
  it.each([
    'long 500 of btc before the cpi print',
    'close half before the fed',
    'my funding rate',
    'rate',
    'interest rate',
    'what did i make today',
    'today',
    'short oil',
    'steve jobs coin',
    'news',
    'what happened today',
    'stop',
  ])('not one: %s', (text) => expect(datesAsked(text)).toBeNull());
});

describe('whose chart it belongs to', () => {
  it('oil and the euro have their own, the dollar moves all', () => {
    expect([BTC, CL, EUR].map((m) => touches('cpi', m))).toEqual([true, true, true]);
    expect([BTC, CL, EUR].map((m) => touches('oil', m))).toEqual([false, true, false]);
    expect([BTC, CL, EUR].map((m) => touches('ecb', m))).toEqual([false, false, true]);
  });
});

describe('how long it is', () => {
  const now = at('2027-01-13T11:25:00Z');
  it.each([
    ['2027-01-13T13:30:00Z', '2 h 5 min'],
    ['2027-01-13T13:25:00Z', '2 h'],
    ['2027-01-13T11:25:59Z', '0 min'],
    ['2027-01-27T19:00:00Z', '14 days'],
  ])('%s', (then, words) => expect(leftTill(at(then), now)).toBe(words));
  it('and how long ago', () => {
    expect(fromNow(now + 30_000, now)).toBe('now');
    expect(fromNow(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(fromNow(now - 3 * 3_600_000, now)).toBe('3 h ago');
  });
});

describe('what comes while they are away', () => {
  const now = at('2027-01-13T04:00:00Z'),
    day = now + 86_400_000;
  it('names what moves their trades, by the clock', () => {
    const all = ALL([date('cpi', '2027-01-13T13:30:00Z'), date('oil', '2027-01-13T15:30:00Z')]);
    expect(aheadWords(all, now, day, [BTC])).toMatch(/^US inflation \(CPI\) is due (?:today|tomorrow) at \d\d:30\.$/);
    expect(aheadWords(all, now, day, [BTC, CL])).toContain('US oil inventories');
    expect(aheadWords(all, now, day, [])).toBeNull();
  });
  // Catches: a date that is over, one of the day after, and one that was called off, each told as if it came tonight.
  it('and nothing else', () => {
    const all = ALL([
      date('jobs', '2027-01-13T03:59:00Z'),
      date('fed', '2027-01-14T04:00:01Z'),
      date('cpi', '2027-01-13T13:30:00Z', { gone: true }),
    ]);
    expect(aheadWords(all, now, day, [BTC])).toBeNull();
    expect(nextOf(all, now).map(({ kind }) => kind)).toEqual(['fed']);
  });
  it('says when it was moved, and when nobody could confirm it', () => {
    const moved = date('fed', '2027-01-13T19:00:00Z', { was: at('2027-01-12T19:00:00Z') });
    expect(doubts(ALL([moved]), moved, now)[0]).toMatch(/^Moved from \w+ 1[23] Jan, \d\d:00$/);
    const late = date('fed', '2027-01-13T19:00:00Z');
    expect(aheadWords(ALL([late], 'late'), now, day, [BTC])).toMatch(
      /^Fed rate decision is due (?:today|tomorrow) at \d\d:\d\d\. Not confirmed since 2 Jan\.$/,
    );
    expect(doubts(ALL([late], 'changed'), late, now)).toEqual(['Its schedule has changed since we read it']);
    expect(doubts(ALL([late]), late, now)).toEqual([]);
    // Catches: a page that lost its connection for days and still says what it last heard as if it were of now.
    expect(doubts(ALL([late]), late, now + 3 * 86_400_000)).toEqual(['Not confirmed since 13 Jan']);
  });
});

it('every sentence of them has its Spanish', () => {
  const now = at('2027-01-13T04:00:00Z'),
    said = saidBy(SPANISH),
    one = date('fed', '2027-01-13T19:00:00Z', { was: at('2027-01-12T19:00:00Z') }),
    moved = ALL([one, date('cpi', '2027-01-13T13:30:00Z')]);
  const all = [
    ...(aheadWords(moved, now, now + 86_400_000, [BTC]) ?? '').split(/(?<=\.) /),
    ...doubts(moved, one, now),
    ...doubts(ALL([one], 'late'), one, now),
    ...doubts(ALL([one], 'changed'), { ...one, gone: true }, now),
    ...Object.values(CALLED).flatMap(({ name }) => [name, `${name}: ${atTime(now)}`, `${name}: no next date published yet`]),
    ...[2 * 3_600_000, 125 * 60_000, 12 * 60_000, 9 * 86_400_000, -5 * 60_000, -4 * 3_600_000, -9 * 86_400_000, 0].map((by) =>
      fromNow(now + by, now),
    ),
  ];
  expect(all.length).toBeGreaterThan(30);
  expect(all.filter((text) => said.whole(text) === null)).toEqual([]);
});

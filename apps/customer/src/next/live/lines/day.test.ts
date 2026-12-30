import { describe, expect, it } from 'vitest';
import type { Rules } from '../../plug/rest.ts';
import type { Facts } from '../../plug/lines.ts';
import { isValidLine } from '../../base/one-line.ts';
import { suggestDayLimit } from '../../base/day-limit.ts';
import { opensAt } from '../../base/reviews.ts';
import { day } from './day.ts';

const NOW = Date.UTC(2026, 11, 26, 14, 0, 0);
const TOMORROW = Date.UTC(2026, 11, 27, 0, 0, 0);
/** The same moment as the machine's own clock says it. */
const BEGINS = opensAt(TOMORROW, NOW);

const makeRules = (over: Partial<Rules> = {}): Rules => ({
  dayLoss: { now: null, coming: null },
  pause: { now: null, coming: null },
  count: { now: null, coming: null },
  done: null,
  today: { lost: '0', trades: null, until: TOMORROW },
  met: null,
  ...over,
});

const baseFacts = (over: Partial<Facts> = {}): Facts => ({
  now: NOW,
  mode: 'test',
  account: {
    is: 'known',
    at: NOW,
    value: { equity: '10000', free: '10000', withdrawable: '10000', marginUsed: '0', openProfit: '0' },
  },
  positions: { is: 'known', at: NOW, value: [] },
  orders: { is: 'known', at: NOW, value: [] },
  markets: { is: 'known', at: NOW, value: [] },
  quotes: { is: 'known', at: NOW, value: {} },
  dangers: { is: 'known', at: NOW, value: [] },
  rules: { is: 'known', at: NOW, value: makeRules() },
  ...over,
});

describe('day ("On a bad day")', () => {
  it('stays completely silent for calm accounts, small noise, and watched accounts', () => {
    expect(day(baseFacts())).toBeNull();
    // Small loss ($15 on $10,000 = 0.15%) is normal noise, not a bad day.
    expect(
      day(baseFacts({ rules: { is: 'known', at: NOW, value: makeRules({ today: { lost: '15', trades: null, until: TOMORROW } }) } })),
    ).toBeNull();
    // Under active limit ($120 of $300) is silent.
    expect(
      day(
        baseFacts({
          rules: {
            is: 'known',
            at: NOW,
            value: makeRules({
              dayLoss: { now: { most: '300', hard: true }, coming: null },
              today: { lost: '120', trades: null, until: TOMORROW },
            }),
          },
        }),
      ),
    ).toBeNull();
    // Watching mode is always silent.
    expect(
      day(
        baseFacts({
          mode: 'watching',
          rules: {
            is: 'known',
            at: NOW,
            value: makeRules({
              dayLoss: { now: { most: '300', hard: true }, coming: null },
              today: { lost: '300', trades: null, until: TOMORROW },
              met: { rule: 'dayLoss', holds: true, words: 'Limit reached', until: TOMORROW },
            }),
          },
        }),
      ),
    ).toBeNull();
  });

  it('says calmly when the person’s own daily loss limit is reached, with OK until tomorrow', () => {
    const line = day(
      baseFacts({
        rules: {
          is: 'known',
          at: NOW,
          value: makeRules({
            dayLoss: { now: { most: '300', hard: true }, coming: null },
            today: { lost: '300', trades: null, until: TOMORROW },
            met: { rule: 'dayLoss', holds: true, words: 'You lost 300 USDC today.', until: TOMORROW },
          }),
        },
      }),
    );
    expect(line).not.toBeNull();
    expect(isValidLine(line!, NOW)).toBe(true);
    expect(line!.id).toBe('day:reached:2026-12-26');
    expect(line!.moment).toBe('day');
    expect(line!.urgency).toBe('day-limit');
    expect(line!.words).toBe(`Lost $300 today, the limit you set. No new trades until ${BEGINS}.`);
    expect(line!.button).toBe('Got it');
    expect(line!.press).toBeNull();
    expect(line!.stake).toBe('300');
    expect(line!.until).toBe(TOMORROW);
  });

  it('never blocks or speaks against a closing, protective, or cancelling draft', () => {
    const reached = baseFacts({
      rules: {
        is: 'known',
        at: NOW,
        value: makeRules({
          dayLoss: { now: { most: '300', hard: true }, coming: null },
          today: { lost: '350', trades: null, until: TOMORROW },
          met: { rule: 'dayLoss', holds: true, words: 'Limit reached', until: TOMORROW },
        }),
      },
    });
    expect(day({ ...reached, draft: { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' } })).toBeNull();
    expect(day({ ...reached, draft: { do: 'close all' } })).toBeNull();
    expect(day({ ...reached, draft: { do: 'protect', market: 'BTC-PERP', stop: '88000', target: 'keep' } })).toBeNull();
    expect(day({ ...reached, draft: { do: 'cancel', orders: ['o1'] } })).toBeNull();
    // Opening a new trade still shows the reached day limit.
    expect(
      day({
        ...reached,
        draft: {
          do: 'open',
          market: 'BTC-PERP',
          side: 'long',
          size: { in: 'quote', amount: '500' },
          kind: 'market',
          stop: 'none',
          target: 'none',
        },
      })?.id,
    ).toBe('day:reached:2026-12-26');
  });

  it('offers a sensible pre-filled daily limit once on a losing day, and stays quiet once offered', () => {
    const losing = baseFacts({
      safeMoney: '4000',
      rules: { is: 'known', at: NOW, value: makeRules({ today: { lost: '250', trades: null, until: TOMORROW } }) },
    });
    const offer = day(losing);
    expect(offer).not.toBeNull();
    expect(isValidLine(offer!, NOW)).toBe(true);
    expect(offer!.id).toBe('day:offer');
    expect(offer!.words).toBe('You’ve lost $250 today with no daily limit.');
    expect(offer!.words).not.toContain('?');
    expect(offer!.button).toBe('Set $500 limit');
    expect(offer!.press).toEqual({ open: 'day-limit', most: '500' });
    expect(offer!.stake).toBe('250');

    // Offered once only.
    expect(day({ ...losing, dayLimitOffered: true })).toBeNull();

    // Respects safe money cap when most of equity must stay safe.
    expect(suggestDayLimit('10000', '9000')).toBe('250'); // 25% of $1,000 riskable = $250
    expect(suggestDayLimit('10000', '0')).toBe('500'); // 5% of $10,000 = $500
    expect(suggestDayLimit('100', '0')).toBe('5');
  });

  // Catches: "You’ve lost $190.66 today" right above "In the last 24 hours −$8.28", and somebody else's morning told as "you" on an account copied at noon.
  it('says from when it counts, on the reader’s clock, and never takes another sum for it', () => {
    const account = {
      is: 'known' as const,
      at: NOW,
      value: { equity: '4000', free: '1900', withdrawable: '1900', marginUsed: '2000', openProfit: '-1006.88' },
    };
    const words = (today: Partial<Rules['today']>, now = NOW) =>
      day(
        baseFacts({
          now,
          account,
          rules: { is: 'known', at: now, value: makeRules({ today: { lost: '190.66', trades: null, until: now + 3_600_000, ...today } }) },
        }),
      )?.words;
    const at = (h: number, m: number, d = 26) => new Date(2026, 11, d, h, m).getTime();
    expect(words({ since: at(8, 0) }, at(14, 5))).toBe('You’ve lost $190.66 since 08:00 with no daily limit.');
    expect(words({ since: at(12, 41) }, at(14, 5))).toBe('You’ve lost $190.66 since 12:41 with no daily limit.');
    expect(words({ since: at(19, 0, 25) }, at(14, 5))).toBe('You’ve lost $190.66 since 19:00 yesterday with no daily limit.');
    // What is open in all lost $1,006.88, but nobody knows how much of that today: no sentence, and no guess.
    expect(words({ lost: null, since: at(8, 0) }, at(14, 5))).toBeUndefined();
  });

  // Catches: "You've lost $623.08" beside "−$623.07 in 24h" for the same loss.
  it('says a loss in the cents that stand beside it, and never one that is past a limit it equals', () => {
    const words = (lost: string, now: Rules['dayLoss']['now'] = null) =>
      day(
        baseFacts({
          account: {
            is: 'known',
            at: NOW,
            value: { equity: '6000', free: '6000', withdrawable: '6000', marginUsed: '0', openProfit: '0' },
          },
          rules: {
            is: 'known',
            at: NOW,
            value: makeRules({ dayLoss: { now, coming: null }, today: { lost, trades: null, until: TOMORROW } }),
          },
        }),
      )?.words;
    expect(words('623.071')).toBe('You’ve lost $623.07 today with no daily limit.');
    expect(words('622.9912')).toBe('You’ve lost $622.99 today with no daily limit.');
    expect(words('414.305')).toBe('You’ve lost $414.31 today with no daily limit.');
    const limit = { most: '300', hard: false };
    expect(words('300.004', limit)).toBe('Lost $300 today, the limit you set. Closing still works.');
    expect(words('300.006', limit)).toBe('Lost $300.01 today, past the $300 limit you set. Closing still works.');
  });

  // Catches: "No new trades until tomorrow" at 03:13 in Bali, where the day of the limit begins anew at 08:00 that same morning (#20757).
  it('says when the day of the limit begins anew, on the reader’s clock', () => {
    const at = (h: number, m: number, d = 26) => new Date(2026, 11, d, h, m).getTime();
    const said = (now: number, until: number, lost: string, limit: Rules['dayLoss']['now'], met: Rules['met'] = null) =>
      day(
        baseFacts({
          now,
          rules: {
            is: 'known',
            at: now,
            value: makeRules({
              dayLoss: { now: limit, coming: null },
              today: { lost, trades: null, until, since: until - 86_400_000 },
              met,
            }),
          },
        }),
      );
    const two = { most: '2', hard: true };
    const past = 'Lost $4.24 since 08:00 yesterday, past the $2 limit you set.';
    expect(said(at(3, 13), at(8, 0), '4.24', two)?.words).toBe(`${past} No new trades until 08:00.`);
    expect(said(at(3, 13), at(8, 0), '2', two)?.words).toBe('Lost $2 since 08:00 yesterday, the limit you set. No new trades until 08:00.');
    expect(said(at(20, 0), at(8, 0, 27), '4.24', two)?.words).toBe(
      'Lost $4.24 since 08:00, past the $2 limit you set. No new trades until tomorrow 08:00.',
    );
    // It was reached, and the price came back.
    const met = { rule: 'dayLoss', holds: true, words: '', until: at(8, 0) } as const;
    expect(said(at(3, 13), at(8, 0), '1', two, met)?.words).toBe('Reached the $2 limit you set today. No new trades until 08:00.');
    // One that only warns holds nothing up, so it names no time.
    expect(said(at(3, 13), at(8, 0), '4.24', { most: '2', hard: false })?.words).toBe(`${past} Closing still works.`);
    // The offer for the next day begins at that same moment.
    expect(said(at(3, 13), at(8, 0), '900', null)?.button).toBe('Set $500 limit from 08:00');
    expect(said(at(20, 0), at(8, 0, 27), '900', null)?.button).toBe('Set $500 limit from tomorrow 08:00');
  });

  it('stays honest when today’s loss cannot be read under a hard daily limit', () => {
    const unread = day(
      baseFacts({
        rules: {
          is: 'known',
          at: NOW,
          value: makeRules({
            dayLoss: { now: { most: '300', hard: true }, coming: null },
            today: { lost: null, trades: null, until: TOMORROW },
            met: { rule: 'dayLoss', holds: true, words: 'Today’s loss can’t be read.', until: TOMORROW },
          }),
        },
      }),
    );
    expect(unread?.unread).toBe(true);
    expect(unread?.words).toContain('can’t be read right now');
    expect(unread?.words).toContain('Closing still works');
    expect(isValidLine(unread!, NOW)).toBe(true);
  });

  // Catches: "Set $61,750 limit" beside a loss of $113,644: one press, and no new trade for the rest of the day.
  it('offers no limit that today has already passed', () => {
    const lost = (amount: string) =>
      day(
        baseFacts({
          safeMoney: '4000',
          rules: { is: 'known', at: NOW, value: makeRules({ today: { lost: amount, trades: null, until: TOMORROW } }) },
        }),
      );
    expect(lost('499')?.button).toBe('Set $500 limit');
    for (const amount of ['500', '900']) expect(lost(amount)?.button).not.toBe('Set $500 limit');
  });

  // Catches: silence on the worst days, because the limit there is to offer is passed already.
  it('says what a day lost that is past the limit it would offer, and offers that one from tomorrow', () => {
    const lost = (amount: string, over: Partial<Facts> = {}, rules: Partial<Rules> = {}) =>
      day(
        baseFacts({
          rules: { is: 'known', at: NOW, value: makeRules({ today: { lost: amount, trades: null, until: TOMORROW }, ...rules }) },
          ...over,
        }),
      );
    const line = lost('1234.56');
    expect(line).toMatchObject({
      id: 'day:lost:2026-12-26',
      words: 'You’ve lost $1,234.56 today with no daily limit.',
      button: `Set $500 limit from ${BEGINS}`,
      press: { open: 'day-limit', most: '500', from: 'tomorrow' },
      stake: '1234.56',
      until: TOMORROW,
    });
    expect(isValidLine(line!, NOW)).toBe(true);
    // It speaks on every such day, also to somebody who once passed over the offer of a calmer one.
    expect(lost('499.99', { dayLimitOffered: true })).toBeNull();
    expect(lost('500', { dayLimitOffered: true })?.button).toBe(`Set $500 limit from ${BEGINS}`);
    // Nothing is left: the limit is measured by what there was.
    const gone = { is: 'known' as const, at: NOW, value: { equity: '0', free: '0', withdrawable: '0', marginUsed: '0', openProfit: '0' } };
    expect(lost('2000', { account: gone })).toMatchObject({
      words: 'You’ve lost $2,000 today with no daily limit.',
      press: { open: 'day-limit', most: '100', from: 'tomorrow' },
    });
    // Once it is set for tomorrow there is nothing more to ask, and a loss that nobody could read is no loss.
    expect(lost('1234.56', {}, { dayLoss: { now: null, coming: { to: { most: '500', hard: true }, at: TOMORROW } } })).toBeNull();
    expect(
      day(baseFacts({ rules: { is: 'known', at: NOW, value: makeRules({ today: { lost: null, trades: null, until: TOMORROW } }) } })),
    ).toBeNull();
  });

  // Catches: "Set $50 limit from tomorrow" on an account of $10,000, because only the $1,000 in the exchange's own list were counted.
  it('goes by the worth of the whole account, offers nothing while a part of it is unknown, and works the offer out anew with each worth', () => {
    const offer = (stocks: string | null, whole: string | null) => {
      const list = (name: string, equity: string | null) => ({ list: name, equity, free: equity, marginUsed: '0', rate: '1' });
      const together = { equity: whole, free: whole, marginUsed: '0', lists: [list('', '1000'), list('xyz', stocks)] };
      const value = { equity: '1000', free: '1000', withdrawable: '1000', marginUsed: '0', openProfit: '0', together };
      return (
        day(
          baseFacts({
            account: { is: 'known', at: NOW, value },
            rules: { is: 'known', at: NOW, value: makeRules({ today: { lost: '150', trades: null, until: TOMORROW } }) },
          }),
        )?.button ?? null
      );
    };
    expect(offer(null, null)).toBeNull();
    // $150 of $10,000 is no bad day.
    expect(offer('9000', '10000')).toBeNull();
    // 5% of $2,000 is passed already, 5% of $4,000 isn't.
    expect([offer('1000', '2000'), offer('3000', '4000'), offer(null, null)]).toEqual([
      `Set $100 limit from ${BEGINS}`,
      'Set $200 limit',
      null,
    ]);
  });

  it('skips the daily limit offer instead of treating unread bills as $0', () => {
    const losing = {
      rules: { is: 'known' as const, at: NOW, value: makeRules({ today: { lost: '240', trades: null, until: TOMORROW } }) },
    };
    expect(day(baseFacts({ ...losing, bills: { is: 'unknown', why: 'offline' } }))).toBeNull();
    expect(day(baseFacts({ ...losing, bills: { is: 'loading' } }))).toBeNull();
    // Known bills are respected in the suggested daily limit (10k equity - 9k rent = 1k riskable -> $250 cap).
    const withKnownBill = day(
      baseFacts({
        ...losing,
        bills: { is: 'known', at: NOW, value: [{ id: 'rent', name: 'Rent', amount: '9000', dueDays: 3 }] },
      }),
    );
    expect(withKnownBill?.press).toEqual({ open: 'day-limit', most: '250' });
  });
});

it('uses the settled daily loss from the service for both the offer and the limit notice', () => {
  const today = { lost: '179.928245', trades: null, until: TOMORROW };
  const rules = (most: string | null) => ({
    is: 'known' as const,
    at: NOW,
    value: makeRules({
      today,
      dayLoss: { now: most ? { most, hard: true } : null, coming: null },
    }),
  });
  const equity = '9820.071755';
  const account = {
    is: 'known' as const,
    at: NOW,
    value: { equity, free: equity, withdrawable: equity, marginUsed: '0', openProfit: '0' },
  };
  expect(day(baseFacts({ account, rules: rules(null) }))).toBeNull();
  expect(day(baseFacts({ account, rules: rules('190') }))).toBeNull();
  expect(day(baseFacts({ account, rules: rules('170') }))?.words).toContain('Lost $179.93 today');
});

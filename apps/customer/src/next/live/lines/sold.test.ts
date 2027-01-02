import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../../../features/trade/plain';
import { Command } from '../../base/command/command.ts';
import { cover } from '../../base/veil.ts';
import type { Known, Live, Market, Plug, Position, Quote } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { cell } from '../cell.ts';
import { ago, fill } from '../money/month.testkit.ts';
import { chooseLine, createSoldLine, createStopSold, isUrgentNotice, URGENCY_ORDER } from './index.ts';

const HOUR = 1 / 24;
const NOW = ago(0);
const partial = <T>(some: Partial<T>): T => some as T;
const market = (id: string, base: string, step: string): Market => partial<Market>({ id, base, priceStep: () => step });
const MARKETS = [market('BTC-PERP', 'BTC', '1'), market('SOL-PERP', 'SOL', '0.01'), market('HYPE-USDC', 'HYPE', '0.001')];

/** One part of what a stop sold, `hours` ago. */
const part = (id: string, amount: string, price: string, more: Partial<VenueFill> = {}, hours = 1): VenueFill => ({
  ...fill('BTC-PERP', 'sell', amount, price, hours * HOUR, null, '1'),
  fillId: id,
  venueClientOrderId: '0xstop',
  positionBefore: amount,
  origin: 'stop',
  ...more,
});
/** The same for a short: a stop buys it back, and what was open before it stands below zero. */
const back = (id: string, amount: string, price: string, before = amount, more: Partial<VenueFill> = {}, hours = 1): VenueFill =>
  part(id, amount, price, { side: 'buy', positionBefore: `-${before}`, ...more }, hours);
/**
 * External: stops that bought back a short, as Hyperliquid's main network answered `userFills` on 28 Dec 2026, every fill of each order, as
 * [price, size, what was open before it]. The traders' addresses and order ids are left out, and the hours are ours.
 */
const RECORDED = {
  'SOL-PERP': [
    ['75.693', '4.56', '-4.56'],
    ['75.692', '5.28', '-9.84'],
    ['75.683', '0.2', '-10.04'],
    ['75.683', '0.53', '-10.57'],
  ],
  'BTC-PERP': [
    ['46220.0', '0.0009', '-0.0009'],
    ['46220.0', '0.00022', '-0.00112'],
    ['46219.0', '0.00023', '-0.00135'],
    ['46218.0', '0.00032', '-0.00167'],
    ['46218.0', '0.00033', '-0.002'],
  ],
} as const;
const recorded = (symbol: keyof typeof RECORDED): readonly VenueFill[] =>
  RECORDED[symbol].map(([price, amount, positionBefore], i) => part(`r${i}`, amount, price, { symbol, side: 'buy', positionBefore }));
const quoteAt = (mark: string): Quote => partial<Quote>({ mark });

/** What the app says for these fills at this price. `asked`: the markets whose price it read. */
function told(fills: readonly VenueFill[], mark: string | null, is: 'known' | 'old' = 'known') {
  const asked: string[] = [];
  const price = cell<Quote>(mark === null ? { is: 'loading' } : { is, value: quoteAt(mark), at: NOW });
  const line = createSoldLine({
    fills: () => ({ value: fills, at: NOW }),
    quote: (one) => {
      asked.push(one);
      return price;
    },
    markets: cell<readonly Market[]>({ is: 'known', value: MARKETS, at: NOW }),
    now: () => NOW,
  });
  const read = (): Line | null => {
    const now = line.read();
    if (now.is !== 'known') throw new Error('it is always known');
    return now.value;
  };
  return { asked, price, read, words: () => read()?.words ?? null };
}
const says = (fills: readonly VenueFill[], mark: string | null, is?: 'known' | 'old'): string | null => told(fills, mark, is).words();

describe('what a stop sold', () => {
  // Catches: an amount for one coin, or for another size than the person's own.
  it('says where it sold and the price now, and how much less exactly that size is worth at it, to the cent', () => {
    // 1.5 BTC at $49,000 are $73,500, and at $48,840 they are $73,260.
    expect(says([part('a', '1.5', '49000')], '48840')).toBe(
      'Your stop loss sold at $49,000. The price is now $48,840: 1.5 BTC is worth $240.00 less.',
    );
    const line = told([part('a', '1.5', '49000')], '48840').read();
    expect(line).toMatchObject({ moment: 'sold', button: 'OK', press: { open: 'dismiss' }, stake: '240', market: 'BTC-PERP' });
    expect(line?.words.replace('Your stop loss sold', 'Sold')).not.toMatch(/saved|stop\b/i);

    // Several prices: every part counts at its own. 1 at $49,000 and 0.5 at $48,970 are $73,485, $225 more than now.
    const parts = [part('a', '1', '49000', { positionBefore: '1.5' }), part('b', '0.5', '48970')];
    expect(says(parts, '48840')).toBe(
      'Your stop loss sold at $48,990 on average. The price is now $48,840: 1.5 BTC is worth $225.00 less.',
    );
    // Never more than it is: 0.37 SOL from $60.4449 to $60.4 is $0.016613.
    const sol = { symbol: 'SOL-PERP' };
    expect(says([part('a', '0.37', '60.4449', sol)], '60.4')).toBe(
      'Your stop loss sold at $60.44. The price is now $60.40: 0.37 SOL is worth $0.01 less.',
    );
    // A coin that was sold.
    const hype = part('a', '1200.5', '68.717', { symbol: 'HYPE-USDC', positionBefore: undefined });
    expect(says([hype], '68')).toBe('Your stop loss sold at $68.717. The price is now $68.000: 1,200.5 HYPE is worth $860.75 less.');
  });

  // Catches: a short's stop that says nothing, "sold" or "lower" for it, an amount at one price for all its parts, and one rounded up.
  it('says of a short where it bought back and the price now, and how much more exactly that size costs at it, to the cent', () => {
    // 1.5 BTC at $49,000 are $73,500, and at $49,160 they are $73,740.
    const line = told([back('a', '1.5', '49000')], '49160').read();
    expect(line).toMatchObject({
      words: 'Your stop loss bought back at $49,000. The price is now $49,160: 1.5 BTC costs $240.00 more.',
      stake: '240',
      side: 'short',
      button: 'OK',
      press: { open: 'dismiss' },
    });
    expect(line?.words).not.toMatch(/saved|sold|lower/i);
    expect(told([part('a', '1.5', '49000')], '48840').read()?.side).toBe('long');

    // By hand: 4.56 × 75.693 + 5.28 × 75.692 + 0.73 × 75.683 = 800.06243. 10.57 × 76.5 = 808.605, which is 8.54257 more.
    expect(says(recorded('SOL-PERP'), '76.5')).toBe(
      'Your stop loss bought back at $75.69 on average. The price is now $76.50: 10.57 SOL costs $8.54 more.',
    );
    // By hand: 0.00112 × 46220 + 0.00023 × 46219 + 0.00065 × 46218 = 92.43847. 0.002 × 47000 = 94, which is 1.56153 more.
    expect(says(recorded('BTC-PERP'), '47000')).toBe(
      'Your stop loss bought back at $46,219 on average. The price is now $47,000: 0.002 BTC costs $1.56 more.',
    );
    // The order in which the exchange lists the parts changes nothing.
    expect(says([...recorded('SOL-PERP')].reverse(), '76.5')).toBe(says(recorded('SOL-PERP'), '76.5'));
  });

  // Catches: a short's sentence at a price that is lower or the same, higher by less than a cent, or that nobody is sure of.
  it('says nothing of a short unless the price is higher at this very moment', () => {
    const fills = [back('a', '1.5', '49000')];
    for (const mark of ['49000', '48999.9', '40000', '49000.001', '0', null]) expect(says(fills, mark)).toBeNull();
    expect(says(fills, '49160', 'old')).toBeNull();
    // 800.06243 / 10.57 = 75.69180…: at 75.692 the same size costs $0.00201 more, and at 75.693 $0.01258.
    expect(says(recorded('SOL-PERP'), '75.692')).toBeNull();
    expect(says(recorded('SOL-PERP'), '75.693')).toContain('costs $0.01 more');
    const live = told(fills, '49160');
    expect(live.words()).toContain('costs $240.00 more');
    live.price.set({ is: 'known', value: quoteAt('48990'), at: NOW });
    expect(live.words()).toBeNull();
  });

  // Catches: a stop that left some of the short open told as one that ended it, and an order that opens something told as a stop's end.
  it('says nothing of a short that a stop bought back only in part, or of a stop that opened something', () => {
    // The last fill of the real one is missing: 4.56 SOL were still open after what is listed.
    expect(says(recorded('SOL-PERP').slice(1), '76.5')).toBeNull();
    expect(says([back('a', '1', '49000', '3')], '50000')).toBeNull();
    for (const positionBefore of ['0', '1', undefined])
      expect(says([back('a', '1', '49000', '1', { positionBefore })], '50000')).toBeNull();
    // A stop that bought a coin, and one that turned the short into a long.
    expect(says([back('a', '1', '60', '1', { symbol: 'HYPE-USDC', positionBefore: undefined })], '70')).toBeNull();
    expect(says([back('a', '2', '49000', '1')], '50000')).toBeNull();
    for (const origin of ['user', 'take_profit', 'liquidation', 'adl', undefined] as const)
      expect(says([back('a', '1', '49000', '1', { origin })], '50000')).toBeNull();
  });

  // Catches: the sentence at a price that is higher or the same, or at one that nobody is sure of.
  it('says nothing unless the price is lower at this very moment', () => {
    const fills = [part('a', '1.5', '49000')];
    for (const mark of ['49000', '49000.1', '52000', '48999.999', null]) expect(says(fills, mark)).toBeNull();
    expect(says(fills, '48840', 'old')).toBeNull();

    const live = told(fills, '48840');
    expect(live.words()).toContain('is worth $240.00 less');
    live.price.set({ is: 'known', value: quoteAt('48800'), at: NOW });
    expect(live.words()).toContain('$48,800: 1.5 BTC is worth $300.00 less');
    live.price.set({ is: 'known', value: quoteAt('49010'), at: NOW });
    expect(live.words()).toBeNull();
  });

  // Catches: an older stop told because the newest one didn't sell above the price now, and one told after everybody has moved on.
  it('tells the newest stop only, for twelve hours', () => {
    const older = part('a', '1', '52000', { venueClientOrderId: '0xolder' }, 5);
    const newest = part('b', '1', '48000');
    expect(says([older], '48500')).toContain('is worth $3,500.00 less');
    expect(says([older, newest], '48500')).toBeNull();
    expect(says([part('a', '1', '52000', {}, 11)], '48500')).toContain('is worth $3,500.00 less');
    expect(says([part('a', '1', '52000', {}, 12)], '48500')).toBeNull();
    // A short's stop is a stop like any other, whichever came last.
    const [long, short] = [
      part('l', '1', '49000', { venueClientOrderId: '0xl' }),
      back('s', '1', '49000', '1', { venueClientOrderId: '0xs' }, 5),
    ];
    expect(says([long, short], '48500')).toContain('stop loss sold');
    expect(says([long, short], '49500')).toBeNull();
    const later = back('s', '1', '49000', '1', { venueClientOrderId: '0xs' }, 0.5);
    expect(says([long, later], '49500')).toContain('stop loss bought back');
    expect(says([long, later], '48500')).toBeNull();
    // Sold in two parts around that hour: both count or none does, never the size of one.
    const parts = [part('a', '1', '52000', { positionBefore: '3' }, 12.01), part('b', '2', '52000', {}, 11.99)];
    expect(says(parts, '48500')).toContain('3 BTC is worth $10,500.00 less');
  });

  // Catches: a trade that was closed by hand, at its target or by the exchange, or half a trade told as one that the stop sold.
  it('says nothing about what a stop didn’t end by selling, and asks for no price then', () => {
    for (const origin of ['user', 'take_profit', 'liquidation', 'adl', undefined] as const) {
      const one = told([part('a', '1', '52000', { origin })], '48500');
      expect(one.words()).toBeNull();
      expect(one.asked).toEqual([]);
    }
    // A stop that opens a short sells too, and closes nothing.
    expect(says([part('a', '1', '52000', { positionBefore: '0' })], '48500')).toBeNull();
    expect(says([part('a', '1', '52000', { positionBefore: '3' })], '48500')).toBeNull();
    expect(says([part('a', '1', '52000', { positionBefore: undefined })], '48500')).toBeNull();
  });

  // Catches: it taking the place of anything that asks somebody to do something, or reaching a phone at night.
  it('stands behind everything else the app has to say, and is never sent to anybody', () => {
    const line = told([part('a', '1.5', '49000')], '40000').read();
    if (!line) throw new Error('it speaks');
    expect(URGENCY_ORDER.at(-1)).toBe('told');
    for (const moment of ['start', 'before', 'open', 'day', 'loss', 'win', 'leave'] as const) {
      const other: Line = { id: `z:${moment}`, moment, words: 'TEST', button: null, press: null, stake: '0.01', until: null };
      expect(chooseLine([line, other], NOW)).toBe(other);
    }
    expect(chooseLine([line, null], NOW)).toBe(line);
    expect(isUrgentNotice(line)).toBe(false);
  });
});

/** What the search answers for these fills at this price. A trade that is open has its stop, so an answer about that one would say so. */
function search(
  question: string,
  fills: readonly VenueFill[] | 'loading' | 'unread',
  mark: string | null,
  how: Partial<{ is: 'old'; late: true; spoken: readonly string[] }> = {},
) {
  const live = <T>(value: T): Live<T> => cell<T>({ is: 'known', value, at: NOW });
  const asked: string[] = [];
  const quote = cell<Quote>(mark === null ? { is: 'unknown', why: 'TEST' } : { is: how.is ?? 'known', value: quoteAt(mark), at: NOW });
  const from = {
    fills: () =>
      fills === 'loading'
        ? ({ missing: 'loading' } as const)
        : fills === 'unread'
          ? ({ missing: 'unread', why: 'TEST' } as const)
          : { value: fills, at: NOW, ...(how.late && { late: true }) },
    quote: (one: string) => {
      asked.push(one);
      return quote;
    },
    markets: live<readonly Market[]>(MARKETS),
    now: () => NOW,
  };
  const home = createSoldLine(from).read() as Extract<Known<Line | null>, { is: 'known' }>;
  asked.length = 0;
  const open = partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '1',
    mark: '50000',
    entry: '50000',
    value: '50000',
    guardsRead: 'known',
    stop: partial<NonNullable<Position['stop']>>({ orderId: 's', trigger: '49000' }),
  });
  const visits: unknown[] = [];
  const plug = partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: null, blocked: null }) as never,
    markets: live(MARKETS),
    positions: live([open]),
    orders: live([]),
    holdings: live([]),
    dangers: live([]),
    quotes: live({}),
    account: live({}) as never,
    watchlist: { ...live([]), set: () => undefined } as never,
    // Home's own line was put away with OK.
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    stopSold: createStopSold(from),
  });
  const box = new Command(plug, { here: () => 'BTC-PERP', visit: (to: unknown) => visits.push(to) } as never, { now: () => NOW });
  const before = asked.length;
  box.open(question);
  if (how.spoken) box.say(question, how.spoken);
  const row = box.read().rows[0];
  const says = row?.title ?? null;
  const acts = (row?.acts ?? []).map((one) => one.title);
  if (row && acts.length) box.run(row);
  box.close();
  return { says, acts, visits, home: home.value?.words ?? null, before, asked };
}

describe('“What did my stop save me?”', () => {
  const lower = [part('a', '1.5', '49000')];
  const none = 'No stop loss sold in the last 12 hours.';
  const cant = 'I can’t say that right now.';

  // Catches: the answer about the trades that are open, one that differs from Home's sentence, and one that goes away with Home's OK (#19792).
  it.each([
    'What did my stop save me?',
    'did my stop help',
    'what did my stop loss save me',
    'was my stop right',
    'has my stop loss helped me?',
  ])('answers “%s” in the words of Home, with nothing to press', (question) => {
    const { says, acts, home, before } = search(question, lower, '48840');
    expect(says).toBe('Your stop loss sold at $49,000. The price is now $48,840: 1.5 BTC is worth $240.00 less.');
    expect(says).toBe(home);
    expect(says).not.toMatch(/saved/i);
    expect(acts).toEqual([]);
    expect(before).toBe(0);
    expect(search(question, lower, '48840', { spoken: ['what did my stop safe me'] }).says).toBe(home);
  });

  it.each([
    'was hat mir mein Stop gespart',
    'hat mein Stop geholfen',
    'Was hat mir mein Auto-Verkauf gespart?',
    'Was hat mir mein Auto-Ausstieg gespart?',
    'Was hat mir mein Stop-Loss gespart?',
  ])('answers “%s” in German', (question) => {
    expect(search(question, lower, '48840').says).toBe(
      'Dein Stop-Loss hat bei 49.000 USD verkauft. Der Kurs ist jetzt 48.840 USD: 1,5 BTC sind 240,00 USD weniger wert.',
    );
    expect(search(question, lower, '49000').says).toBe(
      'Dein Stop-Loss hat 1,5 BTC bei 49.000 USD verkauft. Der Kurs ist jetzt nicht niedriger.',
    );
    expect(search(question, [], '49000').says).toBe('In den letzten 12 Stunden hat kein Stop-Loss verkauft.');
    expect(search(question, 'unread', '49000').says).toBe('Das kann ich gerade nicht sagen.');
  });

  // Catches: the answer about a short in a long's words, or without its amount, in either language.
  it('answers for a short in its own words', () => {
    const [en, de, fills] = ['What did my stop save me?', 'hat mein Stop geholfen', recorded('SOL-PERP')];
    const higher = search(en, fills, '76.5');
    expect(higher.says).toBe('Your stop loss bought back at $75.69 on average. The price is now $76.50: 10.57 SOL costs $8.54 more.');
    expect(higher.says).toBe(higher.home);
    expect([higher.acts, [...new Set(higher.asked)]]).toEqual([[], ['SOL-PERP']]);
    const one = [back('a', '1.5', '49000')];
    for (const [question, mark, words] of [
      [en, '49000', 'Your stop loss bought back 1.5 BTC at $49,000. The price isn’t higher now.'],
      [en, '48000', 'Your stop loss bought back 1.5 BTC at $49,000. The price isn’t higher now.'],
      [en, '49000.001', 'Your stop loss bought back 1.5 BTC at $49,000. The price is higher now, by less than a cent for that size.'],
      [de, '49160', 'Dein Stop-Loss hat bei 49.000 USD zurückgekauft. Der Kurs ist jetzt 49.160 USD: 1,5 BTC kosten 240,00 USD mehr.'],
      [de, '49000', 'Dein Stop-Loss hat 1,5 BTC bei 49.000 USD zurückgekauft. Der Kurs ist jetzt nicht höher.'],
    ] as const)
      expect(search(question, one, mark).says).toBe(words);
    expect(search(en, one, null).says).toBe(cant);
    expect(cover(search(en, fills, '76.5').says!)).not.toMatch(/\d/);
  });

  // Catches: the questions about the stops that stand now losing their answer.
  it.each(['Do my trades have a stop?', 'is my stop right?'])('leaves “%s” as it was', (question) => {
    expect(search(question, lower, '48840').says).toBe('Every open trade has a stop for the full size.');
  });

  const ask = 'What did my stop save me?';
  const parts = [part('a', '1', '49000', { positionBefore: '1.5' }), part('b', '0.5', '48970')];
  const [en, de] = [ask, 'hat mein Stop geholfen'];
  // Catches: silence, or an amount, where the price isn't lower, "isn't lower" for one that is, by less than a cent, and an answer that
  // leaves out which coin was sold (#19799).
  it.each([
    [en, lower, '49000', 'Your stop loss sold 1.5 BTC at $49,000. The price isn’t lower now.'],
    [en, lower, '52000', 'Your stop loss sold 1.5 BTC at $49,000. The price isn’t lower now.'],
    [en, parts, '50000', 'Your stop loss sold 1.5 BTC at $48,990 on average. The price isn’t lower now.'],
    [en, lower, '48999.999', 'Your stop loss sold 1.5 BTC at $49,000. The price is lower now, by less than a cent for that size.'],
    [de, lower, '49000', 'Dein Stop-Loss hat 1,5 BTC bei 49.000 USD verkauft. Der Kurs ist jetzt nicht niedriger.'],
    [de, parts, '50000', 'Dein Stop-Loss hat 1,5 BTC im Schnitt bei 48.990 USD verkauft. Der Kurs ist jetzt nicht niedriger.'],
    [
      de,
      lower,
      '48999.999',
      'Dein Stop-Loss hat 1,5 BTC bei 49.000 USD verkauft. Der Kurs ist jetzt niedriger, für diese Menge um weniger als einen Cent.',
    ],
  ])('says what it sold and at what price: “%s”, %#', (question, fills, mark, words) => {
    expect(search(question, fills, mark).says).toBe(words);
  });

  // Catches: "none" although a part was sold or bought back, or nobody can tell what an order was.
  it('says that none sold only where that is known, and leads to Activity', () => {
    const old = part('a', '1', '52000', {}, 12);
    for (const fills of [[], [old], [part('a', '1', '52000', { origin: 'user' })], [part('a', '1', '52000', { positionBefore: '0' })]]) {
      const { says, acts, visits, asked } = search(ask, fills, '48500');
      expect([says, acts, visits, asked]).toEqual([none, ['Open Activity'], [{ room: 'activity' }], []]);
    }
    expect(search(ask, [back('b', '1', '48000', '3')], '48500').says).toBe(
      'A stop loss bought back part of a short trade in the last 12 hours. That isn’t compared with the price now.',
    );
    expect(search(ask, [part('a', '1', '52000', { positionBefore: '3' })], '48500').says).toBe(
      'A stop loss sold part of a trade in the last 12 hours. That isn’t compared with the price now.',
    );
    expect(search(ask, [part('a', '1', '52000', { origin: undefined })], '48500').says).toBe(cant);
    expect(search(ask, [part('a', '1', '52000', { positionBefore: undefined })], '48500').says).toBe(cant);
  });

  // Catches: an answer from a price or a list that is out of date.
  it('says so when it can’t be read or the price isn’t fresh', () => {
    expect(search(ask, 'unread', '48840').says).toBe(cant);
    expect(search(ask, lower, null).says).toBe(cant);
    expect(search(ask, lower, '48840', { is: 'old' }).says).toBe(cant);
    expect(search(ask, [], '48840', { late: true }).says).toBe(cant);
    expect(search(ask, 'loading', '48840').says).toBe('Reading your account…');
  });

  // Catches: an amount that stays readable although amounts are hidden.
  it('is covered like every other answer when amounts are hidden', () => {
    for (const question of [ask, 'was hat mir mein Stop gespart']) {
      const covered = cover(search(question, [part('a', '1200.5', '49000')], '46000').says!);
      expect(covered).toMatch(/••••.*••••.*••••/);
      expect(covered).not.toMatch(/\d/);
      // Here the size stands in the first sentence.
      const higher = cover(search(question, [part('a', '1200.5', '49000')], '49000').says!);
      expect(higher).toMatch(/••••.*••••/);
      expect(higher).not.toMatch(/\d/);
    }
  });
});

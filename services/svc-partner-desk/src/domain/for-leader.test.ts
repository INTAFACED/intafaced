import { parseAmount } from '@intafaced/money-math';
import { PARTNER_DESK_READ, PARTNER_DESK_STATEMENT } from '@intafaced/partner-desk-contract';
import { describe, expect, it } from 'vitest';
import { about, closedFor, statementCsv } from './for-leader.js';
import type { FullStatement } from './full-statement.js';

const LEADER = `0x${'a'.repeat(40)}`;
const HOUSE = `0x${'b'.repeat(40)}`;
const MEMBER = `0x${'c'.repeat(40)}`;
const SECOND = `0x${'d'.repeat(40)}`;
const ORDER = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-26T10:00:00.000Z';
const TO = '2026-12-27T00:00:00.000Z';

/** One of everything that a statement can say about a member and their orders. */
const full: FullStatement = {
  deskId: '22222222-2222-4222-8222-222222222222',
  period: '2026-12-26T00:00:00.000Z/2026-12-27T00:00:00.000Z',
  from: '2026-12-26T00:00:00.000Z',
  to: TO,
  state: 'closed',
  version: 2,
  versions: [
    { version: 1, result: 'matched', closedAt: TO },
    { version: 2, result: 'mismatch', closedAt: TO },
  ],
  result: 'mismatch',
  meaning: 'It does not add up.',
  totals: { orders: 1, volume: '1234.5678', feeCharged: '0.6172839', earned: '0.30864195' },
  intafaced: '0.30864195',
  recipients: [
    {
      address: LEADER,
      earned: '0.30864195',
      check: {
        result: 'mismatch',
        reason: '0.1 USDC less than your trades.',
        next: null,
        from: AT,
        to: TO,
        earned: '0.30864195',
        earnedFromOtherDesks: '0',
        creditedByVenue: '0.20864195',
        difference: '-0.1',
        othersPaid: false,
        readings: 2,
        differences: [
          {
            kind: 'less',
            amount: '0.1',
            after: AT,
            by: TO,
            trades: [{ tradeId: '987654321', orderId: ORDER, at: AT, coin: 'BTC', amount: '0.30864195' }],
            tradesOfOtherDesks: 0,
          },
        ],
      },
    },
  ],
  fills: [
    {
      at: AT,
      account: SECOND,
      orderId: ORDER,
      splitVersion: 1,
      coin: 'BTC',
      side: 'sell',
      tradeId: '987654321',
      price: '61728.39',
      size: '0.02',
      appFee: '0.6172839',
      shares: [
        { address: LEADER, role: 'recipient', amount: '0.30864195' },
        { address: HOUSE, role: 'intafaced', amount: '0.30864195' },
      ],
    },
  ],
  ordersWithFillsToCome: 0,
  unsureOrders: [
    { account: MEMBER, orders: 1, since: AT, named: [{ orderId: ORDER, coin: 'BTC', venueSize: '7.75', listedSize: '0.02', at: AT }] },
  ],
  unsureOrdersOfOtherDesks: [
    { address: LEADER, account: MEMBER, orderId: ORDER, coin: 'ETH', venueSize: '7.75', listedSize: '0.02', at: AT },
  ],
  ordersMissingTrades: 0,
  ordersNeverShown: 0,
  ordersNotRuledOut: [
    { orderId: ORDER, account: SECOND, coin: 'BTC', size: '7.75', at: AT },
    { orderId: null, account: null, coin: 'ETH', size: '7.75', at: AT },
  ],
  ordersWithoutAgreedFee: [{ orderId: ORDER, account: MEMBER, volume: '1000', agreedFee: '0.5', chargedFee: '0' }],
  venue_reached: true,
  venue_missed: null,
  venue_asked: null,
  venue_read_at: AT,
  warnings: [],
};
/** What the leader's pay does not need, in the words of the full statement. */
const TOO_MUCH = [MEMBER, SECOND, ORDER, '987654321', '61728.39', '7.75', '1234.5678', '0.6172839', 'BTC', 'ETH', 'sell', AT];
const toldTooMuch = (answer: string) => TOO_MUCH.filter((x) => answer.includes(x));
const passes = (view: unknown) => PARTNER_DESK_STATEMENT.output.safeParse(view).success;

describe("the leader's list shows what the pay needs", () => {
  const view = closedFor(full);

  it('their own pay to the last decimal, what was credited, the difference and why, and nothing else', () => {
    expect(passes(view)).toBe(true);
    expect(view).toMatchObject({ state: 'closed', version: 2, result: 'mismatch', earned: '0.30864195' });
    expect(view.recipients).toEqual([
      {
        address: LEADER,
        earned: '0.30864195',
        madeUp: '0',
        credited: '0.20864195',
        difference: '-0.1',
        result: 'mismatch',
        words: 'The exchange credited 0.1 USDC less than the trades add up to.',
        next: 'Download the statement and send it to us.',
      },
    ]);
    expect(toldTooMuch(JSON.stringify(view))).toEqual([]);
    expect(toldTooMuch(statementCsv(view))).toEqual([]);
    expect(statementCsv(view)).toContain(`${LEADER},0.30864195,0,0.20864195,-0.1,mismatch`);
  });

  // Catches: "credited exactly" beside a difference of 0.00000002.
  it('says "exactly" only without any difference, and names the rounding where there is one', () => {
    const matched = (difference: string): FullStatement => ({
      ...full,
      result: 'matched',
      recipients: full.recipients.map((r) => ({ ...r, check: { ...r.check, result: 'matched', difference } })),
    });
    for (const words of [closedFor(matched('0')).words, closedFor(matched('0')).recipients[0]!.words])
      expect(words).toContain('The exchange credited exactly what the trades add up to.');
    for (const words of [closedFor(matched('-0.00000002')).words, closedFor(matched('-0.00000002')).recipients[0]!.words]) {
      expect(words).not.toContain('exactly');
      expect(words).toContain('It rounds each payment down, and that is all of the difference.');
    }
  });

  it('a new version says that something came late, and neither what nor when', () => {
    expect(view.words).toMatch(/^Version 2: something turned up at Hyperliquid after this had closed, and it is in these sums now\. /);
    expect(closedFor({ ...full, version: 1 }).words).not.toContain('Version');
  });

  it('an older version is cut to two digits, in its words too, or the newest one beside it would name the amount that came late', () => {
    const old = closedFor({ ...full, version: 1, versions: full.versions.map((v) => ({ ...v, closedAt: '2026-12-27T04:12:33.456Z' })) });
    expect(old.recipients[0]).toMatchObject({ earned: '0.3', credited: '0.2', difference: '-0.1' });
    expect([old.earned, old.versions[0]?.closedAt]).toEqual(['0.3', '2026-12-27T04:00:00.000Z']);
    expect(old.words).toMatch(/^This is version 1, with rounded sums\. A newer one holds\. /);
    const more = structuredClone(full);
    Object.assign(more.recipients[0]!.check, { difference: '26.375' });
    const answers = JSON.stringify([closedFor({ ...more, version: 1 }), statementCsv(closedFor({ ...more, version: 1 }))]);
    expect(answers).toContain('26 USDC more');
    expect(answers).not.toMatch(/26\.3|30864195/);
  });

  it('a match says so, with its one exception where there is one', () => {
    const check = { ...full.recipients[0]!.check, result: 'matched' as const, difference: '0' };
    const matched = { ...full, result: 'matched' as const, recipients: [{ address: LEADER, earned: '0.30864195', check }] };
    expect(closedFor(matched).words).toContain('One exception');
    expect(closedFor({ ...matched, unsureOrders: [], unsureOrdersOfOtherDesks: [], ordersNotRuledOut: [] }).words).not.toContain(
      'exception',
    );
    expect(closedFor(matched).recipients[0]).toMatchObject({ credited: '0.30864195', difference: '0', next: null });
  });

  it('a planted full trade is found, whichever list it comes back in', () => {
    const planted: Record<string, unknown>[] = [
      { fills: full.fills },
      { totals: full.totals },
      { recipients: full.recipients },
      { recipients: view.recipients.map((r) => ({ ...r, differences: full.recipients[0]?.check.differences })) },
      { unsureOrders: full.unsureOrders },
      { unsureOrdersOfOtherDesks: full.unsureOrdersOfOtherDesks },
      { ordersNotRuledOut: full.ordersNotRuledOut },
      { ordersWithoutAgreedFee: full.ordersWithoutAgreedFee },
    ];
    for (const part of planted) {
      const answer = { ...view, ...part };
      expect([Object.keys(part), passes(answer), toldTooMuch(JSON.stringify(answer)).length > 0]).toEqual([Object.keys(part), false, true]);
    }
  });

  it('a member line with one field more is refused too', () => {
    const member = { member: 1, here: true, feeSigned: true, trades: true, broughtAbout: '110' };
    const { members } = PARTNER_DESK_READ.output.shape;
    expect(members.safeParse([member]).success).toBe(true);
    for (const more of [{ account: MEMBER }, { orders: 3 }, { joinedAt: AT }, { volume: '1234.5678' }])
      expect(members.safeParse([{ ...member, ...more }]).success).toBe(false);
  });
});

it.each([
  ['0', '0'],
  ['0.25', '0.25'],
  ['1.25', '1.2'],
  ['1.299999999999999999', '1.2'],
  ['-0.0375', '-0.037'],
  ['99.5', '99'],
  ['107.75', '100'],
  ['110.4321', '110'],
  ['1290', '1200'],
  ['0.03751', '0.037'],
  ['0.000000000000000007', '0.000000000000000007'],
])('about %s is %s: two digits that count, cut', (exact, rounded) => {
  expect(about(parseAmount(exact))).toBe(rounded);
});

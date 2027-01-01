import { describe, expect, it } from 'vitest';
import { followedStop } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { coverOf, heldByUs, knowingOurs, several, unsureSays, type Cover } from '../base/cover';
import { exitChange, heldIn } from '../base/held';
import { keptSaid, positionOf } from './account';
import { standsAt } from './figures';
import { answerQuestion } from '../base/command/questions.ts';
import { dangersOf, leavingOf } from './risk/dangers';
import { walkOf } from './risk/walk';
import { ownOf } from './risk/own.testkit';
import { Exchange, type Held } from '../night/storm.testkit';
import { staysWords } from '../ui/columns/alone';
import { coverage, movable } from '../ui/desk/protection';
import { marksOf } from '../ui/desk/chart/marks';

const trade = (more: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: '2',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '20',
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: '50' },
  ...more,
});
const ours = (more: Partial<ProtectionView> = {}) =>
  followedStop({
    symbol: 'BTC-PERP',
    side: 'sell',
    triggerPrice: '95',
    quantity: '2',
    kind: 'stop_market',
    triggerSource: 'index',
    ...more,
  });
const atExchange = (price: string, remaining = '2') =>
  ({
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'market',
    reduceOnly: true,
    remaining,
    venueClientOrderId: `x:${price}`,
    trigger: { price, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  }) as Partial<VenueOrder> as VenueOrder;
const read = <T>(value: T, late = false) => ({ value, at: 1, late });
const told = (orders: VenueOrder[], held: ProtectionView[], position = trade()) =>
  positionOf(position, read(orders), null, undefined, null, read(held));

// Catches: "No stop loss" and an offer to set one beside a trade whose stop our own server holds (seen on the beta, #22024).
describe('a stop that our server holds', () => {
  it('stands on the position, and every verdict says who holds it', () => {
    const p = told([], [ours()]);
    expect(p.stop).toMatchObject({ trigger: '95', unsure: 'server' });
    expect(p.guards).toEqual([{ orderId: 'p1', kind: 'stop', trigger: '95', covers: '2', state: 'armed', rests: 'ours' }]);
    expect(p.guardsRead).toBe('known');
    const cover = coverOf(p);
    expect(cover).toEqual({ is: 'unsure', at: '95', why: 'server' });
    expect(cover.is === 'unsure' && unsureSays(cover, 'stop loss')).toBe('the stop loss waits on our server and not at the exchange');
    expect(coverage(p)).toMatchObject({ trigger: '95', unsure: 'server' });
    expect(coverage(p).none).toBeUndefined();
  });

  it('counts for a short too, where a trailing one stands now, and for a part no more than that', () => {
    const short = told(
      [],
      [ours({ side: 'buy', triggerPrice: null, currentTrigger: '104' })],
      trade({ side: 'short', liquidationPrice: { known: true, value: '150' } }),
    );
    expect(coverOf(short)).toEqual({ is: 'unsure', at: '104', why: 'server' });
    expect(coverOf(told([], [ours({ quantity: '0.5' })]))).toMatchObject({ is: 'part', covered: '0.5', bare: '1.5' });
    expect(coverOf(told([], [ours({ triggerPrice: '45' })])).is).toBe('late');
  });

  it('is none once it ended, nor for another market, the other side or a target', () => {
    const not = [
      ours({ status: 'cancelled' }),
      ours({ status: 'filled' }),
      ours({ status: 'failed' }),
      ours({ restsOn: 'venue' }),
      ours({ symbol: 'ETH-PERP' }),
      ours({ side: 'buy' }),
      ours({ role: 'take_profit', kind: 'take_profit' }),
    ];
    for (const one of not) expect(coverOf(told([], [one]))).toEqual({ is: 'none' });
  });

  it('leaves full cover to the exchange’s own stop, and is told once where both hold the same', () => {
    const both = told([atExchange('90')], [ours()]);
    expect(coverOf(both)).toEqual({ is: 'whole', at: '90' });
    // Its price and its sums are those of the stop that can be counted on: 2 × 10, not 2 × 5.
    expect(both.stop).toMatchObject({ trigger: '90', open: '-20' });
    expect(coverage(both)).toMatchObject({ status: 'Active', full: true, trigger: '90' });
    expect(several(both)).toBe(0);
    expect(both.guards!.map((g) => [g.trigger, g.rests])).toEqual([['95', 'ours'], ['90', 'exchange']]); // prettier-ignore
    expect(told([atExchange('95.0', '0')], [ours()]).guards!.map((g) => g.rests)).toEqual(['exchange']);
  });

  // Catches: "95, all of it" where the exchange holds two halves at 90 and 85, and "0 stops" where each holds one half.
  it('counts the stops that close the trade together, at the exchange alone where those are enough', () => {
    const split = told([atExchange('90', '1'), atExchange('85', '1')], [ours()]);
    expect(split.stop).toMatchObject({ trigger: '90', open: '-25' });
    expect(coverage(split)).toMatchObject({ status: '2 stops', full: false, all: true });
    // Nor is the one on our server told as one that comes after the liquidation.
    expect([coverage(split).unsure, coverage(split).lateToo]).toEqual([undefined, undefined]);
    const shared = told([atExchange('90', '1')], [ours({ quantity: '1' })]);
    expect(coverage(shared)).toMatchObject({ status: '2 stops', all: true, unsure: 'server' });
    expect(coverage(told([], [ours({ quantity: '1' }), ours({ id: 'p2', quantity: '1', triggerPrice: '92' })]))).toMatchObject({
      status: '2 stops',
      unsure: 'server',
    });
  });

  it('lets nobody say "no stop" before it was read, and never doubts a stop at the exchange for that', () => {
    const at = (orders: VenueOrder[], held: Parameters<typeof positionOf>[5]) => {
      const { guardsRead, guardsCome } = positionOf(trade(), read(orders), null, undefined, null, held);
      return [guardsRead, guardsCome];
    };
    const unread = { missing: 'unread', why: 'offline' } as const;
    expect(at([], { missing: 'loading' })).toEqual(['unknown', true]);
    expect(at([], unread)).toEqual(['unknown', undefined]);
    expect(at([], read([ours()], true))).toEqual(['old', undefined]);
    expect(at([atExchange('90')], unread)).toEqual(['known', undefined]);
    expect(at([atExchange('90', '1')], unread)).toEqual(['unknown', undefined]);
  });

  // Catches: "SOL has no stop loss you can count on" while the list of our server was still on its way.
  it('is not missed on the way out before our server’s list was read', () => {
    const words = (protections: ProtectionView[] | null) =>
      leavingOf({
        account: { positions: [trade()], orders: [], protections, markets: null, mode: 'standard', crossAvailable: null },
        equity: null,
        fills: [],
        closed: () => null,
        silent: () => false,
      } as never).words;
    expect(words(null)).toBe('No open orders at the exchange. Not every stop loss on BTC is read yet.');
    expect(words([])).toBe('No open orders at the exchange. BTC has no stop loss you can count on.');
  });

  // Catches: "SOL has no stop loss" as the heading of a danger while the list of our server was still on its way.
  it('is not called missing in the list of dangers before our server’s list was read', () => {
    const titles = (protections: ProtectionView[] | null, more = {}) =>
      dangersOf({
        account: { positions: [trade()], orders: [], protections, markets: null, mode: 'standard', crossAvailable: null },
        equity: null,
        fills: [],
        atStop: () => null,
        leaveBps: () => null,
        closed: () => null,
        silent: () => false,
        funding: () => null,
        now: 0,
        ...more,
      } as never).flatMap(({ kind, title }) => (kind === 'no stop' ? [title] : []));
    expect(titles(null)).toEqual(['BTC: not every stop loss is read yet']);
    expect(titles([])).toEqual(['BTC has no stop loss']);
    // From an address alone our server's list never comes, so nothing is promised with "yet".
    expect(titles(null, { addressOnly: true })).toEqual(['BTC has no stop loss']);
  });

  // Catches: "Your BTC trade has no stop loss on drops. Want one?" in Search, seen on the beta beside a row that said "Server 47,000".
  it('is named by Search, with what a fall would cost, and never said to be missing', () => {
    const asked = (de: boolean, guards = [ours()], from = 'walk') =>
      answerQuestion(
        { intent: 'safety', de, when: 'today', direct: true } as never,
        {
          now: 0,
          positions: [told([], guards)],
          equity: '100000',
          backingEquity: { 'BTC-PERP': '100000' },
          dangers: [
            {
              kind: 'no stop',
              market: 'BTC-PERP',
              words: 'BTC has no stop loss.',
              title: 'BTC has no stop loss',
              cost: null,
              when: '',
              fix: null,
            },
          ],
          ...(from === 'walk'
            ? {
                walk: {
                  is: 'not yet',
                  words: 'Not yet',
                  line: 'BTC has no stop loss you can count on.',
                  fix: { do: 'protect', market: 'BTC-PERP', stop: '90', target: 'keep' },
                },
              }
            : {}),
        } as never,
      );
    for (const from of ['walk', 'dangers']) {
      const en = asked(false, [ours()], from);
      expect([en.is, en.market]).toEqual(['no', 'BTC-PERP']);
      expect(en.why).toMatch(/^BTC stop loss waits on our server and not at the exchange\. A 10% fall would cost you \$\d/);
    }
    expect(asked(true).why).toBe('Auf den Stop-Loss für BTC ist kein Verlass: Er wartet auf unserem Server und nicht an der Börse');
    expect(asked(false, []).why).toMatch(/^Your BTC trade has no stop loss/);
    expect(asked(true, []).why).toMatch(/hat keinen Stop-Loss/);
  });

  // Catches: "Before you leave" and Money saying "Your BTC trade has no stop loss" beside a row that said "Server, at 47,000" (#22910).
  describe('where only the exchange’s own list was read', () => {
    const SERVER: Cover = { is: 'unsure', at: '95', why: 'server' };
    const held = (id: string, more: Partial<Held> = {}): Held =>
      ({ id, size: 1, mark: 100, entry: 100, leverage: 5, shared: true, own: 0, funding: 0, book: [[100, 1e12]], ...more }) as Held;
    const walk = (covers: Record<string, Cover>, coins = ['BTC']) => {
      const x = new Exchange('person');
      x.hours = 24;
      x.cash = { '': 10_000 };
      x.held = coins.map((id) => held(id));
      x.stops = [];
      return walkOf(ownOf(x, { covers: new Map(Object.entries(covers)) }));
    };
    const OURS = 'BTC stop loss waits on our server and not at the exchange.';

    it('the line before you leave names it, with the same cost, the same answer and the same repair', () => {
      const [with_, without] = [walk({ 'BTC-PERP': SERVER }), walk({ 'BTC-PERP': { is: 'none' } })];
      expect(without.line).toBe('Your BTC trade has no stop loss; a 10% drop would cost $10.');
      expect(with_).toEqual({ ...without, line: `${OURS} A 10% fall would cost you $10.` });
      expect(with_.is).toBe('not yet');
    });

    it('beside a trade that has none, each is told as it is', () => {
      expect(walk({ 'BTC-PERP': SERVER }, ['BTC', 'ETH']).line).toBe(`Your ETH trade has no stop loss; a 10% drop would cost $10. ${OURS}`);
      expect(walk({ 'BTC-PERP': SERVER, 'ETH-PERP': SERVER }, ['BTC', 'ETH']).line).toBe(
        'BTC and ETH stop losses wait on our server and not at the exchange.',
      );
      expect(walk({ 'BTC-PERP': { is: 'unread' } }).line).toBe('Not every stop loss on BTC is read yet.');
      const part = coverOf(told([], [ours({ quantity: '0.5' })], trade({ size: '1' })));
      expect(walk({ 'BTC-PERP': part }).line).toBe('BTC stop loss only covers 50%. A 10% fall would cost you $5 on the rest.');
    });

    it('Money names it in the exchange’s sentence, and every amount stays', () => {
      const none = (rest: string) => `Your BTC trade has no stop loss, so up to $1,002.14 stays behind it${rest}.`;
      const now = {
        heldBack: [
          { what: 'trade', symbol: 'BTC-PERP', upTo: '1002.14', words: none('') },
          { what: 'trade', symbol: 'ETH-PERP', upTo: '5', words: 'Your ETH trade has no stop loss, so up to $5.00 stays behind it.' },
          {
            what: 'order',
            symbol: 'BTC-PERP',
            upTo: '7',
            words: 'Your waiting BTC order can open a trade, so up to $7.00 stays behind it.',
          },
        ],
      } as never;
      const said = keptSaid(now as { heldBack: { words: string }[] } as never, () => new Map([['BTC-PERP', SERVER]])) as unknown as {
        heldBack: { upTo: string; words: string }[];
      };
      expect(said.heldBack.map(({ words }) => words)).toEqual([
        'Your BTC trade has its stop loss on our server and not at the exchange, so up to $1,002.14 stays behind it.',
        'Your ETH trade has no stop loss, so up to $5.00 stays behind it.',
        'Your waiting BTC order can open a trade, so up to $7.00 stays behind it.',
      ]);
      expect(knowingOurs(none(' in case the price doubles'), SERVER)).toContain(
        'on our server and not at the exchange, so up to $1,002.14',
      );
      expect(knowingOurs('BTC has no stop loss.', SERVER)).toBe(OURS);
      expect(knowingOurs('The BTC stop loss covers only 1 of 2.', SERVER)).toBe(`Part of the ${OURS}`);
      for (const cover of [undefined, { is: 'none' }, { is: 'whole', at: '90' }] as const)
        expect(knowingOurs(none(''), cover)).toBe(none(''));
    });

    it('what stays at the exchange says it once', () => {
      const leaving = leavingOf({
        account: { positions: [trade()], orders: [], protections: [ours()], markets: null, mode: 'standard', crossAvailable: null },
        equity: null,
        fills: [],
        closed: () => null,
        silent: () => false,
      } as never);
      expect(leaving.words).toBe(`No open orders at the exchange. ${OURS}`);
      expect(staysWords(leaving, walk({ 'BTC-PERP': SERVER }))).toBe('No open orders at the exchange.');
    });
  });

  it('is never offered to be moved here, and its own price can be set at the exchange', () => {
    const p = told([], [ours()]);
    expect([movable(p), heldByUs(p)]).toEqual([null, true]);
    const mark = marksOf({ position: p, orders: [], alerts: [], waits: [], cash: String, share: String, size: String } as never).find(
      (m) => m.kind === 'stop',
    );
    expect(mark).toMatchObject({ value: '95', extra: 'our server', drag: false });
    expect(exitChange(heldIn('BTC-PERP', { positions: [p], owned: null }), 'stop', '95')).toMatchObject({
      changed: true,
      action: 'Review',
    });
  });

  it('changes no sum of what a fall costs: nobody can count on it', () => {
    expect(standsAt(told([], [ours()]), '80')).toMatchObject({ price: '80', ends: null });
    expect(standsAt(told([atExchange('90')], [ours()]), '80')).toMatchObject({ price: '90', ends: 'stop' });
  });
});

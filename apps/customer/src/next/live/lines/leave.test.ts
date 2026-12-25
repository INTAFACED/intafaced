import { describe, expect, it } from 'vitest';
import type { Danger, Market, Position } from '../../plug.ts';
import type { Facts } from '../../plug/lines.ts';
import { isValidLine } from '../../base/one-line.ts';
import { leave } from './leave.ts';

const MORNING = Date.UTC(2026, 11, 26, 9, 15, 0);
const NOON = Date.UTC(2026, 11, 26, 12, 0, 0);
const NIGHT = Date.UTC(2026, 11, 26, 23, 30, 0);

const BTC: Market = {
  id: 'BTC-PERP',
  base: 'BTC',
  quote: 'USDC',
  name: 'Bitcoin',
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.001',
  priceStep: () => '1',
  minValue: '10',
};

const ETH: Market = {
  ...BTC,
  id: 'ETH-PERP',
  base: 'ETH',
  name: 'Ethereum',
  priceStep: () => '0.1',
};

const makePosition = (over: Partial<Position> = {}): Position => ({
  market: 'BTC-PERP',
  side: 'long',
  size: '0.2',
  entry: '90000',
  mark: '90000',
  value: '18000',
  profit: '0',
  share: '0',
  margin: '1800',
  leverage: '10',
  marginMode: 'cross',
  liquidation: '84300',
  room: '0.0633',
  stop: null,
  target: null,
  guardsRead: 'known',
  paid: null,
  openedAt: MORNING - 3_600_000,
  ...over,
});

const baseFacts = (over: Partial<Facts> = {}): Facts => ({
  now: MORNING,
  mode: 'test',
  account: {
    is: 'known',
    at: MORNING,
    value: { equity: '10000', free: '8200', withdrawable: '8200', marginUsed: '1800', openProfit: '0' },
  },
  positions: { is: 'known', at: MORNING, value: [] },
  orders: { is: 'known', at: MORNING, value: [] },
  markets: { is: 'known', at: MORNING, value: [BTC, ETH] },
  quotes: { is: 'known', at: MORNING, value: {} },
  dangers: { is: 'known', at: MORNING, value: [] },
  ...over,
});

describe('leave ("Before you go")', () => {
  it('stays completely silent for calm accounts, covered positions, and watched accounts', () => {
    expect(leave(baseFacts())).toBeNull();
    const covered = makePosition({
      stop: { orderId: 's1', trigger: '88000', result: '-400', open: '-400' },
    });
    expect(leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [covered] } }))).toBeNull();
    expect(
      leave(
        baseFacts({
          mode: 'watching',
          positions: { is: 'known', at: MORNING, value: [makePosition()] },
        }),
      ),
    ).toBeNull();
  });

  it('speaks at any hour (morning, noon, night) when a trade has no stop and reuses dangers.ts figures and fix', () => {
    const danger: Danger = {
      kind: 'no stop',
      market: 'BTC-PERP',
      words: 'BTC has no stop. 6.3% lower · Liquidation: at worst ≈−$1,140.',
      cost: '1140',
      fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
    };
    for (const now of [MORNING, NOON, NIGHT]) {
      const line = leave(
        baseFacts({
          now,
          positions: { is: 'known', at: now, value: [makePosition()] },
          dangers: { is: 'known', at: now, value: [danger] },
        }),
      );
      expect(line).not.toBeNull();
      expect(isValidLine(line!, now)).toBe(true);
      expect(line!.moment).toBe('leave');
      expect(line!.urgency).toBe('unprotected');
      expect(line!.words).toBe('BTC has no stop. A bad night could cost you $1,140.');
      expect(line!.button).toBe('Add a stop');
      expect(line!.press).toEqual(danger.fix);
      expect(line!.stake).toBe('1140');
    }
  });

  it('computes exact stop and cost from position + usualStop when dangers is empty (e.g. REPLAY snapshots)', () => {
    const line = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [makePosition()] },
        usualStop: { is: 'known', at: MORNING, value: '0.02' },
      }),
    );
    expect(line).not.toBeNull();
    expect(isValidLine(line!, MORNING)).toBe(true);
    // Exact distance from 90000 to 84300 is 5700 * 0.2 = 1140.
    expect(line!.stake).toBe('1140');
    expect(line!.words).toBe('BTC has no stop. A bad night could cost you $1,140.');
    expect(line!.press).toMatchObject({ do: 'protect', market: 'BTC-PERP', target: 'keep' });
  });

  it('handles partial stops, late stops, fired stops, and picks the largest exact stake first', () => {
    const partial = makePosition({
      market: 'ETH-PERP',
      size: '10',
      entry: '3000',
      mark: '3000',
      value: '30000',
      liquidation: '2800',
      stop: { orderId: 's1', trigger: '2950', result: null, open: null, covers: '0.4', bare: '6' },
      guards: [{ orderId: 's1', kind: 'stop', trigger: '2950', covers: '4', state: 'armed', rests: 'exchange' }],
    });
    const partLine = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [partial] } }));
    expect(partLine?.words).toContain('ETH stop only covers 40%.');
    expect(partLine?.button).toBe('Cover it');
    expect(partLine?.press).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '2950', target: 'keep' });
    // Bare size 6 * (3000 - 2800) = 1200.
    expect(partLine?.stake).toBe('1200');

    const late = makePosition({
      stop: { orderId: 's2', trigger: '83000', result: null, open: null, covers: '0', bare: '0.2' },
    });
    const lateLine = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [late] } }));
    expect(lateLine?.words).toContain('BTC stop comes after liquidation.');
    expect(lateLine?.button).toBe('Move stop');

    const fired = makePosition({
      fired: { trigger: '88500', done: '0.05', left: '0.15' },
    });
    const firedLine = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [fired] } }));
    expect(firedLine?.words).toContain('BTC stop fired');
    expect(firedLine?.press).toEqual({ open: 'desk', market: 'BTC-PERP' });
  });

  it('never claims "no stop" when guardsRead is unknown or old, and stays honest when cost is null', () => {
    const unknownGuards = makePosition({ guardsRead: 'unknown' });
    const oldGuards = makePosition({ guardsRead: 'old' });
    for (const pos of [unknownGuards, oldGuards]) {
      const line = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [pos] } }));
      expect(line?.unread).toBe(true);
      expect(line?.words).toBe('BTC stops can’t be read right now.');
      expect(line?.words).not.toContain('no stop');
      expect(isValidLine(line!, MORNING)).toBe(true);
    }

    const uncomputableDanger: Danger = {
      kind: 'no stop',
      market: 'BTC-PERP',
      words: 'BTC has no stop. What that can cost can’t be worked out right now.',
      cost: null,
      fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
    };
    const unreadCost = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [makePosition()] },
        dangers: { is: 'known', at: MORNING, value: [uncomputableDanger] },
      }),
    );
    expect(unreadCost?.unread).toBe(true);
    expect(unreadCost?.words).toContain('can’t be read right now');
    expect(isValidLine(unreadCost!, MORNING)).toBe(true);
  });

  it('reuses the walk-away judge when waiting orders could open while away', () => {
    const line = leave(
      baseFacts({
        orders: {
          is: 'known',
          at: MORNING,
          value: [
            {
              id: 'o1',
              market: 'BTC-PERP',
              side: 'buy',
              kind: 'limit',
              size: '0.1',
              filled: '0',
              price: '85000',
              trigger: null,
              closesOnly: false,
              at: MORNING,
            },
          ],
        },
        walk: {
          is: 'known',
          at: MORNING,
          value: {
            is: 'not yet',
            words: 'Not yet',
            line: 'One BTC order waits and can open a position while you’re away.',
            fix: { do: 'cancel', market: 'BTC-PERP', orders: ['o1'] },
          },
        },
      }),
    );
    expect(line).not.toBeNull();
    expect(isValidLine(line!, MORNING)).toBe(true);
    expect(line!.stake).toBe('8500');
    expect(line!.button).toBe('Cancel waiting');
    expect(line!.press).toEqual({ do: 'cancel', market: 'BTC-PERP', orders: ['o1'] });
  });
});

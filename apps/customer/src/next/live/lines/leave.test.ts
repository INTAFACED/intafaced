import { describe, expect, it } from 'vitest';
import type { Danger, Market, Position } from '../../plug.ts';
import type { Facts } from '../../plug/lines.ts';
import type { Walk } from '../../plug/waits.ts';
import { isValidLine } from '../../base/one-line.ts';
import { behindEach } from '../../base/aside.ts';
import { unprotected } from '../../base/command/questions.ts';
import { leave, leaveComes } from './leave.ts';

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
  // Catches: no place kept for the sentence while its loss is read, or one kept for a trade that is protected, or on an account that is only watched.
  it('comes in a moment for a trade without its whole protection, as long as its loss is being read', () => {
    const open = (...value: Position[]) => ({ positions: { is: 'known' as const, at: MORNING, value } });
    const covered = makePosition({ stop: { orderId: 's1', trigger: '88000', result: '-400', open: '-400' } });
    const reads = { dangers: { is: 'loading' as const } };
    expect(leaveComes(baseFacts({ ...open(makePosition()), ...reads }))).toBe(true);
    expect(leaveComes(baseFacts({ ...open(makePosition()), account: { is: 'loading' } }))).toBe(true);
    expect(leaveComes(baseFacts({ ...open(makePosition()), worstDay: {} }))).toBe(true);
    expect(leaveComes(baseFacts(open(makePosition())))).toBe(false);
    expect(leaveComes(baseFacts({ ...open(covered), ...reads }))).toBe(false);
    expect(leaveComes(baseFacts({ ...open(), ...reads }))).toBe(false);
    expect(leaveComes(baseFacts({ positions: { is: 'loading' }, ...reads }))).toBe(false);
    expect(leaveComes(baseFacts({ ...open(makePosition()), ...reads, mode: 'watching' }))).toBe(false);
  });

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

  // Catches: a loss of $7,295 on an account that holds $3,402, because the read of what it holds failed.
  it('says no loss for a trade on shared money that nobody can read, and still says that it has no stop', () => {
    const pos = makePosition({ value: '29857.96', size: '0.3317551', room: '0.0633' });
    const said = (over: Partial<Facts>) =>
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [pos] },
          worstDay: { 'BTC-PERP': { down: '0.2443', up: '0.2' } },
          ...over,
        }),
      );
    const holds = (more: object) => ({
      account: {
        is: 'known',
        at: MORNING,
        value: { equity: '3402', free: '0', withdrawable: '0', marginUsed: '0', openProfit: '0', ...more },
      } as const,
    });
    expect(said(holds({}))).toMatchObject({
      words: 'BTC’s worst day this year would close your trade, costing up to $3,402.',
      stake: '3402',
    });
    const unread = 'Your BTC trade has no stop loss on drops. What a bad move would cost can’t be read right now.';
    expect(said({ account: { is: 'unknown', why: 'TEST' } })).toMatchObject({ words: unread, stake: '0', unread: true });
    expect(said(holds({ equity: null }))).toMatchObject({ words: unread, stake: '0', unread: true });
  });

  describe('a trade in a list of markets that has money of its own', () => {
    const market = 'xyz:TSLA-PERP';
    const pos = makePosition({ market, size: '0.0652', mark: '50000', value: '3260', liquidation: '42000', room: '0.16' });
    const worstDay = { [market]: { down: '0.2107', up: '0.2' } };
    const list = (name: string, equity: string | null) => ({ list: name, equity, free: null, marginUsed: null, rate: '1' });
    const holding = (own: string | null) => ({
      equity: '10000',
      free: null,
      withdrawable: '0',
      marginUsed: '0',
      openProfit: '0',
      together: { equity: null, free: null, marginUsed: null, lists: [list('', '10000'), list('xyz', own)] },
    });

    // Catches: a loss of $687 for a trade whose list holds $120, because only the exchange's own list was looked at.
    it('is counted with the money of that list, and named without a loss where that is not known', () => {
      const said = (own: string | null) => {
        const account = { is: 'known', at: MORNING, value: holding(own) } as const;
        const line = leave(baseFacts({ account, positions: { is: 'known', at: MORNING, value: [pos] }, worstDay }))!;
        return [line.words, line.stake];
      };
      expect(said('120')).toEqual(['TSLA’s worst day this year would close your trade, costing up to $120.', '120']);
      expect(said('900')).toEqual(['TSLA’s worst day this year would close your trade, costing $687.', '687']);
      expect(said(null)).toEqual(['Your TSLA trade has no stop loss on drops. What a bad move would cost can’t be read right now.', '0']);
    });
    it('costs the same in the search', () => {
      const cost = (own: string | null) => {
        const backingEquity = behindEach(holding(own), [pos]);
        return unprotected(market, { now: MORNING, equity: '10000', positions: [pos], worstDay, backingEquity })!.cost;
      };
      expect(['120', '900', null].map(cost)).toEqual(['120', '687', null]);
    });
  });

  // Catches: "costing up to $3,402" beside a trade that has $402 of them set aside for itself.
  it('ends the loss of a trade on shared money at what the isolated ones leave: 3,402 − 402 = 3,000', () => {
    const pos = makePosition({ value: '29857.96', size: '0.3317551' });
    const alone = makePosition({ market: 'ETH-PERP', marginMode: 'isolated', margin: '402', liquidation: null, room: null });
    const line = leave(
      baseFacts({
        account: {
          is: 'known',
          at: MORNING,
          value: { equity: '3402', free: '0', withdrawable: '0', marginUsed: '402', openProfit: '0' },
        },
        positions: { is: 'known', at: MORNING, value: [pos, alone] },
        worstDay: { 'BTC-PERP': { down: '0.2443', up: '0.2' } },
      }),
    );
    expect(line).toMatchObject({ words: 'BTC’s worst day this year would close your trade, costing up to $3,000.', stake: '3000' });
  });

  it('speaks at any hour (morning, noon, night) using the coin worst day this year, capped at max real loss', () => {
    const danger: Danger = {
      kind: 'no stop',
      market: 'BTC-PERP',
      words: 'BTC has no stop. 26% lower · Liquidation: at worst ≈−$4,189.41.',
      cost: '4189.41',
      when: 'at worst, if it falls 26%',
      fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
    };
    const worstDay = { 'BTC-PERP': { down: '0.14', up: '0.12' } };
    for (const now of [MORNING, NOON, NIGHT]) {
      const line = leave(
        baseFacts({
          now,
          positions: { is: 'known', at: now, value: [makePosition()] },
          dangers: { is: 'known', at: now, value: [danger] },
          worstDay,
        }),
      );
      expect(line).not.toBeNull();
      expect(isValidLine(line!, now)).toBe(true);
      expect(line!.moment).toBe('leave');
      expect(line!.urgency).toBe('unprotected');
      // 0.2 * 90000 = $18,000 * 14% = $2,520 (strictly under the $4,189.41 liquidation cap; 14% >= 6.33% room -> closes trade).
      expect(line!.words).toBe('BTC’s worst day this year would close your trade, costing $2,520.');
      expect(line!.button).toBe('Set stop loss');
      // Prefills min(0.5 × worst day 14%, 0.85 × room 6.333%) = 90000 - 0.85 * (90000 - 84300) = 85155 (not tight 87300).
      expect(line!.press).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '85155', target: 'keep' });
      expect(line!.stake).toBe('2520');
    }
  });

  it('prefills min(0.5 × worst day, 0.85 × room) in the right direction for long and short, and keeps today’s proposal when worst day is unread', () => {
    // Long where 0.5 × worst day (10.535%) < 0.85 × room (15.61%): 49000 - floor(49000 * 0.10535) -> ceil 43838.
    const longPos = makePosition({ mark: '49000', entry: '49000', liquidation: '40000', room: '0.1837', value: '9800' });
    const longLine = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [longPos] },
        dangers: {
          is: 'known',
          at: MORNING,
          value: [
            {
              kind: 'no stop',
              market: 'BTC-PERP',
              words: 'BTC has no stop.',
              cost: '1800',
              fix: { do: 'protect', market: 'BTC-PERP', stop: '48755', target: 'keep' },
            },
          ],
        },
        worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
      }),
    );
    expect(longLine?.press).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '43838', target: 'keep' });

    // Short where 0.5 × worst day (20%) < 0.85 × room (25.5%): 3000 + 600 = 3600 (above mark, below liq 3900).
    const shortPos = makePosition({
      market: 'ETH-PERP',
      side: 'short',
      size: '3',
      mark: '3000',
      entry: '3000',
      liquidation: '3900',
      room: '0.3',
      value: '9000',
    });
    const shortLine = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [shortPos] },
        dangers: {
          is: 'known',
          at: MORNING,
          value: [
            {
              kind: 'no stop',
              market: 'ETH-PERP',
              words: 'ETH has no stop.',
              cost: '2700',
              fix: { do: 'protect', market: 'ETH-PERP', stop: '3015', target: 'keep' },
            },
          ],
        },
        worstDay: { 'ETH-PERP': { down: '0.25', up: '0.4' } },
      }),
    );
    expect(shortLine?.button).toBe('Set stop loss');
    expect(shortLine?.press).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '3600', target: 'keep' });

    // No worst day readable -> keeps today's danger.fix (87300) rather than inventing a worst day.
    const fallbackDanger: Danger = {
      kind: 'no stop',
      market: 'BTC-PERP',
      words: 'BTC has no stop.',
      cost: '1800',
      fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
    };
    const unreadLine = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [makePosition()] },
        dangers: { is: 'known', at: MORNING, value: [fallbackDanger] },
      }),
    );
    expect(unreadLine?.press).toEqual(fallbackDanger.fix);
  });

  // Catches: two wide stops on the same money, each worked out as if the other trade stood still, that together come after the forced close.
  it('keeps the proposal worked out for the whole account while another trade shares its money', () => {
    const fix = { do: 'protect', market: 'BTC-PERP', stop: '89300', target: 'keep' } as const;
    const danger: Danger = { kind: 'no stop', market: 'BTC-PERP', words: 'BTC has no stop.', cost: '1800', fix };
    const other = { market: 'ETH-PERP', mark: '3000', entry: '3000', size: '1', value: '3000', liquidation: '2500', room: '0.1667' };
    const press = (marginMode: 'cross' | 'isolated') =>
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [makePosition(), makePosition({ ...other, marginMode })] },
          dangers: { is: 'known', at: MORNING, value: [danger] },
          worstDay: { 'BTC-PERP': { down: '0.14', up: '0.12' } },
        }),
      )?.press;
    expect(press('cross')).toEqual(fix);
    expect(press('isolated')).toEqual({ ...fix, stop: '85155' });
  });

  // Catches: Home/desk/phone falling back to tight 0.15–3% stops on shared money even when the judge proved a wider joint stop set.
  it('uses the judge-verified shared-money stops on Home/desk/phone before and after the first stop is set', () => {
    const tightBtc = { do: 'protect', market: 'BTC-PERP', stop: '89300', target: 'keep' } as const;
    const tightEth = { do: 'protect', market: 'ETH-PERP', stop: '2940', target: 'keep' } as const;
    const btcPos = makePosition({
      market: 'BTC-PERP',
      mark: '90000',
      entry: '90000',
      size: '0.2',
      value: '18000',
      liquidation: '84300',
      room: '0.0633',
    });
    const ethPos = makePosition({
      market: 'ETH-PERP',
      mark: '3000',
      entry: '3000',
      size: '5',
      value: '15000',
      liquidation: '2750',
      room: '0.0833',
    });
    const worstDay = { 'BTC-PERP': { down: '0.21', up: '0.20' }, 'ETH-PERP': { down: '0.22', up: '0.20' } };

    // Both bare on shared money -> offers the judge-verified joint wide stop for BTC (not tight 89300).
    const first = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [btcPos, ethPos] },
        dangers: {
          is: 'known',
          at: MORNING,
          value: [
            { kind: 'no stop', market: 'BTC-PERP', words: 'BTC has no stop.', cost: '3780', fix: tightBtc },
            { kind: 'no stop', market: 'ETH-PERP', words: 'ETH has no stop.', cost: '3300', fix: tightEth },
          ],
        },
        worstDay,
        stops: { 'BTC-PERP': '86100', 'ETH-PERP': '2860.5' },
      }),
    );
    expect(first?.press).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '86100', target: 'keep' });

    // After BTC stop is set -> ETH is still on shared cross money and gets its updated joint stop (not tight 2940).
    const btcCovered = { ...btcPos, stop: { orderId: 's1', trigger: '86100', result: null, open: null } };
    const second = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [btcCovered, ethPos] },
        dangers: {
          is: 'known',
          at: MORNING,
          value: [{ kind: 'no stop', market: 'ETH-PERP', words: 'ETH has no stop.', cost: '3300', fix: tightEth }],
        },
        worstDay,
        stops: { 'ETH-PERP': '2855.2' },
      }),
    );
    expect(second?.press).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '2855.2', target: 'keep' });
  });

  it('stays quiet for a bare trade whose worst day this year would not force-close it (REPLAY no_stop_prod_wd_liq), even with a walk protect fix', () => {
    // Liquidation 26% away, BTC worst day 21.07% -> worst day does NOT close it by force -> quiet proactively.
    const safeBare = makePosition({ liquidation: '66600', room: '0.26' });
    const quiet = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [safeBare] },
        dangers: {
          is: 'known',
          at: MORNING,
          value: [
            {
              kind: 'no stop',
              market: 'BTC-PERP',
              words: 'BTC has no stop loss.',
              cost: '4189.41',
              when: 'at worst, if it falls 26%',
              fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
            },
          ],
        },
        walk: {
          is: 'known',
          at: MORNING,
          value: {
            is: 'not yet',
            words: 'Not yet',
            line: 'BTC has no stop loss.',
            fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
          },
        },
        worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
      }),
    );
    expect(quiet).toBeNull();

    // Catches: a waiting order that nobody hears of any more, because the trade beside it is named first and kept quiet here.
    const cancel = { do: 'cancel', market: 'ETH-PERP', orders: ['7'] } as const;
    const other = {
      is: 'not yet',
      words: 'Not yet',
      line: 'An order for ETH waits and can open something while you’re away.',
      fix: cancel,
    } as const;
    const bare = { is: 'not yet', words: 'Not yet', line: 'Your BTC trade has no stop loss.', fix: null, bare: ['BTC-PERP'] } as const;
    const beside = (walk: Walk) =>
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [safeBare] },
          walk: { is: 'known', at: MORNING, value: walk },
          worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
        }),
      );
    expect(beside(bare)).toBeNull();
    expect(beside({ ...bare, other })).toMatchObject({ words: other.line, press: cancel });

    // Also stays silent when walk has no fix (e.g. closed market) for that silenced bare trade.
    expect(
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [safeBare] },
          walk: {
            is: 'known',
            at: MORNING,
            value: { is: 'not yet', words: 'Not yet', line: 'BTC has no stop loss.', fix: null },
          },
          worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
        }),
      ),
    ).toBeNull();
    expect(
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [{ ...safeBare, side: 'short', liquidation: '113400' }] },
          walk: {
            is: 'known',
            at: MORNING,
            value: { is: 'not yet', words: 'Not yet', line: 'BTC has no stop loss.', fix: null },
          },
          worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
        }),
      ),
    ).toBeNull();

    // No liquidation price at all (1x spot-equivalent) -> quiet proactively.
    const noLiq = makePosition({ liquidation: null, room: null, noLiquidation: true });
    expect(
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [noLiq] },
          worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
        }),
      ),
    ).toBeNull();

    // Catches: a trade without a stop that nobody is warned about, because the exchange didn't say where it would close it. "Not known" and "at no price"
    // both reach this as a missing price, so no type tells them apart.
    const unknown = makePosition({ liquidation: null, room: null, unread: ['liquidation'] });
    const told = (value: Position[]) =>
      leave(baseFacts({ positions: { is: 'known', at: MORNING, value }, worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } } }));
    expect(told([unknown])?.id).toBe('leave:BTC-PERP:no-stop');
    expect(told([unknown])?.words).not.toMatch(/would close/);
    // It has a stop, so nobody says that it has none.
    const stopped = { ...unknown, stop: { orderId: 's1', trigger: '88000', result: null, open: null } };
    expect(told([stopped])).toBeNull();

    // Partial stop, late stop, fired stop, and unread guards STILL speak even when liquidation is 40% away.
    const safePart = makePosition({
      liquidation: '54000',
      room: '0.40',
      stop: { orderId: 's1', trigger: '88000', result: null, open: null, covers: '0.4', bare: '0.12' },
    });
    expect(
      leave(
        baseFacts({
          positions: { is: 'known', at: MORNING, value: [safePart] },
          worstDay: { 'BTC-PERP': { down: '0.2107', up: '0.18' } },
        }),
      )?.button,
    ).toBe('Cover it');
  });

  it('names the 10% move explicitly when daily history cannot be read, and caps at what can really be lost', () => {
    const line = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [makePosition()] },
        usualStop: { is: 'known', at: MORNING, value: '0.02' },
      }),
    );
    expect(line).not.toBeNull();
    expect(isValidLine(line!, MORNING)).toBe(true);
    // 10% of $18,000 = $1,800 (under $10,000 cross equity; 10% >= 6.33% room -> closes trade).
    expect(line!.stake).toBe('1800');
    expect(line!.words).toBe('A 10% fall would close your BTC trade, costing $1,800.');
    expect(line!.press).toMatchObject({ do: 'protect', market: 'BTC-PERP', target: 'keep' });

    // Tight cross equity ($900) caps the 10% fall strictly so it never exceeds what can really be lost.
    const capped = leave(
      baseFacts({
        account: {
          is: 'known',
          at: MORNING,
          value: { equity: '900', free: '100', withdrawable: '100', marginUsed: '800', openProfit: '0' },
        },
        positions: { is: 'known', at: MORNING, value: [makePosition()] },
      }),
    );
    expect(capped!.stake).toBe('900');
    expect(capped!.words).toBe('A 10% fall would close your BTC trade, costing up to $900.');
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
    const partLine = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [partial] },
        worstDay: { 'ETH-PERP': { down: '0.15', up: '0.12' } },
      }),
    );
    expect(partLine?.words).toBe('ETH stop loss only covers 40%. Its worst day this year would cost you $2,700 on the rest.');
    expect(partLine?.button).toBe('Cover it');
    expect(partLine?.press).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '2950', target: 'keep' });
    // Bare size 6 * 3000 = $18,000 * 15% = $2,700.
    expect(partLine?.stake).toBe('2700');

    const late = makePosition({
      stop: { orderId: 's2', trigger: '83000', result: null, open: null, covers: '0', bare: '0.2' },
    });
    const lateLine = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [late] } }));
    expect(lateLine?.words).toBe('BTC stop loss doesn’t clear liquidation. A 10% fall would cost you $1,800.');
    expect(lateLine?.button).toBe('Move stop loss');

    // It stands for all of it and may not hold: nobody says that it has none, and nobody is silent either.
    const may = makePosition({
      liquidation: '87000',
      stop: { orderId: 's3', trigger: '88500', result: null, open: null, unsure: 'limit' },
    });
    const mayLine = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [may] } }));
    expect(mayLine?.words).toBe('BTC stop loss may not hold. A 10% fall would cost you $1,800.');

    const fired = makePosition({
      fired: { trigger: '88500', done: '0.05', left: '0.15' },
    });
    const firedLine = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [fired] } }));
    expect(firedLine?.words).toContain('BTC stop loss fired');
    expect(firedLine?.press).toEqual({ open: 'desk', market: 'BTC-PERP' });
  });

  it('never claims "no stop" when guardsRead is unknown or old, and stays honest when mark is unreadable', () => {
    const unknownGuards = makePosition({ guardsRead: 'unknown' });
    const oldGuards = makePosition({ guardsRead: 'old' });
    for (const pos of [unknownGuards, oldGuards]) {
      const line = leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [pos] } }));
      expect(line?.unread).toBe(true);
      expect(line?.words).toBe('BTC stop loss can’t be read right now.');
      expect(line?.words).not.toContain('no stop');
      expect(line?.words).not.toContain('no stop loss');
      expect(isValidLine(line!, MORNING)).toBe(true);
    }

    const unreadableMark = makePosition({ mark: '0' });
    const unreadCost = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [unreadableMark] },
      }),
    );
    expect(unreadCost?.unread).toBe(true);
    expect(unreadCost?.words).toBe('Your BTC trade has no stop loss on drops. What a bad move would cost can’t be read right now.');
    expect(isValidLine(unreadCost!, MORNING)).toBe(true);
  });

  // Catches: "SOL stop loss can't be read right now." for a second after a close, while the newer orders were only on their way.
  it('stays quiet while the orders after one that just left are on their way, also beside a trade it already judged', () => {
    const coming = makePosition({ guardsRead: 'unknown', guardsCome: true });
    expect(leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [coming] } }))).toBeNull();
    const bare = makePosition({ market: 'ETH-PERP', guardsRead: 'unknown' });
    expect(leave(baseFacts({ positions: { is: 'known', at: MORNING, value: [coming, bare] } }))?.words).toBe(
      'ETH stop loss can’t be read right now.',
    );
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

  it('offers pulling stops closer with the new loss, or trimming the heaviest trade when no stop set can hold', () => {
    const btc = makePosition({
      market: 'BTC-PERP',
      mark: '100',
      entry: '100',
      size: '1',
      value: '100',
      stop: { orderId: 's1', trigger: '90', result: '-10', open: '-10', ahead: '-10' },
    });
    const eth = makePosition({
      market: 'ETH-PERP',
      mark: '100',
      entry: '100',
      size: '1',
      value: '100',
      stop: { orderId: 's2', trigger: '89', result: '-11', open: '-11', ahead: '-11' },
    });

    const pulled = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [btc, eth] },
        walk: {
          is: 'known',
          at: MORNING,
          value: {
            is: 'not yet',
            words: 'Not yet',
            line: 'If BTC and ETH leap against you together, the exchange can close you before the stops do.',
            fix: { do: 'protect', market: 'ETH-PERP', stop: '94.5', target: 'keep' },
            fixLoss: '11.45',
            tighten: [
              { market: 'ETH-PERP', stop: '94.5', loss: '5.6' },
              { market: 'BTC-PERP', stop: '94.5', loss: '5.85' },
            ],
          },
        },
      }),
    );
    expect(pulled).not.toBeNull();
    expect(isValidLine(pulled!, MORNING)).toBe(true);
    expect(pulled!.button).toBe('Move ETH stop (1 of 2; $11.45 total after both)');
    expect(pulled!.press).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '94.5', target: 'keep' });

    // Even when only one stop moves on the second step, fixLoss covers both trades so the button still says "total".
    const pulledSecond = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [btc, eth] },
        walk: {
          is: 'known',
          at: MORNING,
          value: {
            is: 'not yet',
            words: 'Not yet',
            line: 'If BTC and ETH leap against you together, the exchange can close you before the stops do.',
            fix: { do: 'protect', market: 'BTC-PERP', stop: '94.5', target: 'keep' },
            fixLoss: '11.45',
            fixLossCount: 2,
            tighten: [{ market: 'BTC-PERP', stop: '94.5', loss: '5.85' }],
          },
        },
      }),
    );
    expect(pulledSecond?.button).toBe('Move BTC stop (new loss $11.45 total)');

    const shrunk = leave(
      baseFacts({
        positions: { is: 'known', at: MORNING, value: [btc, eth] },
        walk: {
          is: 'known',
          at: MORNING,
          value: {
            is: 'not yet',
            words: 'Not yet',
            line: 'If BTC and ETH leap against you together, the exchange can close you before the stops do. Moving the stops closer isn’t enough.',
            fix: { do: 'close', market: 'ETH-PERP', share: '0.4', kind: 'market' },
          },
        },
      }),
    );
    expect(shrunk).not.toBeNull();
    expect(isValidLine(shrunk!, MORNING)).toBe(true);
    expect(shrunk!.words).toContain('Moving the stops closer isn’t enough.');
    expect(shrunk!.button).toBe('Cut ETH by 40%');
    expect(shrunk!.press).toEqual({ do: 'close', market: 'ETH-PERP', share: '0.4', kind: 'market' });
  });
});

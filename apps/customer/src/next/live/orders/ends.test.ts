// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition, VenuePreview } from '../../../features/trade/venue-api';
import type { Draft } from '../../plug';
import { asExchange } from './ends';
import type { Facts } from './facts';
import type { Plan, Step } from './plan';
import { judgeOpen, judgeProtect } from './rules';

const known = <T>(value: T) => ({ known: true as const, value });
const UNKNOWN = { known: false as const };
type Side = 'long' | 'short';

/** A market at this price that keeps 5% of a position's value, at ten times leverage and with margin of its own. */
const facts = (price: string, position: VenuePosition | null = null, orders: VenueOrder[] = []) =>
  ({
    owner: '0xaa',
    status: { venue: { id: 'sim' }, builder: { feeBps: '0' }, exitsWithEntry: true, closeSlippageBps: 1000 },
    market: {
      symbol: 'X-PERP',
      kind: 'perpetual',
      quoteAsset: 'USDC',
      status: 'open',
      tickSize: '0.1',
      lotSize: '0.1',
      minOrderNotional: '10',
      orderTypes: ['market', 'limit'],
      triggerSources: ['mark'],
      marginModes: ['isolated'],
      maxLeverageBps: 100_000,
      marginTiers: known([{ fromNotional: '0', maxLeverageBps: 100_000, maintenanceRate: '0.05', maintenanceDeduction: '0' }]),
      mark: known(price),
      takerFeeBps: known('0'),
      makerFeeBps: known('0'),
    },
    best: { symbol: 'X-PERP', bid: price, ask: price },
    leverage: { symbol: 'X-PERP', leverageBps: 100_000, marginMode: 'isolated' },
    positions: position ? [position] : [],
    orders,
    summary: null,
    soFar: null,
  }) as never as Facts;
const held = (side: Side, liquidationPrice: VenuePosition['liquidationPrice'] = UNKNOWN): VenuePosition => ({
  symbol: 'X-PERP',
  side,
  size: '1',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '10',
  leverageBps: 100_000,
  liquidationPrice,
});
const stopOf = (side: Side, price: string) =>
  ({
    venueClientOrderId: '0x1',
    symbol: 'X-PERP',
    side: side === 'long' ? 'sell' : 'buy',
    type: 'market',
    remaining: '1',
    reduceOnly: true,
    trigger: { price, role: 'stop_loss', state: 'waiting' },
  }) as never as VenueOrder;
const open = (side: Side, price: string, stop: string) =>
  ({
    do: 'open',
    market: 'X-PERP',
    side,
    kind: 'limit',
    price,
    size: { in: 'base', amount: '1' },
    stop,
    target: 'none',
  }) as Extract<Draft, { do: 'open' }>;
const about = (problems: readonly { code: string; weight: string }[]) =>
  problems.filter(({ code }) => /stop_past|too_late/.test(code)).map(({ code, weight }) => `${weight} ${code}`);
const REFUSED = ['stops next.stop_past_liquidation'];

// Catches: a stop that looks like protection and never fires, because the exchange closes the position before the price gets there.
describe('a stop behind the liquidation price', () => {
  it.each([
    // 10 behind 1 at 100: gone where 10 − (100 − p) = 5% of p, at 90 / 0.95 = 94.74 for a long and 110 / 1.05 = 104.76 for a short,
    // which on steps of 0.1 is said to be 94.8 and 104.7. Within 0.1% of that is as good as behind it: 94.8948 and 104.5953.
    ['long', '94.8', '94.9'],
    ['short', '104.6', '104.5'],
  ] as const)('is refused with a new %s', (side, behind, before) => {
    expect(about(judgeOpen(open(side, '100', behind), facts('100')).problems)).toEqual(REFUSED);
    expect(about(judgeOpen(open(side, '100', before), facts('100')).problems)).toEqual([]);
  });

  it.each([
    // 0.1% before it: 94.8315 and 104.6571
    ['long', '94.7368', '94.8', '94.9'],
    ['short', '104.7619', '104.7', '104.6'],
  ] as const)('is refused when the stop of a %s is moved there', (side, end, behind, before) => {
    const f = facts('100', held(side, known(end)), [stopOf(side, side === 'long' ? '96' : '104')]);
    const move = (stop: string) => judgeProtect({ do: 'protect', market: 'X-PERP', stop, target: 'keep' }, f);
    expect(about(move(behind).problems)).toEqual(REFUSED);
    expect(move(behind).order).toBeNull();
    // It may stand there, and nobody is told that it is far enough.
    expect(move(before).order).not.toBeNull();
    expect(move(before).problems.map(({ code, weight }) => `${weight} ${code}`)).toEqual(['warns next.stop_close_to_liquidation']);
  });

  it.each([
    // one more at 110: 2 at 105 on 21, gone at 189 / 1.9 = 99.47, so the stop at 95 comes too late
    ['long', '110', '95', '99.5', '99.6'],
    // one more at 90: 2 at 95 on 19, gone at 209 / 2.1 = 99.52, so the stop at 104.5 comes too late
    ['short', '90', '104.5', '99.5', '99.4'],
  ] as const)('is said when an order adds to a %s and brings it in front of the old stop', (side, price, old, behind, before) => {
    const f = facts(price, held(side), [stopOf(side, old)]);
    const made = judgeOpen(open(side, price, before), f);
    expect(about(made.problems)).toEqual(['warns next.older_stop_too_late']);
    expect(made.preview.ifStop).toBeNull();
    expect(about(judgeOpen(open(side, price, behind), f).problems)).toContain(REFUSED[0]);
    expect(
      about(judgeOpen(open(side, '100', side === 'long' ? '95' : '104.5'), facts('100', held(side), [stopOf(side, old)])).problems),
    ).toEqual([]);
  });

  it('counts where the exchange itself would close it, before our own sum', () => {
    const soFar = { size: '1', entry: '100', parted: false, net: '0', carried: '0' };
    const f = {
      ...facts('110', held('long'), [stopOf('long', '95')]),
      summary: { asset: 'USDC', free: '1000' },
      feeAllowed: true,
      soFar,
    } as never as Facts;
    const { order, preview } = judgeOpen(open('long', '110', '105'), f);
    const whole = { preview, words: '', ending: (end: string | null) => ({ preview: order!.ending(end), words: `${end}` }) };
    const step = {
      do: 'order',
      words: '',
      intent: { side: 'buy', reduceOnly: false },
      together: { exits: [{ kind: 'stop_loss', trigger: '105' }] },
    } as never as Extract<Step, { do: 'order' }>;
    const cancels = { do: 'act', words: '', gone: ['0x1'] } as never as Step;
    const leverage = { do: 'act', words: '', gone: [] } as never as Step;
    const its = (liquidationPrice: unknown) => ({ perpetual: { liquidationPrice } }) as never as VenuePreview;
    const said = (end: unknown, steps: Step[] = [step], one = step) => asExchange({ ...whole, steps } as never as Plan, one, its(end));
    expect(said(known('105'))).toEqual({
      refused: 'next.stop_past_liquidation',
      words: 'This trade would be liquidated near 105, before your stop loss can fill.',
    });
    // before the new stop and behind the old one
    expect(said(known('99'), [cancels, step])).toMatchObject({
      words: '99',
      preview: { liquidation: { after: '99' }, ifStop: null, problems: [{ weight: 'warns' }] },
    });
    // 1 from 100 to 95 and 1 from 110 to 105
    expect(said(known('94'))).toMatchObject({ preview: { liquidation: { after: '94' }, ifStop: '-10', problems: [] } });
    expect(said({ known: false, none: true })).toMatchObject({ preview: { liquidation: { after: null }, noLiquidationAfter: true } });
    // it says nothing, or it speaks of an account that this order won't meet
    for (const same of [
      said(UNKNOWN),
      said(known('105'), [leverage, step]),
      said(known('105'), [step], { ...step, onceFlat: true }),
      asExchange({ ...whole, steps: [step] } as never as Plan, step, {} as VenuePreview),
    ])
      expect(same).toMatchObject({ preview, words: '' });
  });
});

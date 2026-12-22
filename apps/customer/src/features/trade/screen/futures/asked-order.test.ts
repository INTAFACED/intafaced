import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { slippageLimit } from '../desk/venue-desk';
import { readOrder, type AskedOrder, type OrderWorld } from './asked-order';
import { ticketFigures, type TicketWorld } from './ticket-figures';

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 400_000,
  tickSize: '1',
  lotSize: '0.00001',
  marginTiers: {
    known: true,
    value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
  },
  minOrderNotional: '10',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '45000' },
  funding: { known: false },
};
const QUOTES = { bid: '44999', ask: '45000' };
const best = { symbol: 'BTC-PERP', ...QUOTES };

function world(over: Partial<TicketWorld> & { equity?: string } = {}): OrderWorld {
  const { equity = '10000', ...ticket } = over;
  return {
    market: BTC,
    quotes: QUOTES,
    bound: { buy: slippageLimit('buy', best, '50', '1'), sell: slippageLimit('sell', best, '50', '1') },
    equity,
    connected: true,
    leverage: 10,
    leverageNow: 10,
    stops: { held: 'none', reads: { orders: [], protections: [] } },
    figures: ticketFigures({
      market: BTC,
      quotes: QUOTES,
      builderFeeBps: '1',
      feeUnread: false,
      held: undefined,
      inUse: { leverageBps: 100_000, marginMode: 'isolated' },
      crossAvailable: null,
      free: '100000',
      reduceOnly: false,
      ...ticket,
    }),
  };
}
const SHORT = {
  symbol: 'BTC-PERP',
  side: 'short',
  size: '3',
  entryPrice: '46000',
  markPrice: '45000',
  unrealisedPnl: '3000',
  marginMode: 'isolated',
  margin: '13500',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
} satisfies NonNullable<TicketWorld['held']>;
const order = (over: Partial<AskedOrder>): AskedOrder => ({ side: 'buy', amount: null, limit: null, ...over });
const risk = (amount: string) => ({ in: 'dollars', amount }) as const;
const price = (at: string) => ({ in: 'price', price: at }) as const;
const money = (text: string | null | undefined) => parseAmount((text ?? '0').replace('-', ''));

function placed(asked: AskedOrder, at = world()) {
  const read = readOrder(asked, at);
  if (!read.ok) throw new Error(`refused: ${read.refused.why}`);
  return read.order;
}
function refused(asked: AskedOrder, at = world()) {
  const read = readOrder(asked, at);
  if (read.ok) throw new Error('not refused');
  return read.refused;
}

describe('a whole order read from one line', () => {
  // Catches: a size worked out from the stop without the fees or the price bound, so the loss is larger than the risk typed; every wrong size is a valid decimal.
  it.each(['50', '200', '1234.56'])('never loses more than the $%s risked, fees and the worst entry included', (amount) => {
    for (const [side, stops] of [
      ['buy', ['44700', '44200', '42500']],
      ['sell', ['45300', '46000', '47000']],
    ] as const)
      for (const stop of stops)
        for (const limit of [null, side === 'buy' ? '44950' : '45050']) {
          const read = placed(order({ side, limit, risk: risk(amount), stop: price(stop) }));
          expect(money(read.worst) <= parseAmount(amount), `${side} ${stop} ${limit}`).toBe(true);
          expect(money(read.worst) > (parseAmount(amount) * 95n) / 100n, `${side} ${stop} ${limit}`).toBe(true);
          expect(money(read.stop?.money) <= money(read.worst), `${side} ${stop} ${limit}`).toBe(true);
          expect(read.ask).toMatchObject({ side, risk: amount, stop, ...(limit ? { price: limit } : {}) });
        }
  });

  // Catches: 2r taken as twice the distance before fees, which pays less than twice what the stop loses.
  it('puts a target of 2r where the gain after fees is twice the loss at the stop', () => {
    for (const [side, stop] of [
      ['buy', '44200'],
      ['sell', '45800'],
    ] as const) {
      const { target, stop: at } = placed(order({ side, risk: risk('200'), stop: price(stop), target: { in: 'r', times: '2' } }));
      const [gain, loss] = [money(target?.money), money(at?.money)];
      expect(target?.money?.startsWith('-')).toBe(false);
      expect(gain * 100n >= loss * 199n && gain * 100n <= loss * 202n, `${formatAmount(gain)} for ${formatAmount(loss)}`).toBe(true);
    }
  });

  // Catches: a share of the account taken from the money left free, or of nothing at all while the balance is unread.
  it('takes a share from the whole account, and waits for it', () => {
    const share = order({ risk: { in: 'share', percent: '1' }, stop: price('44200') });
    expect(placed(share, world({ equity: '20000', free: '5000' })).ask.risk).toBe('200');
    expect(refused(share, { ...world(), equity: null })).toEqual({ why: 'equity_unread' });
  });

  // Catches: a side guessed for two prices that fit neither, or the wrong way round.
  it('takes the side from two prices, and never guesses one', () => {
    const two = (stop: string, target: string) => order({ side: null, risk: risk('200'), stop: price(stop), target: price(target) });
    expect([placed(two('44200', '47000')).side, placed(two('45800', '43000')).side]).toEqual(['buy', 'sell']);
    expect(refused(two('44200', '43000')).why).toBe('two_sides');
  });

  // Catches: an order that cannot work handed on to the ticket, or a way out offered that is refused as well; each refusal is a well-typed answer.
  it.each<[string, AskedOrder, string, string | null, Partial<TicketWorld>?]>([
    ['a stop above a long', order({ risk: risk('200'), stop: price('45500') }), 'stop_side', 'stop'],
    ['a stop below a short', order({ side: 'sell', risk: risk('200'), stop: price('44500') }), 'stop_side', 'stop'],
    ['a stop inside the fees', order({ risk: risk('200'), stop: price('44980') }), 'too_close', 'stop'],
    ['a stop past liquidation', order({ amount: { in: 'dollars', amount: '1000' }, stop: price('30000') }), 'liquidation', 'stop'],
    ['less than the smallest order', order({ risk: risk('0.05'), stop: price('44200') }), 'smallest', 'risk'],
    ['less than the smallest order in dollars', order({ amount: { in: 'dollars', amount: '5' } }), 'smallest', 'amount'],
    ['more than the account carries', order({ risk: risk('200'), stop: price('44200') }), 'largest', 'risk', { free: '300' }],
    ['more dollars than the account carries', order({ amount: { in: 'dollars', amount: '9000' } }), 'largest', 'amount', { free: '300' }],
    ['more leverage than the market has', order({ risk: risk('200'), stop: price('44200'), leverage: 50 }), 'leverage_most', 'leverage'],
    ['a price between two steps', order({ risk: risk('200'), stop: price('44200.5') }), 'off_step', 'stop'],
    ['a target below a long', order({ risk: risk('200'), stop: price('44200'), target: price('44000') }), 'target_side', 'target'],
    ['nothing free', order({ risk: risk('200'), stop: price('44200') }), 'no_room', null, { free: '0' }],
    [
      'a stop on an order that only shrinks a short',
      order({ risk: risk('200'), stop: price('44200') }),
      'only_closes',
      null,
      { held: SHORT },
    ],
  ])('refuses %s and offers the number that works', (_name, asked, why, part, account) => {
    const at = world(account);
    const no = refused(asked, at);
    expect(no.why).toBe(why);
    const fix = 'fix' in no ? no.fix : null;
    expect(fix?.part ?? null).toBe(part);
    if (!fix) return;
    const { text } = fix;
    const mended =
      fix.part === 'risk'
        ? { risk: risk(text) }
        : fix.part === 'amount'
          ? { amount: { in: 'dollars', amount: text } as const }
          : fix.part === 'leverage'
            ? { leverage: Number(text) }
            : { [fix.part]: price(text) };
    expect(readOrder({ ...asked, ...mended }, at).ok, `${fix.part} ${text}`).toBe(true);
  });

  // Catches: a stop guessed for a risk that names none.
  it('asks where the stop goes when a risk has none, with choices that all work', () => {
    const no = refused(order({ risk: risk('200') }));
    if (no.why !== 'stop_missing') throw new Error(no.why);
    expect(no.choices.map((one) => one.percent)).toEqual([1, 2, 3]);
    for (const { price: at } of no.choices) expect(readOrder(order({ risk: risk('200'), stop: price(at) }), world()).ok).toBe(true);
  });
});

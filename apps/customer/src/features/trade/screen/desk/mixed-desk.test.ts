// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import type { ChartLayers, DeskParts } from '../futures/desk-parts';
import { withBothKinds } from './both-kinds';
import { mixedMarketNamed } from './mixed-markets';
import { openDeskOn, ticketAnswered, ticketWantedOn } from './ticket-handoff';

const partial = <T>(x: Partial<T>): T => x as T;

const market = (symbol: string, kind: 'spot' | 'perpetual') => partial<VenueMarket>({ symbol, kind, timeInForce: ['GTC'] });
const PURR = market('PURR-USDC', 'spot');
const HYPE = market('HYPE-USDC', 'spot');
const BTC = market('BTC-PERP', 'perpetual');
const ETH = market('ETH-PERP', 'perpetual');
const listing = [PURR, HYPE, BTC, ETH];

function deskOn(shown: VenueMarket) {
  const kind = shown.kind === 'spot' ? 'spot' : 'perpetual';
  const own = { trade: vi.fn(), holdFlatten: vi.fn(), closePosition: vi.fn(), cancelOrders: vi.fn(), choose: vi.fn(), toTicket: vi.fn() };
  const given = partial<DeskParts>({
    kind,
    market: shown,
    perps: listing.filter((one) => one.kind === kind),
    listing,
    owner: '0xTEST',
    choose: own.choose,
    layersFor: vi.fn(() => partial<ChartLayers>({ toTicket: own.toTicket })),
    toTicketOn: () => own.toTicket,
    keys: {
      trade: own.trade,
      focusSize: vi.fn(),
      sizeKey: vi.fn(),
      holdFlatten: own.holdFlatten,
      letGoFlatten: vi.fn(),
      closePosition: own.closePosition,
      cancelOrders: own.cancelOrders,
    },
  });
  return { own, parts: withBothKinds(given) };
}
const address = () => location.pathname + location.search;

describe('spot and perpetual widgets on one desk', () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-04T00:00:00.000Z') });
    window.scrollTo = () => undefined;
    history.replaceState(null, '', '/trade/spot/PURR-USDC?layout=mine&open=chart');
    const left = ['PURR-USDC', 'HYPE-USDC', 'BTC-PERP', 'ETH-PERP'].map(ticketWantedOn).find((one) => one !== null);
    if (left) ticketAnswered(left);
  });

  // Catches: B pressed over another market's chart opening a ticket on the market the desk trades instead.
  it('a trading key over another market never trades the market of the ticket', () => {
    const { own, parts } = deskOn(PURR);
    parts.keys.trade('buy', 'market', BTC);
    expect(own.trade).not.toHaveBeenCalled();
    expect(address()).toBe('/trade/futures?symbol=BTC-PERP');
    parts.keys.trade('sell', 'limit', HYPE);
    expect(own.trade).not.toHaveBeenCalled();
    parts.keys.trade('sell', 'limit', PURR);
    expect(own.trade).toHaveBeenCalledExactlyOnceWith('sell', 'limit', PURR);
  });

  // Catches: a size meant for one market filling the ticket of the other, or a review opening on a desk the person has not seen yet.
  it('Buy on another market opens its desk with that side and size, and asks for no review', () => {
    const { own, parts } = deskOn(PURR);
    parts.toTicketOn(ETH)('buy', { size: '2', price: '3000' });
    expect(own.toTicket).not.toHaveBeenCalled();
    expect(address()).toBe('/trade/futures?symbol=ETH-PERP');
    expect(ticketWantedOn('PURR-USDC')).toBeNull();
    expect(ticketWantedOn('ETH-PERP')).toMatchObject({ side: 'buy', fill: { size: '2', price: '3000', review: false } });
  });

  // Catches: a spot pair chosen on the perpetual desk moving that desk to a symbol it cannot trade; both symbols are strings.
  it('a perpetual desk keeps its own markets on its own ticket and sends a spot market to spot', () => {
    const { own, parts } = deskOn(BTC);
    parts.toTicketOn(ETH)('sell');
    expect(own.toTicket).toHaveBeenCalledOnce();
    parts.choose('PURR-USDC');
    expect(own.choose).not.toHaveBeenCalled();
    expect(address()).toBe('/trade/spot/PURR-USDC');
    parts.choose('ETH-PERP');
    expect(own.choose).toHaveBeenCalledExactlyOnceWith('ETH-PERP');
  });

  // Catches: Flatten held over a spot chart closing the perpetual position of the desk's own market.
  it('Flatten held over a market of the other kind closes nothing', () => {
    const { own, parts } = deskOn(BTC);
    parts.keys.holdFlatten('PURR-USDC');
    expect(own.holdFlatten).not.toHaveBeenCalled();
    parts.keys.holdFlatten('ETH-PERP');
    expect(own.holdFlatten).toHaveBeenCalledExactlyOnceWith('ETH-PERP');
  });

  // Catches: the close or cancel key pressed over a spot chart opening a review of the perpetual desk's own market; both markets are strings, so types agree.
  it.each(['closePosition', 'cancelOrders'] as const)('the %s key over a market of the other kind asks for nothing', (key) => {
    const { own, parts } = deskOn(BTC);
    parts.keys[key]('PURR-USDC');
    expect(own[key]).not.toHaveBeenCalled();
    parts.keys[key]('ETH-PERP');
    expect(own[key]).toHaveBeenCalledExactlyOnceWith('ETH-PERP');
  });

  // Catches: a widget left on a delisted market drawing nothing, or a perpetual widget in a spot layout reading as the spot market.
  it('a widget names a market of either kind, and an unlisted one falls back to the desk’s own', () => {
    const { parts } = deskOn(PURR);
    expect(mixedMarketNamed(parts, 'BTC-PERP')).toBe(BTC);
    expect(mixedMarketNamed(parts, 'GONE-USDC')).toBe(PURR);
  });

  // Catches: a market change that drops the open layout from the address, or carries `open=` along and reopens a panel each time.
  it('moving between spot markets keeps the layout in the address and drops the place it was opened at', () => {
    openDeskOn(HYPE, 'spot');
    expect(address()).toBe('/trade/spot/HYPE-USDC?layout=mine');
  });

  // Catches: an old press on Sell filling a ticket the person opens an hour later by themselves.
  it('a ticket asked for is not filled long after, when the other desk never opened', () => {
    openDeskOn(BTC, 'spot', { side: 'sell' });
    vi.advanceTimersByTime(60_000);
    expect(ticketWantedOn('BTC-PERP')).toBeNull();
  });
});

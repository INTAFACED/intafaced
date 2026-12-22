// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { dec, str, sub, times } from '../../../../data/decimal';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { DeskViewProvider } from './desk-view';
import { RiskStrip } from './RiskStrip';
import { nowOf } from './desk-layers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const position = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.5',
  entryPrice: '96000',
  markPrice: '97000',
  unrealisedPnl: '500',
} as VenuePosition;
const stop = {
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'trigger',
  reduceOnly: true,
  remaining: '0.5',
  trigger: { price: '95000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
} as VenueOrder;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const text = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent;

const net = (p: VenuePosition, price: string, slice?: { size: string }) =>
  str(times(sub(dec(price)!, dec(p.entryPrice)!), dec(slice?.size ?? p.size)!));

describe('RiskStrip on a phone', () => {
  beforeEach(() => void vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false })));
  afterEach(() => void vi.unstubAllGlobals());
  it('with nothing resting, the stop and target totals say none is set, never the open result passed off as one', () => {
    act(() => root.render(<RiskStrip positions={[position]} orders={[]} quote="USDC" netAt={net} />));
    expect(text('venue-risk-open')).toBe('+500.00 USDC');
    expect(text('venue-risk-stops')).toBe('None set');
    expect(text('venue-risk-targets')).toBe('None set');
  });

  it("names its open P&L as after fees, apart from the chart's before-fee one (#12978)", () => {
    act(() => root.render(<RiskStrip positions={[position]} orders={[]} quote="USDC" netAt={net} />));
    expect(host.querySelector('[data-testid="venue-risk-open"]')?.previousElementSibling?.textContent).toBe('Open P&L after fees');
  });

  // Catches: the risk strip going back to a non-rounding formatter, printing -193.04160512 USDC; the other tests use whole-cent values, so they pass either way.
  it('prints each USDC figure to the cent, never the raw fraction a fee leaves (#14972)', () => {
    act(() =>
      root.render(
        <RiskStrip
          positions={[position]}
          orders={[stop]}
          quote="USDC"
          netAt={(_p, price) => (price === '95000' ? '-193.04160512' : '19.70984113')}
        />,
      ),
    );
    expect(text('venue-risk-open')).toBe('+19.71 USDC');
    expect(text('venue-risk-stops')).toBe('-193.04 USDC');
  });

  it('a resting stop is totalled at its trigger: 0.5 long from 96,000 stopped at 95,000 loses 500', () => {
    act(() => root.render(<RiskStrip positions={[position]} orders={[stop]} quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('-500.00 USDC');
    expect(text('venue-risk-targets')).toBe('None set');
  });

  it('a second position with no stop is named in place of the stop total (J-derivatives-32 #1)', () => {
    const short = { ...position, symbol: 'ETH-PERP', side: 'short', entryPrice: '3000', size: '1' } as VenuePosition;
    act(() => root.render(<RiskStrip positions={[position, short]} orders={[stop]} quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('No stop on ETH-PERP');
    expect(host.textContent).toContain('After the venue’s fee and ours, in and out');
  });

  it('open P&L is netted at the mark after fees, and says not known when a fee is missing (#12032)', () => {
    act(() =>
      root.render(
        <RiskStrip positions={[position]} orders={[]} quote="USDC" netAt={(p, price) => str(sub(dec(net(p, price))!, dec('2.5')!))} />,
      ),
    );
    expect(text('venue-risk-open')).toBe('+497.50 USDC');
    act(() => root.render(<RiskStrip positions={[position]} orders={[]} quote="USDC" netAt={() => null} />));
    expect(text('venue-risk-open')).toBe('Not known: a fee isn’t published');
  });

  it('a position whose opening fills the venue history no longer covers says the opening fees are not known (#12053)', () => {
    const target = { ...stop, side: 'sell', trigger: { ...stop.trigger!, price: '98500', role: 'take_profit' } } as VenueOrder;
    act(() =>
      root.render(
        <RiskStrip positions={[position]} orders={[stop, target]} quote="USDC" netAt={() => null} whyUnknown={() => 'history'} />,
      ),
    );
    for (const id of ['venue-risk-open', 'venue-risk-stops', 'venue-risk-targets'])
      expect(text(id)).toBe('Not known: the opening fees aren’t in the venue’s fill history');
    act(() =>
      root.render(<RiskStrip positions={[position]} orders={[stop, target]} quote="USDC" netAt={() => null} whyUnknown={() => 'fees'} />),
    );
    for (const id of ['venue-risk-open', 'venue-risk-stops', 'venue-risk-targets'])
      expect(text(id)).toBe('Not known: a fee isn’t published');
  });

  // Catches: the strip printing a partial stop's figure as if it closed the whole position, or naming the sizes while balances are hidden ; riskOf alone does not show what the customer reads.
  it('a stop for part of the position shows what it closes and what stays open, and hides the sizes in privacy mode', () => {
    const part = { ...stop, remaining: '0.1' } as VenueOrder;
    act(() => root.render(<RiskStrip positions={[position]} orders={[part]} quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('-100.00 USDC · closes 0.1 of 0.5 BTC-PERP; 0.4 stays open');
    act(() =>
      root.render(
        <DeskViewProvider value={{ hideBalances: true }}>
          <RiskStrip positions={[position]} orders={[part]} quote="USDC" netAt={net} />
        </DeskViewProvider>,
      ),
    );
    expect(text('venue-risk-stops')).not.toMatch(/0\.1|0\.4/);
    expect(text('venue-risk-stops')).toContain('BTC-PERP');
  });

  // Catches: open orders still loading, failed or gone stale shown as "None set", a false all-clear on an unprotected position; types allow an empty list in place of an unread one, and no other test holds an unread read.
  it('open orders not read yet, or not read again, say so; only a read that answered empty says none set', () => {
    const read = (data: unknown, failure: unknown = null) => ({ data, failure, reload: () => undefined, live: false }) as never;
    const answered = read({ value: [], asOf: '2026-12-20T13:40:00Z' });
    const now = (openOrders: never) => nowOf({ positions: answered, fills: answered, openOrders }).ordersRead;
    expect([now(answered), now(read(null)), now(read(null, { ok: false, reason: 'unreachable', code: 'stale', message: '' }))]).toEqual([
      'answered',
      'waiting',
      'failed',
    ]);
    act(() => root.render(<RiskStrip positions={[position]} orders={null} quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('Not known: your open orders are loading');
    expect(text('venue-risk-targets')).toBe('Not known: your open orders are loading');
    expect(text('venue-risk-open')).toBe('+500.00 USDC');
    expect(host.querySelector('[data-testid="venue-risk-no-stop"]')).toBeNull();
    act(() => root.render(<RiskStrip positions={[position]} orders={null} ordersFailed quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('Not known: your open orders couldn’t be read just now');
    act(() => root.render(<RiskStrip positions={[position]} orders={[]} quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('None set');
  });

  it('privacy mode masks each figure and keeps its value and sign out of the page', () => {
    act(() =>
      root.render(
        <DeskViewProvider value={{ hideBalances: true }}>
          <RiskStrip positions={[position]} orders={[stop]} quote="USDC" netAt={net} />
        </DeskViewProvider>,
      ),
    );
    for (const id of ['venue-risk-open', 'venue-risk-stops']) {
      const cell = host.querySelector(`[data-testid="${id}"]`)!;
      expect(cell.textContent).toBe(HIDDEN_MASK);
      expect(cell.hasAttribute('data-value')).toBe(false);
      expect(cell.hasAttribute('data-sign')).toBe(false);
    }
  });
});

describe('RiskStrip on a computer', () => {
  const eth = { ...position, symbol: 'ETH-PERP', side: 'short', entryPrice: '3000', markPrice: '2900', size: '1' } as VenuePosition;
  const cell = (id: string) => host.querySelector(`[data-testid="${id}"]`)!;
  const draw = (props: Partial<React.ComponentProps<typeof RiskStrip>>) =>
    act(() => root.render(<RiskStrip positions={[position]} orders={[stop]} protections={[]} quote="USDC" netAt={net} {...props} />));

  // Catches: the stop total printed as if every position had one, or the unprotected market never named; riskOf's own tests don't show which words the customer reads.
  it('with a stop on one of two positions, the stop total is Incomplete and the position without one is listed by its market', () => {
    draw({ positions: [position, eth] });
    expect(text('venue-risk-stops')).toBe('Incomplete');
    const missing = cell('venue-risk-no-stop');
    expect(missing.tagName).toBe('DETAILS');
    expect(missing.querySelector('summary')!.textContent).toBe('1 position without a stop');
    expect([...missing.querySelectorAll('li')].map((li) => li.textContent)).toEqual([expect.stringContaining('ETH-PERP')]);
  });

  // Catches: an unknown figure shown as zero, as "None set", or as a bare dash with no reason; the calculation returns null either way, so only the drawn words tell them apart.
  it('an unknown figure says Unknown and carries its reason; orders not read never read as none set', () => {
    draw({ netAt: () => null, whyUnknown: () => 'history' });
    expect(text('venue-risk-open')).toBe('Unknown');
    expect(cell('venue-risk-open').getAttribute('data-unknown')).toBe('history');
    expect(cell('venue-risk-open').querySelector('button')!.getAttribute('aria-label')).toContain('Open P&L');
    draw({ orders: null });
    expect(text('venue-risk-stops')).toBe('Unknown');
    expect(text('venue-risk-targets')).toBe('Unknown');
    expect(host.querySelector('[data-testid="venue-risk-no-stop"]')).toBeNull();
    draw({ orders: [] });
    expect(text('venue-risk-stops')).toBe('None set');
    expect(text('venue-risk-targets')).toBe('None set');
  });

  // Catches: the account calling a position unprotected while its stops are unread, or while our own engine holds one the venue’s order list never shows; both lists are typed the same whether they were read or not.
  it('stops not read yet read Unknown, and a stop our engine holds is no missing stop', () => {
    draw({ positions: [position, eth], protections: null });
    expect(text('venue-risk-stops')).toBe('Unknown');
    expect(cell('venue-risk-stops').getAttribute('data-unknown')).toBe('stops');
    expect(host.querySelector('[data-testid="venue-risk-no-stop"]')).toBeNull();
    const engine = {
      id: 'p1',
      symbol: 'ETH-PERP',
      side: 'buy',
      role: 'stop_loss',
      restsOn: 'engine',
      status: 'armed',
      triggerPrice: '3100',
      quantity: '1',
    };
    draw({ positions: [position, eth], protections: [engine as ProtectionView] });
    expect(text('venue-risk-stops')).toBe('Incomplete');
    expect(host.querySelector('[data-testid="venue-risk-no-stop"]')).toBeNull();
  });

  // Catches: a position a stop only partly covers counted with the protected ones, or one our engine guards counted as bare; the count and the names are joined only when the panel draws, and the stop total alone still reads as complete.
  it('counts positions with no stop, and names those a stop only partly covers', () => {
    const summary = () => host.querySelector('summary')?.textContent;
    const listed = () => [...host.querySelectorAll('li')].map((li) => li.textContent);
    const two = { positions: [position, { ...eth, size: '3' }], orders: [{ ...stop, remaining: '0.1' } as VenueOrder] };
    draw(two);
    expect(summary()).toBe('1 without a stop · 1 partly covered');
    expect(listed()).toEqual(['ETH-PERPShort 3', 'BTC-PERPPartial 0.1/0.5']);
    const kept = { id: 'p1', symbol: 'ETH-PERP', side: 'buy', role: 'stop_loss', status: 'armed', restsOn: 'engine', quantity: '3' };
    draw({ ...two, protections: [kept as ProtectionView] });
    expect(summary()).toBe('1 position partly covered');
    expect(listed()).toEqual(['BTC-PERPPartial 0.1/0.5']);
  });

  // Catches: a stop for part of a position totalled as if it closed all of it; the number is right for what it covers, so no value check fails.
  it('a stop for part of the position is a Partial total', () => {
    draw({ orders: [{ ...stop, remaining: '0.1' } as VenueOrder] });
    expect(text('venue-risk-stops')).toBe('Partial−100.00');
    expect(cell('venue-risk-stops').getAttribute('data-covers')).toBe('part');
    draw({});
    expect(text('venue-risk-stops')).toBe('−500.00');
    expect(cell('venue-risk-stops').getAttribute('data-covers')).toBe('whole');
  });

  // Catches: the new block leaking a figure, its sign or a position's size while balances are hidden; the phone's test never renders this markup.
  it('privacy mode masks each figure and size and keeps the value and sign out of the page', () => {
    act(() =>
      root.render(
        <DeskViewProvider value={{ hideBalances: true }}>
          <RiskStrip positions={[position, eth]} orders={[stop]} protections={[]} quote="USDC" netAt={net} />
        </DeskViewProvider>,
      ),
    );
    const open = cell('venue-risk-open');
    expect(open.textContent).toBe(HIDDEN_MASK);
    expect(open.hasAttribute('data-value')).toBe(false);
    expect(open.hasAttribute('data-sign')).toBe(false);
    expect(cell('venue-risk-no-stop').querySelector('li')!.textContent).toBe(`ETH-PERPShort ${HIDDEN_MASK}`);
  });
});

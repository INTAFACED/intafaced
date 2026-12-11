// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { dec, str, sub, times } from '../../../../data/decimal';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { DeskViewProvider } from './desk-view';
import { RiskStrip } from './RiskStrip';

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

const net = (p: VenuePosition, price: string) => str(times(sub(dec(price)!, dec(p.entryPrice)!), dec(p.size)!));

describe('RiskStrip', () => {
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

  it('a resting stop is totalled at its trigger: 0.5 long from 96,000 stopped at 95,000 loses 500', () => {
    act(() => root.render(<RiskStrip positions={[position]} orders={[stop]} quote="USDC" netAt={net} />));
    expect(text('venue-risk-stops')).toBe('-500.00 USDC');
    expect(text('venue-risk-targets')).toBe('None set');
  });

  // Catches: the risk strip and account Open P&L printing the raw after-fee sum instead of cents (#14972); the existing cases use whole-cent inputs, so they never saw it.
  it('#14972: open P&L and the stop total read in cents, never the raw decimals of the sum', () => {
    act(() =>
      root.render(
        <RiskStrip
          positions={[position]}
          orders={[stop]}
          quote="USDC"
          netAt={(_, price) => (price === '95000' ? '-193.04160512' : '19.70981234')}
        />,
      ),
    );
    expect(text('venue-risk-open')).toBe('+19.71 USDC');
    expect(text('venue-risk-stops')).toBe('-193.04 USDC');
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

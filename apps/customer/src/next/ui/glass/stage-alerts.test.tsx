// @vitest-environment happy-dom
/** AlertForm lists every AlertState honestly instead of collapsing non-watching states to "rang". TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Market, Order, Owned, Plug, Position, Quote, Who } from '../../plug.ts';
import type { Alert, Alerts, Asset, MarketsPart, Way } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { AlertForm } from './stage-forms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] });
const market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', group: 'crypto', priceStep: () => '0.1' });

const alert = (id: string, over: Partial<Alert>): Alert => ({
  id,
  market: 'BTC-PERP',
  price: '95000',
  way: 'up',
  note: null,
  again: false,
  until: null,
  state: 'watching',
  why: null,
  rang: null,
  ...over,
});

// Catches: stage-forms AlertForm labeling 'blind', 'paused', 'stopped', and 'ended' alerts as 'rang' or leaking prior ring timestamps onto non-rang states.
it('renders every AlertState honestly, flags blind alerts with warn, and shows ring time only when state is rang', () => {
  const rangAt = Date.UTC(2026, 11, 24, 12, 0);
  const list: readonly Alert[] = [
    alert('a-watch', { state: 'watching', price: '95000' }),
    alert('a-blind', { state: 'blind', price: '94000', why: 'No price right now', rang: { at: rangAt, price: '94000' } }),
    alert('a-paused', { state: 'paused', price: '93000', note: 'Take half', rang: { at: rangAt, price: '93000' } }),
    alert('a-stopped', { state: 'stopped', price: '92000', rang: { at: rangAt, price: '92000' } }),
    alert('a-ended', { state: 'ended', price: '91000' }),
    alert('a-rang', { state: 'rang', price: '90500', rang: { at: rangAt, price: '90500' } }),
  ];
  const quote = partial<Quote>({ mark: '90000' });
  const quoteLive = still({ is: 'known', value: quote, at: 0 });
  const assetLive = still({ is: 'known', value: asset, at: 0 });
  const plug = partial<Plug>({
    orders: still<readonly Order[]>({ is: 'known', value: [], at: 0 }),
    positions: still<readonly Position[]>({ is: 'known', value: [], at: 0 }),
    owned: still<readonly Owned[]>({ is: 'known', value: [], at: 0 }),
    markets: still<readonly Market[]>({ is: 'known', value: [market], at: 0 }),
    quote: () => quoteLive,
    quotes: still<Readonly<Record<string, Quote>>>({ is: 'known', value: { 'BTC-PERP': quote }, at: 0 }),
    daily: partial<MarketsPart>({
      asset: () => assetLive,
      alerts: {
        ...still({ is: 'known', value: partial<Alerts>({ list, watched: 'always', room: 10 }), at: 0 }),
        look: () => ({ way: 'up' as const, away: '0.05', problem: null }),
        make: async () => ({ refused: 'test', words: 'test' }),
        change: async () => ({ refused: 'test', words: 'test' }),
        pause: async () => ({ done: true as const }),
        remove: async () => ({ done: true as const }),
        ways: still<readonly Way[]>({ is: 'known', value: [], at: 0 }),
        turn: async () => ({ done: true as const }),
      },
    }),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <AlertForm id="BTC" market="BTC-PERP" />
      </HouseIs.Provider>,
    ),
  );
  const rows = [...box.querySelectorAll<HTMLButtonElement>('button.s-line')].map((row) => ({
    warn: row.classList.contains('warn'),
    more: row.querySelector('.name small')?.textContent ?? null,
    b: row.querySelector('.n.b')?.textContent ?? '',
  }));
  act(() => root.unmount());

  expect(rows).toHaveLength(6);
  expect(rows[0]).toMatchObject({ warn: false, more: null });
  expect(rows[1]).toEqual({ warn: true, more: 'No price right now', b: '' });
  expect(rows[2]).toEqual({ warn: false, more: 'Take half · paused', b: '' });
  expect(rows[3]).toEqual({ warn: false, more: 'stopped', b: '' });
  expect(rows[4]).toEqual({ warn: false, more: 'ended', b: '' });
  expect(rows[5]?.warn).toBe(false);
  expect(rows[5]?.more).toBe('rang');
  expect(rows[5]?.b).not.toBe('');
});

// Catches: a visitor presses "Set price alert", reads "Sign in", and from then on the button stays lit and does nothing.
it('leads a visitor to the sign-in instead of a press that can set nothing', async () => {
  const quoteLive = still({ is: 'known' as const, value: partial<Quote>({ mark: '90000' }), at: 0 }),
    assetLive = still({ is: 'known' as const, value: asset, at: 0 }),
    make = vi.fn(async () => ({ refused: 'sign_in', words: 'Sign in first.' })),
    leave = vi.fn(),
    plug = partial<Plug>({
      who: still<Who>({ is: 'known', value: partial<Who>({ as: 'visitor', name: null }), at: 0 }),
      orders: still<readonly Order[]>({ is: 'known', value: [], at: 0 }),
      positions: still<readonly Position[]>({ is: 'known', value: [], at: 0 }),
      owned: still<readonly Owned[]>({ is: 'known', value: [], at: 0 }),
      markets: still<readonly Market[]>({ is: 'known', value: [market], at: 0 }),
      quote: () => quoteLive,
      quotes: still<Readonly<Record<string, Quote>>>({ is: 'known', value: {}, at: 0 }),
      daily: partial<MarketsPart>({
        asset: () => assetLive,
        alerts: partial<MarketsPart['alerts']>({
          ...still({ is: 'known' as const, value: partial<Alerts>({ list: [], watched: 'always', room: 10 }), at: 0 }),
          look: () => ({ way: 'up' as const, away: '0.05', problem: null }),
          make,
        }),
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, leave })}>
          <AlertForm id="BTC" market="BTC-PERP" />
        </HouseIs.Provider>,
      ),
    );
    const button = box.querySelector<HTMLButtonElement>('button.press')!;
    expect(button.textContent).toContain('Sign in');
    expect(box.textContent).toContain('Sign in to save alerts to your account.');
    await act(async () => button.click());
    expect(leave).toHaveBeenCalledWith({ room: 'door' });
    expect(make).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

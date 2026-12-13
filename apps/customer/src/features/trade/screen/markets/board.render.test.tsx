// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Entry } from './select';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reads = vi.hoisted(() => ({ days: { status: 'loading' } as unknown, spot: { status: 'empty' } as unknown }));
vi.mock('./deps', async (original) => {
  const real = await original<typeof import('./deps')>();
  return { ...real, useSparklines: () => reads.spot, useVenueDays: () => reads.days };
});

import { Board } from './Board';
import { TestSessionProvider } from '../../../session';

const perp = (base: string, volume: string, orderable = true): Entry => ({
  market: {
    symbol: `${base}-PERP`,
    base,
    quote: 'USDC',
    orderable,
    tickSize: '0.1',
    lotSize: '0.001',
    minAmount: null,
    listedAt: null,
  },
  ticker: {
    symbol: `${base}-PERP`,
    last: '100',
    bid: null,
    ask: null,
    open24h: null,
    high24h: null,
    low24h: null,
    change24h: null,
    changePct24h: '0.01',
    baseVolume24h: null,
    quoteVolume24h: volume,
    windowStart: null,
    source: 'server',
  },
  perp: { maxLeverage: null, funding1h: null, openInterest: null },
});

const spot = (base: string, volume: string): Entry => {
  const { market, ticker } = perp(base, volume);
  const symbol = `${base}-USDC`;
  return { market: { ...market, symbol }, ticker: { ...ticker!, symbol } };
};

let host: HTMLDivElement;
let root: Root;
const draw = (...entries: Entry[]) =>
  act(() =>
    root.render(
      <TestSessionProvider value={{ session: null }}>
        <Board entries={entries} mode="pro" />
      </TestSessionProvider>,
    ),
  );
const trade = () => [...host.querySelectorAll('[data-testid="mkt-hero"] a')].find((a) => a.textContent?.startsWith('Trade'));
const expectTrade = (base: string) => {
  expect(trade()?.textContent).toBe(`Trade ${base}-PERP`);
  expect(trade()?.getAttribute('href')).toContain(`${base}-PERP`);
};

beforeEach(() => {
  reads.days = { status: 'loading' };
  reads.spot = { status: 'empty' };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('stays on its market when another market’s day line arrives first', () => {
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expectTrade('BTC');
  reads.days = { status: 'ready', asOf: 1, data: { 'ETH-PERP': { closes: ['1', '2'], high: '2', low: '1' } } };
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expectTrade('BTC');
});

it('stays on its market when another becomes the most traded, until the person picks another', () => {
  draw(perp('BTC', '900'), perp('ETH', '500'));
  draw(perp('BTC', '900'), perp('ETH', '1000'));
  expectTrade('BTC');
  const eth = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="mkt-hero"] button')].find((b) => b.textContent === 'ETH');
  act(() => eth!.click());
  expectTrade('ETH');
  draw(perp('BTC', '2000'), perp('ETH', '1000'));
  expectTrade('ETH');
});

it('replaces a market that closes, and stays on the replacement when it opens again', () => {
  draw(perp('BTC', '900'), perp('ETH', '500'));
  draw(perp('BTC', '900', false), perp('ETH', '500'));
  expectTrade('ETH');
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expectTrade('ETH');
});

it('offers no Trade button until the most traded spot market’s day is read, then opens on a market with a day to draw', () => {
  reads.spot = { status: 'loading' };
  draw(spot('PURR', '900'), perp('BTC', '500'));
  expect(host.querySelector('[data-testid="mkt-hero"]')).toBeNull();
  reads.spot = { status: 'ready', asOf: 1, data: {} };
  draw(spot('PURR', '900'), perp('BTC', '500'));
  expectTrade('BTC');
});

it('keeps a lit chip for its market when four other coins trade more', () => {
  draw(perp('BTC', '900'));
  draw(perp('BTC', '1'), perp('ETH', '9'), perp('SOL', '8'), perp('XRP', '7'), perp('DOGE', '6'));
  expectTrade('BTC');
  expect(host.querySelector('[data-testid="mkt-hero"] [aria-pressed="true"]')?.textContent).toBe('BTC');
});

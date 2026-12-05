// @vitest-environment happy-dom
// A small cross long the account's money covers has no liquidation price at the venue: the review and the
// position row both say so in the same words, never "0" in one and "not known" in the other.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { venuePositionSchema, venuePreviewSchema } from '../venue-api';
import { Known } from './VenueKit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NONE = { known: false, none: true };

/** What the door answers for a cross long of 0.01 ETH at 20x, before it is placed and once it has filled. */
const REVIEW = venuePreviewSchema.parse({
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  lock: { asset: 'USDC', amount: '1.0063' },
  role: 'taker',
  venueFee: { known: true, value: { asset: 'USDC', amount: '0.0009' } },
  builderFee: { known: true, value: { asset: 'USDC', amount: '0.0001' } },
  perpetual: { leverageBps: 200_000, marginMode: 'cross', initialMargin: { known: true, value: '1.0063' }, liquidationPrice: NONE },
});
const POSITION = venuePositionSchema.parse({
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.01',
  entryPrice: '2012.6',
  markPrice: '2012.6',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '1.0063',
  leverageBps: 200_000,
  liquidationPrice: NONE,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function shown(value: Parameters<typeof Known>[0]['value']): string {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Known value={value} />));
  const text = host.textContent ?? '';
  act(() => root!.unmount());
  host.remove();
  root = null;
  return text;
}

it('the door keeps "none" on the review and the position, and both read the same words', () => {
  expect(REVIEW.perpetual?.liquidationPrice).toEqual(NONE);
  expect(POSITION.liquidationPrice).toEqual(NONE);
  const words = 'none at this size: your account’s money covers it';
  expect(shown(REVIEW.perpetual!.liquidationPrice)).toBe(words);
  expect(shown(POSITION.liquidationPrice)).toBe(words);
});

it('a figure the venue leaves out is still "not known", and a price is shown as the venue gives it', () => {
  expect(shown({ known: false })).toBe('not known');
  expect(shown({ known: true, value: '1414.87' })).toBe('1,414.87');
});

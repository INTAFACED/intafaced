// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { usePreviewedMarket } from '../shared/desk-preview';
import { mayBeginAnAsk, useStepsOnChart } from './search-steps';

describe('mayBeginAnAsk', () => {
  // Catches: the chart jumping to another market while an order for this one is being typed; it only shows letter by letter in a running desk.
  it.each(['b', 'bu', 'buy', 'buy 1 eth', 'sh', 'sell half', 'close', 'cancel', '5', '$200 of eth', 'tell me'])(
    'keeps the chart still while %j may be an order, an exit or an alert',
    (typed) => expect(mayBeginAnAsk(typed)).toBe(true),
  );
  it.each(['eth', 'doge', 'tsla', 'gold', 'nvidia'])('lets the name %j move the chart', (typed) =>
    expect(mayBeginAnAsk(typed)).toBe(false),
  );
});

// Catches: the desk's old chart flashing back between two markets, on a row that is no market or while the next name is typed; a tester met it on the beta, and only the order of these steps shows it.
it('the chart stays on the market it shows until another one is named, and goes back for an order', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  type Row = Pick<Parameters<typeof useStepsOnChart>[0], 'typed' | 'asks' | 'market'>;
  let onChart: string | null = null;
  function Window(row: Row) {
    useStepsOnChart({ on: true, ...row });
    onChart = usePreviewedMarket();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const at = async (row: Row) => {
    await act(async () => root.render(createElement(Window, row)));
    return onChart;
  };
  expect(await at({ typed: '', asks: false, market: 'ETH-PERP' })).toBe('ETH-PERP');
  expect(await at({ typed: '', asks: false, market: null })).toBe('ETH-PERP');
  expect(await at({ typed: 'so', asks: false, market: 'SOL-PERP' })).toBe('ETH-PERP');
  expect(await at({ typed: 'buy 1 sol', asks: true, market: null })).toBeNull();
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

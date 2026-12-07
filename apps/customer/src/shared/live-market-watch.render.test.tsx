// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useLiveMarketWatch } from './live-market-watch';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useLiveMarketWatch', () => {
  it('starts once per key, stops the old watch on a new key, and stops when the room goes', () => {
    const log: string[] = [];
    function Room({ market, tag }: { market: string; tag: number }) {
      useLiveMarketWatch(() => {
        log.push(`start ${market} ${tag}`);
        return () => log.push(`stop ${market}`);
      }, market);
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<Room market="BTC" tag={1} />));
    act(() => root.render(<Room market="BTC" tag={2} />));
    act(() => root.render(<Room market="ETH" tag={3} />));
    act(() => root.unmount());
    expect(log).toEqual(['start BTC 1', 'stop BTC', 'start ETH 3', 'stop ETH']);
  });
});

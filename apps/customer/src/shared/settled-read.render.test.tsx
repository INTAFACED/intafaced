// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettledRead } from './settled-read';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('useSettledRead', () => {
  it('reads once the key settles, shows loading meanwhile, and never shows an older answer', async () => {
    const asked: string[] = [];
    const shown: Array<string | null> = [];
    const aborted: string[] = [];
    function Probe({ typed }: { typed: string | null }) {
      const value = useSettledRead(typed, 350, (signal) => {
        asked.push(typed!);
        signal.addEventListener('abort', () => aborted.push(typed!));
        return Promise.resolve(`answer ${typed}`);
      });
      shown.push(value);
      return null;
    }
    act(() => root.render(<Probe typed={null} />));
    expect(shown.at(-1)).toBeNull();
    act(() => root.render(<Probe typed="1" />));
    expect(shown.at(-1)).toBe('loading');
    act(() => vi.advanceTimersByTime(200));
    act(() => root.render(<Probe typed="12" />));
    act(() => vi.advanceTimersByTime(200));
    expect(asked).toEqual([]);
    await act(async () => vi.advanceTimersByTime(150));
    expect(asked).toEqual(['12']);
    expect(shown.at(-1)).toBe('answer 12');
    // Back to an earlier key: loading again, and read again.
    act(() => root.render(<Probe typed="1" />));
    expect(shown.at(-1)).toBe('loading');
    act(() => root.render(<Probe typed="12" />));
    expect(shown.at(-1)).toBe('loading');
    await act(async () => vi.advanceTimersByTime(350));
    expect(asked).toEqual(['12', '12']);
    expect(shown.at(-1)).toBe('answer 12');
    act(() => root.render(<Probe typed={null} />));
    expect(shown.at(-1)).toBeNull();
    expect(aborted).toContain('12');
  });
});

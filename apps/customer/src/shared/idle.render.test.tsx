// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useIdleTimeout } from './idle';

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

function Probe({ ms, onIdle }: { ms: number | null; onIdle: () => void }) {
  useIdleTimeout(ms, onIdle);
  return null;
}

it('runs once the wait passes with no press, and each press starts the wait again', () => {
  const idle = vi.fn();
  act(() => root.render(<Probe ms={1000} onIdle={idle} />));
  act(() => vi.advanceTimersByTime(900));
  act(() => void window.dispatchEvent(new Event('pointerdown')));
  act(() => vi.advanceTimersByTime(900));
  act(() => void window.dispatchEvent(new Event('keydown')));
  act(() => vi.advanceTimersByTime(900));
  expect(idle).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(100));
  expect(idle).toHaveBeenCalledTimes(1);
});

it('waits for nothing on null, and stops listening when the room goes', () => {
  const idle = vi.fn();
  act(() => root.render(<Probe ms={null} onIdle={idle} />));
  act(() => vi.advanceTimersByTime(60_000));
  act(() => root.render(<Probe ms={1000} onIdle={idle} />));
  act(() => root.unmount());
  root = createRoot(host);
  act(() => vi.advanceTimersByTime(60_000));
  expect(idle).not.toHaveBeenCalled();
});

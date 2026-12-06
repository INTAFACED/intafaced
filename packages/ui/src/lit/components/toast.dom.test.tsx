// @vitest-environment happy-dom
/**
 * A stacked toast that is closed plays its way out, and the provider removes it after WAY_OUT_BOUND_MS in case the
 * animation never ends. When the provider leaves the page first, that removal timer goes with it. close() with no id
 * sends out the toasts shown at that moment, and only those: a toast raised while they play their way out stays.
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './toast.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let sheet: HTMLStyleElement | null = null;
let api: ReturnType<typeof useToast> | null = null;

function Grab() {
  api = useToast();
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  sheet = document.createElement('style');
  sheet.textContent = '.lit-toast { --toast-out: 200ms; }';
  document.head.append(sheet);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sheet?.remove();
  root = null;
  host = null;
  sheet = null;
  api = null;
  vi.useRealTimers();
});

describe('Stacked ToastProvider', () => {
  it('plays a closed toast out and removes it once the way-out bound has passed', () => {
    act(() =>
      root!.render(
        <ToastProvider closeLabel="Dismiss" stack timeout={0}>
          <Grab />
        </ToastProvider>,
      ),
    );
    let id = '';
    act(() => {
      id = api!.add({ title: 'Order placed' });
    });
    act(() => api!.close(id));
    expect(host!.querySelector('[data-slot="toast"]')?.getAttribute('data-leaving')).toBe('true');
    act(() => vi.advanceTimersByTime(1000));
    expect(host!.querySelector('[data-slot="toast"]')).toBeNull();
  });

  it('clears its pending way-out removals when it leaves the page', () => {
    act(() =>
      root!.render(
        <ToastProvider closeLabel="Dismiss" stack timeout={0}>
          <Grab />
        </ToastProvider>,
      ),
    );
    act(() => {
      api!.add({ title: 'Order placed' });
      api!.add({ title: 'Order cancelled' });
    });
    act(() => api!.close());
    expect(vi.getTimerCount()).toBe(1);
    act(() => root!.unmount());
    root = null;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('close() with no id keeps a toast raised during the way out', () => {
    act(() =>
      root!.render(
        <ToastProvider closeLabel="Dismiss" stack timeout={0}>
          <Grab />
        </ToastProvider>,
      ),
    );
    const region = host!.querySelector('[data-slot="toast-region"]')!;
    act(() => void api!.add({ title: 'Order placed' }));
    act(() => api!.close());
    expect(region.querySelector('[data-leaving]')?.textContent, 'the shown toast plays its way out').toContain('Order placed');
    act(() => void vi.advanceTimersByTime(500));
    act(() => void api!.add({ title: 'Order filled' }));
    act(() => void vi.advanceTimersByTime(600));
    expect(region.textContent, 'the closed toast is gone').not.toContain('Order placed');
    expect(region.textContent, 'the toast raised during the way out stays').toContain('Order filled');
  });
});

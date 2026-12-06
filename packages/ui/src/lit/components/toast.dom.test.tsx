// @vitest-environment happy-dom
/**
 * A stacked provider's close() with no id sends out the toasts shown at that moment, and only those: a toast raised
 * while they play their way out stays.
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './toast.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let sheet: HTMLStyleElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sheet?.remove();
  root = null;
  host = null;
  sheet = null;
  vi.useRealTimers();
});

describe('Stacked toasts', () => {
  it('close() with no id keeps a toast raised during the way out', () => {
    vi.useFakeTimers();
    // The kit's way out, as lit.css gives it: not 0, so close() plays it before removing.
    sheet = document.createElement('style');
    sheet.textContent = '.lit-toast { --toast-out: 200ms; }';
    document.head.append(sheet);
    let toast: ReturnType<typeof useToast> | null = null;
    function Raiser() {
      toast = useToast();
      return null;
    }
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <ToastProvider closeLabel="Dismiss" stack timeout={0}>
          <Raiser />
        </ToastProvider>,
      ),
    );
    const region = host.querySelector('[data-slot="toast-region"]')!;
    act(() => void toast!.add({ title: 'Order placed' }));
    act(() => toast!.close());
    expect(region.querySelector('[data-leaving]')?.textContent, 'the shown toast plays its way out').toContain('Order placed');
    act(() => void vi.advanceTimersByTime(500));
    act(() => void toast!.add({ title: 'Order filled' }));
    act(() => void vi.advanceTimersByTime(600));
    expect(region.textContent, 'the closed toast is gone').not.toContain('Order placed');
    expect(region.textContent, 'the toast raised during the way out stays').toContain('Order filled');
  });
});

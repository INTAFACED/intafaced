// @vitest-environment happy-dom
/**
 * A stacked toast on its way out finishes its way out when a new one arrives (issue 13675): it stays drawn, marked
 * leaving, until its animation ends or WAY_OUT_BOUND_MS passes, and the limit counts only the toasts that are staying.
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
let raise: ReturnType<typeof useToast>['add'] = () => '';

function Raiser() {
  raise = useToast().add;
  return null;
}

function drawStack() {
  sheet = document.createElement('style');
  sheet.textContent = '[data-slot="toast"] { --toast-out: 200ms; }';
  document.head.append(sheet);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <ToastProvider stack closeLabel="Dismiss">
        <Raiser />
      </ToastProvider>,
    ),
  );
}

const notices = () => [...(host?.querySelectorAll<HTMLElement>('[data-slot="toast"]') ?? [])];
const shown = () =>
  notices().map((n) => ({
    title: n.querySelector('[data-part="title"]')?.textContent,
    leaving: n.hasAttribute('data-leaving'),
    place: n.style.getPropertyValue('--toast-place'),
  }));

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sheet?.remove();
  root = null;
  host = null;
  sheet = null;
  vi.useRealTimers();
});

describe('a stacked toast on its way out', () => {
  it('keeps playing its way out when a new one arrives, and goes once its way out is done', () => {
    vi.useFakeTimers();
    drawStack();
    act(() => void raise({ title: 'filled', timeout: 1000 }));
    act(() => void vi.advanceTimersByTime(1000));
    expect(shown(), 'its time is up: it is on its way out').toEqual([{ title: 'filled', leaving: true, place: '0' }]);
    act(() => void raise({ title: 'refused', timeout: 0 }));
    expect(shown(), 'the new one is in front; the leaving one is still drawn, behind it').toEqual([
      { title: 'filled', leaving: true, place: '1' },
      { title: 'refused', leaving: false, place: '0' },
    ]);
    act(() => void vi.advanceTimersByTime(1000));
    expect(shown(), 'its way out has passed: it is gone').toEqual([{ title: 'refused', leaving: false, place: '0' }]);
  });

  it('is taken out by its animation’s end even after a new one arrived', () => {
    vi.useFakeTimers();
    drawStack();
    act(() => void raise({ title: 'filled', timeout: 1000 }));
    act(() => void vi.advanceTimersByTime(1000));
    act(() => void raise({ title: 'refused', timeout: 0 }));
    const out = notices()[0]!;
    const end = new Event('animationend', { bubbles: true }) as Event & { animationName: string };
    Object.defineProperty(end, 'animationName', { value: 'lit-toast-stack-out' });
    act(() => void out.dispatchEvent(end));
    expect(shown().map((s) => s.title)).toEqual(['refused']);
  });

  it('is not counted against the limit: the staying ones still trim to 3', () => {
    vi.useFakeTimers();
    drawStack();
    act(() => void raise({ title: 'filled', timeout: 1000 }));
    act(() => void vi.advanceTimersByTime(1000));
    for (const title of ['one', 'two', 'three', 'four']) act(() => void raise({ title, timeout: 0 }));
    expect(shown()).toEqual([
      { title: 'filled', leaving: true, place: '3' },
      { title: 'two', leaving: false, place: '2' },
      { title: 'three', leaving: false, place: '1' },
      { title: 'four', leaving: false, place: '0' },
    ]);
  });
});

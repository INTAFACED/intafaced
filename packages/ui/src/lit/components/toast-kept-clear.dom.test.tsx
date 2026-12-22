// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './toast.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const measured = Element.prototype.getBoundingClientRect;
const PAGE_WIDE = 1000;
let root: Root;
let host: HTMLElement;
let api: ReturnType<typeof useToast>;

function Grab() {
  api = useToast();
  return null;
}

const start = () => host.querySelector<HTMLElement>('.lit-toasts')!.style.getPropertyValue('--toasts-start');

beforeEach(() => {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const [left = 500, top = Number(/[\d.]+(?=px)/.exec(start())?.[0] ?? 50), width = 300, height = 40] = (
      this.getAttribute('data-box') ?? ''
    )
      .split(' ')
      .filter(Boolean)
      .map(Number);
    return new DOMRect(left, top, width, height);
  };
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: PAGE_WIDE });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Element.prototype.getBoundingClientRect = measured;
  Reflect.deleteProperty(document.documentElement, 'clientWidth');
});

const room = (...boxes: string[]) =>
  act(() =>
    root.render(
      <ToastProvider closeLabel="Dismiss" timeout={0}>
        <Grab />
        {boxes.map((box) => (
          <div key={box} data-toasts-below="" data-box={box} />
        ))}
      </ToastProvider>,
    ),
  );

// Catches: a notice drawn over the keys at a chart's top; the notice and the chart know nothing of each other's place.
it('a notice starts under every marked part it would lie on, one after the other, and no part beside or far below moves it', () => {
  room('0 48 1000 32', '400 88 500 24');
  act(() => void api.add({ title: 'Alert set' }));
  expect(start()).toBe('112px');
  act(() => api.close());
  expect(start()).toBe('');
  room('0 48 300 32', '400 600 500 24');
  act(() => void api.add({ title: 'Alert set' }));
  expect(start()).toBe('');
});

const CORNER = { under: '#bell', beside: '.scale' };
const desk = (...keys: string[]) =>
  act(() =>
    root.render(
      <ToastProvider closeLabel="Dismiss" timeout={0} corner={CORNER}>
        <Grab />
        <i id="bell" data-box="780 10 20 32" />
        {keys.map((box) => (
          <button key={box} type="button" data-box={box} />
        ))}
      </ToastProvider>,
    ),
  );

// Catches: "Filled on the venue" lying on the key a trader is about to press; the notice asks for no key's place, and only marked chart heads moved it.
it('where notices keep clear of keys, one starts under the last key it would cover, and a key beside it or below it moves nothing', () => {
  desk('100 50 80 32', '600 60 80 32', '600 110 80 20', '600 400 80 32');
  act(() => void api.add({ title: 'Filled on the venue.' }));
  expect(start()).toBe('calc(138px - 0.65625rem)');
  act(() => api.close());
  expect(start()).toBe('');
  desk('100 50 80 32', '600 400 80 32');
  act(() => void api.add({ title: 'Filled on the venue.' }));
  expect(start()).toBe('calc(50px - 0.65625rem)');
});

// Catches: a question or a review that opens under a notice already shown; the place is found when the notice comes, and nothing would look again.
it('a key that comes under a notice already shown moves the notice off it', async () => {
  desk();
  act(() => void api.add({ title: 'Filled on the venue.' }));
  expect(start()).toBe('calc(50px - 0.65625rem)');
  desk('600 60 80 32');
  await vi.waitFor(() => expect(start()).toBe('calc(100px - 0.65625rem)'));
});

// Catches: a stop's notice lying over the chart's price scale, where the trader reads the price it fired at; under the bell it has no key to give way to, and only the scale's place says so.
it('a notice under the bell stands beside a price scale it would cover, and what the app says goes to the desk’s own place', () => {
  let outer: ReturnType<typeof useToast>;
  function GrabOuter() {
    outer = useToast();
    return null;
  }
  act(() =>
    root.render(
      <ToastProvider closeLabel="Dismiss" timeout={0}>
        <GrabOuter />
        <ToastProvider closeLabel="Dismiss" timeout={0} corner={CORNER}>
          <i id="bell" data-box="780 10 20 32" />
          <i className="scale" data-box="700 40 60 600" />
        </ToastProvider>
      </ToastProvider>,
    ),
  );
  act(() => void outer.add({ title: 'Alert hit' }));
  const [own, app] = host.querySelectorAll<HTMLElement>('.lit-toasts');
  expect(own!.textContent).toBe('Alert hit');
  expect(app!.textContent).toBe('');
  expect(own!.style.getPropertyValue('--toasts-end')).toBe(`${PAGE_WIDE - 692}px`);
  act(() => outer.close());
  expect(own!.textContent).toBe('');
});

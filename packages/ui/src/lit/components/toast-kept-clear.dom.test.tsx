// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ToastProvider, useToast } from './toast.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const measured = Element.prototype.getBoundingClientRect;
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
    const [left = 500, top = parseFloat(start() || '50'), width = 300, height = 40] = (this.getAttribute('data-box') ?? '')
      .split(' ')
      .filter(Boolean)
      .map(Number);
    return new DOMRect(left, top, width, height);
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Element.prototype.getBoundingClientRect = measured;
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

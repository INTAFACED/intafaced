// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useRootView, type RootView } from './root-view';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("writes the view onto the page's root element on mount and again when any part changes", () => {
  function Probe(view: RootView) {
    useRootView(view);
    return null;
  }
  const html = document.documentElement;
  act(() => root.render(<Probe theme="dark" upColor="green" phoneChart="line" lang="en" dir="ltr" />));
  expect([html.dataset.theme, html.dataset.upColor, html.dataset.phoneChart, html.lang, html.dir]).toEqual([
    'dark',
    'green',
    'line',
    'en',
    'ltr',
  ]);
  act(() => root.render(<Probe theme="light" upColor="red" phoneChart="candles" lang="ar" dir="rtl" />));
  expect([html.dataset.theme, html.dataset.upColor, html.dataset.phoneChart, html.lang, html.dir]).toEqual([
    'light',
    'red',
    'candles',
    'ar',
    'rtl',
  ]);
});

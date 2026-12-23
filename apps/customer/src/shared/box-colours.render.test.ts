// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inheritedStyle } from './inherited-style.fixtures';

const COLOUR = '--lit-text-2';
let sized: (() => void)[];
let page: typeof import('./box-colours');
let overlay: typeof import('./chart-overlay');
let desk: HTMLElement;
let panel: HTMLElement;
let box: HTMLElement;
let asked: ReturnType<typeof vi.spyOn>;

const colour = () => page.boxColours(box)(COLOUR);

beforeEach(async () => {
  sized = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        sized.push(run);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.resetModules();
  page = await import('./box-colours');
  overlay = await import('./chart-overlay');
  desk = document.body.appendChild(document.createElement('main'));
  panel = desk.appendChild(document.createElement('section'));
  box = panel.appendChild(document.createElement('div'));
  desk.style.setProperty(COLOUR, 'red');
  desk.style.setProperty('--pc-clear-top', '2rem');
  document.documentElement.style.fontSize = '16px';
  asked = vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle);
});
afterEach(() => {
  desk.remove();
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  document.head.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('#16851: a chart that redraws asks the page once for its colour and its clear top, not at each price', () => {
  for (let price = 0; price < 50; price += 1) {
    expect(colour()).toBe('red');
    expect(overlay.clearTopOf(box)).toBe(32);
    box.dataset.viewHigh = '47327';
    panel.className = 'chart-panel';
  }
  const atFirst = asked.mock.calls.length;
  for (let price = 0; price < 50; price += 1) {
    expect(colour()).toBe('red');
    expect(overlay.clearTopOf(box)).toBe(32);
    box.dataset.viewHigh = String(47327 + price);
    box.dataset.viewLow = String(46100 - price);
    box.dataset.viewWords = `10 ${price} 80 ${price + 12}`;
    box.dataset.last = String(1700000000 + price);
    panel.className = 'chart-panel';
    const sibling = document.body.appendChild(document.createElement('span'));
    sibling.remove();
  }
  expect(asked.mock.calls.length).toBe(atFirst);
});

it('#16851: a colour changed on the box, on a box around it or on the page is the new one in the same call', () => {
  expect(colour()).toBe('red');
  desk.style.setProperty(COLOUR, 'blue');
  expect(colour()).toBe('blue');
  panel.style.setProperty(COLOUR, 'green');
  expect(colour()).toBe('green');
  box.style.setProperty(COLOUR, 'white');
  expect(colour()).toBe('white');
  desk.style.setProperty('--pc-clear-top', '1rem');
  expect(overlay.clearTopOf(box)).toBe(16);
  document.documentElement.style.fontSize = '20px';
  expect(overlay.clearTopOf(box)).toBe(20);
});

it('#16851: a theme or a palette switched by an attribute is seen in the same call', () => {
  asked.mockImplementation(() => ({
    getPropertyValue: () =>
      desk.dataset.accessibleColours === 'on' ? 'purple' : document.documentElement.dataset.theme === 'light' ? 'black' : 'white',
  }));
  const up = () => page.boxColours(box)('--market-up');
  expect(up()).toBe('white');
  document.documentElement.dataset.theme = 'light';
  expect(up()).toBe('black');
  desk.dataset.accessibleColours = 'on';
  expect(up()).toBe('purple');
});

it('#16851: a chart moved into another box takes that box’s colours in the same call', () => {
  const other = desk.appendChild(document.createElement('section'));
  other.style.setProperty(COLOUR, 'green');
  expect(colour()).toBe('red');
  other.append(box);
  expect(colour()).toBe('green');
  panel.append(box);
  expect(colour()).toBe('red');
});

it('#16851: a size, the window or a stylesheet that changes makes the page be asked again', async () => {
  const again = (change: () => void) => {
    colour();
    asked.mockClear();
    colour();
    expect(asked).not.toHaveBeenCalled();
    change();
    colour();
    expect(asked).toHaveBeenCalled();
  };
  again(() => sized.forEach((run) => run()));
  again(() => void window.dispatchEvent(new Event('resize')));
  again(() => void document.head.appendChild(document.createElement('style')));
  const link = document.head.appendChild(document.createElement('link'));
  await Promise.resolve();
  again(() => void link.dispatchEvent(new Event('load')));
});

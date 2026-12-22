// @vitest-environment happy-dom
import { host, render, perps, pick } from '../testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;

function frameWide(width: number) {
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === 'perps-frame' ? new DOMRect(0, 0, width, 800) : measure.call(this);
  });
  const read = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = read(el, pseudo);
    if (!(el instanceof HTMLElement) || el.dataset.testid !== 'perps-frame') return style;
    const value = style.getPropertyValue.bind(style);
    return Object.assign(Object.create(style), {
      getPropertyValue: (property: string) => (property === '--pd-least-chart' ? '448px' : value(property)),
    });
  });
}

const removeRecentOrders = () =>
  pick(host.querySelector('[data-testid="perps-orders"] button[aria-label="Panel menu"]'), 'perps-orders-remove');

function pressStart(times: number) {
  const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
  for (let i = 0; i < times; i += 1)
    act(() =>
      host
        .querySelector('[aria-label="Resize the order column"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })),
    );
  return border;
}

afterEach(() => vi.restoreAllMocks());

describe("the order column's border", () => {
  it('at 1440 wide stops where the chart panel keeps 448px: 8 of the 24 grid columns, never the least 3', () => {
    frameWide(1440);
    render(perps());
    removeRecentOrders();
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    pressStart(24);
    expect(frame().style.gridTemplateColumns).toMatch(/^14fr .* 10fr$/);
  });

  it('at 2560 wide the chart keeps the same 448px, so the order column widens further', () => {
    frameWide(2560);
    render(perps());
    removeRecentOrders();
    pressStart(24);
    expect(frame().style.gridTemplateColumns).toMatch(/^11fr .* 13fr$/);
  });
});

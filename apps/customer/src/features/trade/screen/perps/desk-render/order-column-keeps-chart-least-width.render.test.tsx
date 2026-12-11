// @vitest-environment happy-dom
import { host, render, perps } from '../testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Issue 14563: the order column's border, pressed toward the start, squeezed the chart panel to its three grid columns, a
// sliver at 1440 wide, where the chart, the ticket's strip and the book (on a spot desk) were drawn over each other. The
// border now stops where the chart panel keeps its least width (frame.css --pd-least-chart, 32rem: 448px at the desk's
// 14px rem, as the browser resolves the registered length), in this window's grid columns.
const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;

/** The desk's frame measured `width` wide, as a window of that width draws it, its chart's least width resolved to 448px. */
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
  it('at 1440 wide stops where the chart panel keeps 32rem: 8 of the 24 grid columns, never the least 3', () => {
    frameWide(1440);
    render(perps());
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    pressStart(24);
    // The chart starts at column 6: 448px is 7.5 columns of 60px, so it keeps 8 and the border stops at 14.
    expect(frame().style.gridTemplateColumns).toMatch(/^14fr .* 10fr$/);
  });

  it('at 2560 wide the chart keeps the same 32rem, so the order column widens further', () => {
    frameWide(2560);
    render(perps());
    pressStart(24);
    // A column 106.7px: 448px takes 5 of them, so the border stops at 11.
    expect(frame().style.gridTemplateColumns).toMatch(/^11fr .* 13fr$/);
  });
});

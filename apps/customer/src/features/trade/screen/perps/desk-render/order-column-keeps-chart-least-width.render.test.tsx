// @vitest-environment happy-dom
import { host, render, perps, screenWide } from '../testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const LEAST = 448;
const BOOK = 260;
const beside = () => host.querySelector('[aria-label="Resize Chart and Ladder"]')!.parentElement!;
const cells = () => [...beside().children].filter((el) => el.getAttribute('role') !== 'separator');
const bookCells = () => Number(/track-book\) \* (\d+) \/ 4/.exec(beside().style.gridTemplateColumns)?.[1] ?? 4);
const bookWide = () => (BOOK * bookCells()) / 4;

function chartAndBookWide(width: number) {
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.panel === 'chart' || this === cells()[0]) return new DOMRect(0, 0, width - bookWide(), 800);
    return this === cells()[1] ? new DOMRect(0, 0, bookWide(), 800) : measure.call(this);
  });
  const read = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = read(el, pseudo);
    if (el !== beside()) return style;
    const value = style.getPropertyValue.bind(style);
    return Object.assign(Object.create(style), {
      getPropertyValue: (property: string) => (property === '--pd-least-chart' ? `${LEAST}px` : value(property)),
    });
  });
}

const widenBook = (times: number) => {
  for (let i = 0; i < times; i += 1)
    act(() =>
      host
        .querySelector('[aria-label="Resize Chart and Ladder"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })),
    );
};

afterEach(() => vi.restoreAllMocks());

describe('the border beside the chart', () => {
  // Catches: the book's border dragged on a 1440 screen until the chart is under the 448px its own keys need, now that the column beside it is a fixed width and no longer a share of the grid.
  it('at 1440 wide stops where the chart panel keeps 448px, whatever the book beside it takes', () => {
    render(perps());
    chartAndBookWide(1440 - 280);
    expect(1160 - bookWide()).toBe(900);
    widenBook(24);
    expect(1160 - bookWide()).toBeGreaterThanOrEqual(LEAST);
    expect(1160 - bookWide() - BOOK / 4).toBeLessThan(LEAST);
  });

  // Catches: the same 448px kept as a share of the grid, which on a wide screen stops the book long before the chart is short of room.
  it('at 2560 wide the chart keeps the same 448px, so the book widens further', () => {
    screenWide(2560);
    render(perps());
    chartAndBookWide(2560 - 520);
    widenBook(24);
    expect(bookCells()).toBeGreaterThan(10);
    expect(2040 - bookWide()).toBeGreaterThanOrEqual(LEAST);
  });
});

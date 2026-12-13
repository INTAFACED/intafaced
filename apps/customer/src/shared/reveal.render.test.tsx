// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReveal } from './reveal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const scrolled = vi.fn();

beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = scrolled;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Line({ news, onMount, other }: { news: string; onMount?: boolean; other?: number }) {
  const reveal = useReveal<HTMLParagraphElement>(news, { onMount });
  return (
    <p ref={reveal} data-other={other}>
      {news}
    </p>
  );
}

describe('useReveal', () => {
  it('brings an outcome into view when it appears and on each new state, never on a render that changes nothing', () => {
    act(() => root.render(<Line news="working" onMount />));
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' });
    act(() => root.render(<Line news="working" onMount other={1} />));
    expect(scrolled).toHaveBeenCalledTimes(1);
    act(() => root.render(<Line news="set" onMount other={2} />));
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it('leaves a list item where it is when the dialog opens, and brings it into view when what became of it changes', () => {
    act(() => root.render(<Line news="armed" />));
    expect(scrolled).not.toHaveBeenCalled();
    act(() => root.render(<Line news="armed" other={1} />));
    expect(scrolled).not.toHaveBeenCalled();
    act(() => root.render(<Line news="failed" />));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  // Catches: a strip reveal falling back to scrollIntoView (jumps the page) or only firing at mount, so a chip pushed out by late counts stays off-screen; types and lint cannot see layout.
  it('along a strip, scrolls only the strip sideways to the chosen item, never the page, and again when the strip widens (#15703)', () => {
    const box = (left: number, right: number) =>
      ({ left, right, top: 0, bottom: 28, width: right - left, height: 28, x: left, y: 0 }) as DOMRect;
    let itemAt = box(300, 360);
    const by = vi.fn();
    function Strip({ news }: { news: string }) {
      const reveal = useReveal<HTMLButtonElement>(news, { onMount: true, along: true });
      return (
        <div
          ref={(strip) => {
            if (!strip) return;
            strip.getBoundingClientRect = () => box(16, 374);
            strip.scrollBy = by as typeof strip.scrollBy;
          }}
        >
          <button
            type="button"
            ref={(item) => {
              if (item) item.getBoundingClientRect = () => itemAt;
              reveal(item);
            }}
          />
        </div>
      );
    }
    act(() => root.render(<Strip news="fees:0" />));
    expect(by).not.toHaveBeenCalled();
    itemAt = box(350, 410);
    act(() => root.render(<Strip news="fees:10+" />));
    expect(by).toHaveBeenLastCalledWith({ left: 36 });
    itemAt = box(0, 50);
    act(() => root.render(<Strip news="all:10+" />));
    expect(by).toHaveBeenLastCalledWith({ left: -16 });
    expect(scrolled).not.toHaveBeenCalled();
  });
});

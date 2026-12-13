// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from './sheet.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function draw(el: React.ReactElement) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
}

const escape = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('Sheet', () => {
  // Catches: a sheet that stays open on Escape, its veil then blocking the page under it; types cannot see a key handler.
  it('closes on Escape, as a modal dialog does', () => {
    const onClose = vi.fn();
    draw(
      <Sheet title="Connect the one I use" onClose={onClose}>
        body
      </Sheet>,
    );
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Catches: one Escape closing every open sheet at once instead of the one on top.
  it('closes only the newest of two open sheets', () => {
    const under = vi.fn();
    const over = vi.fn();
    draw(
      <>
        <Sheet title="Under" onClose={under}>
          a
        </Sheet>
        <Sheet title="Over" onClose={over}>
          b
        </Sheet>
      </>,
    );
    escape();
    expect(over).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
  });
});

// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getWorld } from './store';
import { beginWait, closeBox, openBox } from './ui';
import { WaitLight } from './WaitLight';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const lightCss = readFileSync(`${process.cwd()}/src/proto/box/light.css`, 'utf8');

describe('the loading light while the box waits', () => {
  // Catches: the waiting state and the drawn light coming from two branches that no longer meet, so a wait shows nothing
  it('marks the box busy while a wait runs, and the look draws its light from that mark', () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    getWorld().ready = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<Box />));
      act(() => openBox());
      act(() => void beginWait(true));
      expect(host.ownerDocument.querySelector('.bx-box [data-busy]')).not.toBeNull();
      expect(host.querySelector('.bx-box > .bx-light[data-on]')).not.toBeNull();
      expect(lightCss).toMatch(/\.bx-light\[data-on\] > span\s*\{[^}]*opacity:\s*1/);
    } finally {
      act(() => closeBox(false));
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  // Catches: a flat line without its glow, or the light slipping from the window's top edge down into the box
  it('is six copies of one line on the top edge, five blurred from 10 to 2 px and one sharp', () => {
    const measures = readFileSync(`${process.cwd()}/src/proto/box/measures.css`, 'utf8');
    const step = Number(/--bx-glow-step:\s*(\d+)px/.exec(measures)?.[1]);
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<WaitLight on />));
    const layers = [...host.querySelectorAll<HTMLElement>('[data-busy-line] > span')];
    expect(layers.map((x) => Number(x.style.getPropertyValue('--bx-glow-steps')) * step)).toEqual([10, 8, 6, 4, 2, 0]);
    expect(lightCss).toMatch(/> span:not\(:last-child\)\s*\{\s*filter: blur\(calc\(var\(--bx-glow-steps\) \* var\(--bx-glow-step\)\)\)/);
    const line = /\.bx-light > span\s*\{([^}]*)\}/.exec(lightCss)?.[1];
    expect(line).toMatch(/inset-block-start: 0;/);
    expect(line).toMatch(/inset-inline: 0;/);
    expect(line).toMatch(/block-size: var\(--app-hairline\);/);
    expect(line).toMatch(/var\(--bx-loader\)/);
    act(() => root.unmount());
  });

  // Catches: the light left travelling for people who asked for less motion
  it('stands still with reduced motion, and still shows', () => {
    const box = readFileSync(`${process.cwd()}/src/proto/box/box.css`, 'utf8');
    const calm = /@media \(prefers-reduced-motion: reduce\) \{\s*\.bx \*,[^}]*\}/.exec(box)?.[0];
    expect(calm).toMatch(/animation: none !important/);
    expect(calm).not.toMatch(/opacity|display/);
  });
});

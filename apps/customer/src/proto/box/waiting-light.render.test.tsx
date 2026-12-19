// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { getWorld } from './store';
import { beginWait, closeBox, openBox } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
      const css = readFileSync(`${process.cwd()}/src/proto/box/box.css`, 'utf8');
      expect(css).toMatch(/\.bx-box:has\(\[data-busy\]\)::after\s*\{[^}]*opacity:\s*1/);
    } finally {
      act(() => closeBox(false));
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

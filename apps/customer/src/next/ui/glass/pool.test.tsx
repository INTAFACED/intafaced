// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Pool } from './pool.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a white page with pale letters after a PC's graphics started anew: Chrome paints a canvas without graphics white, over its own colour too.
it('where the graphics are gone the canvas is out of sight, and the dark ground stands in its place', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const box = document.createElement('div'),
    root = createRoot(box);
  await act(async () => root.render(<Pool>Home</Pool>));
  expect(box.querySelector('canvas.pool.bare + .ground')).not.toBeNull();
  const rules = readFileSync('src/next/ui/glass/glass.css', 'utf8').replace(/\s+/g, ' ');
  expect(rules).toContain('.pool.bare { visibility: hidden; }');
  expect(rules).toMatch(/\.pool\.bare \+ \.ground \{[^}]*background: /);
  await act(async () => root.unmount());
});

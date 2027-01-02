// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./chart.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Catches: the lines of a small chart run through the names and values of its indicators, or a large chart loses candles behind them.
it('only on a small chart the names of the indicators lie on a ground of their own, without a border', () => {
  const small = /@container plot \(max-width:720px\)\{\s*([^{}]*)\{([^{}]*)\}\s*\}/.exec(css);
  expect(small, 'the rule for small charts').not.toBeNull();
  const [, names, says] = small!;
  expect(names).toContain('.legend>div:not([popover])>button');
  expect(names).toContain('.legend.lane>button');
  expect(says).toMatch(/background:var\(--scene\) fixed/);
  expect(says).not.toMatch(/border:|blur|font/);
  expect(css.replace(small![0], '')).not.toMatch(/\.legend[^{}]*\{[^{}]*background/);
});

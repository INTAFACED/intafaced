// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Catches: the line that says what we keep ran from edge to edge of the sign-in window, and its last row across the round corner (#23654).
it('what we keep, said under the sign-in form, has the margin of the window at its sides and below', () => {
  const css = readFileSync(fileURLToPath(new URL('door.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, names]) => names!.includes('.dr-kept')).map(([, , is]) => is);
  expect(rules.join('')).toMatch(/padding:\s*0 var\(--in\) var\(--in\);/);
});

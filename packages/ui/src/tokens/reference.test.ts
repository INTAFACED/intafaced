import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { referencePage } from './generate.js';
import { productNames } from './products/index.js';

// Catches: a product's colours or sizes changed in code while the page people and agents read keeps the old ones; nothing
// else compares the page to the code.
it.each(productNames)('%s.md is the page its set generates (run pnpm exec tsx src/tokens/generate.ts)', async (product) => {
  const { target, page } = await referencePage(product);
  expect(readFileSync(target, 'utf8')).toBe(page);
});

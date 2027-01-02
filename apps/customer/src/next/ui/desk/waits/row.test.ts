// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const sheet = (file: string): string => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
/** What a flat rule of a sheet says under exactly this name, alone or in a list of names. */
const says = (css: string, name: string): string =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .filter(([, names]) => names!.split(',').some((one) => one.trim().replace(/\s*>\s*/g, ' > ') === name))
    .map(([, , all]) => all!.replace(/\s+/g, ''))
    .join(';');

// Catches: the price of a ready order cut off beside its yes. The boxes keep their line above the table to one row and hide the rest, so
// the ready row has to lift that under the same name or a stronger one.
it('the sentence of a ready order takes the lines it needs in every box', () => {
  const boxes = sheet('../boxes/boxes.css'),
    own = sheet('./waits.css');
  expect(says(boxes, '& .boxHost .ledger .afterWords')).toContain('overflow:hidden');
  const words = says(own, '& .boxHost .ledger .waitReady .afterWords');
  expect(words).toContain('white-space:normal');
  expect(words).toContain('overflow:visible');
  expect(words).toContain('height:auto');
  expect(says(own, '& .boxHost .ledger > .waitReady')).toContain('height:auto');
});

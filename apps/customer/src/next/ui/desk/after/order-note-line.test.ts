// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const sheet = (file: string): string =>
  readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** What the one flat rule of this name says. */
const says = (css: string, name: string): string => css.split(`& ${name} {`)[1]!.split('}')[0]!.replace(/\s+/g, '');

// Catches: a setup's name on the order ticket cut off at both ends without an ellipsis, so that nobody can tell which setup it is.
// The desk's buttons are flex boxes that centre what they hold, and text-overflow does nothing in those.
it('a long setup name on the ticket begins at its first letter and ends in an ellipsis', () => {
  expect(says(sheet('../desk.css'), 'button')).toContain('display:inline-flex');
  const note = says(sheet('./after.css'), '.orderNote');
  expect(note).toMatch(/(^|;)display:(inline-)?block/);
  expect(note).toContain('text-overflow:ellipsis');
});

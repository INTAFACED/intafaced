// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./one-click.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The line above the book, with the rules inside it, and what it says about its words. */
const line = /& \.oneClick\.book \{((?:[^{}]|\{[^{}]*\})*)\}/.exec(css)![1]!,
  words = /& > span \{([^{}]*)\}/.exec(line)![1]!.replace(/\s+/g, '');

// Catches: what one press on a row will do cut off in the book of a laptop, and rows that move under the hand when those words change.
it('the line above the book has two lines for its words, and always the same height', () => {
  expect(words).not.toContain('white-space:nowrap');
  expect(words).toContain('line-clamp:2');
  expect(words).toMatch(/(^|;)height:32px/);
});

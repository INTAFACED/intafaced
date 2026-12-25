// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/** Where the review and the receipt of an order stand, on the Mac and on the desk. A phone's sheet comes up as one piece. */
const PLACE = /\.(slip|review|receipt|s-page|columns)\b/;
const MOVES = /([^{};]*)\{[^{}]*?\banimation:\s*([\w-]+)([^;}]*)/g;

// Catches: a receipt whose room is taken and whose words aren't drawn. Its entrance began at nothing, and a page that was slow after the press kept
// that first picture for two seconds, with only the links under it in sight.
it.each([
  ['the Mac', './glass/stage.css', ['in', 'slip', 'swap']],
  ['the desk', './desk/desk.css', ['one-arrive']],
])('the first picture of a review and a receipt shows their words: %s', (_, file, names) => {
  const css = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8'),
    moves = [...css.matchAll(MOVES)].filter(([, where, name]) => PLACE.test(where!) && name !== 'none');
  expect([...new Set(moves.map(([, , name]) => name))].sort()).toEqual(names);
  for (const [, , name, how] of moves) {
    const from = new RegExp(`@keyframes ${name}\\s*\\{\\s*(?:from|0%)\\s*\\{([^}]*)\\}`).exec(css)![1]!,
      seen = /opacity:\s*([\d.]+)/.exec(from)?.[1] ?? '1';
    expect(Number(seen), `${name} begins unseen`).toBeGreaterThanOrEqual(0.4);
    expect(from, `${name} begins cut off`).not.toMatch(/clip-path|mask|visibility|scale/);
    expect(how, `${name} waits`).not.toMatch(/backwards|both/);
  }
});

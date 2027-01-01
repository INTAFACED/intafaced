// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Catches: "…, can’t go before 9 …" on a phone: the line that says until when or from when a payment can go was held to one row and cut (#22344).
it('the line with the date of a waiting payment takes the rows it needs', () => {
  const css = readFileSync(fileURLToPath(new URL('limits.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    list = css.slice(css.indexOf('.lm-open {')),
    small = [...list.slice(0, list.indexOf('\n}')).matchAll(/([^{};]+)\{([^{}]*)\}/g)]
      .filter(([, names]) => names!.split(',').some((one) => one.trim() === '& small'))
      .map(([, , rules]) => rules)
      .join('');
  expect(small).toContain('line-height');
  expect(small).not.toMatch(/nowrap|ellipsis|overflow:\s*hidden/);
});

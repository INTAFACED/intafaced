import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { foldPhone, ON_PHONE, unfoldPhone } from './phone-lines';

const page = (desktop: string[], phone: string[]) => `${desktop.join('\n')}\n${ON_PHONE}\n${phone.join('\n')}\n`;

// Catches: a recording that drops a line only the phone app draws, so a broken phone screen passes; types allow any string.
it("records the phone's page as its differences from the desktop's, and loses none of them", () => {
  const whole = page(
    ['<div>', '<nav>', 'bar', '</nav>', '<p>', 'a', '</p>', '</div>'],
    ['<div>', '<p>', 'b', '</p>', '<i>', '</i>', '</div>'],
  );
  const folded = foldPhone(whole);
  expect(folded.split(`${ON_PHONE}\n`)[1]).toBe(
    ['as on the desktop: 1', 'not on the phone: 3', 'as on the desktop: 1', 'not on the phone: 1']
      .map((words) => `<!-- ${words} -->\n`)
      .join('') + 'b\n<!-- as on the desktop: 1 -->\n<i>\n</i>\n<!-- as on the desktop: 1 -->\n',
  );
  expect(unfoldPhone(folded)).toBe(whole);
  const recorded = readdirSync('render-record').filter((name) => name.endsWith('.html'));
  expect(recorded.length).toBeGreaterThan(300);
  for (const name of recorded) {
    const kept = readFileSync(`render-record/${name}`, 'utf8');
    expect(foldPhone(unfoldPhone(kept)), name).toBe(kept);
  }
});

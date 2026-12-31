// @vitest-environment node
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const next = fileURLToPath(new URL('../../../', import.meta.url));
/** Every declaration of a sheet, under the whole name of the rule it stands in. */
function declared(css: string): { rule: string; says: string }[] {
  const way: string[] = [],
    all: { rule: string; says: string }[] = [];
  let [words, quote, deep] = ['', '', 0];
  for (const c of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') deep++;
    else if (c === ')') deep--;
    // A picture written into the sheet has a ; of its own, and so may a name between brackets.
    if (quote || deep || !'{};'.includes(c)) {
      words += c;
      continue;
    }
    const said = words.trim().replace(/\s+/g, ' ');
    words = '';
    if (c === '{') way.push(said);
    else if (said) all.push({ rule: way.join(' '), says: said });
    if (c === '}') way.pop();
  }
  return all;
}
const BUTTON = /\bbutton\b|\.(?:primary|cta|minor|dangerAction)\b/;
/** What makes glass: the shared material, light behind a button, and a drawn sheen. A button that is being held fills up, and that is no sheen. */
const GLASS = /--main|--wake|--light\b|^(?:-webkit-)?backdrop-filter:(?! ?none)|^background(?:-image)?:.*gradient\(/;
const glassOf = (file: string, css: string): string[] =>
  declared(css)
    .filter(({ rule, says }) => {
      const desk = file.startsWith('ui/desk/') || rule.includes('.summit');
      return desk && GLASS.test(says) && (BUTTON.test(rule) || says.includes('--main'));
    })
    .map(({ rule, says }) => `${file}: ${rule} { ${says} }`);

// Catches: a glass button on the desk, whichever sheet paints it. It came from Home's sheet, which named the desk in its last line.
it('no sheet paints a glass button on the desk', () => {
  const sheets = globSync('ui/**/*.css', { cwd: next }).map((file) => file.replaceAll('\\', '/'));
  expect(sheets).toEqual(expect.arrayContaining(['ui/desk/desk.css', 'ui/glass/primary.css']));
  expect(sheets.flatMap((file) => glassOf(file, readFileSync(next + file, 'utf8')))).toEqual([]);
});
it('sees a glass button wherever it is written', () => {
  const seen = (file: string, css: string): number => glassOf(file, css).length;
  expect(
    seen('ui/glass/primary.css', '.surfaceControls .press,\n.summit button.primary { &::before { backdrop-filter: var(--main-blur); } }'),
  ).toBe(1);
  expect(seen('ui/glass/primary.css', ':is(.glass, .summit) { --main: linear-gradient(#fff, #000); }')).toBe(1);
  expect(seen('ui/desk/desk.css', '.summit { & .primary { background: linear-gradient(#fff2, #fff0); } }')).toBe(1);
  expect(seen('ui/desk/look/controls.css', '.summit { & .minor{color:red;backdrop-filter:blur(9px)} }')).toBe(1);
  // Home keeps its own, and a flat desk button is fine.
  expect(seen('ui/glass/primary.css', '.surfaceControls .press { background-image: var(--main); }')).toBe(0);
  expect(seen('ui/desk/desk.css', '.summit { & .primary { background: var(--quiet); backdrop-filter: none; } }')).toBe(0);
});
// Catches: a desk part that borrows the class Home and the phone hang their glass on.
it('nothing on the desk asks for the glass controls', () => {
  const parts = globSync('ui/desk/**/*.tsx', { cwd: next }).filter((file) => !file.includes('.test.'));
  expect(parts.length).toBeGreaterThan(20);
  expect(parts.filter((file) => /\bsurfaceControls\b|glass\/(?:primary\.css|wake)/.test(readFileSync(next + file, 'utf8')))).toEqual([]);
});

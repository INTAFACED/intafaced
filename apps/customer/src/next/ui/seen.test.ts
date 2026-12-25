// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/** One rule that begins with an entrance: where it stands, and how that entrance is called. */
interface Entrance {
  where: string;
  name: string;
}
interface Styles {
  entrances: Entrance[];
  /** How each of them begins. */
  first: Map<string, string>;
}
/** Reads the rules of a sheet with the ones inside them, each under its whole name. */
function stylesOf(file: string): Styles {
  const css = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    way: string[] = [],
    entrances: Entrance[] = [],
    first = new Map<string, string>();
  for (const [, words, end] of css.matchAll(/([^{};]*)([{};])/g)) {
    const said = words!.trim().replace(/\s+/g, ' '),
      frames = /^@keyframes ([\w-]+)$/.exec(way.at(-2) ?? '')?.[1];
    if (frames && /^(from|0%)/.test(way.at(-1)!) && said && end !== '{') first.set(frames, `${first.get(frames) ?? ''}${said};`);
    const name = /^animation(?:-name)?: ([\w-]+)/.exec(said)?.[1];
    if (name && name !== 'none') entrances.push({ where: way.join(' ').replaceAll('& ', ''), name });
    if (end === '{') way.push(said);
    if (end === '}') way.pop();
  }
  return { entrances, first };
}
const unseen = (begins: string): boolean =>
  Number(/opacity: ([\d.]+)/.exec(begins)?.[1] ?? '1') < 0.4 || /clip-path|mask|visibility: hidden/.test(begins);

const PAGES = [
  'glass',
  'veil',
  'stage',
  'palette',
  'markets',
  'money',
  'activity',
  'deal',
  'me',
  'tuner',
  'primary',
  'press',
  'door-face',
].map((x) => `./glass/${x}.css`);
/** What may begin at nothing: the dark behind a sheet, a line that draws itself, and what stands in for a page that is late, so that a quick one shows none. */
const WORDLESS = [
  '.glass .veil',
  '.glass .later-veil',
  '.over.comes .ov-veil',
  '.ft-trace',
  ".glass .later p[role='status']",
  '.glass .later.over',
  // Lines from card to card: they are drawn where the cards have come to stand. The words are on the cards.
  '.money .routes',
];

// Catches: a card or a receipt whose room is taken and whose words aren't drawn. Its entrance began at nothing, and a page that was slow at that moment kept
// that first picture for a second or two: the receipt after an order, and "You are in" on the door while Home was being built behind it.
it('the first picture of every page, sheet and card shows its words', () => {
  const files = [...PAGES, './over/over.css', './door/door.css', './wallet/wallet.css', './first/first.css', './desk/desk.css'].map(
      stylesOf,
    ),
    first = new Map(files.flatMap((x) => [...x.first])),
    all = files.flatMap((x) => x.entrances);
  // The rules are really read: these four are where somebody saw it.
  expect(all.map((x) => x.where)).toEqual(expect.arrayContaining(['.glass .slip', '.glass .s-page', '.dr form', '.over.comes .ov-sheet']));
  const bad = all.filter((x) => unseen(first.get(x.name) ?? '') && !WORDLESS.some((it) => x.where.endsWith(it)));
  expect(bad).toEqual([]);
});
// Catches: the box that says "Opening…" standing there for half a second without that word.
it('a box that stands in for a late page comes together with its words', () => {
  for (const file of ['./glass/veil.css', './phone/phone.css'])
    expect(readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')).toMatch(
      /\.later\.over \{[^}]*& p\[role='status'\] \{\s*animation: none;/,
    );
});

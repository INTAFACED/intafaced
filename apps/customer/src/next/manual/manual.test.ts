// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { GOOD, friendsWords } from '../ui/you/kept/ends.ts';
import { firstQuestion, LEAST } from '../base/first-order.ts';
import { PAGES, pageOf } from './index.ts';
import { PARTS, type Block, type Page } from './kinds.ts';

const NEXT = fileURLToPath(new URL('..', import.meta.url));
/** The app's own text, without the manual, its tests and the list of translations: a name that only stands there is no name on a screen. */
const code = readdirSync(NEXT, { recursive: true, encoding: 'utf8' })
  .filter((one) => /\.tsx?$/.test(one) && !/\.(test|testkit|fixtures|feature)\.tsx?$/.test(one) && !/^(manual|testing|speech)\//.test(one))
  .map((one) => readFileSync(join(NEXT, one), 'utf8'))
  .join('\n');
const textIn = (of: Block): string[] =>
  typeof of === 'string'
    ? [of]
    : 'steps' in of
      ? [...of.steps]
      : 'ways' in of
        ? of.ways.flat()
        : 'facts' in of
          ? of.facts.flat()
          : of.table.flat();
const textOf = (page: Page): string[] => [
  page.title,
  page.opens,
  ...(page.answers ?? []).flatMap(({ title, says }) => [title, says]),
  ...page.parts.flatMap(({ title, has }) => [title, ...has.flatMap(textIn)]),
];
const found = (page: Page, mark: RegExp): string[] => [...textOf(page).join('\n').matchAll(mark)].map((hit) => hit[1]!);
const literal = (name: string): RegExp =>
  new RegExp(String.raw`(?:['"\`>}]|^)\s*${name.replace(/[.*+?^()[\]{}|\\$/]/g, '\\$&')}\s*(?:['"\`<{]|$)`, 'm');

// Catches: a button that was renamed or taken away, and a page that still tells somebody to press it.
it.each(PAGES.map((page) => [page.id, page] as const))('%s names only what stands on a screen', (_, page) => {
  // Some tabs get their capitals from the style alone: the code says "stop entry".
  const stands = (name: string): boolean => literal(name).test(code) || literal(name.toLowerCase()).test(code);
  const gone = found(page, /\*\*(.+?)\*\*/g).filter((name) => !name.startsWith('\u2060') && !stands(name));
  expect(gone, `${page.id}: no screen says this any more. Write its new name, or take it from the code with named()`).toEqual([]);
});

// Catches: a page nobody finishes, a link to a page that isn't there, and two pages that Search can't tell apart.
it('keeps every page short, linked and asked for by words of its own', () => {
  const wrong: string[] = [],
    asked = new Map<string, string>();
  for (const page of PAGES) {
    const words = textOf({ ...page, answers: [] })
        .join(' ')
        .split(/\s+/).length,
      links = [...page.next, ...found(page, /\]\(([\w-]+)\)/g)];
    if (words > 500) wrong.push(`${page.id} has ${words} words, 500 at most`);
    if ((page.opens.match(/[.?!](?= |$)/g) ?? []).length > 2) wrong.push(`${page.id} opens with more than two sentences`);
    for (const id of links) if (!pageOf(id) || id === page.id) wrong.push(`${page.id} leads to "${id}", which is no other page`);
    if (!PARTS.includes(page.part)) wrong.push(`${page.id} stands in no part`);
    for (const word of page.asked) {
      if (asked.has(word)) wrong.push(`"${word}" asks for ${asked.get(word)} and for ${page.id}`);
      asked.set(word, page.id);
    }
  }
  expect(wrong).toEqual([]);
  expect(new Set(PAGES.map(({ id }) => id)).size).toBe(PAGES.length);
});

// Catches: an example whose figures no longer add up, because the app's own sum changed or the page reads it wrongly.
it('works out its examples with the sums of the app', () => {
  const rows = (id: string): readonly (readonly string[])[] =>
    pageOf(id)!.parts.flatMap(({ has }) => has.flatMap((one) => (typeof one !== 'string' && 'table' in one ? one.table.slice(1) : [])));
  expect(rows('stop-loss').map((row) => row[2])).toEqual(['$98.00', '$107.80', '$107.80', '$107.80, it sells']);
  expect(rows('leverage').map((row) => row[2])).toEqual(['None', '$50.64', '$81.02', '$91.14', '$96.21']);
  expect(rows('money').map((row) => row[2])).toEqual(['$0', '$450', '$450']);
  expect(rows('first-trade').map((row) => row[1])).toEqual(['up to $2,000', 'up to $1,000', 'up to $400']);
  // What the app itself sized at the market for the same words, with its own fees: about $1,220, $760 and $355.
  expect(rows('first-trade').map((row) => row[2])).toEqual(['about $1,220', 'about $758', 'about $355']);
  expect(rows('fees').map((row) => row[2])).toEqual(['$0.70', '$0.70', '$2.40', '$3.80']);
});

// Catches: "four friends are best" here, while the app asks for five (2 January).
it('asks for as many friends as the app does, and says what they can do', () => {
  const words = textOf(pageOf('protected')!).join(' '),
    said = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'],
    [lost, , stolen] = [...friendsWords(GOOD).matchAll(/\d+/g)].map(([n]) => said[Number(n)]);
  expect(words).toContain(`Of ${said[GOOD]}, ${lost} are enough if you lose the phone, and ${stolen} if somebody stole your main key.`);
  expect(words.toLowerCase()).toContain(`${said[GOOD]} are best`);
});

// Catches: somebody new who is told to type their loss where the form asks how much to buy, so that $20 of loss becomes $20 of size, or the other way round.
it('leads a first order by what its form asks, and a loss only after the unit is changed', () => {
  const page = pageOf('first-trade')!,
    [first] = page.parts,
    plainly = (text: string): string => text.replaceAll('\u2060', ''),
    steps = first!.has.flatMap(textIn).map(plainly),
    all = plainly(textOf(page).join('\n'));
  for (const name of [firstQuestion('long'), firstQuestion('short'), LEAST])
    expect(
      steps.some((one) => one.includes(`**${name}**`)),
      name,
    ).toBe(true);
  expect(steps.join('\n')).not.toMatch(/\*\*(?:Risk|Loss)\*\*/);
  expect(all.indexOf('choose **Loss**')).toBeGreaterThan(-1);
  expect(all.indexOf('**Risk**')).toBeGreaterThan(all.indexOf('choose **Loss**'));
  expect(all).toContain('**Which amount do you mean?**');
});

// Catches: a layout key that does something else now: they stand in one switch and have no list to take them from.
it('teaches only layout keys that the desk listens to', () => {
  const listens = readFileSync(join(NEXT, 'ui/desk/boxes/keys.ts'), 'utf8');
  const chart = readFileSync(join(NEXT, 'ui/desk/chart/Chart.tsx'), 'utf8');
  const taught = PAGES.flatMap((page) => found(page, /\[\[(?:Alt|⌥) ?([A-Z])\]\]/g));
  expect(new Set(taught)).toEqual(new Set(['A', 'N', 'R', 'S', 'Z']));
  expect(taught.filter((letter) => !listens.includes(`case 'Key${letter}'`) && !chart.includes(`'Key${letter}'`))).toEqual([]);
});

// Catches: a "?" that opens a page which isn't there.
it('has the page behind every question mark', () => {
  const asked = [...code.matchAll(/<ManualMark\s+page="([^"]*)"/g)].map((hit) => hit[1]!);
  expect(asked.length).toBeGreaterThan(5);
  expect(asked.filter((id) => !pageOf(id))).toEqual([]);
});

// Catches: the page "You can spend" opens lying over the form that its own steps send somebody to. The browser places it by this one name.
it('ends where the form of Money begins', () => {
  const room = readFileSync(join(NEXT, 'ui/glass/money.css'), 'utf8'),
    sheet = readFileSync(join(NEXT, 'manual/manual.css'), 'utf8');
  expect(room).toMatch(/^\.money \.hand \{[^}]*anchor-name: --works;/m);
  expect(sheet).toMatch(/\.mn-right \{\s*right: anchor\(--works left, 0px\);/);
  expect(sheet).toMatch(/\.mn-free \{\s*left: max\(0px, anchor\(--works left, var\(--w\)\) - var\(--w\)\);/);
});

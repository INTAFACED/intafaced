import { cssValue } from './compile.js';
import { products, type Product } from './products/index.js';

const PLAIN = /^(?:#[0-9a-f]{3,8}|-?[\d.]+(?:px|rem|em|ms|%|dvh|vh)?)$/i;
const IS_COLOUR = /^#/;
const code = (name: string) => `\`${name}\``;

const TITLE: Record<Product, string> = { desk: 'The desk', desktop: 'The desktop app', phone: 'The phone app' };
const drawsOwnSheets = (app: 'desktop' | 'phone') =>
  `Draws with the app's parts: the \`--app-*\` names, over the \`--lit-*\` roles. Never \`--ds-*\`. Its own copy of every part's styles is in [src/app/${app}](../../app/${app}): a change there moves no other product.`;
const DRAWS_WITH: Record<Product, string> = {
  desk: "Draws with the `--lit-*` roles and its own `--ds-*` names. The app's `--app-*` reach only the sheets it still borrows from the app.",
  desktop: drawsOwnSheets('desktop'),
  phone: drawsOwnSheets('phone'),
};

function split(values: Iterable<readonly [string, string]>) {
  const colours = new Map<string, string[]>();
  const sizes: string[] = [];
  let mixed = 0;
  for (const [name, value] of values) {
    if (IS_COLOUR.test(value)) colours.set(cssValue(value), [...(colours.get(cssValue(value)) ?? []), code(name)]);
    else if (PLAIN.test(value)) sizes.push(`${code(name)} ${value}`);
    else mixed++;
  }
  return { colours, sizes, mixed };
}

const colourTable = (colours: Map<string, string[]>) => [
  '| Colour | Used as |',
  '| --- | --- |',
  ...[...colours].map(([value, names]) => `| ${code(value)} | ${names.join(' ')} |`),
];

export function renderReference(product: Product): string {
  const set = products[product];
  const root = split(Object.entries(set.root));
  const atRoot = new Map(Object.entries(set.root));
  const revalued = Object.entries(product === 'desk' ? (set.workspace ?? {}) : set.frame);
  const inside = split(revalued.filter(([name, value]) => value !== atRoot.get(name)));
  const named = product === 'desk' ? (set.own?.tokens ?? []) : [...(set.own?.tokens ?? []), ...(set.command ?? []), ...set.parts];
  const own = split(named.map(([name, value]) => [name, value] as const));
  const prefix = product === 'desk' ? `--${set.own?.prefix}-` : '--app-';
  const mixed = root.mixed + inside.mixed + own.mixed;
  return [
    `# ${TITLE[product]}: its colours and sizes`,
    '',
    `GENERATED from [${product}.ts](${product}.ts) by \`pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts\`. Change the values there; a test fails when this page and the code differ.`,
    '',
    DRAWS_WITH[product],
    '',
    '## Colours',
    '',
    ...colourTable(root.colours),
    '',
    "Inside the product's own frame these change:",
    '',
    ...colourTable(inside.colours),
    '',
    '## Text',
    '',
    '| Role | Size | Line | Weight |',
    '| --- | --- | --- | --- |',
    ...Object.entries(set.type).map(([role, t]) => `| ${code(role)} | ${t.size} | ${t.line} | ${t.weight} |`),
    '',
    '## Sizes, corners and motion',
    '',
    `The roles: ${root.sizes.join(' · ')}`,
    '',
    ...(own.sizes.length > 0 ? [`Its own (\`${prefix}*\`): ${own.sizes.join(' · ')}`, ''] : []),
    `${mixed} more values (mixes, shadows, gradients, faces and curves) are in the code only.`,
    '',
  ].join('\n');
}

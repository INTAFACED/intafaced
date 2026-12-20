import { contrastRatio } from '../lit/colour.js';
import { cssValue } from './compile.js';
import { deskValues } from './products/desk-values.js';
import { products, type Product } from './products/index.js';
import { flatten } from './products/shape.js';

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

const { planes, lift } = deskValues;
const deskGrounds: Readonly<Record<string, string>> = {
  canvas: planes.canvas,
  panel: planes.panel,
  well: planes.well,
  'row under the pointer': flatten(lift.hover, planes.panel),
  control: flatten(lift.control, planes.panel),
};

function deskOwn(): string[] {
  const { root, own, widths = [] } = products.desk;
  const onLaptop = new Map(widths.flatMap((w) => w.own ?? []).map(([name, value]) => [name, value]));
  const tones = (['text-1', 'text-2', 'text-3', 'up-text', 'down-text', 'warn-text', 'error-text'] as const).map((role) => [
    role,
    root[role],
  ]);
  return [
    '## Contrast',
    '',
    'Measured. Text needs 4.5 or more, so `text-3` never sits on a control.',
    '',
    `| Text | ${Object.keys(deskGrounds).join(' | ')} |`,
    `| --- | ${Object.keys(deskGrounds)
      .map(() => '---')
      .join(' | ')} |`,
    ...tones.map(
      ([role = '', tone = '']) =>
        `| ${code(role)} | ${Object.values(deskGrounds)
          .map((ground) => String(Math.floor(contrastRatio(tone, ground) * 10) / 10))
          .join(' | ')} |`,
    ),
    '',
    '## Its own names',
    '',
    '`up` and `down` are what everyone starts with (`market-colours.ts`); each person can change their own, and danger stays red.',
    '',
    '| Name | Value | For |',
    '| --- | --- | --- |',
    ...(own?.tokens ?? []).map(([name, value, note]) => {
      const narrow = onLaptop.get(name);
      return `| ${code(`--ds-${name}`)} | ${code(value)}${narrow ? `, under ${deskValues.breaks.half}px wide ${code(narrow)}` : ''} | ${note} |`;
    }),
    '',
  ];
}

export function renderReference(product: Product): string {
  const set = products[product];
  const root = split(Object.entries(set.root));
  const atRoot = new Map(Object.entries(set.root));
  const revalued = product === 'desk' ? [] : Object.entries(set.frame);
  const inside = split(revalued.filter(([name, value]) => value !== atRoot.get(name)));
  const own = split((product === 'desk' ? [] : set.parts).map(([name, value]) => [name, value] as const));
  const mixed = root.mixed + inside.mixed + own.mixed;
  return [
    `# ${TITLE[product]}: its colours and sizes`,
    '',
    `GENERATED from ${product === 'desk' ? '[desk-values.ts](desk-values.ts) and ' : ''}[${product}.ts](${product}.ts) by \`pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts\`. Change the values there; a test fails when this page and the code differ.`,
    '',
    DRAWS_WITH[product],
    '',
    '## Colours',
    '',
    ...colourTable(root.colours),
    '',
    ...(inside.colours.size > 0 ? ["Inside the product's own frame these change:", '', ...colourTable(inside.colours), ''] : []),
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
    ...(own.sizes.length > 0 ? [`Its own (\`--app-*\`): ${own.sizes.join(' · ')}`, ''] : []),
    `${mixed} more values (mixes, shadows, gradients, faces and curves) are in the code only.`,
    '',
    ...(product === 'desk' ? deskOwn() : []),
  ].join('\n');
}

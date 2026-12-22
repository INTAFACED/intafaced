import * as React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Bars } from '../components/b2-charts.js';
import { Disclosure } from '../components/b2-basics.js';
import { products } from '../tokens.js';
import { contrastRatio, deltaE2000, toHex } from '../colour.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('bars', () => {
  it('names each bar and its amount under it, so one lone bar is never an unlabelled block', () => {
    const out = html(<Bars label="Movement" asset="GBP" bars={[{ label: 'Outflow', value: '12.5' }]} />);
    expect(out).toContain('class="lt-bars-key"');
    expect(out).toMatch(/data-bar="Outflow"><span class="lt-bars-name">Outflow<\/span><span class="lt-bars-value">£12\.5<\/span>/);
  });
});

describe('money stays exact', () => {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const files = [
    ...readdirSync(here).map((f) => join(here, f)),
    ...readdirSync(join(here, 'legal')).map((f) => join(here, 'legal', f)),
    ...readdirSync(join(here, '..', 'components'))
      .filter((f) => f.startsWith('b2-'))
      .map((f) => join(here, '..', 'components', f)),
  ].filter((f) => /\.tsx?$/.test(f) && !/chart|\.test\./.test(f));

  it.each(files)('%s has no parseFloat, Number(), toFixed() or unary +value', (file) => {
    const code = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/\bparseFloat\s*\(/);
    expect(code).not.toMatch(/\bNumber\s*\(/);
    expect(code).not.toMatch(/\.toFixed\s*\(/);
    expect(code).not.toMatch(/=\s*\+[a-zA-Z_]/);
  });
});

describe('states never contradict themselves', () => {
  it('a loading room with a note shows the note in its status line, and its skeletons stay', async () => {
    const { MonitorTemplate } = await import('./templates.js');
    const out = html(
      <MonitorTemplate title="Positions" state={{ kind: 'loading', note: 'Reconnecting to the trading service.' }} figures={[]} />,
    );
    expect(out).toMatch(/<p class="lt-hint" role="status" data-loading-note="true">Reconnecting to the trading service\.<\/p>/);
    expect(out).not.toContain('Loading Positions');
    expect(out).toContain('aria-busy="true"');
    expect(html(<MonitorTemplate title="Positions" state={{ kind: 'loading' }} figures={[]} />)).toContain('Loading Positions');
  });

  it('a part drawn as a button draws the same words as the part drawn as a link: no element rule resets its type (issue 12108)', () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const file of ['./templates.css', '../components/components.css']) {
      const css = strip(readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8'));
      const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
        selectors: (m[1] ?? '').split(',').map((s) => s.trim()),
        body: m[2] ?? '',
      }));
      const typed = new Set<string>();
      for (const r of rules) {
        if (!/font-(?:size|weight)\s*:/.test(r.body)) continue;
        for (const s of r.selectors) {
          const m = /^\.([\w-]+)$/.exec(s);
          if (m?.[1]) typed.add(m[1]);
        }
      }
      const resets = rules.flatMap((r) =>
        /(?:^|[\s;])font\s*:/.test(r.body)
          ? r.selectors.filter((s) => {
              const m = /^(?:button|a|input|select|textarea)\.([\w-]+)$/.exec(s);
              return typed.has(m?.[1] ?? '');
            })
          : [],
      );
      expect(resets, `${file}: use font-family: inherit, not the font shorthand`).toEqual([]);
    }
  });

  it.each([
    ['phone', 20],
    ['desktop', 14],
  ] as const)(
    "%s: each of the first five shares draws a colour of its own on the dark page, none of them the main action's",
    (product, apart) => {
      const lit = products[product].root;
      const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
      const drawn = [0, 1, 2, 3, 4].map((n) => {
        const rule = new RegExp(`\\[data-part='${n}'\\][^{]*\\{\\s*background: ([^;]+);`).exec(css)?.[1] ?? '';
        const m = /^(?:color-mix\(in srgb, )?var\(--lit-([a-z0-9-]+)\)(?: (\d+)%, transparent\))?$/.exec(rule.trim());
        expect(m, `part ${n}: ${rule}`).not.toBeNull();
        const value = lit[m![1] as keyof typeof lit];
        expect(value, `part ${n}: --lit-${m![1]}`).toMatch(/^#[0-9a-f]{6}$/i);
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
        return toHex(`rgba(${r}, ${g}, ${b}, ${Number(m![2] ?? 100) / 100})`, lit.page);
      });
      for (const [i, a] of drawn.entries()) {
        expect(contrastRatio(a, lit.page), `part ${i} ${a} on the page`).toBeGreaterThanOrEqual(3);
        expect(deltaE2000(a, lit['primary-bg']), `part ${i} ${a} is the main action's colour`).toBeGreaterThanOrEqual(apart);
        for (const [j, b] of drawn.entries()) {
          if (j > i) expect(deltaE2000(a, b), `parts ${i} ${a} and ${j} ${b}`).toBeGreaterThanOrEqual(8);
        }
      }
    },
  );
});

describe('the desk on a computer leaves no empty slot beside a panel', () => {
  const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
  const wide = css.slice(css.indexOf('@container room (min-width: 1024px) {\n  .lt-desk'));
  const rules = [...wide.matchAll(/\.lt-desk\[data-desk='pro'\](:not\(:has\(([^{]*)\)\))? \{([^}]*)\}/g)]
    .filter((m) => !m[0].includes('[data-arranged]'))
    .map((m) => ({
      absent: [...(m[2] ?? '').matchAll(/data-region='([a-z]+)'/g)].map((r) => r[1]!),
      rows: [...(m[3]!.match(/grid-template-areas:([^;]*);/)?.[1] ?? '').matchAll(/'([^']*)'/g)].map((r) => r[1]!.split(/\s+/)),
    }));
  const layoutFor = (present: string[]) => rules.filter((r) => r.absent.every((a) => !present.includes(a))).at(-1)!;

  it.each([
    ['spot', ['instrument', 'pairs', 'chart', 'book', 'tape', 'ticket', 'orders']],
    ['a tool desk', ['instrument', 'chart', 'book', 'tape', 'ticket', 'orders']],
    ['options', ['instrument', 'chart', 'ticket', 'orders']],
    ['margin signed in', ['instrument', 'chart', 'ticket', 'orders']],
    ['margin signed out', ['ticket', 'orders']],
  ])('%s: a row that draws a panel has no empty slot beside it', (_, present) => {
    expect(rules.length).toBeGreaterThanOrEqual(3);
    for (const row of layoutFor(present).rows) {
      if (!row.some((area) => present.includes(area))) continue;
      expect(
        row.filter((area) => !present.includes(area)),
        row.join(' '),
      ).toEqual([]);
    }
  });
});

describe('sections that fold', () => {
  const items = [
    { value: 'a', title: 'Volume', body: <p>TEST volume body</p> },
    { value: 'b', title: 'More insights', body: <p>TEST insights body</p> },
  ];
  it('draws each heading as a button, and only the open body, as a region named by its heading', () => {
    const out = html(<Disclosure items={items} defaultOpen={['a']} />);
    expect(out.match(/<button type="button"/g)).toHaveLength(2);
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('role="region"');
    expect(out).toContain('TEST volume body');
    expect(out).not.toContain('TEST insights body');
    const head = /<button type="button" class="lt-disclosure-toggle" id="([^"]+)" aria-expanded="true"/.exec(out)![1]!;
    expect(out).toContain(`aria-labelledby="${head}"`);
  });
});

import * as React from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Bars } from '../components/b2-charts.js';
import { Dialog, Disclosure } from '../components/b2-basics.js';
import { lit } from '../tokens.js';
import { contrastRatio, deltaE2000, toHex } from '../colour.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);


describe('bars', () => {

  it('names each bar and its amount under it, so one lone bar is never an unlabelled block', () => {
    const out = html(<Bars label="Movement" asset="GBP" bars={[{ label: 'Outflow', value: '12.5' }]} />);
    expect(out).toContain('class="lt-bars-key"');
    expect(out).toMatch(/data-bar="Outflow"><span class="lt-bars-name">Outflow<\/span><span class="lt-bars-value">£12\.5<\/span>/);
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

  it("an empty table's message wraps, even in a dense table whose cells keep to one line (/otc on a phone at 130%)", () => {
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/\.lt-table-dense td \{[^}]*white-space: nowrap;/);
    const rules = [...css.matchAll(/\n\.lt-table tr\[data-empty\] td \{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).toMatch(/white-space: normal;/);
  });


  it("each of the first five shares draws a colour of its own on the dark page, none of them the main action's lime", () => {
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
      expect(deltaE2000(a, lit['primary-bg']), `part ${i} ${a} is the main action's lime`).toBeGreaterThanOrEqual(20);
      for (const [j, b] of drawn.entries()) {
        if (j > i) expect(deltaE2000(a, b), `parts ${i} ${a} and ${j} ${b}`).toBeGreaterThanOrEqual(8);
      }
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
  it('draws nothing open when no section is named', () => {
    const out = html(<Disclosure items={items} />);
    expect(out).not.toContain('role="region"');
    expect(out).not.toContain('aria-expanded="true"');
  });
});

describe('a dialog', () => {
  it('is a native dialog named by its title, with a labelled close button and its body', () => {
    const out = html(
      <Dialog title="Review the order" closeLabel="Close dialog" onClose={() => undefined}>
        <p>TEST body</p>
      </Dialog>,
    );
    expect(out).toMatch(/^<dialog class="lt-dialog" aria-labelledby="([^"]+)">/);
    const id = /aria-labelledby="([^"]+)"/.exec(out)![1]!;
    expect(out).toContain(`<h2 id="${id}" class="lt-sheet-title">Review the order</h2>`);
    expect(out).toContain('aria-label="Close dialog"');
    expect(out).toContain('TEST body');
  });

  it('announces a confirmation before a step that cannot be undone as an alert dialog', () => {
    const out = html(
      <Dialog title="Send 1 USDT?" closeLabel="Close dialog" onClose={() => undefined} alert data-testid="send-review">
        <p>TEST body</p>
      </Dialog>,
    );
    expect(out).toMatch(
      /^<dialog class="lt-dialog" role="alertdialog" aria-modal="true" data-testid="send-review" aria-labelledby="[^"]+">/,
    );
  });
});

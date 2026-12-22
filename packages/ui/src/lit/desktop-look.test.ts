import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { litLight, products } from './tokens.js';
import { contrastRatio, deltaE2000, parseColour, toHex } from './colour.js';

const { root: dark, type } = products.desktop;
const light = { ...dark, ...litLight };
const surfaces = ['page', 'solid-bg', 'solid-bg-raised', 'solid-bg-sunken'] as const;

const machado2009 = {
  deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
};
const seen = (value: string, m: readonly number[]) => {
  const rgb = parseColour(value).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  const out = [0, 1, 2].map((row) => rgb.reduce((sum, c, i) => sum + m[row * 3 + i]! * c, 0));
  const eight = out.map((c) => Math.min(1, Math.max(0, c))).map((c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
  return toHex(`rgb(${eight.map(Math.round).join(', ')})`);
};

describe('the desktop look (project-state decision PR #5070)', () => {
  // Catches: a value of the owner's chosen look put back to the old one (Geist, round panels, 28px keys). Any string type-checks,
  // and the look gate only asks that a font or a size is one the kit knows.
  it('is Trace: Inter, square panes parted by lines, 32px keys, 34px rows and small type', () => {
    expect(dark['font-ui'].startsWith("'Inter Variable'")).toBe(true);
    expect(dark['font-figure']).toBe(dark['font-ui']);
    expect([dark.page, dark['solid-bg'], dark['solid-bg-raised'], dark['primary-bg']]).toEqual([
      '#0D1016',
      '#10141C',
      '#1A212C',
      '#AFCEFF',
    ]);
    expect([dark['control-h'], dark['radius-panel'], dark['radius-control'], dark['row-h']]).toEqual(['32px', '0px', '6px', '34px']);
    expect([type.body.size, type.caption.size]).toEqual(['13px', '11px']);
  });

  // Catches: a main action that sinks into the page, or that reads as a gain, a loss or a warning. Types and lint can't measure colour.
  it('draws the main action as brightly as the phone does, in a colour that is no gain, loss or warning', () => {
    expect(contrastRatio(dark['primary-bg'], dark.page)).toBeGreaterThanOrEqual(11.8);
    expect(contrastRatio(dark['primary-bg'], dark['solid-bg'])).toBeGreaterThanOrEqual(11.3);
    for (const other of [dark.up, dark.down, dark['warn-text'], '#00C805', '#CDF44F', '#CEFF01']) {
      expect(deltaE2000(dark['primary-bg'], other), other).toBeGreaterThanOrEqual(20);
    }
    for (const m of [dark, light]) {
      expect(deltaE2000(m.accent, m['warn-text']), 'warning').toBeGreaterThanOrEqual(20);
      expect(deltaE2000(m.accent, m.up), 'gain').toBeGreaterThanOrEqual(20);
    }
  });

  // Catches: gain and loss a red-green colour-blind person can't tell apart. The first desktop pair measured 9.3.
  it.each(['deutan', 'protan'] as const)('keeps gain apart from loss for a %s reader', (kind) => {
    expect(deltaE2000(seen(dark.up, machado2009[kind]), seen(dark.down, machado2009[kind]))).toBeGreaterThanOrEqual(12);
  });

  // Catches: words, links, gains and losses too faint to read on one of the panes.
  it.each(['text-1', 'text-2', 'text-3', 'accent-text', 'up-text', 'down-text', 'warn-text', 'error-text'] as const)(
    '%s reads at 4.5:1 on every pane',
    (role) => {
      for (const on of surfaces) expect(contrastRatio(dark[role], dark[on]), on).toBeGreaterThanOrEqual(4.5);
    },
  );

  // Catches: two parts of a bar in one colour, a part too dark to see, or a part drawn as the main action.
  it("gives each of a bar's five parts a colour of its own, none of them the main action's", () => {
    const css = readFileSync(new URL('./templates/templates.css', import.meta.url), 'utf8');
    const drawn = [0, 1, 2, 3, 4].map((n) => {
      const rule = new RegExp(
        `\\[data-product='desktop'\\] [^{]*\\[data-part='${n}'\\][^{]*\\{\\s*background: color-mix\\(in srgb, var\\(--lit-([a-z0-9-]+)\\) (\\d+)%, transparent\\);`,
      ).exec(css);
      expect(rule, `part ${n}`).not.toBeNull();
      const [r, g, b] = parseColour(dark[rule![1] as keyof typeof dark]);
      return toHex(`rgba(${r}, ${g}, ${b}, ${Number(rule![2]) / 100})`, dark.page);
    });
    for (const [i, a] of drawn.entries()) {
      expect(contrastRatio(a, dark.page), `part ${i} ${a} on the page`).toBeGreaterThanOrEqual(3);
      expect(deltaE2000(a, dark['primary-bg']), `part ${i} ${a} is the main action's colour`).toBeGreaterThanOrEqual(20);
      for (const [j, b] of drawn.entries()) if (j > i) expect(deltaE2000(a, b), `parts ${i} and ${j}`).toBeGreaterThanOrEqual(8);
    }
  });
});

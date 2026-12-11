// Lane B2: the templates' honesty rules, as tests. Rendered to static markup.
import * as React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { templates, type TemplateId } from '../contracts.js';
import { Bars, Coverage, Parts } from '../components/b2-charts.js';
import { BrandSample, Dialog, Disclosure, Meter } from '../components/b2-basics.js';
import { LegalSlotsSwitch, Region, Review, RoomFrame } from './frame.js';
import { LEGAL_MOMENTS, resolveLegal } from './legal/registry.js';
import { RegistryLegalSlot as LegalSlot } from './legal/LegalSlot.js';
import { formatMoney, reconcileParts, sumDecimals } from './money.js';
import { HOLDINGS, ROOMS, galleryStates } from './__gallery__/fixtures.js';
import type { ReviewData } from './types.js';
import { lit } from '../tokens.js';
import { contrastRatio, deltaE2000, toHex } from '../colour.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
/** Rendered with the legal switch on, as launch prep will run it. */
const withLegal = (el: React.ReactElement) => html(<LegalSlotsSwitch.Provider value={true}>{el}</LegalSlotsSwitch.Provider>);

describe('chart parts reconcile to the total they show', () => {
  it('adds "Other" for the difference', () => {
    const r = reconcileParts('12480.36', [
      { label: 'Cash', value: '5460.12' },
      { label: 'BTC', value: '5770.24' },
    ]);
    expect(r).toEqual({
      ok: true,
      parts: [
        { label: 'Cash', value: '5460.12' },
        { label: 'BTC', value: '5770.24' },
        { label: 'Other', value: '1250.00' },
      ],
    });
  });

  it('draws exact parts as given', () => {
    const parts = [
      { label: 'a', value: '0.1' },
      { label: 'b', value: '0.2' },
    ];
    expect(reconcileParts('0.3', parts)).toEqual({ ok: true, parts });
  });

  it('refuses parts over the total, and negative parts', () => {
    expect(reconcileParts('10', [{ label: 'a', value: '10.01' }])).toEqual({ ok: false, reason: 'parts-exceed-total' });
    expect(reconcileParts('10', [{ label: 'a', value: '-1' }])).toEqual({ ok: false, reason: 'negative-part' });
  });

  it('Parts says so in words instead of drawing a chart that lies', () => {
    const out = html(<Parts label="x" total="10" asset="GBP" parts={[{ label: 'a', value: '11' }]} />);
    expect(out).toContain('data-reason="parts-exceed-total"');
    expect(out).not.toContain('lt-parts-bar');
  });

  it('every listed part is in the list, which is the text equivalent', () => {
    const out = html(<Parts label="x" total="3" asset="GBP" parts={[{ label: 'a', value: '1' }]} />);
    expect(out).toContain('£1');
    expect(out).toContain('Other');
    expect(out).toContain('£2');
  });
});

describe('bars', () => {
  it('a negative bar hangs below zero instead of vanishing', () => {
    const out = html(
      <Bars
        label="P&L"
        asset="GBP"
        bars={[
          { label: 'a', value: '10' },
          { label: 'b', value: '-5' },
        ]}
      />,
    );
    expect(out).toContain('data-negative="true"');
    expect(out).not.toMatch(/height="0"/);
  });

  it('names each bar and its amount under it, so one lone bar is never an unlabelled block', () => {
    const out = html(<Bars label="Movement" asset="GBP" bars={[{ label: 'Outflow', value: '12.5' }]} />);
    expect(out).toContain('class="lt-bars-key"');
    expect(out).toMatch(/data-bar="Outflow"><span class="lt-bars-name">Outflow<\/span><span class="lt-bars-value">£12\.5<\/span>/);
  });
});

describe('coverage', () => {
  it('places each covered range where it falls in the window and leaves the gaps empty', () => {
    const out = html(
      <Coverage
        label="ticks"
        from="2026-01-01T00:00:00Z"
        to="2026-01-01T10:00:00Z"
        rangeTestId="range"
        ranges={[
          { from: '2026-01-01T00:00:00Z', to: '2026-01-01T02:00:00Z' },
          { from: '2026-01-01T05:00:00Z', to: '2026-01-01T10:00:00Z' },
        ]}
      />,
    );
    expect(out).toContain('role="img"');
    expect(out).toContain('inset-inline-start:0%;inline-size:20%');
    expect(out).toContain('inset-inline-start:50%;inline-size:50%');
    expect(out.match(/data-testid="range"/g)).toHaveLength(2);
  });
});

describe('money stays exact', () => {
  it('sums past 17 significant digits without losing any', () => {
    expect(sumDecimals(['123456789012345678.123456789', '0.000000001'])).toBe('123456789012345678.123456790');
  });

  it('formats a decimal string as given, never through a float', () => {
    expect(formatMoney({ value: '1234567890123456.78', asset: 'GBP' })).toBe('£1,234,567,890,123,456.78');
    expect(formatMoney({ value: '-250.00', asset: 'GBP' })).toBe('−£250.00');
    expect(formatMoney({ value: '0.0712', asset: 'BTC' })).toBe('0.0712 BTC');
  });

  it('refuses a number where a decimal string belongs', () => {
    expect(() => formatMoney({ value: 12 as unknown as string, asset: 'GBP' })).toThrow(TypeError);
  });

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

describe('legal slots come only from the registry', () => {
  const BAND =
    'Don’t invest unless you’re prepared to lose all the money you invest. This is a high-risk investment and you should not expect to be protected if something goes wrong.';

  it('the UK crypto band is the fixed COBS 4.12A text, bold, with the fixed link', () => {
    const r = resolveLegal('crypto-risk-band', 'uk', '2026-10-26');
    expect(r.status).toBe('fixed');
    if (r.status !== 'fixed') return;
    expect(r.runs[0]).toEqual({ text: BAND, bold: true });
    expect(r.runs.find((x) => x.link)?.text).toBe('Take 2 mins to learn more');
  });

  it('with the market unset, a market-dependent slot shows the designed refusal, never invented text', () => {
    expect(resolveLegal('crypto-risk-band', 'unset', '2026-10-26')).toEqual({ status: 'missing', rule: null, reason: 'market-unset' });
    const out = html(<LegalSlot moment="crypto-risk-band" market="unset" on="2026-10-26" />);
    expect(out).toContain('data-missing="true"');
    expect(out).not.toContain('Don’t invest');
  });

  it('wording a lawyer must choose is never filled in', () => {
    expect(resolveLegal('crypto-risk-band', 'eu', '2026-10-26')).toMatchObject({ status: 'missing', reason: 'lawyer' });
    expect(resolveLegal('scam-stop', 'uk', '2026-10-26')).toMatchObject({ status: 'missing', reason: 'lawyer' });
  });

  it('a live figure in a fixed text refuses while it is blank', () => {
    expect(resolveLegal('cfd-warning', 'uk', '2026-10-26')).toMatchObject({ status: 'missing', reason: 'value-unset' });
    expect(resolveLegal('cfd-warning', 'uk', '2026-10-26', { percent: '' })).toMatchObject({ reason: 'value-unset' });
    const r = resolveLegal('cfd-warning', 'uk', '2026-10-26', { percent: '74' });
    expect(r.status === 'fixed' && r.runs[0]!.text).toContain('74% of retail investor accounts lose money');
  });

  it('dated wording applies only from its date', () => {
    expect(resolveLegal('credit-warning', 'eu', '2026-11-19').status).toBe('not-applicable');
    expect(resolveLegal('credit-warning', 'eu', '2026-11-20')).toMatchObject({ status: 'fixed' });
  });

  it('draws through the kit slot, which the look gate finds by moment and market', () => {
    const out = html(<LegalSlot moment="crypto-risk-band" market="uk" on="2026-10-26" onLink={() => {}} />);
    expect(out).toContain('class="lit-legal lt-legal-band"');
    expect(out).toContain('data-bold="true"');
    // English fixed text keeps its own direction inside a right-to-left page.
    expect(out).toContain('lang="en" dir="ltr"');
    expect(out).toContain('data-type="risk-band"');
    expect(out).toContain('data-moment="crypto-risk-band"');
    expect(out).toContain('data-jurisdiction="uk"');
    expect(out).not.toContain('data-missing');
    // The rule's link is the kit's learn-more button, with the rule's exact words.
    expect(out).toContain('>Take 2 mins to learn more</button>');
    expect(html(<LegalSlot moment="crypto-risk-band" market="unset" />)).toContain('data-missing="true"');
  });

  it('without a handler the link words stay in the fixed text', () => {
    const out = html(<LegalSlot moment="crypto-risk-band" market="uk" on="2026-10-26" />);
    expect(out).toContain('goes wrong. Take 2 mins to learn more<');
    expect(out).not.toContain('<button');
  });

  it('legal/registry.json is the registry as plain data, for the look gate (vitest -u rewrites it)', async () => {
    await expect(`${JSON.stringify(LEGAL_MOMENTS, null, 2)}\n`).toMatchFileSnapshot('./legal/registry.json');
  });

  it('every moment says what it is in both markets', () => {
    for (const m of Object.values(LEGAL_MOMENTS)) {
      expect(['fixed', 'lawyer', 'not-applicable']).toContain(m.uk.status);
      expect(['fixed', 'lawyer', 'not-applicable']).toContain(m.eu.status);
    }
  });

  it('the band is its own region, before the room title, so it never covers content', () => {
    const out = withLegal(ROOMS.overview({ mode: 'simple', state: 'ready', market: 'uk' }));
    expect(out.indexOf('data-moment="crypto-risk-band"')).toBeGreaterThan(-1);
    expect(out.indexOf('data-moment="crypto-risk-band"')).toBeLessThan(out.indexOf('<h1'));
    expect(out).toContain('aria-label="Risk warning"');
  });
});

describe("times show in the customer's zone and locale", () => {
  it('today shows the time, another day adds the date', async () => {
    const { clock } = await import('./frame.js');
    const now = new Date('2026-10-26T12:00:00Z');
    expect(clock('2026-10-26T10:42:00Z', now, 'en-GB', 'UTC')).toBe('10:42');
    expect(clock('2026-10-26T10:42:00Z', now, 'en-GB', 'Asia/Tokyo')).toBe('19:42');
    expect(clock('2026-10-25T10:42:00Z', now, 'en-GB', 'UTC')).toBe('25 Oct, 10:42');
  });
});

describe('a review with a blank line refuses instead of confirming', () => {
  const review: ReviewData = {
    lines: [{ label: 'Fee', value: null }],
    total: { label: 'Total', value: { value: '250.00', asset: 'GBP' } },
    confirmLabel: 'Send £250.00 to Aisha Khan',
    missing: { variant: 'refused', title: 'Can’t send yet', body: 'The fee isn’t set.' },
  };

  it('shows the refusal and no confirm button', () => {
    const out = html(<Review review={review} />);
    expect(out).toContain('Can’t send yet');
    expect(out).not.toContain('Send £250.00 to Aisha Khan');
    expect(out).toContain('data-unset="true"');
  });

  it('marks an illustrative amount TEST', () => {
    const out = html(<Review review={{ ...review, lines: [{ label: 'Fee', value: { value: '1.00', asset: 'GBP', test: true } }] }} />);
    expect(out).toMatch(/£1\.00 <span class="lt-test">TEST<\/span>/);
  });

  it('names the outcome on the button when complete, beside Edit', () => {
    const out = html(<Review review={{ ...review, lines: [{ label: 'Fee', value: { value: '0.00', asset: 'GBP' } }] }} />);
    expect(out).toContain('>Send £250.00 to Aisha Khan<');
    expect(out).toContain('>Edit<');
    expect(out).not.toMatch(/>(Yes|No|Confirm)</);
  });
});

describe('every template draws every state, on Simple and Pro', () => {
  const ids = Object.keys(templates) as TemplateId[];

  it('has a gallery room for each of the eight templates', () => {
    expect(Object.keys(ROOMS).sort()).toEqual([...ids].sort());
  });

  for (const id of ids) {
    for (const mode of ['simple', 'pro'] as const) {
      it.each(galleryStates)(`${id} (${mode}) in %s`, (state) => {
        const out = html(ROOMS[id]({ mode, state, market: 'uk' }));
        expect(out).toContain(`data-template="${id}"`);
        const kind = state === 'stale' || state === 'partial' ? 'ready' : state;
        expect(out).toContain(`data-state="${kind}"`);
        if (state === 'loading') {
          expect(out).toContain('aria-busy="true"');
          expect(out).toContain('data-busy="true"');
        }
        if (state === 'gated') {
          // The layout shows behind the gate as locked outlines: no figures, and no skeleton bars (never "loading").
          expect(out).toContain('class="lt-locked"');
          expect(out).not.toContain('lt-ghost-item');
          expect(out).not.toMatch(/£\d/);
        }
        if (state === 'confirm' && id === 'flow')
          expect(withLegal(ROOMS[id]({ mode, state, market: 'uk' }))).toContain('data-moment="scam-stop"');
        if (state === 'gated') expect(out).toContain('class="lit-gate"');
        if (state === 'refused') expect(out).toContain('data-refusal="parked"');
        if (state === 'stale') expect(out).toContain('Figures as of 10:43, updated 4 min ago');
      });
    }
  }

  it('Pro changes content, not only density', () => {
    const simple = html(ROOMS.monitor({ mode: 'simple', state: 'ready', market: 'uk' }));
    const pro = html(ROOMS.monitor({ mode: 'pro', state: 'ready', market: 'uk' }));
    expect((simple.match(/lt-figure-cell/g) ?? []).length).toBe(1);
    expect((pro.match(/lt-figure-cell/g) ?? []).length).toBe(4);
    expect(html(ROOMS.desk({ mode: 'pro', state: 'ready', market: 'uk' }))).toContain('data-region="book"');
    expect(html(ROOMS.desk({ mode: 'simple', state: 'ready', market: 'uk' }))).not.toContain('data-region="book"');
  });
});

describe('states never contradict themselves', () => {
  it('partial blanks what depends on the missing data, and pauses trading', () => {
    const out = html(ROOMS.desk({ mode: 'pro', state: 'partial', market: 'uk' }));
    expect(out).toContain('Price unavailable');
    expect(out).toContain('Trading pauses until prices are back');
    expect(out).not.toContain('81,040.00');
    expect(out).not.toContain('Review order');
  });

  it('stale holds trading until a refresh', () => {
    const out = html(ROOMS.desk({ mode: 'simple', state: 'stale', market: 'uk' }));
    expect(out).toContain('Refresh prices to trade');
    expect(out).not.toContain('Review order');
  });

  it('returned money reads as returned, in a neutral tone, with its own next step', () => {
    const out = html(ROOMS.flow({ mode: 'simple', state: 'money-status', market: 'uk' }));
    expect(out).toContain('Returned to your balance');
    expect(out).toContain('data-returned="true"');
    expect(out).not.toContain('Didn’t go through');
    expect(out).not.toContain('within 2 hours');
  });

  it('the flow stepper follows the state', () => {
    expect(html(ROOMS.flow({ mode: 'simple', state: 'confirm', market: 'uk' }))).toContain('aria-label="Step 4 of 4"');
    expect(html(ROOMS.flow({ mode: 'simple', state: 'empty', market: 'uk' }))).toContain('aria-label="Step 1 of 4"');
    expect(html(ROOMS.flow({ mode: 'simple', state: 'receipt', market: 'uk' }))).not.toContain('lt-stepper');
  });

  it('a data slot passed as null still draws its skeleton while loading and its outline behind a gate', async () => {
    const { OverviewTemplate } = await import('./templates.js');
    const room = (state: 'loading' | 'gated') =>
      html(
        <OverviewTemplate
          title="Home"
          state={
            state === 'loading'
              ? { kind: 'loading' }
              : { kind: 'gated', gate: 'not-verified', refusal: { variant: 'refused', title: 'Verify', body: 'Verify first.' } }
          }
          hero={null}
          needsYou={null}
          sections={null}
        />,
      );
    expect(room('loading')).toContain('data-region="hero"');
    expect(room('loading')).toContain('data-busy="true"');
    expect(room('gated')).toContain('class="lt-locked"');
    expect(room('gated')).toContain('data-region="sections"');
    expect(html(<OverviewTemplate title="Home" state={{ kind: 'ready' }} hero={null} />)).not.toContain('data-region="hero"');
    const missing = { variant: 'unreachable' as const, title: 'Prices down', body: 'Back soon.' };
    const partial = html(
      <OverviewTemplate
        title="Home"
        state={{ kind: 'ready', partial: { missing, regions: { hero: 'Balance unavailable' } } }}
        hero={null}
      />,
    );
    expect(partial).toContain('Balance unavailable');
    const stale = html(
      <OverviewTemplate
        title="Home"
        state={{ kind: 'ready', stale: { asOf: '2026-10-26T10:43:00Z', regions: { hero: 'Refresh to see it' } } }}
        hero={null}
      />,
    );
    expect(stale).toContain('Refresh to see it');
  });

  it('every labelled data region stays on screen with null data, in loading, gated, partial and stale', async () => {
    const { OverviewTemplate } = await import('./templates.js');
    const missing = { variant: 'unreachable' as const, title: 'Prices down', body: 'Back soon.' };
    const states = [
      { kind: 'loading' },
      { kind: 'gated', gate: 'not-verified', refusal: missing },
      { kind: 'ready', partial: { missing } },
      { kind: 'ready', stale: { asOf: '2026-10-26T10:43:00Z' } },
    ] as const;
    for (const state of states) {
      const out = html(<OverviewTemplate title="Home" state={state} hero={null} needsYou={null} sections={null} watching={null} />);
      for (const region of ['hero', 'needs-you', 'sections', 'watching'])
        expect(out, `${state.kind} ${region}`).toContain(`data-region="${region}"`);
    }
    const partial = html(<OverviewTemplate title="Home" state={states[2]} hero={null} needsYou={null} />);
    expect(partial).toContain('Needs you can’t be shown right now');
    expect(html(<OverviewTemplate title="Home" state={states[3]} hero={null} needsYou={null} />)).toContain('Refresh to see needs you');
  });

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

  it('behind a gate, no region of a ready room disappears: data shows locked, controls stay visible', () => {
    const LIVE = new Set(['rooms', 'help', 'index', 'contact', 'filters', 'toc']);
    const regions = (out: string) => new Set([...out.matchAll(/data-region="([^"]+)"/g)].map((m) => m[1] ?? ''));
    for (const [id, room] of Object.entries(ROOMS)) {
      for (const mode of ['simple', 'pro'] as const) {
        const ready = regions(html(room({ mode, state: 'ready', market: 'uk' })));
        const gated = regions(html(room({ mode, state: 'gated', market: 'uk' })));
        for (const r of ready) {
          // Live regions draw outside the Gate as plain content (lt-live), so they carry no region tag there;
          // in-flight movements are figures, which a gated room never shows.
          if (LIVE.has(r) || r === 'in-flight') continue;
          expect(gated.has(r), `${id} ${mode} ${r}`).toBe(true);
        }
      }
    }
  });

  it('behind a gate, a data region never draws its figures, labelled or not', () => {
    const out = html(
      <RoomFrame
        template="overview"
        title="T"
        state={{ kind: 'gated', gate: 'not-verified', refusal: { variant: 'refused', title: 'Verify', body: 'B' } }}
      >
        <Region name="a" data>
          <p>FIGURE-A</p>
        </Region>
        <Region name="b" data label="Balance">
          <p>FIGURE-B</p>
        </Region>
      </RoomFrame>,
    );
    expect(out).not.toContain('FIGURE');
    expect(out).toContain('lt-locked');
  });

  it('a chip that is a button or a link is 24 px tall to touch (WCAG 2.5.8)', () => {
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/:is\(button, a\)\.lt-chip \{\s*min-block-size: 24px;[^}]*\}/);
  });

  it('a part drawn as a button draws the same words as the part drawn as a link: no element rule resets its type (issue 12108)', () => {
    // `button.lt-tab { font: inherit }` outranked `.lt-tab`'s label size and weight, so a room whose tabs are buttons
    // (/academy) drew a larger row than one whose tabs are links (/academy/progress).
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

  it('a text link is an inline block, so its 24 px minimum holds for an <a> too (WCAG 2.5.8)', () => {
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    const rule = css.match(/\n\.lt-link \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/display: inline-block;/);
    expect(rule).toMatch(/min-block-size: max\(1\.5rem, 24px\);/);
  });

  it("each of the first five shares draws a colour of its own on the dark page, none of them the main action's lime", () => {
    // Parts that draw one colour leave /money's coins impossible to tell apart in the bar. Each part is measured as the
    // browser lays it on the page.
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

  it('the line key colours each line by the chart role the chart draws it with, and no raw colour', () => {
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    for (const n of [1, 2, 3]) {
      expect(css).toMatch(new RegExp(`\\.lt-line-key > \\[data-line='${n}'\\] \\{\\s*color: var\\(--if-ma-${n}\\);\\s*\\}`));
    }
    const block = css.slice(css.indexOf('.lt-line-key {'), css.indexOf("[data-line='3']") + 60);
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(/i);
  });

  it('a document that prints alone prints on its own A4 page, hides the app around it and its own no-print parts', () => {
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/@page lt-print-alone \{\s*size: A4;\s*margin: 1\.5rem;\s*\}/);
    const print = css.slice(css.indexOf('@media print', css.indexOf('@page lt-print-alone')));
    expect(print).toMatch(
      /body:has\(\.lt-print-alone\) \*:not\(:has\(\.lt-print-alone\)\):not\(\.lt-print-alone, \.lt-print-alone \*\) \{\s*display: none !important;/,
    );
    // Its frame prints as plain in-flow blocks, so the browser keeps its named page.
    expect(print).toMatch(
      /body:has\(\.lt-print-alone\),\s*body:has\(\.lt-print-alone\) \*:has\(\.lt-print-alone\) \{\s*display: block !important;\s*position: static !important;\s*float: none !important;\s*\}/,
    );
    expect(print).toMatch(/\.lt-print-alone \{\s*page: lt-print-alone;\s*\}/);
    expect(print).toMatch(/\.lt-print-alone section \{\s*break-inside: avoid;\s*\}/);
    expect(print).toMatch(/\.lt-print-alone \.lt-no-print \{\s*display: none;\s*\}/);
    // Only its own named page is A4: no unnamed @page rule changes how any other room prints.
    expect(css).not.toMatch(/@page\s*\{/);
  });

  it('the risk band slot tells the focus tracker it covers the top; direction colours stay inside rooms', () => {
    const out = withLegal(ROOMS.overview({ mode: 'simple', state: 'ready', market: 'uk' }));
    expect(out).toContain('class="lt-band-slot" data-obscures="top"');
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    expect(css).not.toMatch(/^\[data-dir=/m);
  });

  it('behind a gate, tabs and section indexes stay live, outside the gate, before its card', () => {
    for (const [room, marker] of [
      ['catalogue', 'Flexible'],
      ['reading', 'aria-label="On this page"'],
      ['settings', 'aria-label="Settings sections"'],
    ] as const) {
      const out = html(ROOMS[room]({ mode: 'simple', state: 'gated', market: 'uk' }));
      const gate = out.indexOf('class="lit-gate');
      const at = out.indexOf(marker);
      expect(gate, room).toBeGreaterThan(-1);
      expect(at, room).toBeGreaterThan(-1);
      expect(at, room).toBeLessThan(gate);
    }
    // A side-column room gates only its main area: the index keeps its grid column beside it.
    const settings = html(ROOMS.settings({ mode: 'simple', state: 'gated', market: 'uk' }));
    expect(settings).toMatch(/lt-grid-settings"><section[^>]*data-region="index"[\s\S]*class="lt-gate-area"/);
  });

  it('behind a gate, reading keeps "Talk to a person" live and draws no empty index', async () => {
    const out = html(ROOMS.reading({ mode: 'simple', state: 'gated', market: 'uk' }));
    // The inert room's own markup: from its opening div to the div that closes it.
    const open = out.lastIndexOf('<div', out.indexOf('lit-gate__room'));
    let depth = 0;
    let end = open;
    for (const m of out.slice(open).matchAll(/<div\b|<\/div>/g)) {
      depth += m[0] === '<div' ? 1 : -1;
      if (depth === 0) {
        end = open + (m.index ?? 0);
        break;
      }
    }
    const inert = out.slice(open, end);
    expect(inert).toContain('data-region="body"');
    expect(out).toContain('Talk to a person');
    expect(inert).not.toContain('Talk to a person');
    const { ReadingTemplate } = await import('./templates.js');
    const gated = { kind: 'gated', gate: 'not-verified', refusal: { variant: 'refused', title: 'V', body: 'B' } } as const;
    const empty = html(<ReadingTemplate title="Fees" state={gated} body={null} toc={null} />);
    expect(empty).not.toContain('data-region="toc"');
  });

  it('behind a gate, "Talk to a person" stays outside the inert room', () => {
    const out = html(ROOMS.flow({ mode: 'simple', state: 'gated', market: 'uk' }));
    // The live help sits after the Gate, in its own lt-live block, never inside the inert room.
    const live = out.lastIndexOf('class="lt-live"');
    const room = out.slice(out.indexOf('lit-gate__room'), live);
    expect(room).not.toContain('Talk to a person');
    expect(out.slice(live)).toContain('Talk to a person');
    // The card comes before the room, in the flow.
    expect(out.indexOf('lit-gate__card')).toBeLessThan(out.indexOf('lit-gate__room'));
    expect(out).toContain('>Verify now</a>');
    // Controls stay named and dimmed behind the gate, never folded into a lock.
    expect(out).toMatch(/data-region="actions" data-dimmed="true"[^>]*>[\s\S]*Continue/);
  });

  it('room actions leave whole-room states, so the state has the only primary', () => {
    for (const state of ['empty', 'confirm', 'money-status', 'receipt'] as const) {
      const out = html(ROOMS.overview({ mode: 'simple', state, market: 'uk' }));
      expect(out).not.toContain('data-region="actions"');
    }
  });

  it('a send carries the scam warning before its button; a buy from your own balance does not', () => {
    const send = withLegal(ROOMS.flow({ mode: 'simple', state: 'confirm', market: 'uk' }));
    expect(send).toContain('data-slot="scam-warning"');
    expect(send.indexOf('data-moment="scam-stop"')).toBeLessThan(send.indexOf('Send £250.00 to Aisha Khan'));
    expect(withLegal(ROOMS.monitor({ mode: 'simple', state: 'confirm', market: 'uk' }))).not.toContain('scam-stop');
  });

  it('with the legal switch off (the default), no band, no legal slot and no space kept for the band', () => {
    for (const id of Object.keys(templates) as TemplateId[]) {
      for (const state of ['ready', 'confirm', 'gated'] as const) {
        const out = html(ROOMS[id]({ mode: 'simple', state, market: 'uk' }));
        expect(out).not.toContain('lt-band-slot');
        expect(out).not.toContain('lit-legal');
        expect(out).not.toContain('data-band');
      }
    }
    expect(withLegal(ROOMS.overview({ mode: 'simple', state: 'ready', market: 'uk' }))).toContain('data-band="true"');
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    expect(css).toMatch(
      /\.lt-grid-list-detail > \[data-region='detail'\] \{\s*position: sticky;\s*inset-block-start: calc\(var\(--lit-topbar-h\) \+ var\(--lit-gap-section\)\);/,
    );
    expect(css).toMatch(
      /\.lt-room\[data-band\] \.lt-grid-list-detail > \[data-region='detail'\] \{\s*inset-block-start: calc\(var\(--lit-topbar-h\) \+ var\(--lit-legal-band-min-h\)/,
    );
  });
});

describe('record rows', () => {
  it('rows drop their bullets and divide by a line, lines stack with the name first, and error words read down', () => {
    const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/\.lt-rows \{\s*list-style: none;/);
    expect(css).toMatch(/\.lt-rows > li \{[^}]*border-block-end: 1px solid var\(--lit-line\);/);
    expect(css).toMatch(/\.lt-lines \{[^}]*flex-direction: column;/);
    expect(css).toMatch(/\.lt-lines > :first-child \{\s*font-weight: var\(--lit-type-heading-weight\);/);
    expect(css).toMatch(/\.lt-field small\[data-part='error'\],\s*\.lt-hint\[data-part='error'\] \{\s*color: var\(--lit-down-text\);/);
  });
});

describe('gallery fixtures are shaped as the API sends them', () => {
  it('holdings are decimal strings, as ledgerHoldingSchema requires', () => {
    for (const h of HOLDINGS) expect(h.amount).toMatch(/^\d+(\.\d+)?$/);
  });
});

describe('the desk on a computer leaves no empty slot beside a panel', () => {
  const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');
  const wide = css.slice(css.indexOf('@container room (min-width: 1024px) {\n  .lt-desk'));
  // Each pro desk rule in the computer layout: the regions whose absence it needs, and its areas.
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
      if (!row.some((area) => present.includes(area))) continue; // a row of absent regions collapses
      expect(
        row.filter((area) => !present.includes(area)),
        row.join(' '),
      ).toEqual([]);
    }
  });

  it('a desk screen keeps its title and panels off the window edge', () => {
    expect(css).toMatch(/\.lt-room\[data-template='desk'\]:not\(\.page \.lt-room\) \{\s*padding-inline: var\(--lit-gap-item\);/);
  });
});

describe('the room title', () => {
  it('takes a language of its own and is focusable only when the room holds its ref', async () => {
    const { ReadingTemplate } = await import('./templates.js');
    const plain = html(<ReadingTemplate title="Help" state={{ kind: 'ready' }} body="B" />);
    expect(plain).toContain('<h1 class="lt-title">Help</h1>');
    const ref = React.createRef<HTMLHeadingElement>();
    const own = html(<ReadingTemplate title="Ayuda" titleLang="es" titleRef={ref} state={{ kind: 'ready' }} body="B" />);
    expect(own).toContain('<h1 class="lt-title" lang="es" tabindex="-1">Ayuda</h1>');
  });
});

describe("a limit's use and a brand sample", () => {
  it('Meter reads as a progress bar with its words, clamps the fill and marks full by a state', () => {
    const half = html(<Meter label="Daily intake" value={62.4} text="62% used" />);
    expect(half).toContain('role="progressbar"');
    expect(half).toContain('aria-label="Daily intake"');
    expect(half).toContain('aria-valuenow="62"');
    expect(half).toContain('aria-valuetext="62% used"');
    expect(half).toContain('inline-size:62.4%');
    expect(half).toContain('<span class="lt-sr">62% used</span>');
    expect(half).not.toContain('data-full');
    const over = html(<Meter label="Daily intake" value={140} text="Limit reached" />);
    expect(over).toContain('data-full="true"');
    expect(over).toContain('inline-size:100%');
    expect(over).toContain('aria-valuenow="100"');
  });

  it('BrandSample takes only a #rrggbb colour, as custom properties on a named figure', () => {
    const out = html(
      <BrandSample label="Checkout preview" accent="#ff6600" onAccent="#000000">
        <span className="lt-brand-button">Pay</span>
      </BrandSample>,
    );
    expect(out).toContain('<figure class="lt-brand" aria-label="Checkout preview" style="--lt-brand:#ff6600;--lt-on-brand:#000000">');
    const bad = html(
      <BrandSample label="Checkout preview" accent="red;background:url(x)" onAccent="#000000">
        <span />
      </BrandSample>,
    );
    expect(bad).not.toContain('url(x)');
    expect(bad).not.toContain('--lt-brand:');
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

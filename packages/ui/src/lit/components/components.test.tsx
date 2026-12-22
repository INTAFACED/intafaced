import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { roleNames, typeRoles } from '../contracts.js';
import { Gate, Change, Figure, LegalSlot, RefusalBox } from './index.js';
import * as B2 from './b2-basics.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const css = readFileSync(join(here, 'components.css'), 'utf8');
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('the component sheet reads only lit roles', () => {
  it('every --lit-* it reads is a declared role or type role', () => {
    const declared = new Set<string>(roleNames.map((r) => `--lit-${r}`));
    for (const t of Object.keys(typeRoles)) for (const k of ['size', 'line', 'weight', 'tracking']) declared.add(`--lit-type-${t}-${k}`);
    const used = new Set([...css.matchAll(/var\((--lit-[a-z0-9-]+)/g)].map((m) => m[1]!));
    const local = new Set([
      '--lit-light-angle',
      '--lit-corner-x',
      '--lit-corner-y',
      '--lit-tag-c',
      '--lit-key-h',
      '--lit-key-pad',
      '--lit-primary-off-bg',
      '--lit-primary-off-shadow',
    ]);
    for (const u of used) if (!local.has(u)) expect(declared.has(u), u).toBe(true);
  });
});

describe('components', () => {
  it('a tab never shrinks below its words, so longer copy stays inside it (#9930; the row is one line and scrolls, #10303)', () => {
    const templates = readFileSync(join(here, '../templates/templates.css'), 'utf8');
    expect(templates).toMatch(/\n\.lt-tabs \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/);
    expect(templates).toMatch(/\n\.lt-tab \{[^}]*flex: none;[^}]*flex-shrink: 0;[^}]*white-space: nowrap;/);
  });

  it('a scrolling tab row fades into the panel it sits in, never the page (#12841)', () => {
    const templates = readFileSync(join(here, '../templates/templates.css'), 'utf8');
    const fades = templates.match(/\.lt-tabs::after \{[^}]*\}/g) ?? [];
    expect(fades).toHaveLength(2);
    for (const fade of fades) expect(fade).toContain('transparent, var(--lt-ground, var(--lit-page))');
    for (const panel of ['lt-region', 'lt-panel'])
      expect(templates).toMatch(
        new RegExp(`\\n\\.${panel} \\{[^}]*--lt-ground: var\\(--lit-solid-bg\\);\\s*background: var\\(--lt-ground\\);`),
      );
  });

  it('Figure splits the minor part, labels TEST, and reads as one value', () => {
    const gbp = [
      { type: 'currency', value: '£' },
      { type: 'integer', value: '12' },
      { type: 'group', value: ',' },
      { type: 'integer', value: '480' },
      { type: 'decimal', value: '.' },
      { type: 'fraction', value: '36' },
    ];
    const out = html(<Figure parts={gbp} test size="hero" />);
    expect(out).toContain('<span class="lit-figure__unit">£</span>');
    expect(out).toContain('<span class="lit-figure__minor">36</span>');
    expect(out).toContain('>TEST<');
    expect(out).toContain('<span class="lit-sr" dir="ltr" data-ltr="">£12,480.36</span>');
  });

  it('Figure keeps the locale order of the parts (unit after the number)', () => {
    const eur = [
      { type: 'integer', value: '12' },
      { type: 'decimal', value: ',' },
      { type: 'fraction', value: '5' },
      { type: 'literal', value: '\u00a0' },
      { type: 'currency', value: '€' },
    ];
    const out = html(<Figure parts={eur} />);
    expect(out).toContain('<span class="lit-sr" dir="ltr" data-ltr="">12,5\u00a0€</span>');
    expect(out.indexOf('lit-figure__unit')).toBeGreaterThan(out.indexOf('>12<'));
  });

  it('RefusalBox names the blocker, keeps the code small, and draws hold and pause apart', () => {
    const hold = html(
      <RefusalBox
        refusal={{ variant: 'account-hold', title: 'Your account is on hold', body: 'Checks are running.', reference: 'identity.hold' }}
      />,
    );
    expect(hold).toContain('data-variant="account-hold"');
    expect(hold).toContain('identity.hold');
    expect(html(<RefusalBox refusal={{ variant: 'platform-pause', title: 'Payments are paused', body: 'For everyone.' }} />)).toContain(
      'data-variant="platform-pause"',
    );
  });

  it('LegalSlot holds no copy of its own, and an unset text shows a refusal in words, never the id', () => {
    const base = { type: 'risk-band', moment: 'first-buy', jurisdiction: 'uk', textId: 'risk.band', label: 'Risk warning' } as const;
    const missing = html(<LegalSlot {...base} text={null} missing="This warning isn't available yet." />);
    expect(missing).toContain('data-missing="true"');
    expect(missing).toContain('data-text-id="risk.band"');
    expect(missing.replace(/data-text-id="[^"]*"/, '')).not.toContain('risk.band');
    const set = html(
      <LegalSlot {...base} text="Warning." missing="-" learnMore={{ label: 'Take 2 mins to learn more', onOpen: () => {} }} />,
    );
    expect(set).not.toContain('data-missing');
    expect(set).toContain('aria-label="Risk warning"');
    expect(set).toContain('<button type="button" class="lit-legal__more">');
    const rtl = html(<LegalSlot {...base} text="Warning." missing="-" bold lang="en" dir="ltr" />);
    expect(rtl).toContain('data-bold="true"');
    expect(rtl).toMatch(/lang="en" dir="ltr" role="region"/);
    expect(rtl).toContain('<span data-part="text">Warning.</span>');
    expect(html(<LegalSlot {...base} text="" missing="Not set yet." />)).toContain('Not set yet.');
  });

  it('Gate puts its card in the flow above the room, which stays visible and inert, never a skeleton', () => {
    const out = html(
      <Gate reason="not-verified" title="Verify to send" body="It takes about two minutes.">
        <div>room</div>
      </Gate>,
    );
    expect(out).toContain('data-gate="not-verified"');
    expect(out).toMatch(/class="lit-gate__room" inert=""><div>room<\/div>/);
    expect(out.indexOf('lit-gate__card')).toBeLessThan(out.indexOf('lit-gate__room'));
    expect(out).not.toContain('lit-gate__veil');
    expect(out).toContain('data-material="solid"');
    expect(out).not.toContain('skeleton');
  });

  it('money figures and changes read left to right on a right-to-left page', () => {
    const fig = html(
      <Figure
        parts={[
          { type: 'currency', value: '£' },
          { type: 'integer', value: '45' },
          { type: 'fraction', value: '.53' },
        ]}
        test
      />,
    );
    expect(fig.match(/dir="ltr" data-ltr=""/g)).toHaveLength(2);
    expect(fig).not.toMatch(/lit-figure__marks"[^>]*dir=/);
    const change = html(<Change text="+£45.53 (+0.37%)" dir="up" spoken="up" />);
    expect(change).toContain('<span dir="ltr" data-ltr="">+£45.53 (+0.37%)</span>');
  });
});

describe('b2 controls the desk rooms use', () => {
  it('DecimalInput keeps a decimal string, never a number, and asks for the decimal keyboard', () => {
    const out = html(<B2.DecimalInput aria-label="Total size (BTC)" value="0.001" precision={8} onValueChange={() => undefined} />);
    expect(out).toContain('value="0.001"');
    expect(out).toContain('inputMode="decimal"');
    expect(out).toContain('type="text"');
  });

  it('FreshnessChip says the freshness in a word, its time when asked, and why when it is unknown', () => {
    const at = Date.UTC(2026, 10, 22, 10, 0, 0);
    const live = html(<B2.FreshnessChip asOf={at} now={at + 500} staleAfterMs={10_000} showAsOf />);
    expect(live).toContain('data-freshness="live"');
    expect(live).toContain('>Live<');
    expect(live).toContain('as of');
    const stale = html(<B2.FreshnessChip asOf={at} now={at + 20_000} staleAfterMs={10_000} />);
    expect(stale).toContain('>Stale<');
    const unknown = html(<B2.FreshnessChip asOf={null} staleAfterMs={10_000} reason="Could not be read" />);
    expect(unknown).toContain('>Unknown<');
    expect(unknown).toContain('<span class="lt-sr">Could not be read</span>');
    expect(html(<B2.FreshnessChip asOf={at} now={at + 500} staleAfterMs={10_000} refused />)).toContain('>Refused<');
  });
});

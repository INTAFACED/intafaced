import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BentoGrid, BentoTile } from './components/bento.js';
import { MetalCard } from './components/metal-card.js';
import { ActionBar } from './components/quick-actions.js';
import { StudioHero } from './components/studio-hero.js';

describe('Pure Direction B primitives', () => {
  // Catches: StudioHero dropping eager same-origin /art/*.webp rendering or status/action structure; types do not assert rendered DOM attributes.
  it('StudioHero renders transparent same-origin WebP art eagerly with title, status, and actions', () => {
    const html = renderToStaticMarkup(
      <StudioHero
        art="security-shield"
        title="Security"
        status="Protected"
        sub="Passkey active"
        actions={<div data-testid="emergency">Freeze</div>}
      />,
    );
    expect(html).toContain('src="/art/security-shield.webp"');
    expect(html).toContain('loading="eager"');
    expect(html).toContain('class="app-studio"');
    expect(html).toContain('Protected');
    expect(html).toContain('data-testid="emergency"');
  });

  // Catches: a disabled freeze action losing its disabled state or inheriting the deposit treatment.
  it('keeps emergency actions distinct from the primary action and blocks unavailable controls', () => {
    const html = renderToStaticMarkup(
      <ActionBar
        actions={[
          { id: 'freeze', label: 'Freeze', icon: 'lock', tone: 'danger', disabled: true, onPress: () => {} },
          { id: 'deposit', label: 'Deposit', icon: 'deposit', tone: 'lime', onPress: () => {} },
        ]}
      />,
    );
    expect(html).toContain('app-actionbar');
    expect(html.match(/app-plane--glass/g), 'The floating action bar owns one glass plane (project-state decision PR #4966)').toHaveLength(
      1,
    );
    expect(html, 'Launcher widgets belong in Finder (project-state decision PR #4966)').not.toContain('app-widgets');
    expect(html).toContain('disabled=""');
    expect(html).toContain('app-act--danger');
    expect(html).toContain('app-act--lime');
  });

  // Catches: the five-action Money row throwing or dropping Receive while the venue is pending.
  it('keeps every Money action accessible while venue status is pending', () => {
    const labels = ['Buy', 'Sell', 'Convert', 'Send', 'Receive'];
    const html = renderToStaticMarkup(
      <ActionBar actions={labels.map((label) => ({ id: label, label, icon: 'money' as const, onPress: () => {} }))} />,
    );
    expect(html.match(/<button /g)).toHaveLength(labels.length);
    for (const label of labels) expect(html).toContain('>' + label + '</span>');
  });

  // Catches: BentoGrid/BentoTile or MetalCard dropping sculptural grid columns, link/button roles, or engraved brand mark.
  it('BentoGrid/BentoTile and MetalCard render sculptural classes and engraved brand mark', () => {
    const bento = renderToStaticMarkup(
      <BentoGrid cols={4} label="Metrics">
        <BentoTile label="Margin" value="$1,240" trend="gain" span="wide" href="/money" />
      </BentoGrid>,
    );
    expect(bento).toContain('app-bento--4');
    expect(bento).toContain('app-bento__tile--wide');
    expect(bento).toContain('app-gain');
    expect(bento).toContain('href="/money"');
    const card = renderToStaticMarkup(<MetalCard label="INTAFACED" figure="$12,450" />);
    expect(card).toContain('app-metal__engrave');
    expect(card).toContain('app-metal__cut');
  });
});

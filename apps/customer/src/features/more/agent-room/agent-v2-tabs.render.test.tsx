// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentSectionTabs } from '../agents-room/AgentSectionTabs';
import { AgentPageTabs } from './AgentPageTabs';
import { ProtectionCheck } from './own-agent';

describe('agents V2 APP tabs and raw-key hygiene (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: losing app-chips--scroll (causing 2-line text overflow into the 28px chip border) or regressing to lit lt-tabs on /agents/:agentId or /agents.
  it('renders /agents/:agentId page tabs and /agents section tabs on scrollable APP ChipGroup without clipping or lt-tabs (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const pages = [
      'Build',
      'Limits',
      'Rules',
      'Permissions',
      'Test',
      'Runs',
      'Evaluations',
      'Usage',
      'Analytics',
      'Allowance',
      'Portfolio',
    ] as const;
    const html = renderToStaticMarkup(
      <AgentPageTabs
        items={pages.map((value) => ({ value, label: value }))}
        value="Build"
        onChange={() => undefined}
        label="Agent pages"
      />,
    );
    expect(html).toContain('data-testid="agent-page-tabs"');
    expect(html).toContain('class="app-chips app-chips--scroll"');
    expect(html).not.toContain('lt-tabs');
    for (const label of pages) expect(html).toContain(`>${label}<`);

    const sectionHtml = renderToStaticMarkup(<AgentSectionTabs tab="Sessions" onTab={() => undefined} />);
    expect(sectionHtml).toContain('class="app-chips app-chips--scroll"');
    expect(sectionHtml).not.toContain('lt-tabs');
  });

  // Catches: rendering raw backend finding codes (agents.* / _unset) into visible ProtectionCheck text while types only check string shape.
  it('keeps ProtectionCheck free of raw backend enum keys while preserving data-code attributes (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const html = renderToStaticMarkup(
      <ProtectionCheck
        agent={
          {
            findings: [
              { code: 'agents.spend.cap_unset', blocksPublishing: true },
              { code: 'agents.own.name_unset', blocksPublishing: true },
            ],
          } as never
        }
      />,
    );
    expect(html).toContain('data-code="agents.spend.cap_unset"');
    expect(html).toContain('data-code="agents.own.name_unset"');
    const visibleText = html.replace(/<[^>]+>/g, ' ');
    expect(visibleText).not.toMatch(/agents\.|_unset/);
  });
});

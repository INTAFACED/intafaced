// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProtectionCheck } from './own-agent';

describe('agent protection check shows words, not codes (project-state decision PR #4930, project-state decision PR #4936)', () => {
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
